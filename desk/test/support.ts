// The two Workers together in Node.js, the desk and the inner side of the gateway with the real tables. All outside of them is a stand in.
import { createHash } from 'node:crypto';
import { after } from 'node:test';
import { handleDesk } from '../../gateway/src/desk.ts';
import type { Env as GatewayEnv } from '../../gateway/src/index.ts';
import { startDatabase } from '../../gateway/test/database.ts';
import { HOST as GATEWAY, startSource } from '../../gateway/test/support.ts';
import { handle, proofOf, type Env } from '../src/index.ts';
import { NOTICE, TRIPS_NOTICE } from '../src/notice.ts';

export const HOST = 'place.example.org';
export const TURNSTILE = 'canary-turnstile-secret';
export const THING = '11111111-2222-4333-8444-555555555555';
export const RECEIPT = 'canary-receipt-of-the-tests-0123456789-abcd';
export const hashOf = (text: string) => createHash('sha256').update(text).digest('hex');
// A listing with nothing in it, as source.coop answers it.
export const EMPTY = '<ListBucketResult><IsTruncated>false</IsTruncated><KeyCount>0</KeyCount></ListBucketResult>';
export const KEY = /[A-Za-z0-9_-]{43}/;

export const start = async (more: Partial<Env> = {}, isOpen = 1) => {
  const source = await startSource();
  after(() => source.close());
  const { sqlite, database } = startDatabase(GATEWAY);
  sqlite.prepare('UPDATE gateway SET is_open = ?').run(isOpen);
  const gatewayEnv: GatewayEnv = { ...source.env, THINGS: database };
  const limit = { keys: [] as string[], success: true };
  const state = {
    // What the world says. A person by the token, which is the action of its widget, and the lists by the address.
    person: { success: true, hostname: HOST } as Record<string, unknown>,
    index: () => new Response(JSON.stringify({ things: [{ id: '8d5b4f8e-0f6b-4b3e-9c55-2b8d0e7c1a10' }] })),
    hosted: () => new Response('{\n  "8d5b4f8e-0f6b-4b3e-9c55-2b8d0e7c1a10": 1\n}\n'),
    entry: () => new Response('404: Not Found', { status: 404 }),
    store: (_: URL) => new Response(EMPTY),
    // For a desk with other addresses than the ones below.
    world: (_: string): Response | undefined => undefined,
  };
  // Every address the desk asked for, and every request to the gateway.
  const asked: { url: string; body: string }[] = [];
  const inner: string[] = [];
  const fetcher = (async (url: string, options: RequestInit = {}) => {
    asked.push({ url: String(url), body: String(options.body ?? '') });
    if (String(url).startsWith('https://challenges.cloudflare.com/')) return Response.json({ action: JSON.parse(String(options.body)).response, ...state.person });
    const given = state.world(String(url));
    if (given) return given;
    if (String(url) === env.LISTS[0]) return state.index();
    if (String(url) === env.LISTS[1]) return state.hosted();
    if (String(url).startsWith(env.ENTRIES)) return state.entry();
    if (String(url).startsWith('https://store.example/')) return state.store(new URL(url));
    throw new Error(`nobody is at ${url}`);
  }) as typeof fetch;
  const env: Env = {
    HOSTNAME: HOST, GATEWAY, LISTS: ['https://registry.example/index.json', 'https://main.example/gateway/hosted.json'], ENTRIES: 'https://main.example/things/', STORES: ['https://store.example/account/product/dev', 'https://store.example/account/product/things'], TURNSTILE_SECRET: TURNSTILE,
    DESK: { fetch: async (request) => { inner.push(`${new URL(request.url).pathname} ${await request.clone().text()}`); return handleDesk(request, gatewayEnv, source.outside); } },
    LIMITER: { limit: async ({ key }) => { limit.keys.push(key); return { success: limit.success }; } }, ...more,
  };
  const send = async (path: string, body?: unknown, { method = body === undefined ? 'GET' : 'POST', headers = {} }: { method?: string; headers?: Record<string, string> } = {}) => {
    const request = new Request(`https://${HOST}${path}`, { method, headers: { 'cf-connecting-ip': '192.0.2.7', ...headers }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
    const answer = await handle(request, env, fetcher);
    return { status: answer.status, headers: Object.fromEntries(answer.headers), body: await answer.json() as Record<string, any> };
  };
  // What the app puts into the link for one Thing.
  const linkOf = async (thing = THING, receipt = RECEIPT) => ({ proof: await proofOf(thing, receipt), end: thing.slice(-4) });
  const pass = async (change: object = {}, headers: Record<string, string> = { origin: `https://${HOST}` }) => send('/v1/pass', { ...await linkOf(), notice: NOTICE, token: 'desk', ...change }, { headers });
  const trips = async (change: object = {}, headers: Record<string, string> = { origin: `https://${HOST}` }) => send('/v1/moving-pass', { ...await linkOf(), notice: TRIPS_NOTICE, token: 'desk-trips', ...change }, { headers });
  const moving = (change: object = {}) => send('/v1/moving', { thing: THING, receipt: RECEIPT, ...change });
  const key = (change: object = {}) => send('/v1/key', { thing: THING, receipt: RECEIPT, ...change });
  return { source, sqlite, env, gatewayEnv, limit, state, asked, inner, send, linkOf, pass, key, trips, moving };
};
