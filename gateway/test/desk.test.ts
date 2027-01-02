// The inner side of the desk, docs/desk.md. The tests of the page and its Worker are in desk/test/.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { PASS, PASSES, TRIED, UNUSED, handleDesk } from '../src/desk.ts';
import { linesOf, openDoubts } from '../database.mjs';
import { handleDeskOfDevelopment } from '../src/development.ts';
import worker, { handle, type Env } from '../src/index.ts';
import { checkOf, secretOf } from '../src/keys.ts';
import type { Database } from '../src/list.ts';
import { nextVersion } from '../../scripts/lib/hosting.mjs';
import { PLACES } from '../../scripts/lib/places.mjs';
import { answering, startDatabase } from './database.ts';
import { CREATE, FOLDER, HOST, MASTER, NOW, OTHER, OVERWRITE, THING, VERSION, amzDate, boardPut, parquet, startSource as startOne, type Change } from './support.ts';

const hash = (text: string) => createHash('sha256').update(text).digest('hex');
const [MINE, THEIRS] = [hash('canary-yes-1'), hash('canary-yes-2')];
const NOTHING = [200, {}];
// A data file of this moment.
const fileOfToday = (ms: number) => { const [year, month, day] = new Date(ms).toISOString().slice(0, 10).split('-'); return `thing=${THING}/year=${year}/month=${month}/day=${day}/data_0000.parquet`; };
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
  const pass = (yes = MINE) => ask('/pass', { yes, notice: 1 });
  const key = (yes = MINE, thing = OTHER, known = false) => ask('/key', { thing, yes, known });
  const line = (thing = OTHER) => { const found = sqlite.prepare('SELECT * FROM things WHERE id = ?').get(thing); return found && { ...found }; };
  const put = async (name: string, secret: string, change: Change = {}) => (await handle(await boardPut(name.replaceAll(THING, OTHER), { key: OTHER, secret, ...change }), env, source.outside));
  return { source, env, sqlite, asked, ask, pass, key, line, put, later: (seconds: number) => { source.clock.now += seconds * 1000; } };
};

test('the desk is closed until the owner opens it, and nothing comes in', async () => {
  const closed = await start({ isOpen: 0 });
  assert.deepEqual(startDatabase(HOST).sqlite.prepare('SELECT is_open FROM gateway').get()?.is_open, 0);
  assert.deepEqual(await closed.ask('/state'), [200, { state: 'closed', moving: 'closed' }]);
  assert.deepEqual(await closed.pass(), [200, { state: 'closed' }]);
  assert.equal(closed.sqlite.prepare('SELECT count(*) AS n FROM passes').get()?.n, 0);

  // The switch counts at once, also for a person who was on the page before it.
  const open = await start();
  assert.deepEqual(await open.ask('/state'), [200, { state: 'open', moving: 'closed' }]);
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
  assert.deepEqual(await ask('/look', { yes: MINE }), [200, { pass: true }]);
  assert.deepEqual(await ask('/look', { yes: THEIRS }), [200, { pass: false }]);
  assert.deepEqual(await key(THEIRS), NOTHING);
  const [status, { secret, ...more }] = await key();
  const version = Number(new Date(NOW).toISOString().replace(/\D/g, '').slice(0, 14));
  assert.deepEqual([status, secret, more], [200, await secretOf(MASTER, OTHER, version), { for: 'fixed' }]);
  assert.deepEqual(line(), { id: OTHER, version, stopped: null, valid: 0, pair: null, files: 0, bytes: 0, day: 0, day_bytes: 0, yes: MINE, notice: 1, made: Math.floor(NOW / 1000), checked: 0, faults: 0, waits: null, moves: null, moves_notice: null, tried: 0, tried_at: null, moved: null, moved_day: 0, moved_files: 0, new_day: 0, new_changes: 0 });
  for (const yes of [MINE, MINE, THEIRS]) assert.deepEqual(await key(yes), NOTHING);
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

test('a Thing that had a key or an entry stays ended after each deploy, and the files of a board go on', async () => {
  const { source, env, pass, key, put, line, later, sqlite, asked } = await start();
  const deploy = (used: Parameters<typeof linesOf>[0]) => { for (const command of linesOf(used)) sqlite.exec(command); };
  const change = () => ({ date: amzDate(source.clock.now) });
  const NEW = '11111111-2222-4333-8444-555555555555';
  await pass();
  const [, { secret: first }] = await key();
  assert.equal((await put(OVERWRITE, first)).status, 200);
  // A maintainer gives it a new key on purpose, with host-thing.mjs, and a deploy.
  const version = nextVersion(0, NOW + 1000);
  const second = await secretOf(MASTER, OTHER, version);
  deploy({ ended: [[OTHER, version]], taken: [NEW] });
  source.outside.hosted = { ...source.outside.hosted, [OTHER]: version };
  assert.deepEqual([(await put(OVERWRITE, first)).status, (await put(OVERWRITE, second)).status], [403, 200]);
  // The line is taken out to end that key, and a deploy.
  delete source.outside.hosted[OTHER];
  deploy({ ended: [[OTHER, version]], taken: [NEW] });
  assert.deepEqual([(await put(OVERWRITE, first)).status, (await put(OVERWRITE, second)).status], [403, 403]);
  assert.equal(line()?.stopped, 'ended');
  // Nobody gets it at the desk again, also much later. The same for one that has an entry, or had one.
  for (const seconds of [1, UNUSED + 1]) for (const [thing, yes] of [[OTHER, MINE], [OTHER, THEIRS], [NEW, MINE]]) {
    later(seconds);
    await pass(yes);
    assert.deepEqual(await key(yes, thing), NOTHING);
  }
  // A new key on purpose still works, with the line alone.
  source.state.minutes += (source.clock.now - NOW) / 60_000;
  const third = nextVersion(version, source.clock.now);
  source.outside.hosted[OTHER] = third;
  deploy({ ended: [[OTHER, third]], taken: [NEW] });
  assert.equal((await put(OVERWRITE, await secretOf(MASTER, OTHER, third), change())).status, 200);
  // The board of a Thing that was in hosted.json all the time has the same line, and its files never ask for it.
  deploy({ ended: [[OTHER, third], [THING, VERSION]], taken: [NEW] });
  assert.equal(line(THING)?.stopped, 'ended');
  asked.length = 0;
  assert.equal((await handle(await boardPut(OVERWRITE, change()), env, source.outside)).status, 200);
  assert.deepEqual(asked, []);
});

test('a Thing of the desk that gets an entry goes on, and a deploy stops and names it when that entry speaks against it', async () => {
  const { pass, key, put, line, sqlite } = await start();
  const deploy = (used: Parameters<typeof linesOf>[0]) => { for (const command of linesOf(used)) sqlite.exec(command); };
  await pass();
  const [, { secret }] = await key();
  const before = line();
  deploy({ ended: [], taken: [OTHER] });
  assert.deepEqual([line(), (await put(OVERWRITE, secret)).status], [before, 200]);
  // The entry names another store, or was taken out. A person has to decide, and nothing is written before that.
  const wrangler = (args: string[]) => [{ results: sqlite.prepare(args.at(-1)!).all() }];
  const doubts = (kind = 'production', host = HOST) => openDoubts(wrangler, { name: 'x', host, kind }, [], { ...many(900), [OTHER]: 'its entry was taken out' }, 'Nothing is deployed.');
  const many = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`00000000-0000-4000-9000-${String(i).padStart(12, '0')}`, 'x']));
  assert.throws(() => doubts(), (e: Error) => {
    assert.match(e.message, new RegExp(`^Nothing is deployed\\. No place was ended\\. .* in use at ${HOST.replaceAll('.', '\\.')}, `));
    assert.equal(e.message.split('\n')[1], `  ${OTHER}, its entry was taken out`);
    for (const task of ['hold', 'free', 'end']) assert.ok(e.message.includes(`npm run desk:${task} -- <uuid>`));
    return !e.message.includes('00000000-');
  });
  assert.throws(() => doubts('development'), /npm run desk:end:dev -- <uuid>/);
  assert.deepEqual([line()?.stopped, (await put(OVERWRITE, secret)).status], [null, 200]);
  // On hold the deploy goes on and leaves it so, and after an end it has nothing to say.
  for (const state of ['hold', 'ended']) {
    sqlite.prepare('UPDATE things SET stopped = ? WHERE id = ?').run(state, OTHER);
    log.length = 0;
    doubts();
    deploy({ ended: [], taken: [OTHER] });
    assert.deepEqual([line()?.stopped, log.join()], [state, state === 'hold' ? `${OTHER} stays on hold at ${HOST}, since its entry was taken out` : '']);
  }
  assert.equal((await put(OVERWRITE, secret)).status, 403);
  // A Thing whose key is or was in hosted.json ends with a deploy, also one on hold.
  const hold = await start();
  await hold.pass();
  await hold.key();
  hold.sqlite.exec("UPDATE things SET stopped = 'hold'");
  for (const command of linesOf({ ended: [[OTHER, 1]], taken: [] })) hold.sqlite.exec(command);
  assert.equal(hold.line()?.stopped, 'ended');
  // Many Things go in some commands, and a second deploy changes nothing.
  const keys = Array.from({ length: 1001 }, (_, n): [string, number] => [`00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, n + 1]);
  assert.equal(linesOf({ ended: keys, taken: [] }).length, 3);
  const all = () => JSON.stringify(sqlite.prepare('SELECT * FROM things ORDER BY id').all());
  deploy({ ended: keys, taken: [OTHER] });
  const once = all();
  deploy({ ended: keys, taken: [OTHER] });
  assert.deepEqual([all() === once, JSON.parse(once).length], [true, 1002]);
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
  // The pass of the one that got none is no use either.
  two.later(1);
  assert.deepEqual([await two.key(), await two.key(THEIRS)], [NOTHING, NOTHING]);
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

test('each key says for which place it is, by the last yes, whatever happens after it', async () => {
  const set = (text: string) => (desk: Awaited<ReturnType<typeof startTrips>>) => { desk.sqlite.exec(text); };
  const after = { nothing: set(''), 'a hold': set("UPDATE things SET stopped = 'hold'"), 'an end': set("UPDATE things SET stopped = 'ended'"), 'a page for trips that closed': set('UPDATE gateway SET is_trips_open = 0'),
    'a desk that closed': set('UPDATE gateway SET is_open = 0'), 'a day that is full': set('UPDATE gateway SET places = 0') };
  // The key before this one, and the yes of this hour. With two of them the last page counts.
  for (const before of ['none', 'pass', 'trips'] as const) for (const [first, last] of [[null, 'pass'], [null, 'trips'], ['trips', 'pass'], ['pass', 'trips']] as const) for (const [what, happen] of Object.entries(after)) {
    const name = `${before}, ${first}, ${last}, ${what}`;
    const desk = await startTrips();
    const { key, move, later, begin } = desk;
    if (before !== 'none') { await desk[before](); assert.equal((await key())[1].for, before === 'pass' ? 'fixed' : 'trips', name); }
    const old = (await move())[1].moves;
    later(1000);
    if (first) await desk[first]();
    await desk[last]();
    const time = old ?? begin();
    const [status, body] = await key();
    happen(desk);
    assert.deepEqual([status, Object.keys(body), body.for], [200, ['secret', 'for'], last === 'pass' ? 'fixed' : 'trips'], name);
    // The question that an app has for a desk from before agrees. A place that is on hold or ended names no time.
    assert.deepEqual(await move(), last === 'trips' && !/hold|end$/.test(what) ? [200, { moves: time }] : NOTHING, name);
  }
});

test('a refused key says nothing about a place, also on a day that is full and when the desk closed after the yes', async () => {
  for (const page of ['pass', 'trips'] as const) for (const text of ['places = 0', 'is_open = 0']) {
    const { key, sqlite, line, ...desk } = await startTrips();
    await desk[page]();
    sqlite.exec(`UPDATE gateway SET ${text}`);
    assert.deepEqual([await key(), line()], [NOTHING, undefined]);
    sqlite.exec('UPDATE gateway SET places = 25, is_open = 1');
    assert.equal((await key())[1].for, page === 'pass' ? 'fixed' : 'trips');
  }
  // The page for trips that closed takes its own yes along, and never the one for a fixed sensor.
  for (const page of ['pass', 'trips'] as const) {
    const { key, sqlite, ...desk } = await startTrips();
    await desk[page]();
    sqlite.exec('UPDATE gateway SET is_trips_open = 0');
    assert.equal((await key())[1].for, page === 'pass' ? 'fixed' : undefined);
  }
});

test('another phone that gets the place hears for which place its own key is', async () => {
  for (const [mine, theirs] of [['trips', 'pass'], ['pass', 'trips']] as const) {
    const { key, later, ...desk } = await startTrips();
    await desk[mine]();
    await key();
    later(UNUSED);
    await desk[theirs](THEIRS);
    assert.equal((await key(THEIRS))[1].for, theirs === 'pass' ? 'fixed' : 'trips');
  }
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
  assert.equal(line()?.yes, THEIRS);
  for (const state of ["stopped = 'hold'", "stopped = 'ended'"]) {
    sqlite.exec(`UPDATE things SET ${state}`);
    later(UNUSED + 1);
    for (const receipt of [MINE, THEIRS]) { await pass(receipt); assert.deepEqual(await key(receipt), NOTHING, state); }
  }
});

test('the guide names each field that is kept of a Thing', () => {
  const guide = readFileSync(new URL('../../docs/desk.md', import.meta.url), 'utf8');
  const [, table] = /\*\*What is kept\.\*\*[^]*?\n\n([^]*?)\n\n/.exec(guide) ?? [];
  const named = table.split('\n').slice(2).flatMap((row) => [...row.split(' | ')[1].matchAll(/`(\w+)`/g)].map(([, field]) => field));
  const fields = startDatabase(HOST).sqlite.prepare('SELECT name FROM pragma_table_info(?)').all('things').map(({ name }) => name);
  assert.deepEqual(named.sort(), fields.sort());
});

test('a place whose first files have to wait is in use, and its wait stays with each new key', async () => {
  const { source, pass, key, later, line, put, sqlite } = await start();
  source.state.minutes = 7 * 24 * 60;
  const time = Math.floor(source.clock.now / 900_000) * 900;
  const yes = () => [line()?.moves, line()?.moves_notice, line()?.waits];
  const given = async (phone = MINE) => { await pass(phone); return (await key(phone))[1].secret; };
  await given();
  sqlite.exec(`UPDATE things SET waits = ${time}, moves = ${time}, moves_notice = 7`);
  // The same phone asks again by the page for a fixed sensor. The last page counts, so only the wait stays.
  later(2);
  const secret = await given();
  assert.deepEqual([typeof secret, ...yes()], ['string', null, null, time]);
  // No board came, so another phone gets the place after a day. It said yes to no trip, and its files wait all the same.
  later(UNUSED + 1);
  const other = await given(THEIRS);
  assert.deepEqual([typeof other, ...yes()], ['string', null, null, time]);
  // A board with the key sends a file that has to wait. Nothing went in, and the place stays with this phone.
  const file = fileOfToday(source.clock.now);
  assert.equal((await put(file, secret)).status, 403);
  assert.equal((await put(file, other, { date: amzDate(source.clock.now) })).status, 429);
  assert.deepEqual([line()?.bytes, line()?.tried, line()?.tried_at], [0, 1, Math.floor(source.clock.now / 1000)]);
  // A later file that waits does not count again, so nobody keeps a place by asking for ever.
  const kept = line();
  // A file may come after two days at the latest, and there is a day more for a board that was away.
  assert.ok(TRIED >= 3 * UNUSED);
  later(TRIED - 1);
  assert.equal((await put(fileOfToday(source.clock.now), other, { date: amzDate(source.clock.now) })).status, 429);
  assert.deepEqual(line(), kept);
  for (const phone of [MINE, THEIRS]) { await pass(phone); assert.deepEqual(await key(phone), NOTHING); }
  // Nothing went in until now, so it counts as one that no board used. The next key starts from the beginning.
  later(1);
  assert.equal(typeof await given(MINE), 'string');
  assert.deepEqual([line()?.yes, line()?.tried, line()?.tried_at, line()?.waits], [MINE, 0, null, time]);
  // One with a key of a maintainer has no time, so it stays for good.
  sqlite.exec('UPDATE things SET tried = 1');
  later(10 * TRIED);
  for (const phone of [MINE, THEIRS]) { await pass(phone); assert.deepEqual(await key(phone), NOTHING); }
});

// The page for trips of a sensor that moves.
const startTrips = async () => {
  const desk = await start();
  desk.source.state.minutes = 30 * 24 * 60;
  desk.sqlite.exec('UPDATE gateway SET is_trips_open = 1');
  const { ask, source, line } = desk;
  return {
    ...desk,
    trips: (yes = MINE, notice = 7) => ask('/moving-pass', { yes, notice }),
    move: (yes = MINE, thing = OTHER) => ask('/moving', { thing, yes }),
    begin: () => (Math.floor(source.clock.now / 900_000) + 1) * 900,
    yes: () => { const { waits, moves, moves_notice: number, notice } = line() ?? {}; return [waits, moves, number, notice]; },
    passes: () => desk.sqlite.prepare('SELECT count(*) AS n FROM passes').get()?.n,
  };
};

test('the page for trips has a switch of its own, and needs that of the desk too', async () => {
  const { env, ask, trips, pass, key, move, sqlite, passes } = await startTrips();
  const set = (text: string) => sqlite.exec(`UPDATE gateway SET ${text}`);
  const states = async () => (await ask('/state'))[1];
  assert.equal(startDatabase(HOST).sqlite.prepare('SELECT is_trips_open FROM gateway').get()?.is_trips_open, 0);
  assert.deepEqual(await states(), { state: 'open', moving: 'open' });
  for (const [change, state, moving] of [['is_trips_open = 0', 'open', 'closed'], ['is_trips_open = 1, is_open = 0', 'closed', 'closed'], ['is_open = 1, places = 0', 'full', 'full'], ['is_trips_open = 0', 'full', 'closed']]) {
    set(change);
    assert.deepEqual([await states(), await trips(), passes()], [{ state, moving }, [200, { state: moving }], 0], change);
  }
  // One that closes while the yes comes in.
  set('places = 25, is_trips_open = 1');
  const good = env.THINGS as Database;
  env.THINGS = { prepare: (query) => { if (query.startsWith('INSERT INTO passes')) set('is_trips_open = 0'); return good.prepare(query); } };
  assert.deepEqual([await trips(), passes()], [[200, { state: 'full' }], 0]);
  env.THINGS = good;
  // A switch that closes after the yes counts too, for the key and for the trips.
  set('places = 25, is_trips_open = 1');
  await pass();
  await key();
  for (const change of ['is_trips_open = 0', 'is_trips_open = 1, is_open = 0']) {
    set('is_open = 1, is_trips_open = 1');
    await trips();
    await trips(THEIRS);
    set(change);
    assert.deepEqual([await move(), await key(THEIRS, '11111111-2222-4333-8444-555555555555')], [NOTHING, NOTHING], change);
  }
  for (const wrong of [2, -1, 'NULL']) assert.throws(() => set(`is_trips_open = ${wrong}`));
});

test('a Thing with a place gets its yes for trips once, by the phone that got the place, and hears the same time again', async () => {
  const { ask, source, trips, pass, key, move, begin, yes, later, line, put, passes, sqlite, asked } = await startTrips();
  await pass();
  const [, { secret }] = await key();
  assert.equal((await put(OVERWRITE, secret)).status, 200);
  later(40 * UNUSED);
  // With no pass, with one for a fixed sensor, with one of another phone, and after an hour.
  assert.deepEqual(await move(), NOTHING);
  await pass();
  assert.deepEqual(await move(), NOTHING);
  await trips(THEIRS);
  for (const phone of [MINE, THEIRS]) assert.deepEqual(await move(phone), NOTHING);
  await trips();
  later(PASS);
  assert.deepEqual(await move(), NOTHING);
  // The last page counts.
  await trips();
  await pass();
  assert.deepEqual([await move(), yes()], [NOTHING, [null, null, null, 1]]);

  await trips();
  const before = line();
  const time = begin();
  const answers = await Promise.all(Array.from({ length: 6 }, () => move()));
  assert.deepEqual([new Set(answers.map((answer) => JSON.stringify(answer))), yes()], [new Set([JSON.stringify([200, { moves: time }])]), [time, time, 7, 1]]);
  assert.ok(time * 1000 > source.clock.now && time * 1000 <= source.clock.now + 900_000);
  // Nothing else of the line moves, and the pass is gone.
  assert.deepEqual(line(), { ...before, waits: time, moves: time, moves_notice: 7 });
  later(3 * UNUSED);
  assert.deepEqual([await move(), await move(THEIRS)], [[200, { moves: time }], NOTHING]);
  // A new yes changes nothing while the first one runs, and no key comes of it.
  await trips(MINE, 8);
  assert.deepEqual([await move(), yes(), await key()], [[200, { moves: time }], [time, time, 7, 1], NOTHING]);
  // A maintainer ends the yes. The pass that is left ends with it, so the app cannot start it again by itself.
  sqlite.exec('UPDATE things SET moves = NULL, moves_notice = NULL');
  assert.deepEqual([await move(), yes(), (await ask('/look', { yes: MINE }))[1]], [NOTHING, [time, null, null, 1], { pass: false }]);
  later(900);
  await trips(MINE, 8);
  assert.deepEqual([await move(), yes()], [[200, { moves: begin() }], [time, begin(), 8, 1]]);
  // One on hold or ended hears nothing, and no line comes of a question.
  for (const state of ["'hold'", "'ended'"]) {
    sqlite.exec(`UPDATE things SET stopped = ${state}`);
    await trips();
    assert.deepEqual(await move(), NOTHING);
    sqlite.exec('UPDATE things SET moves = NULL');
    await trips();
    assert.deepEqual([await move(), yes()[1]], [NOTHING, null]);
  }
  await trips();
  asked.length = 0;
  const other = '11111111-2222-4333-8444-555555555555';
  assert.deepEqual([await move(MINE, other), line(other)], [NOTHING, undefined]);
  // The same questions for one that is not there, of somebody else, and in hosted.json.
  const questions = [asked.join()];
  for (const [phone, thing] of [[THEIRS, OTHER], [MINE, THING]]) { asked.length = 0; assert.deepEqual(await move(phone, thing), NOTHING); questions.push(asked.join()); }
  assert.equal(new Set(questions).size, 1);
  assert.ok(Number(passes()) > 0);
});

test('a Thing in hosted.json gets no yes here, also when it has a line', async () => {
  const { source, trips, pass, key, move, yes } = await startTrips();
  await pass();
  await key();
  await trips();
  const { hosted } = source.outside;
  source.outside.hosted = { ...hosted, [OTHER]: VERSION };
  assert.deepEqual([await move(), yes()], [NOTHING, [null, null, null, 1]]);
  source.outside.hosted = hosted;
  const given = await move();
  source.outside.hosted = { ...hosted, [OTHER]: VERSION };
  assert.deepEqual([typeof given[1].moves, await move()], ['number', NOTHING]);
});

test('a new Thing that moves gets its key and its yes by one page, and the key waits from the start', async () => {
  const { source, trips, pass, key, move, begin, yes, later, line, put } = await startTrips();
  await trips();
  const time = begin();
  const [, { secret: first, ...more }] = await key();
  assert.deepEqual([typeof first, more, yes(), await move()], ['string', { for: 'trips' }, [time, time, 7, null], [200, { moves: time }]]);
  // The answer got lost. The same phone keeps the time by the page for trips.
  later(1000);
  await trips(MINE, 8);
  const second = (await key())[1].secret;
  assert.deepEqual([typeof second, yes()], ['string', [time, time, 7, null]]);
  later(1000);
  await pass();
  const third = (await key())[1].secret;
  // The last page was the one for a fixed sensor, so its key has no yes for trips any more. The wait stays.
  assert.deepEqual([typeof third, yes(), await move()], ['string', [time, null, null, 1], NOTHING]);
  // By the page for trips it has one again, which begins later.
  later(1000);
  await trips(MINE, 8);
  assert.deepEqual([typeof (await key())[1].secret, yes(), await move()], ['string', [time, begin(), 8, 1], [200, { moves: begin() }]]);
  const file = fileOfToday(source.clock.now + UNUSED * 1000);
  // Another phone after a day, with a yes of its own. It begins later, and the wait is the first one.
  later(UNUSED + 1);
  await trips(THEIRS, 9);
  const other = (await key(THEIRS))[1].secret;
  assert.deepEqual([typeof other, yes(), await move(THEIRS), await move()], ['string', [time, begin(), 9, null], [200, { moves: begin() }], NOTHING]);
  assert.equal((await put(file, other, { date: amzDate(source.clock.now) })).status, 429);
  assert.equal(line()?.tried, 1);
});

// A data file of a trip, signed with this key and sent when its wait is over.
const tripOf = (ms: number) => ({ name: fileOfToday(ms).replace('data_0000', 'data_1200'), body: parquet('', `{"thing":{"id":"${OTHER}","mobility":"moving"}}`) });

test('a key by a yes for a fixed sensor takes no trip, also after one for trips', async () => {
  for (const isFixedLast of [false, true]) {
    const { source, trips, pass, key, later, put, line } = await startTrips();
    await trips();
    await key();
    later(1);
    if (isFixedLast) await pass(); else await trips();
    const [, { secret }] = await key();
    const { name, body } = tripOf(source.clock.now + UNUSED * 1000);
    later(4 * UNUSED);
    const answer = await put(name, secret, { date: amzDate(source.clock.now), body });
    assert.deepEqual([answer.status, /<Code>([^<]*)/.exec(await answer.text())?.[1]], isFixedLast ? [400, 'ObjectNotAccepted'] : [200, undefined]);
    assert.equal(typeof line()?.waits, 'number');
  }
});

test('after a new key from a maintainer no phone gets a yes for trips or hears a time', async () => {
  const { source, sqlite, trips, pass, key, move, begin, yes, line, later, put, asked } = await startTrips();
  await pass();
  const [, { secret: first }] = await key();
  assert.equal((await put(OVERWRITE, first)).status, 200);
  // What give of placeIn in database.mjs writes, which gateway/local/moving.test.ts checks with the local D1.
  const version = Number(line()?.version) + 1;
  const give = () => sqlite.exec(`UPDATE things SET version = ${version}, tried = 1, tried_at = NULL`);
  // One that waits from before counts no more either.
  await trips();
  give();
  const before = line();
  assert.deepEqual([await move(), line()], [NOTHING, before]);
  await trips();
  asked.length = 0;
  assert.deepEqual([await move(), await key(), line()], [NOTHING, NOTHING, before]);
  // A maintainer writes a yes down. The board can use it, and the phone from before does not hear of it.
  const time = begin();
  sqlite.exec(`UPDATE things SET waits = ${time}, moves = ${time}`);
  assert.deepEqual([await move(), await move(THEIRS), yes()], [NOTHING, NOTHING, [time, time, null, 1]]);
  const { name, body } = tripOf(source.clock.now + UNUSED * 1000);
  later(4 * UNUSED);
  assert.equal((await put(name, await secretOf(MASTER, OTHER, version), { date: amzDate(source.clock.now), body })).status, 200);
  // A first file that had to wait is no such key, so that phone still gets its yes.
  const own = await startTrips();
  await own.pass();
  await own.key();
  own.sqlite.exec(`UPDATE things SET tried = 1, tried_at = ${Math.floor(NOW / 1000)}`);
  await own.trips();
  assert.deepEqual([await own.move(), await own.move()], [[200, { moves: own.begin() }], [200, { moves: own.begin() }]]);
});

// The table in docs/desk.md#when-the-key-has-ended. The app builds on each line of it.
test('a key that ended gets another one by the same phone only before the first file, and only when nobody else has the place', async () => {
  const ways: Record<string, [boolean, (desk: Awaited<ReturnType<typeof startTrips>>) => unknown]> = {
    'a newer key of this phone that never came to the board': [true, async ({ trips, key }) => { await trips(); await key(); }],
    'a place that is not in the database any more': [true, ({ sqlite }) => sqlite.exec('DROP TRIGGER things_stay; DELETE FROM things')],
    'an end by a maintainer': [false, ({ sqlite }) => sqlite.exec("UPDATE things SET stopped = 'ended'")],
    'a new key by a maintainer': [false, ({ sqlite }) => sqlite.exec('UPDATE things SET version = version + 1, tried = 1, tried_at = NULL')],
    'another phone after a day': [false, async ({ trips, key, later }) => { later(UNUSED); await trips(THEIRS); assert.equal(typeof (await key(THEIRS))[1].secret, 'string'); }],
    'another phone after a first file that had to wait': [false, async ({ trips, key, later, sqlite, source }) => {
      sqlite.exec(`UPDATE things SET tried = 1, tried_at = ${Math.floor(source.clock.now / 1000)}`);
      later(TRIED);
      await trips(THEIRS);
      assert.equal(typeof (await key(THEIRS))[1].secret, 'string');
    }],
  };
  for (const isSent of [false, true]) for (const page of ['trips', 'pass'] as const) for (const [what, [isGiven, end]] of Object.entries(ways)) {
    // After the first file the desk itself ends no key. What is left are the two ways of a maintainer.
    if (isSent && !what.endsWith('maintainer')) continue;
    const desk = await startTrips();
    const { source, key, later, put } = desk;
    await desk[page]();
    const first = (await key())[1].secret;
    if (isSent) assert.equal((await put(OVERWRITE, first)).status, 200);
    later(1);
    await end(desk);
    later(1);
    const answer = await put(OVERWRITE, first, { date: amzDate(source.clock.now) });
    assert.deepEqual([answer.status, /<Code>([^<]*)/.exec(await answer.text())?.[1]], [403, 'InvalidAccessKeyId'], what);
    // Without a new yes there is never a key, and with one by either page it is as the table says.
    assert.deepEqual(await key(), NOTHING, what);
    for (const again of ['trips', 'pass'] as const) {
      later(1);
      await desk[again]();
      const given = (await key())[1].secret;
      assert.equal(typeof given, isGiven && !isSent ? 'string' : 'undefined', `${what}, ${page}, ${again}`);
    }
  }
});

// The one rule in docs/desk.md#when-the-app-offers-the-page-again. The app comes back each day, so each refusal that is only
// for now has to end that way.
test('a refusal that is only for now ends by a visit on a later day', async () => {
  type Desk = Awaited<ReturnType<typeof startTrips>>;
  const set = (text: string) => ({ sqlite }: Desk) => sqlite.exec(text);
  // What is in the way at the first visit, what happens before the second one, and the visit that gives the key.
  const ways: Record<string, [(desk: Desk) => unknown, (desk: Desk) => unknown, number]> = {
    'the places of the day were given after the yes': [({ sqlite, source }) => {
      sqlite.exec('UPDATE gateway SET places = 1');
      sqlite.prepare('INSERT INTO things (id, version, yes, made) VALUES (?, 1, ?, ?)').run('11111111-2222-4333-8444-555555555555', THEIRS, Math.floor(source.clock.now / 1000));
    }, () => {}, 2],
    'the desk closed after the yes': [set('UPDATE gateway SET is_open = 0'), set('UPDATE gateway SET is_open = 1'), 2],
    'the hour of the yes was over': [({ later }) => later(PASS), () => {}, 2],
    'a maintainer held the place': [set("UPDATE things SET stopped = 'hold'"), set('UPDATE things SET stopped = NULL'), 2],
    'another phone got the place and did not use it': [async ({ trips, key }) => { await trips(THEIRS); assert.equal(typeof (await key(THEIRS))[1].secret, 'string'); }, () => {}, 2],
    'a first file had to wait': [({ sqlite, source }) => sqlite.exec(`UPDATE things SET tried = 1, tried_at = ${Math.floor(source.clock.now / 1000)}`), () => {}, 5],
  };
  for (const page of ['trips', 'pass'] as const) for (const [what, [stop, free, visit]] of Object.entries(ways)) {
    const desk = await startTrips();
    await desk[page]();
    assert.equal(typeof (await desk.key())[1].secret, 'string');
    desk.later(UNUSED);
    const began = desk.source.clock.now;
    await desk[page]();
    await stop(desk);
    assert.deepEqual(await desk.key(), NOTHING, `${what}, ${page}, 1`);
    await free(desk);
    for (let n = 2; n <= visit; n += 1) {
      desk.source.clock.now = began + (n - 1) * UNUSED * 1000;
      await desk[page]();
      assert.equal(typeof (await desk.key())[1].secret, n === visit ? 'string' : 'undefined', `${what}, ${page}, ${n}`);
    }
  }
});

test('a phone that comes back each day takes one place a day at most, and none when it is refused', async () => {
  for (const page of ['trips', 'pass'] as const) {
    const desk = await startTrips();
    const { key, later, line, sqlite } = desk;
    const today = () => sqlite.prepare('SELECT count(*) AS n FROM things WHERE made >= ?').get(Math.floor(desk.source.clock.now / 86_400_000) * 86_400)?.n;
    // A board that never takes its key. Each day has a key, also the second one of the same hour, and that is one place.
    for (let day = 0; day < 10; day += 1) {
      for (let n = 0; n < 2; n += 1) {
        await desk[page]();
        assert.equal(typeof (await key())[1].secret, 'string');
        later(60);
      }
      assert.equal(today(), 1);
      later(UNUSED - 120);
    }
    // A place that ended says no each day and changes nothing.
    sqlite.exec("UPDATE things SET stopped = 'ended'");
    const before = line();
    for (let day = 0; day < 10; day += 1) {
      await desk[page]();
      assert.deepEqual([await key(), today(), line()], [NOTHING, 0, before]);
      later(UNUSED);
    }
  }
});

test('in the hour of a visit the same link gives the next key when the first one got lost', async () => {
  for (const page of ['trips', 'pass'] as const) {
    const desk = await startTrips();
    for (let n = 0; n < 3; n += 1) {
      await desk[page]();
      assert.equal(typeof (await desk.key())[1].secret, 'string');
      // To ask again without the page gives no second key.
      assert.deepEqual(await desk.key(), NOTHING);
      desk.later(60);
    }
  }
});

test('a person who got a fixed place gets a yes for trips in the same hour, with no new key', async () => {
  const { pass, key, trips, move, begin, put } = await startTrips();
  await pass();
  const secret = (await key())[1].secret;
  await trips();
  assert.deepEqual(await move(), [200, { moves: begin() }]);
  assert.equal((await put(OVERWRITE, secret)).status, 200);
});

test('after a test alone there is a key only when the place is gone too, and then the time is a later one', async () => {
  const desk = await startTrips();
  const { trips, key, move, put, later, sqlite, begin } = desk;
  await trips();
  const first = (await key())[1].secret;
  const from = (await move())[1].moves;
  assert.equal((await put(OVERWRITE, first)).status, 200);
  later(2 * UNUSED);
  await trips();
  assert.deepEqual([await key(), await move()], [NOTHING, [200, { moves: from }]]);
  sqlite.exec('DROP TRIGGER things_stay; DELETE FROM things');
  await trips();
  assert.equal(typeof (await key())[1].secret, 'string');
  assert.deepEqual(await move(), [200, { moves: begin() }]);
  assert.ok(begin() > Number(from));
  // While the place is there, the next key keeps the time.
  const same = (await move())[1].moves;
  later(UNUSED);
  await trips();
  assert.equal(typeof (await key())[1].secret, 'string');
  assert.deepEqual(await move(), [200, { moves: same }]);
});

test('a yes for a fixed sensor is never one for trips', async () => {
  const { trips, pass, key, move, yes, ask } = await startTrips();
  await trips();
  await pass();
  assert.equal(typeof (await key())[1].secret, 'string');
  assert.deepEqual([yes(), await move()], [[null, null, null, 1], NOTHING]);
  // Each of the two needs its own path and a number.
  for (const body of [{ yes: MINE }, { yes: MINE, notice: '1' }, { notice: 1 }, { yes: 'x', notice: 1 }]) assert.equal((await ask('/moving-pass', body))[0], 503);
  for (const body of [{ yes: MINE }, { yes: MINE, thing: 'x' }, { thing: OTHER }]) assert.equal((await ask('/moving', body))[0], 503);
});

test('a Thing that has a place gets no key, with the same answer and the same questions', async () => {
  const { pass, key, line, sqlite, asked, later } = await start();
  const NEW = '11111111-2222-4333-8444-555555555555';
  // One that the owner put into the table has no yes.
  sqlite.prepare('INSERT INTO things (id, version) VALUES (?, 1)').run(OTHER);
  later(UNUSED + 1);
  const answers = [];
  const questions = [];
  await pass();
  // In hosted.json, in the table, and public in another way.
  for (const [thing, known] of [[THING, false], [OTHER, false], [NEW, true]] as const) {
    asked.length = 0;
    answers.push(JSON.stringify(await key(MINE, thing, known)));
    questions.push(asked.join());
  }
  assert.deepEqual([new Set(answers).size, new Set(questions).size, answers[0]], [1, 1, JSON.stringify(NOTHING)]);
  assert.deepEqual([line(THING), line(OTHER)?.version, line(NEW)], [undefined, 1, undefined]);
});

test('a pass ends after an hour, and a day has room for so many', async () => {
  const { pass, key, later, ask, asked, sqlite, source } = await start();
  sqlite.exec('UPDATE gateway SET places = 2');
  await pass();
  later(PASS);
  assert.deepEqual(await key(), NOTHING);
  const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const yes = (n: number) => hash(`yes ${n}`);
  await Promise.all([1, 2, 3, 4].map((n) => pass(yes(n))));
  // The old one was taken away.
  assert.equal(sqlite.prepare('SELECT count(*) AS n FROM passes').get()?.n, 4);
  const keys = await Promise.all([1, 2, 3, 4].map((n) => key(yes(n), id(n))));
  assert.equal(keys.filter(([, { secret }]) => secret).length, 2);
  assert.deepEqual(await ask('/state'), [200, { state: 'full', moving: 'closed' }]);
  assert.deepEqual(await pass(yes(5)), [200, { state: 'full' }]);
  // The owner raises the number, and it counts at once.
  sqlite.exec('UPDATE gateway SET places = 3');
  const more = await Promise.all([1, 2, 3, 4].map((n) => key(yes(n), id(n))));
  assert.equal(more.filter(([, { secret }]) => secret).length, 1);
  for (const wrong of [-1, 1001, 1.5, 'NULL']) assert.throws(() => sqlite.exec(`UPDATE gateway SET places = ${wrong}`));
  source.clock.now = Date.UTC(2026, 9, 28);
  assert.deepEqual(await ask('/state'), [200, { state: 'open', moving: 'closed' }]);
  const add = sqlite.prepare('INSERT OR REPLACE INTO passes (yes, notice, at) VALUES (?, 1, ?)');
  sqlite.exec('DELETE FROM passes');
  for (let n = 1; n < PASSES; n += 1) add.run(yes(n), source.clock.now / 1000);
  assert.deepEqual([await pass(), await pass(THEIRS)], [[200, { state: 'open' }], [200, { state: 'full' }]]);
  // They are counted for a yes alone, since that reads a row for each one.
  asked.length = 0;
  assert.deepEqual(await ask('/state'), [200, { state: 'open', moving: 'closed' }]);
  assert.doesNotMatch(asked.join(), /passes/);
});

test('each fault of ours is a 503 with nothing in it, and the log has fixed words', async () => {
  const good = { thing: OTHER, yes: MINE, known: false, notice: 1 };
  const broken: [string, Partial<Env>, object?][] = [
    ['a wrong master secret', { MASTER_SECRET: 'canary-wrong' }], ['no check', { SETTINGS_CHECK: '' }], ['no database', { THINGS: undefined }],
    ['a database that fails', { THINGS: answering(async () => { throw new Error('canary-database'); }) }], ['an empty database', { THINGS: answering(async () => null) }],
    ['the database of the other side', { THINGS: startDatabase('upload-dev.example.org').database }],
    ['the desk of the other side', {}, { gateway: 'upload-dev.example.org' }], ['a desk with no name', {}, { gateway: undefined }],
    ['no UUID', {}, { thing: 'x' }], ['a yes that is none', {}, { yes: 'canary-yes-1' }],
  ];
  for (const [what, env, body] of broken) {
    const { ask } = await start(env);
    for (const path of what === 'no UUID' ? ['/key'] : ['/pass', '/look', '/key']) {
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
  answers.push(await key(), await pass(), await ask('/state'), await ask('/look', { yes: MINE }), await key('x'));
  assert.ok(secret.length > 40 && !JSON.stringify(answers).includes(secret));
  assert.ok(!log.join().includes(secret));
  assert.doesNotMatch(readFileSync(new URL('../src/desk.ts', import.meta.url), 'utf8'), /console\.(?!error\('the desk got no answer'\))|writeDataPoint|waitUntil|caches/);
});

test('the address for boards never leads to the desk', async () => {
  const { env, source } = await start();
  for (const path of ['/state', '/pass', '/look', '/key', '/Desk', '/desk']) for (const method of ['GET', 'POST']) {
    const answer = await handle(new Request(`https://${HOST}${path}`, { method, body: method === 'POST' ? JSON.stringify({ gateway: HOST, thing: OTHER, yes: MINE, known: false }) : undefined }), env, source.outside);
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
    sqlite.prepare('INSERT INTO passes (yes, notice, at) VALUES (?, 1, ?)').run(MINE, Math.floor(NOW / 1000));
    const answer = await handleDeskOfDevelopment(new Request('https://desk.internal/key', { method: 'POST', body: JSON.stringify({ gateway: HOST, thing, yes: MINE, known: false }) }),
      { ...given, THINGS: database as Database }, { ...source.outside, hosted: {} }, { [THING]: 1 });
    return [answer.status, Object.keys(await answer.json() as object)];
  };
  const own = await env({ BUCKET: account, PREFIX: `${development.product}/${development.folders[0]}` });
  assert.deepEqual([await ask(own, OTHER), await ask(own, THING), await ask(await env({}), OTHER)], [[200, ['secret', 'for']], [200, []], [503, []]]);
});
