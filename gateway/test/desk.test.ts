// The inner side of the desk, docs/desk.md. The tests of the page and its Worker are in desk/test/.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { PASS, PASSES, UNUSED, handleDesk } from '../src/desk.ts';
import { handleDeskOfDevelopment } from '../src/development.ts';
import worker, { handle, type Env } from '../src/index.ts';
import { checkOf, secretOf } from '../src/keys.ts';
import type { Database } from '../src/list.ts';
import { PLACES } from '../../scripts/lib/places.mjs';
import { answering, startDatabase } from './database.ts';
import { CREATE, FOLDER, HOST, MASTER, NOW, OTHER, OVERWRITE, THING, boardPut, startSource as startOne, type Change } from './support.ts';

const hash = (text: string) => createHash('sha256').update(text).digest('hex');
const [MINE, THEIRS] = [hash('canary-receipt-1'), hash('canary-receipt-2')];
const NOTHING = [200, {}];
const all: { close: () => Promise<void> }[] = [];
after(() => Promise.all(all.map(({ close }) => close())));
const startSource = async () => { const source = await startOne(); all.push(source); return source; };
const log: string[] = [];
console.error = (...parts) => { log.push(parts.join(' ')); };
console.log = console.error;

const start = async ({ isOpen = 1, ...more }: Partial<Env> & { isOpen?: number } = {}) => {
  const source = await startSource();
  const { sqlite, database, asked } = startDatabase(HOST);
  sqlite.prepare('UPDATE gateway SET is_open = ?').run(isOpen);
  const env: Env = { ...source.env, THINGS: database, ...more };
  const ask = async (path: string, body: object = {}, method = 'POST') => {
    const answer = await handleDesk(new Request(`https://desk.internal${path}`, { method, body: method === 'POST' ? JSON.stringify({ gateway: HOST, ...body }) : undefined }), env, source.outside);
    assert.equal(answer.headers.get('cache-control'), 'no-store');
    return [answer.status, await answer.json()] as [number, any];
  };
  const pass = (receipt = MINE, thing = OTHER) => ask('/pass', { thing, receipt, notice: 1 });
  const key = (receipt = MINE, thing = OTHER, known = false) => ask('/key', { thing, receipt, known });
  const line = (thing = OTHER) => { const found = sqlite.prepare('SELECT * FROM things WHERE id = ?').get(thing); return found && { ...found }; };
  const put = async (name: string, secret: string, change: Change = {}) => (await handle(await boardPut(name.replaceAll(THING, OTHER), { key: OTHER, secret, ...change }), env, source.outside));
  return { source, env, sqlite, asked, ask, pass, key, line, put, later: (seconds: number) => { source.clock.now += seconds * 1000; } };
};

test('the desk is closed until the owner opens it, and nothing comes in', async () => {
  const closed = await start({ isOpen: 0 });
  assert.deepEqual(startDatabase(HOST).sqlite.prepare('SELECT is_open FROM gateway').get()?.is_open, 0);
  assert.deepEqual(await closed.ask('/state'), [200, { state: 'closed' }]);
  assert.deepEqual(await closed.pass(), [200, { state: 'closed' }]);
  assert.equal(closed.sqlite.prepare('SELECT count(*) AS n FROM passes').get()?.n, 0);

  // The switch counts at once, also for a person who was on the page before it.
  const open = await start();
  assert.deepEqual(await open.ask('/state'), [200, { state: 'open' }]);
  assert.deepEqual(await open.pass(), [200, { state: 'open' }]);
  open.sqlite.exec('UPDATE gateway SET is_open = 0');
  assert.deepEqual(await open.key(), NOTHING);
  assert.equal(open.line(), undefined);
  open.sqlite.exec('UPDATE gateway SET is_open = 1');
  assert.equal(typeof (await open.key())[1].secret, 'string');
});

test('the key comes once, and the board can use it', async () => {
  const { source, pass, key, line, ask, put, sqlite } = await start();
  assert.deepEqual(await key(), NOTHING);
  await pass();
  assert.deepEqual(await ask('/look', { thing: OTHER, receipt: MINE }), [200, { pass: true }]);
  assert.deepEqual(await ask('/look', { thing: OTHER, receipt: THEIRS }), [200, { pass: false }]);
  assert.deepEqual(await key(THEIRS), NOTHING);
  const [status, { secret, ...more }] = await key();
  const version = Number(new Date(NOW).toISOString().replace(/\D/g, '').slice(0, 14));
  assert.deepEqual([status, secret, more], [200, await secretOf(MASTER, OTHER, version), {}]);
  assert.deepEqual(line(), { id: OTHER, version, stopped: null, valid: 0, files: 0, bytes: 0, day: 0, day_bytes: 0, receipt: MINE, notice: 1, made: Math.floor(NOW / 1000) });
  for (const receipt of [MINE, MINE, THEIRS]) assert.deepEqual(await key(receipt), NOTHING);
  // The key is in no line of the database.
  for (const table of ['things', 'passes', 'gateway']) assert.ok(!JSON.stringify(sqlite.prepare(`SELECT * FROM ${table}`).all()).includes(secret));
  assert.equal((await put(OVERWRITE, secret)).status, 200);
  assert.equal(source.files.size, 1);
});

test('a key that ended in hosted.json stays so when the Thing comes back by the desk', async () => {
  const { source, pass, key, put } = await start();
  // It was in the file until a deploy a moment ago.
  const old = await secretOf(MASTER, OTHER, Number(new Date(NOW).toISOString().replace(/\D/g, '').slice(0, 14)) - 1);
  source.outside.hosted = { ...source.outside.hosted, [OTHER]: 20261027090506 };
  assert.equal((await put(OVERWRITE, old)).status, 200);
  delete source.outside.hosted[OTHER];
  assert.equal((await put(OVERWRITE, old)).status, 403);
  await pass();
  const [, { secret }] = await key();
  assert.deepEqual([(await put(OVERWRITE, old)).status, (await put(OVERWRITE, secret)).status], [403, 200]);
});

test('two requests at the same moment give one key', async () => {
  const same = await start();
  await same.pass();
  const twice = await Promise.all(Array.from({ length: 8 }, () => same.key()));
  assert.equal(twice.filter(([, { secret }]) => secret).length, 1);

  const two = await start();
  await two.pass();
  await two.pass(THEIRS);
  const each = await Promise.all([two.key(), two.key(THEIRS), two.key(), two.key(THEIRS)]);
  assert.equal(each.filter(([, { secret }]) => secret).length, 1);
  // The pass of the other phone is gone too.
  assert.deepEqual(await two.ask('/look', { thing: OTHER, receipt: THEIRS }), [200, { pass: false }]);
});

test('a lost answer costs the same phone one more visit, and the key before it ends', async () => {
  const { pass, key, line, put, later } = await start();
  await pass();
  const [, { secret: first }] = await key();
  // In the same second no version is higher.
  await pass();
  assert.deepEqual(await key(), NOTHING);
  later(1);
  const [, { secret: second }] = await key();
  assert.ok(second && second !== first);
  const change = { date: '20261027T090508Z' };
  assert.equal((await put(OVERWRITE, first, change)).status, 403);
  assert.equal((await put(OVERWRITE, second, change)).status, 200);
  // Now the board used it, so nobody gets another one, at any time.
  const before = line();
  for (const receipt of [MINE, THEIRS]) for (const seconds of [1, UNUSED + 1]) {
    later(seconds);
    await pass(receipt);
    assert.deepEqual(await key(receipt), NOTHING);
  }
  assert.deepEqual(line(), before);
});

test('a place that no board used can be given to another phone after a day', async () => {
  const { pass, key, later, line, sqlite } = await start();
  await pass();
  await key();
  await pass(THEIRS);
  later(UNUSED - 1 - PASS);
  await pass(THEIRS);
  later(PASS - 1);
  assert.deepEqual(await key(THEIRS), NOTHING);
  later(2);
  await pass(THEIRS);
  assert.equal(typeof (await key(THEIRS))[1].secret, 'string');
  assert.equal(line()?.receipt, THEIRS);
  for (const state of ["stopped = 'hold'", "stopped = 'ended'"]) {
    sqlite.exec(`UPDATE things SET ${state}`);
    later(UNUSED + 1);
    for (const receipt of [MINE, THEIRS]) { await pass(receipt); assert.deepEqual(await key(receipt), NOTHING, state); }
  }
});

test('a Thing that has a place gets no key, and the page does not tell it', async () => {
  const { pass, key, line, sqlite, asked, later } = await start();
  const NEW = '11111111-2222-4333-8444-555555555555';
  // One that the owner put into the table has no receipt.
  sqlite.prepare('INSERT INTO things (id, version) VALUES (?, 1)').run(OTHER);
  later(UNUSED + 1);
  const answers = [];
  const questions = [];
  for (const thing of [THING, OTHER, NEW]) {
    asked.length = 0;
    answers.push(JSON.stringify(await pass(MINE, thing)));
    questions.push(asked.join());
  }
  assert.deepEqual([new Set(answers).size, new Set(questions).size], [1, 1]);
  // In hosted.json, in the table, and public in another way.
  assert.deepEqual([await key(MINE, THING), await key(MINE, OTHER), await key(MINE, NEW, true)], [NOTHING, NOTHING, NOTHING]);
  assert.deepEqual([line(THING), line(OTHER)?.version, line(NEW)], [undefined, 1, undefined]);
});

test('a pass ends after an hour, and a day has room for so many', async () => {
  const { pass, key, later, ask, sqlite, source } = await start({ NEW_PLACES: '2' });
  await pass();
  later(PASS);
  assert.deepEqual(await key(), NOTHING);
  const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  await Promise.all([1, 2, 3, 4].map((n) => pass(MINE, id(n))));
  // The old one was taken away.
  assert.equal(sqlite.prepare('SELECT count(*) AS n FROM passes').get()?.n, 4);
  const keys = await Promise.all([1, 2, 3, 4].map((n) => key(MINE, id(n))));
  assert.equal(keys.filter(([, { secret }]) => secret).length, 2);
  assert.deepEqual(await ask('/state'), [200, { state: 'full' }]);
  assert.deepEqual(await pass(MINE, id(5)), [200, { state: 'full' }]);
  source.clock.now = Date.UTC(2026, 9, 28);
  assert.deepEqual(await ask('/state'), [200, { state: 'open' }]);
  const add = sqlite.prepare('INSERT INTO passes VALUES (?, ?, 1, ?)');
  for (let n = 0; n < PASSES; n += 1) add.run(id(n), THEIRS, source.clock.now / 1000);
  assert.deepEqual(await ask('/state'), [200, { state: 'full' }]);
});

test('each fault of ours is a 503 with nothing in it, and the log has fixed words', async () => {
  const good = { thing: OTHER, receipt: MINE, known: false, notice: 1 };
  const broken: [string, Partial<Env>, object?][] = [
    ['a wrong master secret', { MASTER_SECRET: 'canary-wrong' }], ['no check', { SETTINGS_CHECK: '' }], ['no database', { THINGS: undefined }],
    ['a database that fails', { THINGS: answering(async () => { throw new Error('canary-database'); }) }], ['an empty database', { THINGS: answering(async () => null) }],
    ['the database of the other side', { THINGS: startDatabase('upload-dev.example.org').database }], ['no limit', { NEW_PLACES: undefined }], ['a wrong limit', { NEW_PLACES: 'x' }],
    ['the desk of the other side', {}, { gateway: 'upload-dev.example.org' }], ['a desk with no name', {}, { gateway: undefined }],
    ['no UUID', {}, { thing: 'x' }], ['a receipt that is none', {}, { receipt: 'canary-receipt-1' }],
  ];
  for (const [what, env, body] of broken) {
    const { ask } = await start(env);
    for (const path of ['/pass', '/look', '/key']) {
      log.length = 0;
      assert.deepEqual(await ask(path, { ...good, ...body }), [503, {}], `${what} ${path}`);
      assert.deepEqual(log, ['the desk got no answer'], what);
    }
  }
  const { ask } = await start();
  log.length = 0;
  for (const [path, body, method] of [['/', good], ['/key', { ...good, known: undefined }], ['/pass', { ...good, notice: 'x' }], ['/key', good, 'GET']] as [string, object, string?][]) assert.deepEqual(await ask(path, body, method), [503, {}], path);
  assert.ok(log.every((line) => line === 'the desk got no answer'));
});

test('no log and no answer but the one has the key', async () => {
  log.length = 0;
  const { pass, key, ask } = await start();
  const answers = [await pass()];
  const [, { secret }] = await key();
  answers.push(await key(), await pass(), await ask('/state'), await ask('/look', { thing: OTHER, receipt: MINE }), await key('x'));
  assert.ok(secret.length > 40 && !JSON.stringify(answers).includes(secret));
  assert.ok(!log.join().includes(secret));
  assert.doesNotMatch(readFileSync(new URL('../src/desk.ts', import.meta.url), 'utf8'), /console\.(?!error\('the desk got no answer'\))|writeDataPoint|waitUntil|caches/);
});

test('the address for boards never leads to the desk', async () => {
  const { env, source } = await start();
  for (const path of ['/state', '/pass', '/look', '/key', '/Desk', '/desk']) for (const method of ['GET', 'POST']) {
    const answer = await handle(new Request(`https://${HOST}${path}`, { method, body: method === 'POST' ? JSON.stringify({ gateway: HOST, thing: OTHER, receipt: MINE, known: false }) : undefined }), env, source.outside);
    assert.ok(answer.status >= 400 && !(await answer.text()).includes('secret'), path);
  }
  assert.deepEqual(Object.keys(worker), ['fetch']);
});

test('the gateway says the same about a Thing of the database as about one it does not know', async () => {
  const { env, source, pass, key } = await start();
  await pass();
  const [, { secret }] = await key();
  const wrong: [string, Change][] = [
    ['a wrong key', {}], ['a wrong region', { region: 'eu-west-1' }], ['an old time', { date: '20200101T000000Z' }], ['a header that is not signed', { late: { 'if-none-match': '*' } }],
    ['another folder', { path: `${FOLDER}x` }], ['a wrong hash', { headers: { 'x-amz-content-sha256': 'x' } }],
  ];
  const answerTo = async (id: string, change: Change) => {
    const answer = await handle(await boardPut(OVERWRITE.replace(THING, id), { key: id, secret: 'x'.repeat(43), ...change }), env, source.outside);
    return [answer.status, (await answer.text()).replaceAll(id, 'id'), ...answer.headers];
  };
  for (const [what, change] of wrong) assert.deepEqual(await answerTo(OTHER, change), await answerTo('11111111-2222-4333-8444-555555555555', change), what);
  // The board itself still hears what is wrong.
  const own = async (change: Change) => (await handle(await boardPut(CREATE.replace(THING, OTHER), { key: OTHER, secret, ...change }), env, source.outside)).text();
  assert.match(await own({ date: '20200101T000000Z' }), /RequestTimeTooSkewed/);
  assert.match(await own({ region: 'eu-west-1' }), /AuthorizationHeaderMalformed/);
});

test('the desk of development gives no key to a Thing of production, and none of the gateway of production', async () => {
  const source = await startSource();
  const { account, development } = PLACES;
  const env = async (place: Partial<Env>): Promise<Env> => { const all = { ...source.env, ...place }; return { ...all, SETTINGS_CHECK: await checkOf(MASTER, all) }; };
  const ask = async (given: Env, thing: string) => {
    const { sqlite, database } = startDatabase(HOST);
    sqlite.exec('UPDATE gateway SET is_open = 1');
    sqlite.prepare('INSERT INTO passes VALUES (?, ?, 1, ?)').run(thing, MINE, Math.floor(NOW / 1000));
    const answer = await handleDeskOfDevelopment(new Request('https://desk.internal/key', { method: 'POST', body: JSON.stringify({ gateway: HOST, thing, receipt: MINE, known: false }) }),
      { ...given, THINGS: database as Database }, { ...source.outside, hosted: {} }, { [THING]: 1 });
    return [answer.status, Object.keys(await answer.json() as object)];
  };
  const own = await env({ BUCKET: account, PREFIX: `${development.product}/${development.folders[0]}` });
  assert.deepEqual([await ask(own, OTHER), await ask(own, THING), await ask(await env({}), OTHER)], [[200, ['secret']], [200, []], [503, []]]);
});
