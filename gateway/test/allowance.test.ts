// What a Thing of the database may send, docs/hosting.md#the-four-states.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { handle, type Env } from '../src/index.ts';
import { secretOf } from '../src/keys.ts';
import { COUNTED, LEAST, NEW_DAY, NEW_PAIR, type Database } from '../src/list.ts';
import { readDevSettings, readSettings } from '../../scripts/lib/hosting.mjs';
import { startDatabase } from './database.ts';
import { COLLECTION, CREATE, HOST, ITEM, MASTER, NOW, OTHER, OVERWRITE, PARQUET, THING, VERSION, amzDate, boardPut, collection, item, parquet, startSource, type Change } from './support.ts';

const MIB = 1024 * 1024;
const GUIDE = `${COLLECTION.slice(0, COLLECTION.lastIndexOf('/'))}/README.md`;
const DAY = Math.floor(NOW / 86_400_000);
const all: { close: () => Promise<void> }[] = [];
after(() => Promise.all(all.map(({ close }) => close())));
const log: string[] = [];
const { error } = console;
console.error = (...args) => { log.push(args.join(' ')); };
after(() => { console.error = error; });

const mine = (name: string) => name.replaceAll(THING, OTHER);
const body = parquet('', `{"thing":{"id":"${OTHER}","mobility":"fixed"}}`);
// A Thing in the database with these fields, and a board that sends its files.
const start = async (fields: Record<string, string | number | null> = {}, more: Partial<Env> = {}) => {
  const source = await startSource();
  all.push(source);
  const { sqlite, database, asked } = startDatabase(HOST);
  const line: Record<string, string | number | null> = { id: OTHER, version: VERSION, ...fields };
  sqlite.prepare(`INSERT INTO things (${Object.keys(line).join(', ')}) VALUES (${Object.keys(line).map(() => '?').join(', ')})`).run(...Object.values(line));
  const env: Env = { ...source.env, THINGS: database, ...more };
  const send = async (name = PARQUET, change: Change = {}) => {
    const answer = await handle(await boardPut(mine(name), { key: OTHER, ...(name.endsWith('.parquet') ? { body } : {}), ...change }), env, source.outside);
    return [answer.status, /<Code>([^<]*)<\/Code>/.exec(await answer.text())?.[1]];
  };
  const set = (text: string) => sqlite.exec(`UPDATE things SET ${text}`);
  const now = () => ({ ...sqlite.prepare('SELECT files, bytes, day, day_bytes FROM things').get() });
  return { source, env, sqlite, asked, send, set, now };
};
const [GOOD, WAIT, LATER, STOP] = [[200, undefined], [429, 'SlowDown'], [503, 'ServiceUnavailable'], [403, 'InvalidAccessKeyId']];
const at = (n: number) => PARQUET.replace('2300', `2300_${String(n).padStart(2, '0')}`);

test('a new Thing can send so many files, and then it waits', async () => {
  const { source, send, now, set } = await start({ files: 1997 });
  for (const n of [11, 12, 13]) assert.deepEqual(await send(at(n)), GOOD);
  assert.deepEqual(await send(at(14)), WAIT);
  assert.deepEqual(now(), { files: 2000, bytes: 3 * LEAST, day: 0, day_bytes: 0 });
  // What replaces a file adds none, so the Collection can still change.
  assert.deepEqual(await send(OVERWRITE), GOOD);
  assert.deepEqual(await send(COLLECTION, { body: mine(JSON.stringify(collection(source.env.UPSTREAM))) }), GOOD);
  assert.deepEqual(await send(CREATE), WAIT);
  assert.deepEqual(await send(ITEM, { body: JSON.stringify(item({ collection: OTHER })) }), WAIT);
  // After its first valid day it goes on, and what it sent before no longer counts.
  set('valid = 1');
  assert.deepEqual(await send(at(14)), GOOD);
});

const itemOf = (name: string) => name.replace('.parquet', '.json');
const ITEMS = { body: JSON.stringify(item({ collection: OTHER })) };
test('the limit never ends between a data file and its File Item, and that lets in nothing else', async () => {
  // By files and by bytes. The number of files that the store got for the first one.
  for (const fields of [{ files: 1999 }, { bytes: 64 * MIB - LEAST }]) {
    const { source, send } = await start(fields);
    assert.deepEqual(await send(at(11)), GOOD);
    // An answer that was lost after the file was written, and then a board that tries again until it has one.
    source.files.delete([...source.files.keys()].at(-1) as string);
    const lost = (path: string) => { source.files.set(decodeURIComponent(path), Buffer.from('x')); return { status: 500 }; };
    source.state.fail.push(lost, () => ({ status: 503 }));
    assert.deepEqual([await send(at(11)), await send(at(11)), await send(at(11))], [LATER, LATER, [412, 'PreconditionFailed']]);
    // A test of the place in between takes nothing away from it.
    assert.deepEqual(await send(CREATE), WAIT);
    source.state.fail.push(() => ({ status: 503 }));
    assert.deepEqual([await send(itemOf(at(11)), ITEMS), await send(itemOf(at(11)), ITEMS), await send(itemOf(at(11)), ITEMS)], [LATER, GOOD, [412, 'PreconditionFailed']]);
    for (const [name, change] of [[at(12), {}], [itemOf(at(12)), ITEMS], [itemOf(at(10)), ITEMS], [CREATE, {}], [at(12), {}]] as [string, Change][]) assert.deepEqual(await send(name, change), WAIT, name);
    assert.equal(source.files.size, 2);
  }
  // A test of the place that still goes in between the two, as the last file.
  const between = await start({ files: 1998 });
  for (const [name, change] of [[at(11), {}], [CREATE, {}], [OVERWRITE, {}], [itemOf(at(11)), ITEMS]] as [string, Change][]) assert.deepEqual(await between.send(name, change), GOOD, name);
  assert.deepEqual(await between.send(at(12)), WAIT);
  // What replaces a file goes in after the one file more too, and nothing else does.
  const over = await start({ files: 1999 });
  for (const [name, change] of [[at(11), {}], [itemOf(at(11)), ITEMS], [OVERWRITE, {}], [COLLECTION, { body: mine(JSON.stringify(collection(over.source.env.UPSTREAM))) }], [GUIDE, {}]] as [string, Change][]) assert.deepEqual(await over.send(name, change), GOOD, name);
  for (const name of [at(12), CREATE]) assert.deepEqual(await over.send(name), WAIT);
  assert.equal(over.now().files, 2001);
  over.set(`bytes = ${64 * MIB}`);
  assert.deepEqual(await over.send(OVERWRITE), WAIT, 'the bytes still count');
  // The same file again and again has an end too.
  const { send, set } = await start({ files: 1999 });
  assert.deepEqual(await send(at(11)), GOOD);
  set(`bytes = ${128 * MIB - LEAST}`);
  assert.deepEqual([await send(at(11)), await send(at(11)), await send(itemOf(at(11)), ITEMS)], [[412, 'PreconditionFailed'], WAIT, WAIT]);
});

test('whatever happens on the way, a card that reaches the limit leaves only whole pairs', async () => {
  for (let seed = 0; seed < 40; seed += 1) {
    const { source, send, now } = await start({}, { NEW_FILES: '20' });
    // The same disorder in each run of the test.
    let n = seed * 7919 + 1;
    const chance = () => { n = (n * 48271) % 2147483647; return n / 2147483647; };
    let waits = false;
    for (let file = 11; file < 60 && !waits; file += 1) {
      if (chance() < 0.1) await send(CREATE.replace('-1.json', `-${file}.json`));
      for (const [name, change] of [[at(file), {}], [itemOf(at(file)), ITEMS]] as [string, Change][]) {
        // A file with no position has no File Item.
        if (name.endsWith('.json') && seed % 4 === 0 && file % 5 === 0) continue;
        for (;;) {
          if (chance() < 0.2) source.state.fail.push(() => ({ status: 503 }));
          const [status] = await send(name, change);
          if (status === 503) continue;
          waits = status === 429;
          break;
        }
        if (waits) break;
      }
    }
    const names = [...source.files.keys()].filter((name) => name.includes('/year='));
    const alone = names.filter((name) => name.endsWith('.parquet') && !names.includes(itemOf(name)) && !(seed % 4 === 0 && Number(/_(\d+)\.parquet$/.exec(name)?.[1]) % 5 === 0));
    assert.deepEqual([waits, alone, names.length <= 21, (now().files as number) >= 20], [true, [], true, true], `seed ${seed}`);
  }
});

test('a new Thing can send so many bytes, to the last one', async () => {
  const { send, now } = await start({ bytes: 64 * MIB - 2 * LEAST });
  assert.deepEqual([await send(at(11)), await send(at(12)), await send(at(13)), await send(OVERWRITE)], [GOOD, GOOD, WAIT, WAIT]);
  assert.deepEqual(now(), { files: 2, bytes: 64 * MIB, day: 0, day_bytes: 0 });
});

test('a new Thing changes the database so many times in a day and no more, and a pair stays whole', async () => {
  const { source, send, set, sqlite, asked } = await start();
  const count = () => { const { new_day: day, new_changes: changes } = sqlite.prepare('SELECT new_day, new_changes FROM things WHERE id = ?').get(OTHER) as Record<string, number>; return [day, changes]; };
  const line = () => ({ ...sqlite.prepare('SELECT * FROM things WHERE id = ?').get(OTHER) });
  assert.deepEqual([await send(at(11)), await send(at(11)), await send(OVERWRITE), count()], [GOOD, [412, 'PreconditionFailed'], GOOD, [DAY, 3]]);
  // The last one that counts is a data file. Its File Item still follows, also after some lost answers, and nothing else goes in.
  set(`new_changes = ${NEW_DAY - 1}`);
  assert.deepEqual(await send(at(12)), GOOD);
  const before = line();
  const stored = source.got.length;
  for (const name of [at(11), at(13), OVERWRITE, GUIDE, CREATE]) assert.deepEqual(await send(name), WAIT, name);
  assert.deepEqual([line(), source.got.length], [before, stored]);
  assert.deepEqual([await send(itemOf(at(12)), ITEMS), count()], [GOOD, [DAY, NEW_DAY + 1]]);
  for (let n = 1; n < NEW_PAIR; n += 1) assert.deepEqual(await send(n % 2 ? at(12) : itemOf(at(12)), n % 2 ? {} : ITEMS), [412, 'PreconditionFailed']);
  const end = line();
  for (const [name, change] of [[at(12), {}], [itemOf(at(12)), ITEMS]] as [string, Change][]) assert.deepEqual(await send(name, change), WAIT);
  assert.deepEqual([line(), count()], [end, [DAY, NEW_DAY + NEW_PAIR]]);
  // Many at once cannot pass it together.
  set(`new_changes = ${NEW_DAY - 3}`);
  const answers = await Promise.all(Array.from({ length: 12 }, (_, n) => send(at(n + 20))));
  assert.deepEqual([answers.filter(([status]) => status === 200).length, count()], [3, [DAY, NEW_DAY]]);
  // The next day in UTC starts again, and a full Thing has none of this.
  const ms = NOW - (NOW % 86_400_000) + 86_400_000;
  source.state.minutes = 48 * 60;
  source.clock.now = ms;
  assert.deepEqual([await send(at(40), { date: amzDate(ms) }), count()], [GOOD, [DAY + 1, 1]]);
  // A server whose clock is still on the day before does not start the count again, and its files wait.
  source.clock.now = ms - 1000;
  for (const changes of [1, NEW_DAY + NEW_PAIR]) {
    set(`new_changes = ${changes}`);
    assert.deepEqual([await send(at(42), { date: amzDate(ms - 1000) }), count()], [WAIT, [DAY + 1, changes]]);
  }
  source.clock.now = ms;
  set(`new_changes = ${NEW_DAY + NEW_PAIR}, valid = 1`);
  asked.length = 0;
  assert.deepEqual([await send(at(41), { date: amzDate(ms) }), count()], [GOOD, [DAY + 1, NEW_DAY + NEW_PAIR]]);
  assert.equal(asked.filter((query) => query.startsWith('UPDATE')).length, 0);
  for (const wrong of ['new_day = -1', 'new_changes = NULL']) assert.throws(() => set(wrong));
});

test('a small file counts as 4 KiB and a larger one as what it is', async () => {
  const { send, now } = await start();
  const fill = 4096 - body.length + 'rows'.length;
  for (const [n, [rows, more]] of ([[0, 4096], [fill, 4096], [fill + 1, 4097]] as const).entries()) {
    const before = now().bytes as number;
    assert.deepEqual(await send(at(11 + n), { body: parquet('', `{"thing":{"id":"${OTHER}","mobility":"fixed"}}`, 'r'.repeat(rows)) }), GOOD);
    assert.equal(now().bytes, before + more);
  }
});

test('many files at once cannot pass the limit together', async () => {
  const { source, send, now } = await start({ files: 1990 });
  const answers = await Promise.all(Array.from({ length: 30 }, (_, n) => send(at(n + 11))));
  assert.deepEqual([answers.filter(([status]) => status === 200).length, answers.filter(([status]) => status === 429).length], [10, 20]);
  assert.deepEqual([now().files, source.files.size], [2000, 10]);
});

test('only a file that is good counts', async () => {
  const { source, send, now } = await start();
  const moving = parquet('', `{"thing":{"id":"${OTHER}","mobility":"moving"}}`);
  for (const [name, change] of [[PARQUET, { body: moving }], [PARQUET, { body: 'x' }], [COLLECTION, { body: '{}' }], [PARQUET, { secret: 'x'.repeat(43) }], [PARQUET, { sent: 'PAR1' }], ['catalog.json', {}], [PARQUET, { headers: { 'if-none-match': undefined } }]] as [string, Change][]) {
    assert.notEqual((await send(name, change))[0], 200);
  }
  source.limit.success = false;
  await send();
  assert.deepEqual([now().files, now().bytes, source.got.length], [0, 0, 0]);
});

test('a valid Thing has so many bytes in one day, and the next day starts again', async () => {
  const { source, send, now, set } = await start({ valid: 1, files: 1_000_000, bytes: 10 ** 12, day: DAY, day_bytes: 512 * MIB - 1 });
  assert.deepEqual(await send(at(11)), GOOD);
  set(`day_bytes = ${512 * MIB}`);
  for (const name of [at(12), OVERWRITE]) assert.deepEqual(await send(name), WAIT);
  const tomorrow = (NOW - (NOW % 86_400_000)) + 86_400_000;
  source.state.minutes = 48 * 60;
  for (const [ms, right] of [[tomorrow - 1000, WAIT], [tomorrow, GOOD]] as const) {
    source.clock.now = ms;
    assert.deepEqual(await send(at(12), { date: amzDate(ms) }), right);
  }
  // The first file of a day that is written down starts the count again.
  source.outside.random = () => 0;
  assert.deepEqual(await send(at(13), { date: amzDate(tomorrow) }), GOOD);
  assert.deepEqual([now().day, now().day_bytes, now().files], [DAY + 1, COUNTED * LEAST, 1_000_000]);
});

test('one file in 32 is written down, for 32, which comes near the real sum', async () => {
  const { source, send, now } = await start({ valid: 1 });
  let n = 0;
  source.outside.random = () => (n++ % 64) / 64;
  for (let file = 0; file < 64; file += 1) assert.deepEqual(await send(at(11 + file)), GOOD);
  assert.deepEqual([now().day, now().day_bytes], [DAY, 64 * LEAST]);
  for (const [random, more] of [[1 / COUNTED, 0], [1 / COUNTED - 0.001, COUNTED * LEAST]] as const) {
    const before = now().day_bytes as number;
    source.outside.random = () => random;
    assert.deepEqual(await send(OVERWRITE, { body: 'seven b' }), GOOD);
    assert.equal(now().day_bytes, before + more);
  }
});

test('a hold makes the board wait, and it goes on where it was', async () => {
  for (const valid of [0, 1]) {
    const { source, send, set, now } = await start({ valid, files: 5, bytes: 500 });
    assert.deepEqual(await send(at(11)), GOOD);
    const before = now();
    const calls = source.got.length;
    set("stopped = 'hold'");
    for (const name of [at(12), OVERWRITE, COLLECTION]) assert.deepEqual(await send(name), LATER);
    // Who has not the key is told nothing about it.
    assert.deepEqual(await send(at(12), { secret: 'x'.repeat(43) }), STOP);
    assert.deepEqual([now(), source.got.length], [before, calls]);
    set('stopped = NULL');
    assert.deepEqual(await send(at(12)), GOOD);
    assert.equal(now().files, (before.files as number) + (valid ? 0 : 1));
  }
});

test('the end of a key stops the board with the next file, and only a new key goes on', async () => {
  const { source, send, set } = await start({ valid: 1 });
  assert.deepEqual(await send(at(11)), GOOD);
  set("stopped = 'ended'");
  const calls = source.got.length;
  for (const name of [at(12), OVERWRITE]) assert.deepEqual(await send(name), STOP);
  assert.deepEqual(await send(at(12), { secret: 'x'.repeat(43) }), STOP);
  for (const text of ['stopped = NULL', "stopped = 'hold'", `stopped = NULL, version = ${VERSION}`]) assert.throws(() => set(text), /needs a new version/);
  assert.equal(source.got.length, calls);
  set(`stopped = NULL, version = ${VERSION + 1}`);
  assert.deepEqual(await send(at(12)), STOP);
  assert.deepEqual(await send(at(12), { secret: await secretOf(MASTER, OTHER, VERSION + 1) }), GOOD);
});

test('a board in hosted.json has none of these limits and states', async () => {
  const { source, env } = await start({ id: THING, stopped: 'ended' }, { NEW_FILES: undefined, NEW_MIB: 'x', DAY_MIB: '0' });
  for (const name of [PARQUET, OVERWRITE]) assert.equal((await handle(await boardPut(name), env, source.outside)).status, 200);
});

test('when a count fails a new Thing waits, and a valid one goes on', async () => {
  for (const [valid, right, line] of [[0, LATER, 'the database gave no answer'], [1, GOOD, 'a count failed']] as const) {
    const { source, env, send } = await start({ valid });
    const { THINGS } = env as { THINGS: Database };
    source.outside.random = () => 0;
    env.THINGS = { prepare: (query) => { if (query.startsWith('UPDATE')) throw new Error('canary'); return THINGS.prepare(query); } };
    log.length = 0;
    assert.deepEqual(await send(), right);
    assert.deepEqual([log, source.files.size], [[line], valid]);
  }
});

test('an allowance that is missing or wrong is our fault, so the board waits', async () => {
  for (const name of ['NEW_FILES', 'NEW_MIB', 'DAY_MIB']) for (const value of [undefined, '', '0', '-1', '1.5', '1e3', 'x', ' 5', '9'.repeat(10)]) {
    const { source, send } = await start({ valid: 1 }, { [name]: value });
    assert.deepEqual([await send(), source.got.length], [LATER, 0], `${name} ${value}`);
  }
});

test('both gateways have the same allowances, and the docs name them', () => {
  const numbers = ({ NEW_FILES, NEW_MIB, DAY_MIB }: Record<string, string>) => [NEW_FILES, NEW_MIB, DAY_MIB];
  assert.deepEqual(numbers(readSettings()), ['2000', '64', '512']);
  assert.deepEqual(numbers(readDevSettings()), numbers(readSettings()));
  const docs = readFileSync(new URL('../../docs/hosting.md', import.meta.url), 'utf8');
  for (const text of ['2,000 files or 64 MiB', '512 MiB in a day', `one file in ${COUNTED}`, `and ${NEW_DAY.toLocaleString('en')} files in a day, in UTC, with each try`, `${NEW_DAY.toLocaleString('en')} files of a new Thing`]) assert.ok(docs.includes(text), text);
});
