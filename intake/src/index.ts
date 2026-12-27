// One contract for the web form and the app, docs/intake.md.
//   POST   /v1/registrations          register, or send it again with the same receipt
//   GET    /v1/registrations/<thing>  the state, with the receipt as bearer
//   DELETE /v1/registrations/<thing>  ask for removal, with the receipt as bearer
// For the daily GitHub job only, with the token GitHub signs for the run:
//   GET    /v1/job?after=<thing>      the next rows, never with a contact
//   POST   /v1/job                    { thing, version, state, pull, listed_pull, listed_collection, silent, invalid_day }, what became of one row
// It never fetches the submitted URL, holds no GitHub credential and logs only fixed words.
// The order for registrations is the rate limit, for POST the origin, shape and size, then the proof of a person or the
// receipt, then the database. /v1/job has no rate limit step. It checks the token of the job first.
import { check, COLLECTION, LIMITS, RECEIPT, UUID } from './check.ts';
import { MAX_WAITING, WITH_CONTACT } from './config.ts';
import { isDailyJob, type Keys } from './oidc.ts';

type Statement = { bind(...values: unknown[]): Statement; run(): Promise<{ meta: { changes: number } }>; all(): Promise<{ results: unknown[] }> };
export type Env = {
  DB: { prepare(sql: string): Statement };
  LIMITER: { limit(options: { key: string }): Promise<{ success: boolean }> };
  TURNSTILE_SECRET: string; HOSTNAME: string; REPOSITORY_ID: string; WORKFLOW_REF: string; ENVIRONMENT: string; READ_ENVIRONMENT: string;
};
type Row = { receipt: string; state: string; pull: number | null; invalid_day: number };
const MAX_BODY = 8192;
const PAGE = 200;
const MAX_PULL = 1_000_000_000;
// The same limit as in scripts/lib/intake.mjs.
const MAX_DAY = 1_000_000;
const NEW_VERSION = 'lower(hex(randomblob(8)))';
// The state a row must have before the daily job may give it the new one. The job follows what is on main, so a row whose
// report was lost, or whose refused pull request was merged after all, can still become listed. waiting to waiting says
// that a check ran, and silent for how many days in a row the store gave no answer. invalid_day is the day of a failed check
// that waits for a second one. A listed row can be reported again, to add what it listed.
const LIST = "'waiting', 'refused', 'review', 'listed', 'outdated', 'removing', 'replaced'";
const FROM: Record<string, string> = {
  waiting: "'waiting'", review: "'waiting', 'refused'", refused: "'waiting', 'review'", listed: LIST, outdated: LIST,
  replaced: "'review', 'listed', 'outdated', 'removing'", removing: "'removing'",
  removed: "'removing', 'listed', 'outdated', 'refused', 'replaced'",
};

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
});
const sha256 = async (text: string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))),
  (b) => b.toString(16).padStart(2, '0')).join('');

// Takes the same time for each wrong hash, so the time of an answer says nothing about the stored one.
const same = (a: string, b: string) => {
  let differ = a.length ^ b.length;
  for (let i = 0; i < a.length; i += 1) differ |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return differ === 0;
};

// Counted while it arrives, since Content-Length can be missing or wrong. One that is too large saves the read.
const readJson = async (request: Request): Promise<unknown> => {
  if (Number(request.headers.get('content-length')) > MAX_BODY) return undefined;
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of request.body ?? []) {
    size += chunk.length;
    if (size > MAX_BODY) return undefined;
    chunks.push(chunk);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) { all.set(chunk, at); at += chunk.length; }
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(all)); } catch { return undefined; }
};

// Whom the rate limit counts. One IPv4 address counts as one client, and so does one IPv6 /64. The URL parser checks the
// address and gives each IPv6 address one short form. All requests with no usable address count as one client together.
const clientOf = (address: string | null) => {
  // The longest address has 45 characters. The cap keeps the work small.
  if (!address || address.length > 45 || !/^[\da-f:.]*[:.][\da-f:.]*$/i.test(address)) return 'none';
  const url = `http://[${address.includes(':') ? address : `::ffff:${address}`}]/`;
  if (!URL.canParse(url)) return 'none';
  const [head, tail] = new URL(url).hostname.slice(1, -1).split('::').map((part) => part.split(':').filter(Boolean));
  const groups = [...head, ...Array(8 - head.length - (tail?.length ?? 0)).fill('0'), ...(tail ?? [])];
  if (groups.slice(0, 6).join() !== '0,0,0,0,0,ffff') return `${groups.slice(0, 4).join(':')}::/64`;
  return groups.slice(6).flatMap((group) => [parseInt(group, 16) >> 8, parseInt(group, 16) & 255]).join('.');
};

const isPerson = async (token: string, env: Env, fetcher: typeof fetch) => {
  const answer = await fetcher('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(10_000),
    body: JSON.stringify({ secret: env.TURNSTILE_SECRET, response: token }),
  });
  const result = await answer.json() as { success?: boolean; hostname?: string; action?: string };
  return result.success === true && result.hostname === env.HOSTNAME && result.action === 'register';
};

const stateOf = (env: Env, thing: string, { state, pull, invalid_day: failed }: Omit<Row, 'receipt'>) => ({
  thing, state, pull_url: pull ? `https://github.com/${env.WORKFLOW_REF.split('/.github/')[0]}/pull/${pull}` : null,
  // Only while the row waits after a failed check.
  ...(state === 'waiting' && failed > 0 ? { second_look: true } : {}),
});
// Never the contact, since no answer needs it.
const find = async (env: Env, thing: string) =>
  (await env.DB.prepare('SELECT receipt, state, pull, invalid_day FROM registration WHERE thing = ?').bind(thing).all()).results[0] as Row | undefined;

const register = async (request: Request, env: Env, fetcher: typeof fetch, now: number) => {
  if (request.headers.get('origin') !== `https://${env.HOSTNAME}`) return reply(403, { error: 'origin' });
  const checked = check(await readJson(request));
  if (!checked.ok) return reply(400, { error: 'input', fields: checked.fields });
  // Before the first look at the database, so no answer about a stored row goes to a script.
  if (!await isPerson(checked.token, env, fetcher)) return reply(403, { error: 'challenge' });
  const { thing, collection, contact, notes, consent, receipt, receiptHash } = checked.entry;
  const hash = receiptHash ?? await sha256(receipt ?? '');
  const old = await find(env, thing);
  if (old && !same(old.receipt, hash)) return reply(409, { error: 'registered' });
  // What was sent is never compared with what is stored. A repeat replaces the row or is refused, whatever it holds. So
  // the holder of a receipt that is not the person who typed the contact cannot learn the contact by guessing.
  if (old && !['waiting', 'refused'].includes(old.state)) return reply(409, { error: 'in_review' });
  // One statement, so two requests at once cannot pass the limit or take the row of another receipt.
  const { meta } = await env.DB.prepare(`INSERT INTO registration (thing, collection, contact, notes, consent, receipt, state, version, created, sent, changed)
    SELECT ?1, ?2, ?3, ?4, ?5, ?6, 'waiting', ${NEW_VERSION}, ?7, ?7, ?7
      WHERE (SELECT COUNT(*) FROM registration WHERE thing <> ?1 AND (state = 'waiting' OR (state = 'removing' AND listed_pull IS NULL))) < ${MAX_WAITING}
    ON CONFLICT (thing) DO UPDATE SET collection = excluded.collection, contact = excluded.contact, notes = excluded.notes,
      consent = excluded.consent, state = 'waiting', pull = NULL, silent = 0, invalid_day = 0, version = excluded.version, sent = excluded.sent, changed = excluded.changed
      WHERE receipt = excluded.receipt AND state IN ('waiting', 'refused')`)
    .bind(thing, collection, contact, notes, consent, hash, now).run();
  return meta.changes === 1 ? reply(202, stateOf(env, thing, { state: 'waiting', pull: null, invalid_day: 0 })) : reply(503, { error: 'full' });
};

// An unknown Thing and a wrong receipt give the same answer. A text that is no receipt costs no hash and no read, and a
// wrong receipt costs one read by the primary key.
const own = async (request: Request, env: Env, thing: string, now: number) => {
  const receipt = /^Bearer (\S{1,100})$/.exec(request.headers.get('authorization') ?? '')?.[1] ?? '';
  if (!RECEIPT.test(receipt)) return reply(404, { error: 'not found' });
  const hash = await sha256(receipt);
  const mine = async () => {
    const row = await find(env, thing);
    return row && same(row.receipt, hash) ? row : undefined;
  };
  let row = await mine();
  if (row && request.method === 'DELETE' && row.state !== 'removing') {
    // Never removed at once. The Worker cannot see main, and a pull request may be merged that no report told it about.
    // The contact goes now, and the daily job ends the row when the entry is not on main.
    // The receipt stands here too, since the row can change between the read and this.
    await env.DB.prepare(`UPDATE registration SET state = 'removing', contact = NULL, pull = NULL, version = ${NEW_VERSION}, changed = ?
      WHERE thing = ? AND receipt = ? AND state <> 'removing'`).bind(now, thing, hash).run();
    row = await mine();
  }
  if (!row) return reply(404, { error: 'not found' });
  return reply(request.method === 'DELETE' ? 202 : 200, stateOf(env, thing, row));
};

const job = async (request: Request, env: Env, now: number) => {
  if (request.method === 'GET') {
    const after = new URL(request.url).searchParams.get('after') ?? '';
    if (after !== '' && !UUID.test(after)) return reply(400, { error: 'input' });
    // The columns are named, so the contact and the receipt can never be part of the answer.
    const { results } = await env.DB.prepare(`SELECT thing, collection, notes, state, pull, listed_pull, listed_collection, silent, invalid_day, version, created, sent, changed FROM registration
      WHERE thing > ? ORDER BY thing LIMIT ${PAGE}`).bind(after).all();
    return reply(200, { registrations: results });
  }
  const { thing, version, state, pull = null, listed_pull: listed = null, listed_collection: address = null, silent = 0, invalid_day: failed = 0 } = (await readJson(request) ?? {}) as Record<string, unknown>;
  const isPull = (value: unknown) => value === null || (Number.isSafeInteger(value) && (value as number) > 0 && (value as number) <= MAX_PULL);
  if (typeof thing !== 'string' || !UUID.test(thing) || typeof version !== 'string' || typeof state !== 'string' || !Object.hasOwn(FROM, state)
    || !isPull(pull) || !isPull(listed)
    || !(address === null || (typeof address === 'string' && address.length <= LIMITS.collection && COLLECTION.test(address)))
    || !(Number.isSafeInteger(silent) && (silent as number) >= 0 && (silent as number) <= 1000)
    || !(Number.isSafeInteger(failed) && (failed as number) >= 0 && (failed as number) <= MAX_DAY)) return reply(400, { error: 'input' });
  const where = `WHERE thing = ? AND version = ? AND state IN (${FROM[state]})`;
  const { meta } = await (state === 'removed'
    ? env.DB.prepare(`DELETE FROM registration ${where}`).bind(thing, version)
    : env.DB.prepare(`UPDATE registration SET state = ?, pull = COALESCE(?, pull), listed_pull = COALESCE(?, listed_pull), listed_collection = COALESCE(?, listed_collection), silent = ?, invalid_day = ?${WITH_CONTACT.includes(state) ? '' : ', contact = NULL'}, version = ${NEW_VERSION}, changed = ? ${where}`)
      .bind(state, pull, listed, address, silent, failed, now, thing, version)).run();
  // false when the owner changed or removed the row after the job read it.
  return reply(200, { applied: meta.changes === 1 });
};

// The public keys of GitHub, kept for a short time by each running copy of the Worker.
const KEYS: Keys = { list: [], at: 0, tried: 0 };

export const handle = async (request: Request, env: Env, fetcher: typeof fetch = fetch, now = Math.floor(Date.now() / 1000), keys: Keys = KEYS) => {
  const { pathname } = new URL(request.url);
  const thing = /^\/v1\/registrations\/([^/]+)$/.exec(pathname)?.[1]?.toLowerCase();
  try {
    // Not for /v1/job, since the daily job sends many reports in a row. Cloudflare sets the address, a client cannot. It goes
    // to the limit and nowhere else. Without the binding this throws and the answer is 503, so the form never runs without a limit.
    if (pathname.startsWith('/v1/registrations')
      && !(await env.LIMITER.limit({ key: clientOf(request.headers.get('cf-connecting-ip')) })).success) return reply(429, { error: 'slow' });
    if (pathname === '/v1/registrations' && request.method === 'POST') return await register(request, env, fetcher, now);
    if (thing && UUID.test(thing) && ['GET', 'DELETE'].includes(request.method)) return await own(request, env, thing, now);
    if (pathname !== '/v1/job' || !['GET', 'POST'].includes(request.method)) return reply(404, { error: 'not found' });
    // The job that only reads has an environment of its own, so that its token does not fit the policy of the App.
    const environments = request.method === 'GET' ? [env.READ_ENVIRONMENT, env.ENVIRONMENT] : [env.ENVIRONMENT];
    // A setting that is missing trusts nobody.
    if (![env.HOSTNAME, env.REPOSITORY_ID, env.WORKFLOW_REF, ...environments].every(Boolean)) return reply(401, { error: 'not allowed' });
    const trust = { audience: `https://${env.HOSTNAME}`, repositoryId: env.REPOSITORY_ID, workflowRef: env.WORKFLOW_REF, environments };
    if (!await isDailyJob(request.headers.get('authorization'), trust, fetcher, now, keys)) return reply(401, { error: 'not allowed' });
    return await job(request, env, now);
  } catch {
    // The error text can hold a request body or a key, so it goes nowhere.
    console.error('intake failed');
    return reply(503, { error: 'try again later' });
  }
};

export default { fetch: (request: Request, env: Env) => handle(request, env) };
