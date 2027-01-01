// The inner side of the desk, docs/desk.md. Only the Worker in desk/ reaches it, by its binding to the export Desk, which has no public address.
// The key is made here, since the master secret is here and in no other Worker. It goes into one answer and nowhere else.
//   POST /state                       is the desk open
//   POST /pass  { yes, notice }       a person was on the page and said yes
//   POST /look  { yes }               is there such a pass
//   POST /key   { thing, yes, known } the key, once. known says that the Thing is public already
// yes is a SHA-256 that desk/ makes from the UUID and the receipt of the phone. So a pass alone does not say for which Thing it is.
import { UUID, checkOf, secretOf } from './keys.ts';
import { ask, type Database } from './list.ts';
import type { Env } from './index.ts';
import { OUTSIDE, type Outside } from './outside.ts';

// Seconds.
export const PASS = 3600;
const DAY = 86_400;
// A place that no board used for so long can be given again.
export const UNUSED = DAY;
// How many passes can wait at once.
export const PASSES = 500;

const STATE = 'SELECT host, is_open, places, (SELECT count(*) FROM things WHERE made >= ?1) AS today FROM gateway';
const TIDY = 'DELETE FROM passes WHERE at <= ?1';
// The passes that wait are counted here alone, since that reads a row for each of them.
const ADD_PASS = `INSERT INTO passes (yes, notice, at) SELECT ?1, ?2, ?3 FROM gateway WHERE is_open = 1 AND (SELECT count(*) FROM passes) < ?4
  ON CONFLICT (yes) DO UPDATE SET notice = excluded.notice, at = excluded.at RETURNING at`;
const LOOK = 'SELECT at FROM passes WHERE yes = ?1 AND at > ?2';
// Whether a key may go out now. The pass ends with the change, by a trigger. So the conditions and the change are one question, and two requests
// at the same moment cannot both get a key. Both questions below have the same values in the same order.
const MAY = `EXISTS (SELECT 1 FROM passes JOIN gateway WHERE passes.yes = ?2 AND passes.at > ?5 AND gateway.is_open = 1)
  AND ?6 = 0 AND (SELECT count(*) FROM things WHERE made >= ?7 AND id <> ?1) < (SELECT places FROM gateway)`;
const NOTICE = '(SELECT notice FROM passes WHERE yes = ?2)';
// A line is never replaced, so this changes one. Only when no board ever used the key, and either the same phone asks again or a day has passed. A yes for
// moving is the word of the phone before, so another one does not get it.
const GIVE_AGAIN = `UPDATE things SET version = ?3, yes = ?2, notice = ${NOTICE}, made = ?4,
  moves = CASE yes WHEN ?2 THEN moves END, moves_notice = CASE yes WHEN ?2 THEN moves_notice END
  WHERE id = ?1 AND ${MAY} AND yes IS NOT NULL AND bytes = 0 AND tried = 0 AND valid = 0 AND stopped IS NULL AND version < ?3 AND (yes = ?2 OR made <= ?8) RETURNING version`;
const GIVE = `INSERT INTO things (id, version, yes, notice, made)
  SELECT ?1, ?3, ?2, ${NOTICE}, ?4 WHERE ${MAY} AND ?8 IS NOT NULL AND NOT EXISTS (SELECT 1 FROM things WHERE id = ?1) RETURNING version`;

// The time as YYYYMMDDHHMMSS, as in hosted.json. No version there is ever later than the time of its deploy, by ready.mjs. So this one is above each
// version that a Thing had in that file before.
const versionAt = (ms: number) => Number(new Date(ms).toISOString().replace(/\D/g, '').slice(0, 14));

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

const answer = async (request: Request, env: Env, { clock, hosted }: Outside) => {
  // The same check as for a file. With a wrong master secret each key would be a wrong one.
  if (!env.SETTINGS_CHECK || await checkOf(env.MASTER_SECRET, env).catch(() => '') !== env.SETTINGS_CHECK) throw new Error('a setting is wrong');
  const { gateway, thing, yes, notice, known } = await request.json() as Record<string, unknown>;
  // A desk of the other side ends here.
  if (gateway !== env.HOSTNAME || request.method !== 'POST') throw new Error('this is not the gateway of that desk');
  const database = env.THINGS as Database;
  const now = Math.floor(clock() / 1000);
  const today = now - (now % DAY);

  const line = await ask(database, STATE, today);
  if (line?.host !== env.HOSTNAME) throw new Error('this is not the database of this gateway');
  const state = line.is_open !== 1 ? 'closed' : (line.today as number) >= (line.places as number) ? 'full' : 'open';
  const { pathname } = new URL(request.url);
  if (pathname === '/state') return reply(200, { state });

  if (typeof yes !== 'string' || !/^[0-9a-f]{64}$/.test(yes)) throw new Error('not a request of the desk');
  if (pathname === '/pass') {
    if (!Number.isSafeInteger(notice)) throw new Error('no notice');
    if (state !== 'open') return reply(200, { state });
    await ask(database, TIDY, now - PASS);
    return reply(200, { state: await ask(database, ADD_PASS, yes, notice, now, PASSES) ? 'open' : 'full' });
  }
  if (pathname === '/look') return reply(200, { pass: await ask(database, LOOK, yes, now - PASS) !== null });
  if (pathname !== '/key' || typeof known !== 'boolean' || typeof thing !== 'string' || !UUID.test(thing)) throw new Error('not a request of the desk');
  const version = versionAt(clock());
  const values = [thing, yes, version, now, now - PASS, known || Object.hasOwn(hosted, thing) ? 1 : 0, today, now - UNUSED];
  // The second one runs each time that the first one changed nothing, whatever the reason was.
  const given = await ask(database, GIVE_AGAIN, ...values) ?? await ask(database, GIVE, ...values);
  return reply(200, given === null ? {} : { secret: await secretOf(env.MASTER_SECRET, thing, version) });
};

export const handleDesk = async (request: Request, env: Env, outside = OUTSIDE) => {
  try {
    return await answer(request, env, outside);
  } catch {
    // The error can hold a key, so it goes nowhere.
    console.error('the desk got no answer');
    return reply(503, {});
  }
};
