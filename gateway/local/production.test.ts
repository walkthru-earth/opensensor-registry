import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { handle } from '../src/index.ts';
import { secretOf } from '../src/keys.ts';
import { HOST, ITEM, MASTER, OTHER, OVERWRITE, PARQUET, THING, VERSION, boardPut, item, parquet, startSource } from '../test/support.ts';
import { REPORTER, startGitHub } from '../test/token.ts';
import { open } from './support.ts';

const [ENTRY, GONE] = ['11111111-2222-4333-8444-555555555555', '11111111-2222-4333-8444-666666666666'];
const { host, prepare, turn, database } = open('production');
const source = await startSource();
const { error } = console;
console.error = () => {};
after(() => { console.error = error; });
after(() => source.close());

test('the step of a deploy makes the tables of production, and the Worker finds a Thing in them', async () => {
  prepare(host, { ended: [[THING, VERSION], [GONE, 1]], taken: [ENTRY], doubts: {} });
  const list = await database();
  const lines = async () => (await list.prepare('SELECT id, stopped FROM things ORDER BY id').all()).results;
  const ended = [ENTRY, GONE, THING].sort().map((id) => ({ id, stopped: 'ended' }));
  assert.deepEqual(await lines(), ended, 'what had a key or an entry has a line');
  assert.equal(await list.prepare('SELECT host FROM gateway').first('host'), host);
  // The switch of the desk is off after a deploy, and moves only with the name of its own gateway.
  const isOpen = () => list.prepare('SELECT is_open FROM gateway').first('is_open');
  assert.equal(await isOpen(), 0);
  const used = { ended: [[THING, VERSION], [GONE, 1]] as [string, number][], taken: [ENTRY], doubts: {} };
  assert.throws(() => turn('open', undefined, host, { used: { ...used, taken: [ENTRY, OTHER], doubts: {} } }), /does not have each Thing that stays ended/);
  assert.equal(await isOpen(), 0);
  turn('open', undefined, host, { used });
  prepare(host, { ended: [[THING, VERSION], [GONE, 1]], taken: [ENTRY], doubts: {} });
  assert.equal(await isOpen(), 1, 'a deploy leaves it as it is');
  assert.deepEqual(await lines(), ended, 'a second one changes nothing');
  assert.throws(() => turn('close', undefined, 'upload-dev.example.org'), /belongs to .* Nothing was changed/);
  assert.equal(await isOpen(), 1);
  turn('places', '40');
  turn('close');
  assert.equal(await list.prepare('SELECT places FROM gateway').first('places'), 40);
  assert.equal(await isOpen(), 0);
  const send = async (key: string, change = {}) => {
    const answer = await handle(await boardPut(OVERWRITE.replace(THING, key), { key, ...change }), { ...source.env, THINGS: list }, source.outside);
    return [answer.status, /<Code>([^<]*)<\/Code>/.exec(await answer.text())?.[1]];
  };
  // The Worker of the tests has another host name than the real one, so this is not its database.
  assert.deepEqual(await send(OTHER), [503, 'ServiceUnavailable']);
  assert.deepEqual(await send(THING), [200, undefined], 'a board in hosted.json notices nothing');
  await list.prepare('UPDATE gateway SET host = ?1').bind(HOST).run();
  assert.deepEqual(await send(OTHER), [403, 'InvalidAccessKeyId'], 'an empty list');
  await list.prepare('INSERT INTO things (id, version) VALUES (?1, ?2)').bind(OTHER, VERSION).run();
  assert.deepEqual(await send(OTHER), [200, undefined]);
  assert.deepEqual(await send(OTHER, { secret: await secretOf(MASTER, OTHER, VERSION + 1) }), [403, 'InvalidAccessKeyId']);
  await assert.rejects(list.prepare('UPDATE things SET version = version - 1').run(), /rises/);
  await assert.rejects(list.prepare('REPLACE INTO things (id, version) VALUES (?1, 1)').bind(OTHER).run(), /never replaced/);
  await assert.rejects(list.prepare('REPLACE INTO things (id, version) VALUES (?1, ?2)').bind(OTHER, VERSION + 1).run(), /never replaced/);
  await assert.rejects(list.prepare('DELETE FROM things').run(), /stays/);
  // The counts and the states, with the numbers of this database.
  const set = (text: string) => list.prepare(`UPDATE things SET ${text} WHERE id = '${OTHER}'`).run();
  const counts = () => list.prepare('SELECT files, bytes, day > 0 AS counted FROM things WHERE id = ?1').bind(OTHER).first();
  assert.deepEqual(await counts(), { files: 0, bytes: 4096, counted: 0 }, 'one small file was sent above');
  await set(`bytes = ${64 * 1024 * 1024 - 4096}`);
  assert.deepEqual([await send(OTHER), await send(OTHER)], [[200, undefined], [429, 'SlowDown']]);
  // The File Item of the data file that was the last one.
  await set('files = 1999, bytes = 0');
  const pair = async (name: string, body: string | Uint8Array) => (await handle(await boardPut(name.replaceAll(THING, OTHER), { key: OTHER, body }), { ...source.env, THINGS: list }, source.outside)).status;
  const data = parquet('', `{"thing":{"id":"${OTHER}","mobility":"fixed"}}`);
  const json = JSON.stringify(item({ collection: OTHER }));
  assert.deepEqual([await pair(PARQUET, data), await pair(ITEM, json), await pair(PARQUET.replace('2300', '2315'), data), await pair(ITEM.replace('2300', '2315'), json)], [200, 200, 429, 429]);
  await set(`files = 0, bytes = ${64 * 1024 * 1024}, pair = NULL`);
  // The commands of a maintainer, and a board that waits goes on as before.
  turn('hold', OTHER, HOST, { hosted: {}, others: {} });
  assert.deepEqual(await send(OTHER), [503, 'ServiceUnavailable']);
  turn('free', OTHER, HOST, { hosted: {}, others: {} });
  // The daily report, with the real questions. A day with faults counts once, and a good one makes the Thing full.
  const github = startGitHub();
  const now = Math.floor(source.clock.now / 1000);
  const report = async (result: string, later: number) => {
    const body = JSON.stringify({ at: now + later - 60, things: [[OTHER, result], [THING, result], ['11111111-2222-4333-8444-999999999999', result]] });
    const env = { ...source.env, ...REPORTER, THINGS: list, REPORTS: { limit: async () => ({ success: true }) } };
    const answer = await handle(new Request(`https://${HOST}/v1/report`, { method: 'POST', body, headers: { authorization: `Bearer ${github.token(1000 * (now + later))}` } }), env, { ...source.outside, github: {}, fetcher: github.fetcher, clock: () => 1000 * (now + later) });
    return [answer.status, ...(await list.prepare('SELECT valid, faults FROM things WHERE id = ?1').bind(OTHER).raw())[0]];
  };
  const DAY = 86_400;
  const before = await lines();
  assert.deepEqual([await report('faults', 0), await report('faults', 600), await report('faults', 600), await report('faults', DAY), await report('good', 2 * DAY)], [[200, 0, 1], [200, 0, 1], [409, 0, 1], [200, 0, 2], [200, 1, 0]]);
  assert.deepEqual(await lines(), before, 'no line came and no state moved');
  source.outside.random = () => 0;
  assert.deepEqual(await send(OTHER), [200, undefined]);
  assert.deepEqual(await counts(), { files: 0, bytes: 64 * 1024 * 1024, counted: 1 });
  prepare(HOST, { ended: [], taken: [OTHER], doubts: {} });
  assert.deepEqual(await send(OTHER), [200, undefined], 'an entry alone ends nothing');
  prepare(HOST, { ended: [[OTHER, 1]], taken: [], doubts: {} });
  assert.deepEqual(await send(OTHER), [403, 'InvalidAccessKeyId']);
  await assert.rejects(set('stopped = NULL'), /needs a new version/);
  // An end is for good. One for a Thing with no place makes no line, and nothing of the file or of the other side is touched.
  const [HERE, NONE, MOVES] = ['11111111-2222-4333-8444-777777777777', '11111111-2222-4333-8444-888888888888', '11111111-2222-4333-8444-aaaaaaaaaaaa'];
  const stateOf = (id: string) => list.prepare('SELECT stopped FROM things WHERE id = ?1').bind(id).first('stopped');
  const mine = { hosted: {}, others: {} };
  await list.prepare('INSERT INTO things (id, version) VALUES (?1, 5)').bind(HERE).run();
  // Its entry speaks against its place. The deploy stops and changes nothing, and on hold it goes on.
  const doubted = { ended: [], taken: [HERE], doubts: { [HERE]: 'its entry was taken out' } };
  assert.throws(() => prepare(HOST, doubted), new RegExp(`Nothing is deployed\\. No place was ended\\.[^]*${HERE}, its entry was taken out`));
  assert.equal(await stateOf(HERE), null);
  turn('hold', HERE, HOST, mine);
  turn('hold', HERE, HOST, mine);
  prepare(HOST, doubted);
  assert.equal(await stateOf(HERE), 'hold');
  // Full by hand changes that one field, also on hold, and only of this Thing.
  const fields = (id: string) => list.prepare('SELECT stopped, valid, version, files, bytes, faults FROM things WHERE id = ?1').bind(id).first();
  const other = await fields(OTHER);
  await list.prepare("UPDATE things SET files = 2000, faults = 3 WHERE id = ?1").bind(HERE).run();
  const waits = await fields(HERE);
  for (let twice = 0; twice < 2; twice += 1) turn('full', HERE, HOST, mine);
  assert.deepEqual([await fields(HERE), await fields(OTHER)], [{ ...waits, valid: 1 }, other]);
  turn('free', HERE, HOST, mine);
  assert.equal(await stateOf(HERE), null);
  // The yes for moving begins with the next quarter of an hour by the clock of the database, and its end leaves the wait.
  const yesOf = () => list.prepare('SELECT moves, waits FROM things WHERE id = ?1').bind(HERE).first();
  const was = await fields(HERE);
  turn('moving', HERE, HOST, mine);
  const begun = await yesOf();
  const ahead = begun.moves - Date.now() / 1000;
  assert.deepEqual([begun.moves % 900, begun.waits, ahead > -60 && ahead <= 900], [0, begun.moves, true]);
  turn('moving', HERE, HOST, mine);
  assert.deepEqual(await yesOf(), begun);
  for (let twice = 0; twice < 2; twice += 1) turn('moving-end', HERE, HOST, mine);
  assert.deepEqual([await yesOf(), await fields(HERE)], [{ moves: null, waits: begun.waits }, was]);
  await assert.rejects(list.prepare('UPDATE things SET waits = NULL WHERE id = ?1').bind(HERE).run(), /a wait stays/);
  // The Worker asks the same tables. A file of today has to wait, and that is written down once.
  await list.prepare('INSERT INTO things (id, version, waits, moves) VALUES (?1, ?2, 1761393600, 1761393600)').bind(MOVES, VERSION).run();
  const early = await handle(await boardPut(PARQUET.replaceAll(THING, MOVES), { key: MOVES, body: parquet('', `{"thing":{"id":"${MOVES}","mobility":"moving"}}`) }), { ...source.env, THINGS: list }, source.outside);
  assert.deepEqual([early.status, /ObjectTooEarly/.test(await early.text()), await list.prepare('SELECT tried FROM things WHERE id = ?1').bind(MOVES).first('tried')], [429, true, 1]);
  // A new yes after an end begins later, and the wait goes on from the first one.
  for (const task of ['moving-end', 'moving']) turn(task, MOVES, HOST, mine);
  const again = await list.prepare('SELECT moves, waits FROM things WHERE id = ?1').bind(MOVES).first();
  assert.deepEqual([again.waits, again.moves >= begun.moves], [1761393600, true]);
  for (const task of ['hold', 'free', 'end', 'full', 'moving', 'moving-end']) {
    assert.throws(() => turn(task, HERE, HOST, { ...mine, hosted: { [HERE]: 5 } }), task.startsWith('moving') ? /Its yes stands there too/ : /a state does nothing for it/);
    assert.throws(() => turn(task, HERE, 'upload-dev.example.org', mine), /belongs to .* Nothing was changed/);
    assert.throws(() => turn(task, NONE, HOST, mine), /no board was stopped\. There is no such place on this side/);
  }
  assert.deepEqual([await stateOf(HERE), (await lines()).some(({ id }: { id: string }) => id === NONE)], [null, false]);
  // A place that is there obeys, also when the list of the other side has the Thing.
  const tested = { ...mine, others: { [HERE]: 5 } };
  for (const [task, state] of [['hold', 'hold'], ['free', null], ['end', 'ended'], ['end', 'ended']] as const) {
    turn(task, HERE, HOST, tested);
    assert.equal(await stateOf(HERE), state, task);
  }
  prepare(HOST, doubted);
  assert.equal(await stateOf(HERE), 'ended');
  for (const task of ['hold', 'free', 'full', 'moving']) assert.throws(() => turn(task, HERE, HOST, mine), /has ended at .*, and that stays so/);
  await list.prepare('DROP TABLE things').run();
  assert.deepEqual([await send(OTHER), await send(THING)], [[503, 'ServiceUnavailable'], [200, undefined]]);
});
