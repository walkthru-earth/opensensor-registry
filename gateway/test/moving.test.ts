// The yes of a Thing of the database for files from a time when it moves, docs/hosting.md#the-yes-of-a-thing-in-the-database.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { handle, type Env } from '../src/index.ts';
import { TRIPS, type Database } from '../src/list.ts';
import { startDatabase } from './database.ts';
import { COLLECTION, CREATE, HOST, ITEM, NOW, OTHER, PARQUET, THING, VERSION, amzDate, boardPut, collection, item, parquet, startSource } from './support.ts';

const all: { close: () => Promise<void> }[] = [];
after(() => Promise.all(all.map(({ close }) => close())));
const { error } = console;
console.error = () => {};
after(() => { console.error = error; });

const seconds = (text: string) => Date.parse(text) / 1000;
const at = (day: number, time: string, name = PARQUET) => name.replace('day=26', `day=${day}`).replace('2300', time);
const GUIDE = COLLECTION.replace('collection.json', 'README.md');
const [SLOW, GOOD, WAIT, LATER, NEVER, STOPS] = ['429 SlowDown', '200', '429 ObjectTooEarly', '503 ServiceUnavailable', '400 ObjectNotAccepted', '400 MovingThing'];
// A board passes over a data file and stops at its File Item.
const refusalOf = (name: string) => (name === ITEM ? STOPS : NEVER);
// A Thing in the database with these fields, and its board. It is 2026-10-27, 09:05.
const start = async (fields: Record<string, number | string | null> = {}, more: Partial<Env> = {}) => {
  const source = await startSource();
  all.push(source);
  source.state.minutes = 7 * 24 * 60;
  const { sqlite, database, asked } = startDatabase(HOST);
  const line: Record<string, number | string | null> = { id: OTHER, version: VERSION, ...fields };
  sqlite.prepare(`INSERT INTO things (${Object.keys(line).join(', ')}) VALUES (${Object.keys(line).map(() => '?').join(', ')})`).run(...Object.values(line));
  const env: Env = { ...source.env, THINGS: database, ...more };
  const put = async (name: string, mobility = 'fixed', key = OTHER) => {
    const bodyOf = () => {
      if (name.endsWith('.parquet')) return parquet('', `{"thing":{"id":"${key}","mobility":"${mobility}"}}`);
      if (name === COLLECTION) return JSON.stringify(collection(source.env.UPSTREAM, { 'opensensor:mobility': mobility })).replaceAll(THING, key);
      return name.endsWith('.md') || name === CREATE ? 'x' : JSON.stringify(item({ collection: key, properties: { 'opensensor:mobility': mobility } }));
    };
    const answer = await handle(await boardPut(name.replaceAll(THING, key), { key, body: bodyOf(), date: amzDate(source.clock.now) }), env, source.outside);
    const text = await answer.text();
    return { said: `${answer.status} ${/<Code>([^<]*)<\/Code>/.exec(text)?.[1] ?? ''}`.trim(), text };
  };
  const send = async (...args: Parameters<typeof put>) => (await put(...args)).said;
  return { source, env, sqlite, asked, put, send, set: (text: string) => sqlite.exec(`UPDATE things SET ${text}`), line: () => ({ ...sqlite.prepare('SELECT * FROM things').get() }) as Record<string, unknown> };
};
const YES = { waits: seconds('2026-10-25T12:00:00Z'), moves: seconds('2026-10-25T12:00:00Z') };

test('with a yes in the database all files wait, with or without the setting for moving.json', async () => {
  for (const more of [{}, { MOVING_WAIT: 'on' }]) {
    const { source, put, send } = await start(YES, more);
    for (const name of [PARQUET, ITEM]) for (const mobility of ['fixed', 'moving']) {
      const { said, text } = await put(name, mobility);
      assert.deepEqual([said, /<NotBefore>(.*)<\/NotBefore>/.exec(text)?.[1]], [WAIT, '2026-10-28T00:00:00Z']);
    }
    assert.equal(source.got.length, 0);
    // The day before is over for long enough. Moving from the time of the yes on, and fixed from any time.
    for (const name of [PARQUET, ITEM]) {
      for (const mobility of ['fixed', 'moving']) assert.equal(await send(at(25, mobility === 'fixed' ? '1215' : '1200', name), mobility), GOOD);
      assert.deepEqual([await send(at(25, '1145', name), 'fixed'), await send(at(25, '1130', name), 'moving')], [GOOD, refusalOf(name)]);
    }
    // What is written from the files that are there never waits.
    for (const name of [GUIDE, COLLECTION, CREATE]) assert.equal(await send(name, 'moving'), GOOD, name);
    source.clock.now = Date.UTC(2026, 9, 28) - 1;
    assert.equal(await send(PARQUET, 'moving'), WAIT);
    source.clock.now += 1;
    assert.equal(await send(PARQUET, 'moving'), GOOD);
  }
});

test('without a yes a Thing of the database never waits, and none of its moving files goes in', async () => {
  const { source, send } = await start({}, { MOVING_WAIT: 'on' });
  // A line in moving.json is for a Thing in hosted.json alone.
  source.outside.moving = { [OTHER]: '2026-10-25T12:00:00Z' };
  assert.deepEqual([await send(PARQUET), await send(ITEM), await send(COLLECTION)], [GOOD, GOOD, GOOD]);
  assert.deepEqual([await send(at(26, '2315'), 'moving'), await send(COLLECTION, 'moving')], [NEVER, STOPS]);
});

test('a board in hosted.json has its yes in moving.json, whatever the database says', async () => {
  const { source, sqlite, send, asked } = await start();
  sqlite.prepare('INSERT INTO things (id, version, waits, moves) VALUES (?, ?, ?, ?)').run(THING, VERSION, YES.waits, YES.moves);
  assert.deepEqual([await send(PARQUET, 'fixed', THING), await send(at(26, '2315'), 'moving', THING)], [GOOD, NEVER]);
  source.outside.moving = { [THING]: '2026-10-25T12:00:00Z' };
  assert.equal(await send(at(26, '2330'), 'moving', THING), GOOD);
  assert.deepEqual(asked, []);
});

test('the end of a yes refuses the trips that wait, the wait stays, and a new yes reaches back to nothing', async () => {
  const { source, send, set } = await start(YES);
  assert.equal(await send(at(25, '1200'), 'moving'), GOOD);
  set('moves = NULL');
  // What is fixed waits on, so nobody sees at once that the sensor is back. A trip is refused when its time comes.
  assert.deepEqual([await send(PARQUET), await send(PARQUET, 'moving')], [WAIT, WAIT]);
  // The last public file is from a trip, so the Collection says moving until a fixed one went in.
  assert.deepEqual([await send(GUIDE), await send(COLLECTION, 'moving'), await send(COLLECTION)], [GOOD, GOOD, GOOD]);
  // A new yes on 2026-10-28.
  source.clock.now = Date.UTC(2026, 9, 28, 10);
  set(`moves = ${seconds('2026-10-28T10:15:00Z')}`);
  for (const name of [PARQUET, ITEM]) assert.deepEqual([await send(name, 'moving'), await send(name)], [refusalOf(name), GOOD]);
  source.clock.now = Date.UTC(2026, 9, 30);
  assert.deepEqual([await send(at(28, '1000'), 'moving'), await send(at(28, '1015'), 'moving')], [NEVER, GOOD]);
});

test('a File Item goes in after its data file, also when the yes ended between the two', async () => {
  for (const fields of [{}, { valid: 1 }]) {
    const { source, env, send, set, line } = await start({ ...YES, ...fields });
    const [first, second] = ['1200', '1215'];
    // A fixed file, one that waits and one that the store does not take leave no mark.
    source.state.fail.push(() => ({ status: 503 }));
    assert.deepEqual([await send(at(25, first), 'moving'), await send(at(25, '1100')), await send(PARQUET, 'moving'), line().moved], [LATER, GOOD, WAIT, null]);
    assert.equal(await send(at(25, first), 'moving'), GOOD);
    assert.equal(line().moved, 'year=2026/month=10/day=25/data_1200');
    set('moves = NULL');
    // The pair of the file that is in, and no other one. The data file can come again after an answer that was lost.
    assert.deepEqual([await send(at(25, second), 'moving'), await send(at(25, second, ITEM), 'moving')], [NEVER, STOPS]);
    assert.deepEqual([await send(at(25, first), 'moving'), await send(at(25, first, ITEM), 'moving')], ['412 PreconditionFailed', GOOD]);
    assert.equal(line().moved, 'year=2026/month=10/day=25/data_1200');
    // When the mark cannot be written, the board sends the file again, and the store has it then.
    set(`moves = ${YES.moves}`);
    const good = env.THINGS as Database;
    env.THINGS = { prepare: (query) => (query.includes('SET moved') ? { bind: () => ({ first: async () => { throw new Error('canary'); } }) } : good.prepare(query)) };
    assert.deepEqual([await send(at(25, second), 'moving'), await send(at(25, '1230'))], [LATER, GOOD]);
    env.THINGS = good;
    assert.deepEqual([await send(at(25, second), 'moving'), line().moved], ['412 PreconditionFailed', 'year=2026/month=10/day=25/data_1215']);
  }
});

test('a board that sends data files of trips all day changes the database so many times and no more, and the others go on', async () => {
  const { source, env, sqlite, send, set, line, asked } = await start({ ...YES, valid: 1 });
  const FIXED = 'ffffffff-2222-4333-8444-555555555555';
  sqlite.prepare('INSERT INTO things (id, version, valid) VALUES (?, ?, 1)').run(FIXED, VERSION);
  const writes = () => asked.filter((query) => query.startsWith('UPDATE things SET moved')).length;
  const names = ['1200', '1215'].map((time) => at(25, time));
  const today = Math.floor(source.clock.now / 86_400_000);
  // Two names in turn, which the store has after the first time. Only the count is new each time.
  for (let n = 0; n < 6; n += 1) assert.equal(await send(names[n % 2], 'moving'), n < 2 ? GOOD : '412 PreconditionFailed');
  assert.deepEqual([writes(), line().moved_files, line().moved_day], [6, 6, today]);
  set(`moved_files = ${TRIPS - 1}`);
  assert.equal(await send(names[0], 'moving'), '412 PreconditionFailed');
  assert.equal(line().moved_files, TRIPS);
  // From here on nothing is written and nothing goes to the store, whatever its name is.
  const [count, stored] = [writes(), source.got.length];
  for (const name of [names[1], at(25, '1230'), at(25, '1245')]) assert.equal(await send(name, 'moving'), SLOW);
  assert.deepEqual([writes(), source.got.length, line().moved_files], [count, stored, TRIPS]);
  // The last one and its File Item still go in, so no pair is cut in two. Fixed files, the Collection and another Thing go on as before.
  assert.deepEqual([await send(names[0], 'moving'), await send(at(25, '1200', ITEM), 'moving'), await send(at(25, '1300')), await send(COLLECTION, 'moving'), await send(PARQUET, 'fixed', FIXED)], ['412 PreconditionFailed', GOOD, GOOD, GOOD, GOOD]);
  assert.equal(writes(), count);
  // The next day in UTC starts at one.
  source.clock.now += 86_400_000;
  assert.deepEqual([await send(names[1], 'moving'), line().moved_files, line().moved_day], ['412 PreconditionFailed', 1, today + 1]);
  // A server whose clock is still on the day before does not start the count again.
  source.clock.now -= 86_400_000;
  assert.deepEqual([await send(names[0], 'moving'), line().moved_files, line().moved_day], [LATER, 1, today + 1]);
  source.clock.now += 86_400_000;
  // Files at the same moment cannot pass the limit together. One that the store took and that was not written down comes again.
  set(`moved_files = ${TRIPS - 2}`);
  const answers = await Promise.all(Array.from({ length: 8 }, (_, n) => send(at(25, `${14 + Math.floor(n / 4)}${['00', '15', '30', '45'][n % 4]}`), 'moving')));
  assert.deepEqual([answers.filter((answer) => answer === GOOD).length, answers.every((answer) => [GOOD, LATER, SLOW].includes(answer)), line().moved_files], [2, true, TRIPS]);
  for (const wrong of ['moved_day = -1', 'moved_files = -1', 'moved_files = NULL']) assert.throws(() => set(wrong));
  assert.equal(env.NEW_FILES, '2000');
});

test('while the database is paused each of its boards waits, and nothing else changes', async () => {
  const { source, env, sqlite, send, set, line, asked } = await start(YES);
  sqlite.exec('UPDATE gateway SET is_paused = 1');
  const before = line();
  for (const name of [PARQUET, ITEM, at(25, '1200'), COLLECTION, GUIDE, CREATE]) assert.equal(await send(name), LATER, name);
  assert.deepEqual([line(), source.got.length], [before, 0]);
  // The board of hosted.json does not ask, and one with a wrong key or an ended one hears what it always does.
  const count = asked.length;
  assert.deepEqual([await send(PARQUET, 'fixed', THING), asked.length], [GOOD, count]);
  const wrong = await handle(await boardPut(PARQUET.replaceAll(THING, OTHER), { key: OTHER, secret: 'x'.repeat(43) }), env, source.outside);
  assert.equal(wrong.status, 403);
  sqlite.exec('UPDATE gateway SET is_paused = 0');
  assert.equal(await send(at(25, '1200'), 'moving'), GOOD);
  sqlite.exec('UPDATE gateway SET is_paused = 1');
  set("stopped = 'ended'");
  assert.equal(await send(at(25, '1215')), '403 InvalidAccessKeyId');
});

test('a Collection that says moving needs a yes that has begun', async () => {
  const soon = seconds('2026-10-27T09:15:00Z');
  const { source, send } = await start({ waits: soon, moves: soon });
  assert.equal(await send(COLLECTION, 'moving'), STOPS);
  source.clock.now = soon * 1000;
  assert.equal(await send(COLLECTION, 'moving'), GOOD);
});

test('the first file that waits says that the key is in use, once and only with the right key', async () => {
  const { source, env, send, line, asked } = await start(YES);
  const writes = () => asked.filter((query) => query.startsWith('UPDATE')).length;
  const wrong = await handle(await boardPut(PARQUET.replaceAll(THING, OTHER), { key: OTHER, secret: 'x'.repeat(43) }), env, source.outside);
  assert.deepEqual([wrong.status, line().tried], [403, 0]);
  // Nothing but this one field, and nothing again after it.
  const before = line();
  for (const name of [PARQUET, ITEM, PARQUET]) assert.equal(await send(name), WAIT);
  assert.deepEqual([line(), writes()], [{ ...before, tried: 1, tried_at: Math.floor(source.clock.now / 1000) }, 1]);
  // One that sent a file before, or is full, needs no such word.
  for (const fields of [{ bytes: 5 }, { valid: 1 }]) {
    const other = await start({ ...YES, ...fields });
    assert.equal(await other.send(PARQUET), WAIT);
    assert.deepEqual([other.line().tried, other.asked.length], [0, 1]);
  }
});

test('when that cannot be written the board hears a fault and not when to come back, and the next try writes it', async () => {
  const { env, send, line } = await start(YES);
  const good = env.THINGS as Database;
  for (const fault of [() => { throw new Error('canary'); }, () => ({ bind: () => ({ first: async () => { throw new Error('canary'); } }) })]) {
    env.THINGS = { prepare: (query) => (query.startsWith('UPDATE') ? fault() : good.prepare(query)) };
    assert.deepEqual([await send(PARQUET), line().tried], [LATER, 0]);
  }
  env.THINGS = good;
  assert.deepEqual([await send(PARQUET), line().tried], [WAIT, 1]);
});

test('a line with a time that cannot be read makes the board wait', async () => {
  const { env, send } = await start(YES);
  const good = env.THINGS as Database;
  const { waits, moves } = YES;
  for (const wrong of [{ waits: null }, { waits: waits + 1 }, { moves: moves + 60 }, { moves: 0 }, { moves: -900 }, { moves: `${moves}` }, { moves: undefined }, { waits: waits + 900 }, { tried: 2 }, { tried: undefined }, { bytes: undefined }, { is_paused: undefined }, { is_paused: null }, { is_paused: 2 }, { moved: undefined }, { moved: 5 }, { moved_day: undefined }, { moved_files: 1.5 }]) {
    env.THINGS = { prepare: (query) => ({ bind: (...values) => ({ first: async () => ({ ...await good.prepare(query).bind(...values).first(), ...wrong }) }) }) };
    assert.equal(await send(at(25, '1200')), LATER, JSON.stringify(wrong));
  }
  env.THINGS = good;
  assert.equal(await send(at(25, '1200')), GOOD);
});

test('the tables hold a yes only with its wait, and a wait for good', () => {
  const { sqlite } = startDatabase(HOST);
  sqlite.prepare('INSERT INTO things (id, version) VALUES (?, ?)').run(OTHER, VERSION);
  const set = (text: string) => sqlite.exec(`UPDATE things SET ${text}`);
  const quarter = NOW - (NOW % 900_000);
  const [first, next] = [quarter / 1000, quarter / 1000 + 900];
  for (const wrong of [`moves = ${first}`, `waits = ${first + 1}`, 'waits = 0', `waits = ${next}, moves = ${first}`, `waits = ${first}, moves = ${first + 60}`, 'tried = 2', "waits = 'x'"]) assert.throws(() => set(wrong), /CHECK|cannot store/, wrong);
  set(`waits = ${first}, moves = ${first}`);
  for (const wrong of ['waits = NULL', `waits = ${next}`, 'waits = NULL, moves = NULL']) assert.throws(() => set(wrong), /a wait stays/, wrong);
  assert.throws(() => set(`moves = ${next}`), /a yes keeps its time/);
  set(`moves = ${first}`);
  set('moves = NULL');
  set(`moves = ${next}`);
  assert.deepEqual({ ...sqlite.prepare('SELECT waits, moves FROM things').get() }, { waits: first, moves: next });
});
