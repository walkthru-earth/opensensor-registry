// The list of hosted Things in the database, docs/hosting.md#the-list-in-the-database. Only a Thing that is not in hosted.json is looked
// up here, so a board with a line there never waits for the database.
import { UUID, versionOf } from './keys.ts';

// The part of D1 that is used.
export type Database = { prepare(query: string): { bind(...values: unknown[]): { first(): Promise<Record<string, unknown> | null> } } };

// A board waits 30 seconds for an answer, and source.ts takes up to 25 of them.
export const LOOK_UP_MS = 2000;
// The line of the gateway comes back also when there is none of the Thing, so a database that is not ready is no empty list.
const LOOK_UP = 'SELECT gateway.host, things.version FROM gateway LEFT JOIN things ON things.id = ?1';

const inTime = <T>(work: Promise<T>) => {
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<never>((_, fail) => { timer = setTimeout(() => fail(new Error('the database is too slow')), LOOK_UP_MS); });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
};

// The version of the key, or undefined for a Thing that has no place. It throws when the database does not say, which is never the fault of
// the board.
export const placeOf = async (database: Database | undefined, host: string, thing: string) => {
  if (!database || !UUID.test(thing)) return undefined;
  const line = await inTime(database.prepare(LOOK_UP).bind(thing).first());
  if (line?.host !== host) throw new Error('this is not the database of this gateway');
  if (line.version === null) return undefined;
  const version = versionOf({ [thing]: line.version as number }, thing);
  if (!version) throw new Error('the database has no version');
  return version;
};
