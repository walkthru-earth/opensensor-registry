// The Worker that takes the uploads of hosted Things, docs/hosting.md. A board sends the PUT it sends to any S3 store, with the
// key of its own Thing. The Worker checks all of it and writes the file to the one place in wrangler.toml with its own key.
//
// A board stops until a person acts on 401, 403 and most other answers from 400 to 499. It waits and tries again on 408, 429, 5xx
// and the codes RequestTimeTooSkewed and XAmzContentSHA256Mismatch. So a fault that is not the board's own is always 503.
// ObjectNotAccepted is about one file, and a board that knows it goes on with the next one.
import { DROPPED_BYTES, answerOf, encoded, isAhead, kindOf, mayMoveBy, movingSince, pairOf, startOf, waitsUntil, type Fault } from './files.ts';
import { handleDesk } from './desk.ts';
import { checkOf, secretOf, versionOf, type Settings } from './keys.ts';
import { markMoved, markTried, mayMark, mayStore, placeOf, type Allowance, type Database } from './list.ts';
import { OUTSIDE, type Outside } from './outside.ts';
import { REPORT_PATH, handleReport, type ReportEnv } from './report.ts';
import { isSignedWith, sha256, type Signed } from './sigv4.ts';
import { put, type SourceEnv } from './source.ts';

export type Env = SourceEnv & Settings & Allowance & ReportEnv & {
  SETTINGS_CHECK: string; MASTER_SECRET: string;
  LIMITER: { limit(options: { key: string }): Promise<{ success: boolean }> };
  // Without it the list is hosted.json alone.
  THINGS?: Database;
  // "on" when the files of a Thing in moving.json wait. Without it none of these waits, and any other value is a fault of ours. Those of a Thing of the
  // database with a yes always wait.
  MOVING_WAIT?: string;
};

const WINDOW_MS = 15 * 60_000;
const AUTHORIZATION = /^AWS4-HMAC-SHA256 Credential=([^/,\s]{3,128})\/(\d{8})\/([a-z0-9-]{1,32})\/s3\/aws4_request, ?SignedHeaders=([a-z0-9;-]{1,512}), ?Signature=([0-9a-f]{64})$/;

// The form of an S3 store. A board reads the status and the code. The text is always one of ours and repeats nothing.
const refuse = (status: number, code: string, message: string, more = '') => new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<Error><Code>${code}</Code>${more}<Message>${message}</Message></Error>`, {
  status, headers: { 'content-type': 'application/xml', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
});
const unavailable = () => refuse(503, 'ServiceUnavailable', 'Try again later');
const unanswered = () => {
  console.error('the database gave no answer');
  return unavailable();
};

const FAULTS: Record<Fault, string> = {
  DateInFuture: 'The date is too far ahead',
  EntityTooLarge: 'The file is too large',
  InvalidFile: 'The data file is damaged, is of another Thing, or does not say if the Thing moves',
  InvalidItem: 'The File Item is not one of this Thing',
  InvalidCollection: 'The Collection is not the one of this Thing',
  LicenseNotAllowed: 'Data in this place has the license CC-BY-4.0',
  MovingThing: 'This place has no yes for files of this Thing from a time when it moved',
  PublicEndpointWrong: 'The Collection must name the public address of this place',
};

const timeOf = (date: string) => {
  const [, y, m, d, h, min, s] = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(date) ?? [];
  return Date.parse(`${y}-${m}-${d}T${h}:${min}:${s}Z`);
};

// Counted while it arrives. undefined when it is not as long as it said.
const read = async (request: Request, length: number) => {
  const body = new Uint8Array(length);
  let at = 0;
  for await (const chunk of request.body ?? []) {
    if (at + chunk.length > length) return undefined;
    body.set(chunk, at);
    at += chunk.length;
  }
  return at === length ? body : undefined;
};

// Reads a refused file to its end and keeps nothing of it, see DROPPED_BYTES. A body that is longer, or says so, is not read on.
const drop = async (request: Request) => {
  if (request.bodyUsed || Number(request.headers.get('content-length')) > DROPPED_BYTES) return;
  let bytes = 0;
  for await (const chunk of request.body ?? []) {
    bytes += chunk.length;
    if (bytes > DROPPED_BYTES) return;
  }
};

const take = async (request: Request, env: Env, { fetcher, clock, memory, hosted: things, moving, random }: Outside) => {
  // A setting that is missing or wrong is our fault, so it is looked at before anything a board could get wrong. SETTINGS_CHECK
  // covers the master secret, the host name and the place.
  const url = new URL(request.url);
  const isSet = env.SOURCE_KEY && env.ROLE_ARN && env.LIMITER && env.SETTINGS_CHECK && await checkOf(env.MASTER_SECRET, env).catch(() => '') === env.SETTINGS_CHECK;
  if (!isSet || url.host !== env.HOSTNAME) {
    console.error('a setting is missing or wrong');
    return unavailable();
  }
  if (request.method !== 'PUT') return refuse(405, 'MethodNotAllowed', 'Only an upload is taken here');
  if (request.url.includes('?')) return refuse(400, 'InvalidRequest', 'An upload here has no query');

  // Who sends it.
  const [, thing, day, region, names, signature] = AUTHORIZATION.exec(request.headers.get('authorization') ?? '') ?? [];
  if (!thing) return refuse(403, 'AccessDenied', 'The request is not signed');
  // The Things of hosted.json come first and never touch the database.
  const own = versionOf(things, thing);
  const place = own ? undefined : await placeOf(env.THINGS, env.HOSTNAME, thing).catch(() => 'unknown' as const);
  if (place === 'unknown') return unanswered();
  const version = own ?? (place?.state === 'ended' ? undefined : place?.version);
  const inactive = () => refuse(403, 'InvalidAccessKeyId', 'This key is not in use');
  if (!version) return inactive();

  // Each header that is used below must be part of the signature.
  const date = request.headers.get('x-amz-date') ?? '';
  const list = names.split(';');
  const needed = ['host', 'x-amz-content-sha256', 'x-amz-date', ...(request.headers.has('if-none-match') ? ['if-none-match'] : [])];
  const isListed = list.every((name, at) => at === 0 || list[at - 1] < name) && needed.every((name) => list.includes(name));
  const payload = request.headers.get('x-amz-content-sha256') ?? '';
  const path = url.pathname;
  const signed: Signed = { path, payload, date, region, headers: list.map((name) => [name, name === 'host' ? url.host : request.headers.get(name) ?? '']) };
  const isSigned = async () => isListed && await isSignedWith(signed, await secretOf(env.MASTER_SECRET, thing, version), signature);
  // The list in the database is not public. So a request without the key gets the same answer as one for a Thing that is in no list.
  if (place && !await isSigned()) return inactive();

  if (region !== env.REGION) return refuse(400, 'AuthorizationHeaderMalformed', 'The region is wrong');
  if (date.slice(0, 8) !== day || !(Math.abs(timeOf(date) - clock()) <= WINDOW_MS)) return refuse(403, 'RequestTimeTooSkewed', 'The time of the request is too far away');
  if (!isListed) return refuse(403, 'SignatureDoesNotMatch', 'A header is not signed');
  if (!place && !await isSigned()) return refuse(403, 'SignatureDoesNotMatch', 'The signature is wrong');

  // Somebody looks at this Thing. Its board waits and goes on by itself later.
  if (place?.state === 'hold') return unavailable();

  // Only now, so that nobody can use up the limit of another Thing.
  if (!(await env.LIMITER.limit({ key: thing })).success) return refuse(429, 'SlowDown', 'Too many files at once');

  // Where it goes. The path must be the one spelling of a name this board may write, so what is signed, checked and written is
  // the same text.
  const folder = `/${env.BUCKET}/${env.PREFIX}/`;
  const name = path.startsWith(folder) ? path.slice(folder.length).replaceAll('%3D', '=') : '';
  const kind = kindOf(thing, name);
  if (!kind || path !== `${folder}${encoded(name)}`) return refuse(403, 'AccessDenied', 'This Thing may not write this name');
  if (request.headers.get('if-none-match') !== (kind.once ? '*' : null)) {
    return refuse(400, 'InvalidRequest', kind.once ? 'This file needs If-None-Match with a star' : 'This file is written without If-None-Match');
  }

  // What it holds.
  const wrong = async (fault: Fault) => {
    await drop(request);
    const { status, code } = answerOf(fault, kind);
    return refuse(status, code, FAULTS[fault]);
  };
  if (isAhead(name, clock())) return wrong('DateInFuture');
  // Before the body is looked at. A board that does not know the code waits as for any other 429, and the file stays on its card.
  if (env.MOVING_WAIT !== undefined && env.MOVING_WAIT !== 'on') throw new Error('MOVING_WAIT is wrong');
  const start = startOf(name);
  // The yes of a Thing stands where its key does. In the database the wait goes on after the yes has ended.
  const since = place ? place.waits : env.MOVING_WAIT ? movingSince(moving, thing) : undefined;
  // A Collection and a guide have no time in their name and never wait. A board writes them from the files that are in the store already, so they name
  // no new time and no new place. And it sends its guides first, so each round with a 429 for the Collection alone would begin again after 30 seconds.
  const until = since === undefined || start === undefined ? undefined : waitsUntil(start, since, clock());
  if (until !== undefined) {
    await drop(request);
    // Without this the board could lose its place while it waits, so it hears a fault and tries again soon.
    if (place && env.THINGS && !await markTried(env.THINGS, place, thing, clock()).then(() => true, () => false)) return unanswered();
    return refuse(429, 'ObjectTooEarly', 'This file may come later', `<NotBefore>${new Date(until).toISOString().replace('.000Z', 'Z')}</NotBefore>`);
  }
  if (!/^[0-9a-f]{64}$/.test(payload)) return refuse(400, 'InvalidRequest', 'The SHA-256 of the body is missing');
  const length = request.headers.get('content-length') ?? '';
  if (!/^\d{1,15}$/.test(length)) return refuse(411, 'MissingContentLength', 'The length is missing');
  if (Number(length) > kind.bytes) return wrong('EntityTooLarge');
  if (Number(length) === 0) return refuse(400, 'InvalidRequest', 'The file is empty');
  const body = await read(request, Number(length));
  if (!body) return refuse(408, 'RequestTimeout', 'The body did not arrive whole');
  if (await sha256(body) !== payload) return refuse(400, 'XAmzContentSHA256Mismatch', 'The body is not the one that was signed');
  // A Collection tells of files that went in, so it may say moving also after the yes has ended. Else a board would stop on it until a fixed file went in.
  const from = start === undefined ? place?.waits : place?.moves;
  // The File Item of a data file that is in belongs to it, also when the yes ended between the two. A board stops at an Item that is refused.
  const isPair = place !== undefined && place.moved !== null && pairOf(name) === place.moved;
  let isTrip = false;
  const mayMove = (time?: number) => {
    isTrip = true;
    return place ? isPair || (time !== undefined && from !== undefined && time >= from) : mayMoveBy(moving, thing)(time);
  };
  const fault = kind.faultOf?.(body, { thing, platform: env.UPSTREAM, bucket: env.BUCKET, prefix: env.PREFIX, now: clock(), start, mayMove });
  if (fault) return wrong(fault);

  // A Thing of the database has an allowance. Above it the board waits, and the file stays on its card.
  const isTripData = isTrip && place !== undefined && name.endsWith('.parquet');
  const tooMuch = () => refuse(429, 'SlowDown', 'This Thing has sent all that it may for now');
  if (isTripData && !mayMark(place, pairOf(name), clock())) return tooMuch();
  if (place && env.THINGS) {
    const isIn = await mayStore(env.THINGS, place, thing, { bytes: body.length, isNew: kind.once, pair: pairOf(name) }, env, clock(), random).catch(() => 'unknown' as const);
    if (isIn === 'unknown') return unanswered();
    if (!isIn) return tooMuch();
  }

  // A Content-MD5 of the board ends here. The SHA-256 says the same, and a wrong MD5 of one file must not trouble the session of all.
  const answer = await put({ path, kind, body, payload }, env, fetcher, clock, memory);
  // The board sends the file again after a fault, and then the store has it already.
  const isThere = (answer.status >= 200 && answer.status < 300) || (answer.status === 412 && kind.once);
  if (isThere && isTripData && env.THINGS && !await markMoved(env.THINGS, place, thing, pairOf(name), clock()).then(() => true, () => false)) return unanswered();
  // Text of source.coop, so only the form of an ETag passes.
  const etag = /^"[0-9a-f]{32}(-[0-9]{1,5})?"$/.test(answer.etag ?? '') ? { etag: answer.etag as string } : undefined;
  if (answer.status >= 200 && answer.status < 300) return new Response(null, { status: 200, headers: { 'cache-control': 'no-store', ...etag } });
  if (answer.status === 412 && kind.once) {
    const exists = refuse(412, 'PreconditionFailed', 'The file is there already');
    if (etag) exists.headers.set('etag', etag.etag);
    return exists;
  }
  if (answer.status === 429) return refuse(429, 'SlowDown', 'Too many files at once');
  console.error(`source.coop answered ${answer.status}`);
  return unavailable();
};

export const handle = async (request: Request, env: Env, outside = OUTSIDE) => {
  // No board sends this, so an upload never meets any of it.
  if (request.method === 'POST' && request.url === `https://${env.HOSTNAME}${REPORT_PATH}`) return handleReport(request, env, outside);
  try {
    return await take(request, env, outside);
  } catch {
    // The error text can hold a key or an answer of source.coop, so it goes nowhere.
    console.error('gateway failed');
    return unavailable();
  }
};

export default { fetch: (request: Request, env: Env) => handle(request, env) };
// For the Worker in desk/ alone, by its binding. It has no public address.
export const Desk = { fetch: (request: Request, env: Env) => handleDesk(request, env) };
