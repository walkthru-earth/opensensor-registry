// The inner side of the desk, docs/desk.md. Only the Worker in desk/ reaches it, by its binding to the export Desk, which has no public address.
// The key is made here, since the master secret is here and in no other Worker. It goes into one answer and nowhere else.
//   POST /state                            is the desk open
//   POST /pass  { thing, receipt, notice } a person was on the page and said yes
//   POST /look  { thing, receipt }         is there such a pass
//   POST /key   { thing, receipt, known }  the key, once. known says that the Thing is public already
// receipt is the SHA-256 of the text that the phone keeps.
import { UUID, checkOf, secretOf } from './keys.ts';
import { ask, numberOf, type Database } from './list.ts';
import type { Env } from './index.ts';
import { OUTSIDE, type Outside } from './outside.ts';

// Seconds.
export const PASS = 3600;
const DAY = 86_400;
// A place that no board used for so long can be given again.
export const UNUSED = DAY;
// How many passes can wait at once.
export const PASSES = 500;

const STATE = `SELECT host, is_open, (SELECT count(*) FROM things WHERE made >= ?1) AS today, (SELECT count(*) FROM passes WHERE at > ?2) AS waiting FROM gateway`;
const TIDY = 'DELETE FROM passes WHERE at <= ?1';
const ADD_PASS = `INSERT INTO passes (id, receipt, notice, at) SELECT ?1, ?2, ?3, ?4 FROM gateway WHERE is_open = 1
  ON CONFLICT (id, receipt) DO UPDATE SET notice = excluded.notice, at = excluded.at RETURNING at`;
const LOOK = 'SELECT at FROM passes WHERE id = ?1 AND receipt = ?2 AND at > ?3';
// Whether a key may go out now. The pass ends with the change, by a trigger. So the conditions and the change are one question, and two requests
// at the same moment cannot both get a key. Both questions below have the same values in the same order.
const MAY = `EXISTS (SELECT 1 FROM passes JOIN gateway WHERE passes.id = ?1 AND passes.receipt = ?2 AND passes.at > ?5 AND gateway.is_open = 1)
  AND ?6 = 0 AND (SELECT count(*) FROM things WHERE made >= ?7 AND id <> ?1) < ?8`;
const NOTICE = '(SELECT notice FROM passes WHERE id = ?1 AND receipt = ?2)';
// A line is never replaced, so this changes one. Only when no board ever used the key, and either the same phone asks again or a day has passed.
const GIVE_AGAIN = `UPDATE things SET version = ?3, receipt = ?2, notice = ${NOTICE}, made = ?4
  WHERE id = ?1 AND ${MAY} AND receipt IS NOT NULL AND bytes = 0 AND valid = 0 AND stopped IS NULL AND version < ?3 AND (receipt = ?2 OR made <= ?9) RETURNING version`;
const GIVE = `INSERT INTO things (id, version, receipt, notice, made)
  SELECT ?1, ?3, ?2, ${NOTICE}, ?4 WHERE ${MAY} AND ?9 IS NOT NULL AND NOT EXISTS (SELECT 1 FROM things WHERE id = ?1) RETURNING version`;

// The time as YYYYMMDDHHMMSS, as in hosted.json. No version there is ever later than the time of its deploy, by ready.mjs. So this one is above each
// version that a Thing had in that file before, and a key that ended there stays so.
const versionAt = (ms: number) => Number(new Date(ms).toISOString().replace(/\D/g, '').slice(0, 14));

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

const answer = async (request: Request, env: Env, { clock, hosted }: Outside) => {
  // The same check as for a file. With a wrong master secret each key would be a wrong one.
  if (!env.SETTINGS_CHECK || await checkOf(env.MASTER_SECRET, env).catch(() => '') !== env.SETTINGS_CHECK) throw new Error('a setting is wrong');
  const { gateway, thing, receipt, notice, known } = await request.json() as Record<string, unknown>;
  // A desk of the other side ends here.
  if (gateway !== env.HOSTNAME || request.method !== 'POST') throw new Error('this is not the gateway of that desk');
  const database = env.THINGS as Database;
  const most = numberOf(env.NEW_PLACES);
  const now = Math.floor(clock() / 1000);
  const today = now - (now % DAY);

  const line = await ask(database, STATE, today, now - PASS);
  if (line?.host !== env.HOSTNAME) throw new Error('this is not the database of this gateway');
  const state = line.is_open !== 1 ? 'closed' : (line.today as number) >= most || (line.waiting as number) >= PASSES ? 'full' : 'open';
  const { pathname } = new URL(request.url);
  if (pathname === '/state') return reply(200, { state });

  if (typeof thing !== 'string' || !UUID.test(thing) || typeof receipt !== 'string' || !/^[0-9a-f]{64}$/.test(receipt)) throw new Error('not a request of the desk');
  if (pathname === '/pass') {
    if (!Number.isSafeInteger(notice)) throw new Error('no notice');
    // It says nothing about the Thing, also when that one has a place. The person hears that from the app, which has the receipt.
    if (state !== 'open') return reply(200, { state });
    await ask(database, TIDY, now - PASS);
    return reply(200, { state: await ask(database, ADD_PASS, thing, receipt, notice, now) ? 'open' : 'closed' });
  }
  if (pathname === '/look') return reply(200, { pass: await ask(database, LOOK, thing, receipt, now - PASS) !== null });
  if (pathname !== '/key' || typeof known !== 'boolean') throw new Error('not a request of the desk');
  const version = versionAt(clock());
  const values = [thing, receipt, version, now, now - PASS, known || Object.hasOwn(hosted, thing) ? 1 : 0, today, most, now - UNUSED];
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
