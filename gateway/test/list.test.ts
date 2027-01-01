// The list in the database, with the whole Worker around it. Nothing here reads the network outside of this computer.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { after, test } from 'node:test';
import { handleDevelopment } from '../src/development.ts';
import { handle, type Env } from '../src/index.ts';
import { checkOf, secretOf } from '../src/keys.ts';
import { ANSWER_MS, type Database } from '../src/list.ts';
import { PLACES } from '../../scripts/lib/places.mjs';
import { answering, startDatabase } from './database.ts';
import { COLLECTION, CREATE, HOST, ITEM, MASTER, OTHER, OVERWRITE, PARQUET, THING, VERSION, boardPut, collection, item, parquet, startSource, type Change } from './support.ts';

type Source = Awaited<ReturnType<typeof startSource>>;
const all: Source[] = [];
const start = async () => { const source = await startSource(); all.push(source); return source; };
after(() => Promise.all(all.map(({ close }) => close())));
const log: string[] = [];
const { error } = console;
console.error = (...args) => { log.push(args.join(' ')); };
after(() => { console.error = error; });

// All that a board gets, byte for byte.
const whole = async (answer: Response) => JSON.stringify([answer.status, [...answer.headers], await answer.text()]);
const codeOf = async (answer: Response) => [answer.status, /<Code>([^<]*)<\/Code>/.exec(await answer.text())?.[1]];
const sendTo = async (source: Source, database: Database | undefined, name: string, change?: Change) => handle(await boardPut(name, change), { ...source.env, THINGS: database }, source.outside);
const asOther = (name: string) => name.replaceAll(THING, OTHER);
const other = { key: OTHER };
const never = () => answering(() => new Promise(() => {}));

// Every state that a database can be in when it is of no use.
const BROKEN: [string, () => Database | undefined][] = [
  ['away', () => answering(async () => { throw new Error(`canary D1_ERROR ${MASTER}`); })],
  ['away at once', () => ({ prepare: () => { throw new Error('canary'); } })],
  ['no database', () => ({}) as Database],
  ['no tables', () => { const { sqlite, database } = startDatabase(HOST); sqlite.exec('DROP TABLE things'); return database; }],
  ['not ready', () => startDatabase(undefined).database],
  ['of another gateway', () => startDatabase('upload-dev.example.org').database],
  ['an answer with nothing', () => answering(async () => null)],
  ['an answer with other fields', () => answering(async () => ({ host: HOST }))],
  ...[0, -1, 1.5, '1', true, Number.NaN].map((version): [string, () => Database] => [`the version ${version}`, () => answering(async () => ({ host: HOST, version, stopped: null, valid: 1, day: 0, day_bytes: 0 }))]),
];

// A round with each kind of file, and each kind of request that is refused.
const ROUND = (platform: string): [string, Change][] => [
  [CREATE, {}], [CREATE, {}], [OVERWRITE, {}], [PARQUET, {}], [PARQUET, {}], [ITEM, { body: JSON.stringify(item()) }], [COLLECTION, { body: JSON.stringify(collection(platform)) }],
  [PARQUET.replace('2300', '2315'), { body: parquet('moving') }], [PARQUET, { secret: 'x'.repeat(43) }], [asOther(PARQUET), {}], [PARQUET, { date: '20200101T000000Z' }], [PARQUET, { region: 'eu-central-1' }],
  [PARQUET, { late: { authorization: undefined } }], [PARQUET, { method: 'GET' }], [COLLECTION, { body: '{}' }],
];
// Keys that are in no list.
const UNKNOWN: Change[] = [other, { ...other, secret: 'x'.repeat(43) }, { ...other, date: '20200101T000000Z' }, { ...other, region: 'eu-central-1' },
  ...['constructor', '__proto__', 'AKIAIOSFODNN7EXAMPLE', THING.toUpperCase(), `${OTHER}0`, "' OR 1=1 --"].map((key) => ({ key, secret: 'x'.repeat(43) }))];

test('a board in hosted.json gets each answer as with no database, whatever the database does', async () => {
  const rounds: string[][] = [];
  for (const [state, database] of [['none', () => undefined], ['empty', () => startDatabase(HOST).database], ['slow', never], ...BROKEN] as [string, () => Database | undefined][]) {
    const source = await start();
    const answers = [];
    const began = performance.now();
    for (const [name, change] of ROUND('https://data.example.org')) answers.push(await whole(await sendTo(source, database(), name, change)));
    if (state === 'slow') assert.ok(performance.now() - began < ANSWER_MS, 'nothing waits');
    rounds.push([...answers, ...source.got.map(({ method, path }) => `${method} ${path}`)]);
    assert.deepEqual(rounds.at(-1), rounds[0], state);
  }
  assert.ok(rounds[0].filter((line) => line.startsWith('[200')).length >= 4);
});

test('a board in hosted.json never asks the database, also with another version there', async () => {
  const source = await start();
  const { sqlite, database, asked } = startDatabase(HOST);
  sqlite.prepare('INSERT INTO things (id, version) VALUES (?, ?)').run(THING, VERSION + 1);
  for (const [name, change] of ROUND(source.env.UPSTREAM)) await sendTo(source, database, name, change);
  assert.deepEqual(asked, []);
  assert.equal((await sendTo(source, database, OVERWRITE)).status, 200);
  assert.deepEqual(await codeOf(await sendTo(source, database, OVERWRITE, { secret: await secretOf(MASTER, THING, VERSION + 1) })), [403, 'SignatureDoesNotMatch']);
});

test('with no database and with an empty one a key that is in no list gets the same answer', async () => {
  const source = await start();
  const { database } = startDatabase(HOST);
  for (const change of UNKNOWN) {
    const before = await whole(await sendTo(source, undefined, OVERWRITE, change));
    assert.match(before, /^\[403,.*(?:InvalidAccessKeyId|AccessDenied)/);
    assert.equal(await whole(await sendTo(source, database, OVERWRITE, change)), before, JSON.stringify(change));
  }
  assert.equal(source.got.length, 0);
});

test('a key that can be no UUID asks no database', async () => {
  const source = await start();
  const { database, asked } = startDatabase(HOST);
  for (const change of UNKNOWN.slice(4)) await sendTo(source, database, OVERWRITE, change);
  await sendTo(source, database, OVERWRITE, { late: { authorization: undefined } });
  await sendTo(source, database, OVERWRITE, { method: 'GET' });
  assert.deepEqual(asked, []);
  await sendTo(source, database, OVERWRITE, other);
  assert.equal(asked.length, 1);
});

test('a Thing in the database can do what one in hosted.json can, and nothing else', async () => {
  const source = await start();
  const { sqlite, database, asked } = startDatabase(HOST);
  sqlite.prepare('INSERT INTO things (id, version) VALUES (?, ?)').run(OTHER, VERSION);
  const own: Record<string, Change> = {
    [asOther(CREATE)]: {}, [asOther(OVERWRITE)]: {}, [asOther(PARQUET)]: { body: parquet('', `{"thing":{"id":"${OTHER}","mobility":"fixed"}}`) },
    [asOther(ITEM)]: { body: JSON.stringify(item({ collection: OTHER })) },
    [asOther(COLLECTION)]: { body: asOther(JSON.stringify(collection(source.env.UPSTREAM))) },
  };
  for (const [name, change] of Object.entries(own)) assert.equal((await sendTo(source, database, name, { ...change, ...other })).status, 200, name);
  // A look up and a count for each.
  assert.equal(asked.length, 2 * Object.keys(own).length);
  assert.equal(source.files.size, Object.keys(own).length);
  assert.deepEqual(source.limit.keys, Object.keys(own).map(() => OTHER));
  const refused: [string, Change, number, string][] = [
    [PARQUET, other, 403, 'AccessDenied'], [asOther(PARQUET), { ...other, secret: await secretOf(MASTER, OTHER, VERSION + 1) }, 403, 'InvalidAccessKeyId'],
    [asOther(PARQUET), { ...other, secret: await secretOf(MASTER, THING, VERSION) }, 403, 'InvalidAccessKeyId'],
    // Nobody gave a yes for its trips.
    [asOther(PARQUET), { ...other, body: parquet('', `{"thing":{"id":"${OTHER}","mobility":"moving"}}`) }, 400, 'ObjectNotAccepted'],
  ];
  for (const [name, change, status, code] of refused) assert.deepEqual(await codeOf(await sendTo(source, database, name, change)), [status, code]);
  // A new version ends the old key with the next file.
  sqlite.prepare('UPDATE things SET version = ? WHERE id = ?').run(VERSION + 1, OTHER);
  assert.deepEqual(await codeOf(await sendTo(source, database, asOther(OVERWRITE), other)), [403, 'InvalidAccessKeyId']);
  assert.equal((await sendTo(source, database, asOther(OVERWRITE), { ...other, secret: await secretOf(MASTER, OTHER, VERSION + 1) })).status, 200);
});

test('when the database does not say, a board that is in no other list waits and never stops', async () => {
  const source = await start();
  const good = { host: HOST, version: VERSION, stopped: null, valid: 1, day: 0, day_bytes: 0 };
  const lines = [{ stopped: 'other' }, { stopped: undefined }, { stopped: 0 }, { valid: 2 }, { valid: null }, { valid: '1' }, { day: null }, { day_bytes: 1.5 }].map((more): [string, () => Database] => [JSON.stringify(more), () => answering(async () => ({ ...good, ...more }))]);
  for (const [state, database] of [...BROKEN, ...lines]) {
    log.length = 0;
    const answer = await whole(await sendTo(source, database(), asOther(OVERWRITE), other));
    assert.match(answer, /^\[503,.*ServiceUnavailable/, state);
    assert.ok(!answer.includes('canary'));
    assert.deepEqual(log, ['the database gave no answer'], state);
  }
  assert.equal(source.got.length, 0);
});

test('a slow database has two seconds, which leaves source.coop its 25', async (t) => {
  const source = await start();
  const request = await boardPut(asOther(OVERWRITE), other);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const late of [false, true]) {
    let answer = (_: Record<string, unknown>) => {};
    let asked = () => {};
    const isAsked = new Promise<void>((done) => { asked = done; });
    const database = answering(() => new Promise((done) => { answer = done; asked(); }));
    const got = handle(request.clone(), { ...source.env, THINGS: database }, source.outside);
    await isAsked;
    t.mock.timers.tick(ANSWER_MS - 1);
    if (late) t.mock.timers.tick(1);
    answer({ host: HOST, version: VERSION, stopped: null, valid: 1, day: 0, day_bytes: 0, bytes: 0, tried: 0, moves: null, waits: null, moved: null, moved_day: 0, moved_files: 0, is_paused: 0 });
    assert.equal((await got).status, late ? 503 : 200);
  }
  // The look up and the count, and then the upload.
  assert.ok(2 * ANSWER_MS + 25_000 < 30_000);
});

test('no gateway takes anything from the database of the other', async () => {
  const source = await start();
  const { account, development } = PLACES;
  const PREFIX = `${development.product}/${development.folders[0]}`;
  const made = async (host: string): Promise<Env> => { const env = { ...source.env, HOSTNAME: host, BUCKET: account, PREFIX }; return { ...env, SETTINGS_CHECK: await checkOf(MASTER, env) }; };
  const DEV = 'upload-dev.example.org';
  const [mine, theirs] = [HOST, DEV].map((host) => {
    const { sqlite, database } = startDatabase(host);
    sqlite.prepare('INSERT INTO things (id, version) VALUES (?, ?)').run(OTHER, VERSION);
    return database;
  });
  const send = async (host: string, database: Database) => {
    const change = { ...other, path: `/${account}/${PREFIX}/${asOther(OVERWRITE).replaceAll('=', '%3D')}`, headers: { host }, url: `https://${host}/${account}/${PREFIX}/${asOther(OVERWRITE).replaceAll('=', '%3D')}` };
    return (await handleDevelopment(await boardPut(OVERWRITE, change), { ...await made(host), THINGS: database }, source.outside)).status;
  };
  // Even with one master secret the line in the database tells the two apart.
  assert.deepEqual([await send(HOST, mine), await send(DEV, theirs), await send(HOST, theirs), await send(DEV, mine)], [200, 200, 503, 503]);
});

test('the tables keep a version that only rises, and each line for good', () => {
  const { sqlite } = startDatabase(HOST);
  const add = (id: string, version: unknown, how = 'INSERT') => sqlite.prepare(`${how} INTO things (id, version) VALUES (?, ?)`).run(id, version as number);
  add(OTHER, VERSION);
  for (const how of ['INSERT', 'INSERT OR REPLACE', 'REPLACE', 'INSERT OR IGNORE']) for (const version of [VERSION - 1, VERSION, VERSION + 1]) assert.throws(() => add(OTHER, version, how), /never replaced/, `${how} ${version}`);
  assert.throws(() => sqlite.exec(`INSERT INTO things (id, version) VALUES ('${OTHER}', ${VERSION + 1}) ON CONFLICT DO UPDATE SET version = excluded.version`), /never replaced/);
  for (const change of [`UPDATE things SET version = ${VERSION - 1}`, `UPDATE things SET id = '${THING}'`, 'UPDATE things SET version = 0', "UPDATE things SET version = 'x'", 'DELETE FROM things']) assert.throws(() => sqlite.exec(change), undefined, change);
  for (const [id, version] of [[THING.toUpperCase(), 1], [THING.slice(1), 1], [`${THING} `, 1], [THING, 0], [THING, 1.5], [THING, null]]) assert.throws(() => add(id as string, version), undefined, `${id} ${version}`);
  sqlite.exec(`UPDATE things SET version = ${VERSION + 1}`);
  assert.deepEqual({ ...sqlite.prepare('SELECT * FROM things').get() }.version, VERSION + 1);
  assert.throws(() => sqlite.exec(`INSERT INTO gateway (one, host) VALUES (2, 'x')`));
});

test('only three files ask the database, and a file of a board changes nothing but counts and what its next one needs', () => {
  const folder = new URL('../src/', import.meta.url);
  const code = Object.fromEntries(readdirSync(folder).map((name) => [name, readFileSync(new URL(name, folder), 'utf8')]));
  assert.deepEqual(Object.keys(code).filter((name) => /\.prepare\(|\bSELECT\b/.test(code[name])), ['desk.ts', 'list.ts', 'report.ts']);
  assert.equal(code['report.ts'].match(/\.prepare\(/), null, 'by the function of list.ts');
  // desk.ts asks by the function of list.ts, and only its own export leads there.
  assert.doesNotMatch(code['desk.ts'], /\.(?:prepare|exec|batch|run)\(|\b(?:DROP|ALTER|REPLACE)\b/);
  assert.deepEqual([...code['desk.ts'].matchAll(/\b(?:INSERT INTO|DELETE FROM|UPDATE) (?!SET)(\w+)/g)].map(([text]) => text), ['DELETE FROM passes', 'INSERT INTO passes', 'UPDATE things', 'INSERT INTO things', 'UPDATE things']);
  assert.doesNotMatch(code['list.ts'], /\b(?:INSERT|DELETE|REPLACE|DROP|ALTER)\b|\.(?:exec|batch|run)\(/);
  const changes = [...code['list.ts'].matchAll(/UPDATE things SET ([^]*?)\bWHERE id = \?1/g)].map(([, set]) => [...set.matchAll(/(\w+) = /g)].map(([, field]) => field));
  assert.deepEqual([changes, code['list.ts'].match(/\bUPDATE\b/g)?.length], [[['files', 'bytes', 'pair', 'new_changes', 'new_day'], ['day_bytes', 'day'], ['tried', 'tried_at'], ['moved', 'moved_files', 'moved_day']], 4]);
  // A value is never put into the text of a question.
  // The parts of desk.ts that stand in both of its questions for a key are fixed texts too.
  for (const name of ['list.ts', 'desk.ts']) assert.doesNotMatch(code[name].replaceAll(/\$\{(?:MAY|NOTICE|TRIPS_NOTICE|START)\}/g, ''), /(?:SELECT|WHERE|JOIN)[^'`]*\$\{/, name);
  assert.match(code['desk.ts'], /\nconst MAY = `[^`$]*`;\n(?:\/\/.*\n)*const NOTICE = '[^']*';\nconst TRIPS_NOTICE = '[^']*';\nconst START = '[^']*';\n/);
});
