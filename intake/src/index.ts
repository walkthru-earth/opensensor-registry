// One contract for the web form and the app, docs/intake.md.
//   POST   /v1/registrations          register, or send the same one again
//   GET    /v1/registrations/<thing>  the state, with the receipt as bearer
//   DELETE /v1/registrations/<thing>  ask for removal, with the receipt as bearer
// For the daily GitHub job only, with the token GitHub signs for the run:
//   GET    /v1/job?after=<thing>      the next rows, never with a contact
//   POST   /v1/job                    { thing, version, state, pull }, what became of one row
// It never fetches the submitted URL, holds no GitHub credential and logs only fixed words.
import { check, CONSENT, UUID } from './check.ts';
import { KEEP, MAX_WAITING, WITH_CONTACT } from './config.ts';
import { isDailyJob } from './oidc.ts';

type Statement = { bind(...values: unknown[]): Statement; run(): Promise<{ meta: { changes: number } }>; all(): Promise<{ results: unknown[] }> };
export type Env = {
  DB: { prepare(sql: string): Statement };
  TURNSTILE_SECRET: string; HOSTNAME: string; REPOSITORY_ID: string; WORKFLOW_REF: string; ENVIRONMENT: string;
};
type Row = { collection: string; contact: string | null; notes: string | null; receipt: string; state: string; pull: number | null };
const MAX_BODY = 8192;
const PAGE = 200;
const NEW_VERSION = 'lower(hex(randomblob(8)))';
// The state a row must have before the daily job may give it the new one.
const FROM: Record<string, string> = {
  review: "'waiting'", refused: "'waiting', 'review'", listed: "'review', 'removing'", removing: "'removing'", removed: "'removing', 'listed'",
};

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
});
const sha256 = async (text: string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))),
  (b) => b.toString(16).padStart(2, '0')).join('');

// Counted while it arrives, since Content-Length can be missing or wrong.
const readJson = async (request: Request): Promise<unknown> => {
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

const isPerson = async (token: string, env: Env, fetcher: typeof fetch) => {
  const answer = await fetcher('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(10_000),
    body: JSON.stringify({ secret: env.TURNSTILE_SECRET, response: token }),
  });
  const result = await answer.json() as { success?: boolean; hostname?: string; action?: string };
  return result.success === true && result.hostname === env.HOSTNAME && result.action === 'register';
};

const stateOf = (env: Env, thing: string, { state, pull }: Pick<Row, 'state' | 'pull'>) => ({
  thing, state, pull_url: pull ? `https://github.com/${env.WORKFLOW_REF.split('/.github/')[0]}/pull/${pull}` : null,
});
const find = async (env: Env, thing: string) =>
  (await env.DB.prepare('SELECT * FROM registration WHERE thing = ?').bind(thing).all()).results[0] as Row | undefined;
// Runs with each registration and with each daily read, so it does not depend on visitors.
const dropOld = async (env: Env, now: number) => {
  for (const [state, seconds] of Object.entries(KEEP)) {
    if (seconds !== null) await env.DB.prepare('DELETE FROM registration WHERE state = ? AND changed < ?').bind(state, now - seconds).run();
  }
};

const register = async (request: Request, env: Env, fetcher: typeof fetch, now: number) => {
  if (request.headers.get('origin') !== `https://${env.HOSTNAME}`) return reply(403, { error: 'origin' });
  const checked = check(await readJson(request));
  if (!checked.ok) return reply(400, { error: 'input', fields: checked.fields });
  const { thing, collection, contact, notes, receipt, receiptHash } = checked.entry;
  const hash = receiptHash ?? await sha256(receipt ?? '');
  await dropOld(env, now);
  const old = await find(env, thing);
  // Behind the challenge, so a script cannot ask for many Things whether they were sent.
  if (old && old.receipt !== hash) return await isPerson(checked.token, env, fetcher) ? reply(409, { error: 'registered' }) : reply(403, { error: 'challenge' });
  // A repeat after a lost answer. The challenge token works once, so this must not need it again.
  if (old && old.state !== 'refused') {
    if (old.collection === collection && old.contact === contact && old.notes === notes) return reply(200, stateOf(env, thing, old));
    if (old.state !== 'waiting') return reply(409, { error: 'in_review' });
  }
  if (!await isPerson(checked.token, env, fetcher)) return reply(403, { error: 'challenge' });
  // One statement, so two requests at once cannot pass the limit or take the row of another receipt.
  const { meta } = await env.DB.prepare(`INSERT INTO registration (thing, collection, contact, notes, consent, receipt, state, version, changed)
    SELECT ?1, ?2, ?3, ?4, ?5, ?6, 'waiting', ${NEW_VERSION}, ?7
      WHERE (SELECT COUNT(*) FROM registration WHERE state = 'waiting' AND thing <> ?1) < ${MAX_WAITING}
    ON CONFLICT (thing) DO UPDATE SET collection = excluded.collection, contact = excluded.contact, notes = excluded.notes,
      consent = excluded.consent, state = 'waiting', pull = NULL, version = excluded.version, changed = excluded.changed
      WHERE receipt = excluded.receipt AND state IN ('waiting', 'refused')`)
    .bind(thing, collection, contact, notes, CONSENT, hash, now).run();
  return meta.changes === 1 ? reply(202, stateOf(env, thing, { state: 'waiting', pull: null })) : reply(503, { error: 'full' });
};

// An unknown Thing and a wrong receipt give the same answer.
const own = async (request: Request, env: Env, thing: string, now: number) => {
  const receipt = /^Bearer (\S{1,100})$/.exec(request.headers.get('authorization') ?? '')?.[1] ?? '';
  const hash = await sha256(receipt);
  const row = await find(env, thing);
  if (!row || row.receipt !== hash) return reply(404, { error: 'not found' });
  if (request.method === 'GET') return reply(200, stateOf(env, thing, row));
  if (row.state === 'removing') return reply(202, stateOf(env, thing, row));
  // Both say which states they may touch, since the daily job can change the row at the same moment.
  const { meta } = await env.DB.prepare("DELETE FROM registration WHERE thing = ? AND receipt = ? AND state IN ('waiting', 'refused')").bind(thing, hash).run();
  if (meta.changes === 1) return reply(200, stateOf(env, thing, { state: 'removed', pull: null }));
  await env.DB.prepare(`UPDATE registration SET state = 'removing', contact = NULL, pull = NULL, version = ${NEW_VERSION}, changed = ?
    WHERE thing = ? AND receipt = ? AND state IN ('review', 'listed')`).bind(now, thing, hash).run();
  return reply(202, stateOf(env, thing, { state: 'removing', pull: null }));
};

const job = async (request: Request, env: Env, now: number) => {
  if (request.method === 'GET') {
    await dropOld(env, now);
    const after = new URL(request.url).searchParams.get('after') ?? '';
    // The columns are named, so the contact and the receipt can never be part of the answer.
    const { results } = await env.DB.prepare(`SELECT thing, collection, notes, state, pull, version, changed FROM registration
      WHERE thing > ? ORDER BY thing LIMIT ${PAGE}`).bind(after).all();
    return reply(200, { registrations: results });
  }
  const { thing, version, state, pull = null } = (await readJson(request) ?? {}) as Record<string, unknown>;
  if (typeof thing !== 'string' || !UUID.test(thing) || typeof version !== 'string' || typeof state !== 'string' || !Object.hasOwn(FROM, state)
    || !(pull === null || (Number.isSafeInteger(pull) && (pull as number) > 0))) return reply(400, { error: 'input' });
  const where = `WHERE thing = ? AND version = ? AND state IN (${FROM[state]})`;
  const { meta } = await (state === 'removed'
    ? env.DB.prepare(`DELETE FROM registration ${where}`).bind(thing, version)
    : env.DB.prepare(`UPDATE registration SET state = ?, pull = COALESCE(?, pull)${WITH_CONTACT.includes(state) ? '' : ', contact = NULL'}, version = ${NEW_VERSION}, changed = ? ${where}`)
      .bind(state, pull, now, thing, version)).run();
  // false when the owner changed or removed the row after the job read it.
  return reply(200, { applied: meta.changes === 1 });
};

export const handle = async (request: Request, env: Env, fetcher: typeof fetch = fetch, now = Math.floor(Date.now() / 1000)) => {
  const { pathname } = new URL(request.url);
  const thing = /^\/v1\/registrations\/([^/]+)$/.exec(pathname)?.[1]?.toLowerCase();
  try {
    if (pathname === '/v1/registrations' && request.method === 'POST') return await register(request, env, fetcher, now);
    if (thing && UUID.test(thing) && ['GET', 'DELETE'].includes(request.method)) return await own(request, env, thing, now);
    if (pathname !== '/v1/job' || !['GET', 'POST'].includes(request.method)) return reply(404, { error: 'not found' });
    const trust = { audience: `https://${env.HOSTNAME}`, repositoryId: env.REPOSITORY_ID, workflowRef: env.WORKFLOW_REF, environment: env.ENVIRONMENT };
    if (!await isDailyJob(request.headers.get('authorization'), trust, fetcher, now)) return reply(401, { error: 'not allowed' });
    return await job(request, env, now);
  } catch {
    // The error text can hold a request body or a key, so it goes nowhere.
    console.error('intake failed');
    return reply(503, { error: 'try again later' });
  }
};

export default { fetch: (request: Request, env: Env) => handle(request, env) };
