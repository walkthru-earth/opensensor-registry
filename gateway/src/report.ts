// The report of the daily check, docs/hosting.md#the-daily-report. A run of the registry says which Things had good files, and a new one of them is
// full from then on. It has a path, a limit and a memory of its own, so no upload ever waits for it. The answer never says which Things are known, only whether all of them wait.
//   POST /v1/report  with the token of the run, and { at, things: [[uuid, "good" or "faults"]] }
import { runOf, type Keys, type Reporter } from './github.ts';
import { UUID } from './keys.ts';
import { ask, type Database } from './list.ts';

export const REPORT_PATH = '/v1/report';
export const MAX_THINGS = 200;
const MAX_BYTES = 16_384;
// A run that is started again can still have the checks of the day before, and nothing older.
const MAX_AGE = 24 * 60 * 60;

export type ReportEnv = Reporter & { HOSTNAME: string; THINGS?: Database; REPORTS?: { limit(options: { key: string }): Promise<{ success: boolean }> } };
export type Outside = { fetcher: typeof fetch; clock: () => number; github: Keys };

// The token is used up with this one change, before anything else is written. Two at the same moment cannot both pass.
const USE_TOKEN = 'UPDATE gateway SET report_token = ?2, report_at = ?3 WHERE host = ?1 AND report_token < ?2 AND report_at <= ?3 RETURNING is_paused';
const WHOSE = 'SELECT host FROM gateway WHERE one = ?1';
// Only a line that is there, has no state and was not checked later. A good day never goes back to new, and nothing here holds or ends one. More
// than one report on a day is one day with faults. A number of JavaScript can arrive as a real one, which would not divide into whole days.
const TAKE = `UPDATE things SET valid = CASE report.value ->> 1 WHEN 'good' THEN 1 ELSE things.valid END,
  faults = CASE report.value ->> 1 WHEN 'good' THEN 0 ELSE things.faults + (things.checked / 86400 < CAST(?2 AS INTEGER) / 86400 OR things.faults = 0) END, checked = ?2
  FROM json_each(?1) AS report WHERE things.id = report.value ->> 0 AND things.stopped IS NULL AND things.checked < ?2`;

const reply = (status: number, body: object = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });

const textOf = async (request: Request) => {
  if (Number(request.headers.get('content-length')) > MAX_BYTES) return undefined;
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let text = '';
  let bytes = 0;
  for await (const chunk of request.body ?? []) {
    bytes += chunk.length;
    if (bytes > MAX_BYTES) return undefined;
    text += decoder.decode(chunk, { stream: true });
  }
  return text + decoder.decode();
};
const reportOf = (text: string | undefined) => {
  let value: unknown;
  try { value = JSON.parse(text ?? ''); } catch { return undefined; }
  if (typeof value !== 'object' || value === null || Object.keys(value).sort().join() !== 'at,things') return undefined;
  const { at, things } = value as { at: unknown; things: unknown };
  if (!Number.isSafeInteger(at) || (at as number) <= 0 || !Array.isArray(things) || things.length > MAX_THINGS) return undefined;
  if (!things.every((line) => Array.isArray(line) && line.length === 2 && typeof line[0] === 'string' && UUID.test(line[0]) && ['good', 'faults'].includes(line[1]))) return undefined;
  return new Set(things.map(([id]) => id)).size === things.length ? { at: at as number, things: things as [string, string][] } : undefined;
};

const take = async (request: Request, env: ReportEnv, { fetcher, clock, github }: Outside) => {
  if (!env.THINGS || !env.REPORTS || !env.REPORT_REPOSITORY || !env.REPORT_OWNER || !env.REPORT_FROM) throw new Error('a setting is missing');
  // Cloudflare sets the address, a client cannot. It goes to this limit and nowhere else, so nobody can use up the one of the run.
  if (!(await env.REPORTS.limit({ key: request.headers.get('cf-connecting-ip') ?? 'none' })).success) return reply(429, { error: 'slow' });
  const [, token] = /^Bearer (\S+)$/.exec(request.headers.get('authorization') ?? '') ?? [];
  const run = token && await runOf(token, env.HOSTNAME, env, github, fetcher, clock());
  if (!run) return reply(401, { error: 'token' });
  const report = reportOf(await textOf(request).catch(() => undefined));
  if (!report) return reply(400, { error: 'input' });
  const { at, things } = report;
  const old = () => reply(409, { error: 'old' });
  if (at > run.issued || run.issued - at > MAX_AGE) return old();
  const line = await ask(env.THINGS, USE_TOKEN, env.HOSTNAME, run.issued, at);
  if (line === null) {
    if ((await ask(env.THINGS, WHOSE, 1))?.host !== env.HOSTNAME) throw new Error('this is not the database of this gateway');
    return old();
  }
  if (things.length > 0) await ask(env.THINGS, TAKE, JSON.stringify(things), at);
  // So that somebody is reminded of a pause each day. It names no Thing.
  return reply(200, line.is_paused === 1 ? { paused: true } : {});
};

export const handleReport = async (request: Request, env: ReportEnv, outside: Outside) => {
  try {
    return await take(request, env, outside);
  } catch {
    // The error can hold the token, so it goes nowhere.
    console.error('the report got no answer');
    return reply(503, { error: 'again' });
  }
};
