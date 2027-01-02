// The inner side of the desk, docs/desk.md. Only the Worker in desk/ reaches it, by its binding to the export Desk, which has no public address.
// The key is made here, since the master secret is here and in no other Worker. It goes into one answer and nowhere else.
//   POST /state                        is the desk open, and is its page for trips
//   POST /pass         { yes, notice } a person was on the page and said yes
//   POST /moving-pass  { yes, notice } the same on the page for trips. It has a path of its own, so a gateway that does not know it takes no yes
//   POST /look         { yes }         is there such a pass
//   POST /key   { thing, yes, known }  the key, once, and for which place it is. known says that the Thing is public already
//   POST /moving       { thing, yes }  from when on the trips of a Thing may go in, and never a key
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
// A first file that had to wait keeps the place for so long, and no longer when nothing went in. Each file may come after two days at the latest, and a
// board tries again within an hour and a half then.
export const TRIED = 4 * DAY;
// The start of a yes, as in database.mjs.
const QUARTER = 900;
// How many passes can wait at once.
export const PASSES = 500;

const STATE = 'SELECT host, is_open, is_trips_open, places, (SELECT count(*) FROM things WHERE made >= ?1) AS today FROM gateway';
const TIDY = 'DELETE FROM passes WHERE at <= ?1';
// The passes that wait are counted here alone, since that reads a row for each of them.
const ADD_PASS = `INSERT INTO passes (yes, notice, at, moves) SELECT ?1, ?2, ?3, ?5 FROM gateway WHERE is_open = 1 AND is_trips_open >= ?5 AND (SELECT count(*) FROM passes) < ?4
  ON CONFLICT (yes) DO UPDATE SET notice = excluded.notice, at = excluded.at, moves = excluded.moves RETURNING at`;
const LOOK = 'SELECT at FROM passes WHERE yes = ?1 AND at > ?2';
// Whether a key may go out now. The pass ends with the change, by a trigger. So the conditions and the change are one question, and two requests
// at the same moment cannot both get a key. Both questions below have the same values in the same order.
const MAY = `EXISTS (SELECT 1 FROM passes JOIN gateway WHERE passes.yes = ?2 AND passes.at > ?5 AND gateway.is_open = 1 AND gateway.is_trips_open >= passes.moves)
  AND ?6 = 0 AND (SELECT count(*) FROM things WHERE made >= ?7 AND id <> ?1) < (SELECT places FROM gateway)`;
// What the pass says, by its kind. Each is NULL for the other one, so a yes for a fixed sensor is never one for trips.
const NOTICE = '(SELECT notice FROM passes WHERE yes = ?2 AND moves = 0)';
const TRIPS_NOTICE = '(SELECT notice FROM passes WHERE yes = ?2 AND moves = 1)';
const START = '(SELECT ?9 FROM passes WHERE yes = ?2 AND moves = 1)';
// A line is never replaced, so this changes one. Only when no board ever used the key, and either the same phone asks again or a day has passed. The last
// page counts, so a yes for a fixed sensor ends one for trips. By the page for trips the same phone keeps the time of one that runs, and another phone never gets it.
// A wait that is there stays.
const GIVE_AGAIN = `UPDATE things SET version = ?3, yes = ?2, notice = coalesce(${NOTICE}, CASE yes WHEN ?2 THEN notice END), made = ?4, tried = 0, tried_at = NULL,
  waits = coalesce(waits, ${START}), moves = CASE WHEN ${START} IS NOT NULL THEN coalesce(CASE yes WHEN ?2 THEN moves END, max(${START}, coalesce(waits, 0))) END,
  moves_notice = CASE WHEN yes = ?2 AND moves IS NOT NULL AND ${START} IS NOT NULL THEN moves_notice ELSE ${TRIPS_NOTICE} END
  WHERE id = ?1 AND ${MAY} AND yes IS NOT NULL AND bytes = 0 AND (tried = 0 OR tried_at <= ?10) AND valid = 0 AND stopped IS NULL AND version < ?3 AND (yes = ?2 OR made <= ?8) RETURNING moves`;
const GIVE = `INSERT INTO things (id, version, yes, notice, made, waits, moves, moves_notice)
  SELECT ?1, ?3, ?2, ${NOTICE}, ?4, ${START}, ${START}, ${TRIPS_NOTICE} WHERE ${MAY} AND ?8 IS NOT NULL AND ?10 IS NOT NULL AND NOT EXISTS (SELECT 1 FROM things WHERE id = ?1) RETURNING moves`;

// A yes for a Thing that has its place, from the phone that got it. The conditions and the change are one question here too. After a key from a maintainer,
// which is tried = 1 with no tried_at, the place is no longer the one of that phone. Then only a maintainer writes a yes down.
const MOVE = `UPDATE things SET waits = coalesce(waits, ?3), moves = max(?3, coalesce(waits, 0)), moves_notice = (SELECT notice FROM passes WHERE yes = ?2)
  WHERE id = ?1 AND yes = ?2 AND (tried = 0 OR tried_at IS NOT NULL) AND moves IS NULL AND stopped IS NULL AND ?5 = 0
  AND EXISTS (SELECT 1 FROM passes JOIN gateway WHERE passes.yes = ?2 AND passes.at > ?4 AND passes.moves = 1 AND gateway.is_open = 1 AND gateway.is_trips_open = 1) RETURNING moves`;
// The same phone asks again, with a pass or without. It hears the same time.
const MOVES = 'SELECT moves FROM things WHERE id = ?1 AND yes = ?2 AND (tried = 0 OR tried_at IS NOT NULL) AND moves IS NOT NULL AND stopped IS NULL AND ?3 = 0';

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
  // A page for trips that is closed says so also on a day that is full.
  const moving = line.is_trips_open === 1 ? state : 'closed';
  if (pathname === '/state') return reply(200, { state, moving });

  if (typeof yes !== 'string' || !/^[0-9a-f]{64}$/.test(yes)) throw new Error('not a request of the desk');
  if (pathname === '/pass' || pathname === '/moving-pass') {
    const isTrips = pathname === '/moving-pass';
    if (!Number.isSafeInteger(notice)) throw new Error('no notice');
    const own = isTrips ? moving : state;
    if (own !== 'open') return reply(200, { state: own });
    await ask(database, TIDY, now - PASS);
    return reply(200, { state: await ask(database, ADD_PASS, yes, notice, now, PASSES, isTrips ? 1 : 0) ? 'open' : 'full' });
  }
  if (pathname === '/look') return reply(200, { pass: await ask(database, LOOK, yes, now - PASS) !== null });
  if (typeof thing !== 'string' || !UUID.test(thing)) throw new Error('not a request of the desk');
  const isHosted = Object.hasOwn(hosted, thing);
  // The next quarter of an hour, so no window of a file is partly before the yes.
  const begin = (Math.floor(now / QUARTER) + 1) * QUARTER;
  if (pathname === '/moving') {
    // The second one runs each time that the first one changed nothing, as for a key.
    const line = await ask(database, MOVE, thing, yes, begin, now - PASS, isHosted ? 1 : 0) ?? await ask(database, MOVES, thing, yes, isHosted ? 1 : 0);
    return reply(200, line === null ? {} : { moves: line.moves });
  }
  if (pathname !== '/key' || typeof known !== 'boolean') throw new Error('not a request of the desk');
  const version = versionAt(clock());
  const values = [thing, yes, version, now, now - PASS, known || isHosted ? 1 : 0, today, now - UNUSED, begin, now - TRIED];
  // The second one runs each time that the first one changed nothing, whatever the reason was.
  const given = await ask(database, GIVE_AGAIN, ...values) ?? await ask(database, GIVE, ...values);
  // The same question that made the key says for which place it is, so nothing can come between the two.
  return reply(200, given === null ? {} : { secret: await secretOf(env.MASTER_SECRET, thing, version), for: given.moves === null ? 'fixed' : 'trips' });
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
