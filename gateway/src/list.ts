// The list of hosted Things in the database, docs/hosting.md#the-list-in-the-database, with what each one may do. Only a Thing that is not
// in hosted.json is looked up here, so a board with a line there never waits for the database and has none of these limits.
import { UUID, versionOf } from './keys.ts';

// The part of D1 that is used.
export type Database = { prepare(query: string): { bind(...values: unknown[]): { first(): Promise<Record<string, unknown> | null> } } };
// How much a Thing may send, as texts of wrangler.toml.
export type Allowance = { NEW_FILES?: string; NEW_MIB?: string; DAY_MIB?: string };
export type State = 'new' | 'full' | 'hold' | 'ended';
// moves and waits are times in ms, docs/hosting.md#the-yes-of-a-thing-in-the-database, and moved is the last data file of a trip that went in. isUnused is true until its board sent a file.
export type Place = { version: number; state: State; day: number; dayBytes: number; moves?: number; waits?: number; moved: string | null; movedDay: number; movedFiles: number; isUnused: boolean };

// A board waits 30 seconds for an answer. There are at most two questions for a file, and source.ts takes up to 25 seconds.
export const ANSWER_MS = 2000;
// One file in so many is written down, for so many. A count for each one would use up the writes of a day.
export const COUNTED = 32;
const DAY_MS = 24 * 60 * 60_000;
const MIB = 1024 * 1024;
// How many data files of trips one Thing may send in a day. Each one is a change in the database, which has room for so many a day for all Things together.
// A board makes 96 in a day, so this is enough for ten days that waited.
export const TRIPS = 1000;
// How many files of a new Thing count in a day, since each of these is a change in the database too. A board makes 192 a day with their File Items. The last
// pair has some more, so that a File Item still follows its data file, also after an answer that was lost.
export const NEW_DAY = 1000;
export const NEW_PAIR = 16;
// A smaller file counts as one of this size, so that many tiny ones are not free.
export const LEAST = 4096;

// The line of the gateway comes back also when there is none of the Thing, so a database that is not ready is no empty list.
const LOOK_UP = `SELECT gateway.host, gateway.is_paused, things.version, things.stopped, things.valid, things.day, things.day_bytes, things.bytes, things.tried, things.moves, things.waits, things.moved, things.moved_day, things.moved_files
  FROM gateway LEFT JOIN things ON things.id = ?1`;
// The count and the limit are one question, so many files at once cannot pass it together. A Thing that is no longer new has no line here.
// The limit never ends between a data file and its File Item, or the check would find a fault each day and the Thing would never be full. So the two
// files of the last name that counted always go in, also again after an answer that was lost. Each is written once, so that is one file more at most.
// As many bytes again are the end of it, so that nobody can send the same file for ever. What replaces a file, such as the Collection, adds none and
// goes in after that one file more too. The changes of a day have a limit as well, and above it nothing is written.
const COUNT_NEW = `UPDATE things SET files = files + ?3, bytes = bytes + ?4, pair = coalesce(?7, pair), new_changes = CASE new_day WHEN ?8 THEN new_changes ELSE 0 END + 1, new_day = ?8
  WHERE id = ?1 AND version = ?2 AND valid = 0 AND stopped IS NULL
  AND (new_day < ?8 OR (new_day = ?8 AND new_changes < ?9 + CASE pair WHEN ?7 THEN ?10 ELSE 0 END))
  AND (((?3 = 0 OR files + ?3 <= ?5) AND bytes + ?4 <= ?6) OR (pair = ?7 AND bytes + ?4 <= 2 * ?6)) RETURNING files`;
const COUNT_DAY = 'UPDATE things SET day_bytes = CASE day WHEN ?2 THEN day_bytes ELSE 0 END + ?3, day = ?2 WHERE id = ?1 RETURNING day';
// Once for each key, so that the desk does not give the place to another phone while the first files wait. It has its time, since it counts for some days only, see TRIED in desk.ts.
const MARK_TRIED = 'UPDATE things SET tried = 1, tried_at = ?3 WHERE id = ?1 AND version = ?2 RETURNING tried';
// The count and its limit are one question, so many files at once cannot pass it together.
const MARK_MOVED = `UPDATE things SET moved = ?2, moved_files = CASE moved_day WHEN ?3 THEN moved_files ELSE 0 END + 1, moved_day = ?3
  WHERE id = ?1 AND (moved_day < ?3 OR (moved_day = ?3 AND moved_files < ?4)) RETURNING moved`;

export const ask = async (database: Database, query: string, ...values: unknown[]) => {
  const answer = database.prepare(query).bind(...values).first();
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<never>((_, fail) => { timer = setTimeout(() => fail(new Error('the database is too slow')), ANSWER_MS); });
  return Promise.race([answer, late]).finally(() => clearTimeout(timer));
};

// A time of a yes is the start of a quarter of an hour, as in moving.json.
const isQuarter = (time: unknown) => time === null || (Number.isSafeInteger(time) && (time as number) > 0 && (time as number) % 900 === 0);

// The place of a Thing, or undefined when it has none. It throws when the database does not say, which is never the fault of the board.
export const placeOf = async (database: Database | undefined, host: string, thing: string): Promise<Place | undefined> => {
  if (!database || !UUID.test(thing)) return undefined;
  const line = await ask(database, LOOK_UP, thing);
  if (line?.host !== host) throw new Error('this is not the database of this gateway');
  if (line.version === null) return undefined;
  const version = versionOf({ [thing]: line.version as number }, thing);
  const { stopped, valid, day, day_bytes: dayBytes, bytes, tried, moves, waits, moved, moved_day: movedDay, moved_files: movedFiles, is_paused: isPaused } = line;
  const isRight = [null, 'hold', 'ended'].includes(stopped as string | null) && (valid === 0 || valid === 1) && Number.isSafeInteger(day) && Number.isSafeInteger(dayBytes)
    && Number.isSafeInteger(bytes) && (tried === 0 || tried === 1) && isQuarter(moves) && isQuarter(waits) && (moves === null || (waits !== null && (waits as number) <= (moves as number)))
    && (isPaused === 0 || isPaused === 1) && (moved === null || typeof moved === 'string') && Number.isSafeInteger(movedDay) && Number.isSafeInteger(movedFiles);
  if (!version || !isRight) throw new Error('the database has a line that cannot be read');
  const msOf = (time: unknown) => (time === null ? undefined : (time as number) * 1000);
  return {
    version, state: isPaused && stopped !== 'ended' ? 'hold' : stopped as 'hold' | 'ended' | null ?? (valid ? 'full' : 'new'), day: day as number, dayBytes: dayBytes as number,
    moves: msOf(moves), waits: msOf(waits), moved: moved as string | null, movedDay: movedDay as number, movedFiles: movedFiles as number, isUnused: valid === 0 && bytes === 0 && tried === 0,
  };
};

// A file that has to wait counts as the use of its key. It throws as placeOf does.
export const markTried = async (database: Database, { version, isUnused }: Place, thing: string, now: number) => { if (isUnused) await ask(database, MARK_TRIED, thing, version, Math.floor(now / 1000)); };

const dayOf = (now: number) => Math.floor(now / DAY_MS);
// Whether one more data file of a trip may go in today. It asks nothing, so a board above its limit changes nothing in the database. The last one may always come
// again, since it is written down already.
export const mayMark = ({ moved, movedDay, movedFiles }: Place, pair: string | null, now: number) => pair === moved || movedDay < dayOf(now) || movedFiles < TRIPS;
// After the store has the data file, so its name never stands there for one that is not public. It throws as placeOf does, and when files that came at the
// same moment used up the limit.
export const markMoved = async (database: Database, { moved }: Place, thing: string, pair: string | null, now: number) => {
  if (pair !== moved && await ask(database, MARK_MOVED, thing, pair, dayOf(now), TRIPS) === null) throw new Error('the limit of a day is reached');
};

const numberOf = (text: string | undefined) => {
  if (!/^[1-9]\d{0,8}$/.test(text ?? '')) throw new Error('an allowance is missing or wrong');
  return Number(text);
};

// Whether a file that is good may go in now. It is asked last, so that only such a file counts. It throws as placeOf does.
export const mayStore = async (database: Database, { version, state, day, dayBytes }: Place, thing: string, { bytes, isNew, pair }: { bytes: number; isNew: boolean; pair: string | null }, allowance: Allowance, now: number, random: () => number) => {
  const [files, all, most] = [numberOf(allowance.NEW_FILES), numberOf(allowance.NEW_MIB) * MIB, numberOf(allowance.DAY_MIB) * MIB];
  const size = Math.max(bytes, LEAST);
  const today = dayOf(now);
  if (state === 'new') return await ask(database, COUNT_NEW, thing, version, isNew ? 1 : 0, size, files, all, pair, today, NEW_DAY, NEW_PAIR) !== null;
  if (day === today && dayBytes >= most) return false;
  // A count that fails is no reason to refuse a file of a Thing that was valid before.
  if (random() * COUNTED < 1) await ask(database, COUNT_DAY, thing, today, size * COUNTED).catch(() => console.error('a count failed'));
  return true;
};
