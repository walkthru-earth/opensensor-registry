// The Worker where a Thing without a store gets its place, docs/desk.md. The files of the page are served first, and only a path that is not
// one of them comes here.
//   GET  /v1/state                                       is the desk open, and is its page for trips, for the pages and the app
//   POST /v1/pass         { proof, end, notice, token }  from the page, a person said yes. proof is the SHA-256 of the UUID and the receipt
//   POST /v1/moving-pass  { proof, end, notice, token }  the same from the page for the trips of a sensor that moves
//   POST /v1/key          { thing, receipt }             from the app, with both themselves. The key comes once,
//                                                        with for, which is fixed or trips
//   POST /v1/moving       { thing, receipt }             from the app, the same way. From when on trips may go in, and never a key
// It has no key, no master secret and no database. It asks the gateway for each, by a binding that has no public address. It keeps nothing and logs
// only fixed words. The key passes through one answer of /v1/key and is in nothing else.
import { bodyOf, clientOf, isPerson, reply } from '../../intake/src/common.ts';
import { UUID } from '../../gateway/src/keys.ts';
import { isKnown } from './known.ts';
import { NOTICE, TRIPS_NOTICE } from './notice.ts';

type Service = { fetch(request: Request): Promise<Response> };
export type Env = {
  HOSTNAME: string; GATEWAY: string; LISTS: string[]; ENTRIES: string; STORES: string[]; TURNSTILE_SECRET: string;
  DESK: Service; LIMITER: { limit(options: { key: string }): Promise<{ success: boolean }> };
};
const HASH = /^[0-9a-f]{64}$/;
// 32 random bytes as base64url.
const RECEIPT = /^[A-Za-z0-9_-]{43}$/;
const END = /^[0-9a-f]{4}$/;
const MAX_TOKEN = 2048;

// What the app puts into its link. Without the receipt nobody can make it or find the UUID in it.
export const proofOf = (thing: string, receipt: string) => hashOf(`${thing}.${receipt}`);
// What is kept of a yes. It also has the four characters that the page showed, so a yes for another Thing than the one on the screen never fits.
const yesOf = (proof: string, end: string) => hashOf(`${proof}.${end}`);
const hashOf = async (text: string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))), (byte) => byte.toString(16).padStart(2, '0')).join('');

// GATEWAY is the name of the gateway that this desk belongs to. The one of the other side answers 503.
const askGateway = async (env: Env, path: string, body: object = {}) => {
  const answer = await env.DESK.fetch(new Request(`https://desk.internal${path}`, { method: 'POST', body: JSON.stringify({ gateway: env.GATEWAY, ...body }), signal: AbortSignal.timeout(15_000) }));
  if (answer.status !== 200) throw new Error('the gateway gave no answer');
  return await answer.json() as { state?: string; moving?: string; pass?: boolean; secret?: string; for?: string; moves?: number };
};
const fieldsOf = (body: unknown, names: string[]) => {
  if (typeof body !== 'object' || body === null || Object.keys(body).sort().join() !== names.sort().join()) return undefined;
  return body as Record<string, unknown>;
};
const isUuid = (value: unknown): value is string => typeof value === 'string' && UUID.test(value);

// Nobody here knows for which Thing it is, so the answer cannot say anything about one.
const pass = async (request: Request, env: Env, fetcher: typeof fetch, { to, number, action } = { to: '/pass', number: NOTICE, action: 'desk' }) => {
  if (request.headers.get('origin') !== `https://${env.HOSTNAME}`) return reply(403, { error: 'origin' });
  const { proof, end, notice, token } = fieldsOf(await bodyOf(request), ['proof', 'end', 'notice', 'token']) ?? {};
  if (typeof proof !== 'string' || !HASH.test(proof) || typeof end !== 'string' || !END.test(end) || notice !== number) return reply(400, { error: 'input' });
  if (typeof token !== 'string' || token === '' || token.length > MAX_TOKEN || !await isPerson(token, env, fetcher, action)) return reply(403, { error: 'challenge' });
  const { state } = await askGateway(env, to, { yes: await yesOf(proof, end), notice });
  return state === 'open' ? reply(200, {}) : reply(503, { error: state === 'full' ? 'full' : 'closed' });
};

// What the app sends, with the yes that it stands for.
const askOf = async (request: Request) => {
  const { thing, receipt } = fieldsOf(await bodyOf(request), ['thing', 'receipt']) ?? {};
  if (!isUuid(thing) || typeof receipt !== 'string' || !RECEIPT.test(receipt)) return undefined;
  return { thing, yes: await yesOf(await proofOf(thing, receipt), thing.slice(-4)) };
};
const refused = () => reply(403, { error: 'refused' });

// One refusal for all reasons. So it does not say if the Thing has a place, if somebody else was first, or if the receipt is a wrong one.
const key = async (request: Request, env: Env, fetcher: typeof fetch) => {
  const asked = await askOf(request);
  if (!asked) return reply(400, { error: 'input' });
  const { thing, yes } = asked;
  // First, so that nobody without a pass makes this Worker read a store.
  if (!(await askGateway(env, '/look', { yes })).pass) return refused();
  const known = await isKnown(thing, env, fetcher);
  const { secret, for: place } = await askGateway(env, '/key', { thing, yes, known });
  if (!secret) return refused();
  // A gateway from before does not say it. Then the field is not there, and the app asks by /v1/moving.
  return reply(200, { secret, ...(place === 'fixed' || place === 'trips' ? { for: place } : {}) });
};

// Only the phone that got the place hears more than the refusal. The gateway knows its own places, so no list and no store is asked here.
const moving = async (request: Request, env: Env) => {
  const asked = await askOf(request);
  if (!asked) return reply(400, { error: 'input' });
  const { moves } = await askGateway(env, '/moving', asked);
  return moves ? reply(200, { from: new Date(moves * 1000).toISOString().replace('.000Z', 'Z') }) : refused();
};

const WAYS: Record<string, (request: Request, env: Env, fetcher: typeof fetch) => Promise<Response>> = {
  // A gateway from before has no page for trips.
  'GET /v1/state': async (_, env) => { const { state, moving: trips = 'closed' } = await askGateway(env, '/state'); return reply(200, { state, moving: trips }); },
  'POST /v1/pass': (request, env, fetcher) => pass(request, env, fetcher),
  'POST /v1/moving-pass': (request, env, fetcher) => pass(request, env, fetcher, { to: '/moving-pass', number: TRIPS_NOTICE, action: 'desk-trips' }),
  'POST /v1/key': key,
  'POST /v1/moving': moving,
};

export const handle = async (request: Request, env: Env, fetcher: typeof fetch = fetch) => {
  const { pathname, search } = new URL(request.url);
  const way = search === '' ? `${request.method} ${pathname}` : '';
  if (!Object.hasOwn(WAYS, way)) return reply(404, { error: 'not found' });
  try {
    // Cloudflare sets the address, a client cannot. It goes to the limit and nowhere else.
    if (!(await env.LIMITER.limit({ key: clientOf(request.headers.get('cf-connecting-ip')) })).success) return reply(429, { error: 'slow' });
    return await WAYS[way](request, env, fetcher);
  } catch {
    // The error can hold a receipt or a key, so it goes nowhere.
    console.error('the desk failed');
    return reply(503, { error: 'again' });
  }
};

export default { fetch: (request: Request, env: Env) => handle(request, env) };
