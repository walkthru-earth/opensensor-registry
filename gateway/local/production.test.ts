import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { handle } from '../src/index.ts';
import { secretOf } from '../src/keys.ts';
import { HOST, MASTER, OTHER, OVERWRITE, THING, VERSION, boardPut, startSource } from '../test/support.ts';
import { open } from './support.ts';

const [ENTRY, GONE] = ['11111111-2222-4333-8444-555555555555', '11111111-2222-4333-8444-666666666666'];
const { host, prepare, turn, database } = open('production');
const source = await startSource();
const { error } = console;
console.error = () => {};
after(() => { console.error = error; });
after(() => source.close());

test('the step of a deploy makes the tables of production, and the Worker finds a Thing in them', async () => {
  prepare(host, { ended: [[THING, VERSION], [GONE, 1]], taken: [ENTRY] });
  const list = await database();
  const lines = async () => (await list.prepare('SELECT id, stopped FROM things ORDER BY id').all()).results;
  const ended = [ENTRY, GONE, THING].sort().map((id) => ({ id, stopped: 'ended' }));
  assert.deepEqual(await lines(), ended, 'what had a key or an entry has a line');
  assert.equal(await list.prepare('SELECT host FROM gateway').first('host'), host);
  // The switch of the desk is off after a deploy, and moves only with the name of its own gateway.
  const isOpen = () => list.prepare('SELECT is_open FROM gateway').first('is_open');
  assert.equal(await isOpen(), 0);
  const used = { ended: [[THING, VERSION], [GONE, 1]] as [string, number][], taken: [ENTRY] };
  assert.throws(() => turn('open', undefined, host, { used: { ...used, taken: [ENTRY, OTHER] } }), /does not have each Thing that stays ended/);
  assert.equal(await isOpen(), 0);
  turn('open', undefined, host, { used });
  prepare(host, { ended: [[THING, VERSION], [GONE, 1]], taken: [ENTRY] });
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
  // The commands of a maintainer, and a board that waits goes on as before.
  turn('hold', OTHER, HOST, { hosted: {} });
  assert.deepEqual(await send(OTHER), [503, 'ServiceUnavailable']);
  turn('free', OTHER, HOST, { hosted: {} });
  await set('valid = 1');
  source.outside.random = () => 0;
  assert.deepEqual(await send(OTHER), [200, undefined]);
  assert.deepEqual(await counts(), { files: 0, bytes: 64 * 1024 * 1024, counted: 1 });
  prepare(HOST, { ended: [], taken: [OTHER] });
  assert.deepEqual(await send(OTHER), [200, undefined], 'an entry alone ends nothing');
  prepare(HOST, { ended: [[OTHER, 1]], taken: [] });
  assert.deepEqual(await send(OTHER), [403, 'InvalidAccessKeyId']);
  await assert.rejects(set('stopped = NULL'), /needs a new version/);
  // An end is for good, and one for a Thing with no line makes it. What the file has is not touched, and the other side neither.
  const [HERE, NONE] = ['11111111-2222-4333-8444-777777777777', '11111111-2222-4333-8444-888888888888'];
  const stateOf = (id: string) => list.prepare('SELECT stopped FROM things WHERE id = ?1').bind(id).first('stopped');
  await list.prepare('INSERT INTO things (id, version) VALUES (?1, 5)').bind(HERE).run();
  turn('hold', HERE, HOST, { hosted: {} });
  turn('hold', HERE, HOST, { hosted: {} });
  assert.equal(await stateOf(HERE), 'hold');
  turn('free', HERE, HOST, { hosted: {} });
  assert.equal(await stateOf(HERE), null);
  for (const task of ['hold', 'free', 'end']) {
    assert.throws(() => turn(task, HERE, HOST, { hosted: { [HERE]: 5 } }), /a state does nothing for it/);
    assert.throws(() => turn(task, HERE, 'upload-dev.example.org', { hosted: {} }), /belongs to .* Nothing was changed/);
    if (task !== 'end') assert.throws(() => turn(task, NONE, HOST, { hosted: {} }), /has no place/);
  }
  assert.deepEqual([await stateOf(HERE), (await lines()).some(({ id }: { id: string }) => id === NONE)], [null, false]);
  for (const id of [HERE, NONE]) {
    turn('end', id, HOST, { hosted: {} });
    assert.equal(await stateOf(id), 'ended');
    for (const task of ['hold', 'free']) assert.throws(() => turn(task, id, HOST, { hosted: {} }), /has ended and that stays so/);
  }
  await list.prepare('DROP TABLE things').run();
  assert.deepEqual([await send(OTHER), await send(THING)], [[503, 'ServiceUnavailable'], [200, undefined]]);
});
