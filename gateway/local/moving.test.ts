// The yes and the wait of a Thing in the local D1, through a new key, a deploy and a database that went back in time.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OTHER, THING, VERSION } from '../test/support.ts';
import { open } from './support.ts';

const { host, prepare, turn, place, database } = open('production');
const text = (seconds: number) => new Date(seconds * 1000).toISOString().replace('.000Z', 'Z');

test('no new key and no deploy takes a wait away, and a yes comes back with its old times', async () => {
  const none = { ended: [], taken: [], doubts: {} };
  prepare(host, none);
  const list = await database();
  const [waits, moves] = [1761393600, 1761393600 + 86_400];
  await list.prepare("INSERT INTO things (id, version, stopped, valid, waits, moves) VALUES (?1, ?2, 'ended', 1, ?3, ?4)").bind(OTHER, VERSION, waits, moves).run();
  await list.prepare('INSERT INTO things (id, version) VALUES (?1, ?2)').bind(THING, VERSION).run();
  const line = () => list.prepare('SELECT version, stopped, valid, tried, waits, moves FROM things WHERE id = ?1').bind(OTHER).first();

  // A first file that waited counts for some days, and a key of a maintainer for good.
  await list.prepare('UPDATE things SET tried = 1, tried_at = 5 WHERE id = ?1').bind(OTHER).run();
  // A new key for one that had ended. Only the version moves, and a second one from the same look changes nothing.
  const { look, give } = place();
  assert.deepEqual([look(OTHER)?.waits, look('11111111-2222-4333-8444-888888888888')], [waits, undefined]);
  assert.equal(give(OTHER, VERSION, VERSION + 5)?.version, VERSION + 5);
  // This is also what the desk looks at, so no phone asks for trips after it, by gateway/test/desk.test.ts.
  // It had ended, so its yes ends too, or the trips from the time between would go in. The wait stays.
  const given = { version: VERSION + 6, stopped: null, valid: 1, tried: 1, waits, moves };
  assert.deepEqual([await line(), await list.prepare('SELECT tried_at FROM things WHERE id = ?1').bind(OTHER).first('tried_at')], [{ ...given, version: VERSION + 5, moves: null }, null]);
  await list.prepare('UPDATE things SET moves = ?2 WHERE id = ?1').bind(OTHER, moves).run();
  // One in use and one on hold keep their yes.
  assert.deepEqual([give(OTHER, VERSION + 5, VERSION + 6)?.moves, give(OTHER, VERSION + 5, VERSION + 9)?.version], [moves, VERSION + 6]);
  assert.deepEqual(await line(), given);
  // One on hold stays so.
  await list.prepare("UPDATE things SET stopped = 'hold' WHERE id = ?1").bind(THING).run();
  assert.equal(give(THING, VERSION, VERSION + 1)?.stopped, 'hold');
  await list.prepare('UPDATE things SET stopped = NULL WHERE id = ?1').bind(THING).run();
  assert.throws(() => place('upload-dev.example.org').look(OTHER), /belongs to/);

  // With a line in the file the deploy stops before it changes a line. When that is gone, the place goes on, and only the other one ends.
  const used = { ...none, ended: [[OTHER, 9], [THING, 9]] as [string, number][] };
  assert.throws(() => prepare(host, { ...used, listed: [THING, OTHER] }), new RegExp(`^Error: Nothing is deployed\\. The list of the repository has ${OTHER}, whose files wait`));
  const stopped = () => list.prepare('SELECT stopped FROM things WHERE id = ?1').bind(THING).first('stopped');
  assert.equal(await stopped(), null);
  prepare(host, { ...used, listed: [THING] });
  assert.deepEqual([await line(), await stopped()], [given, 'ended']);

  // The database went back to before the yes. Its times come back only while all Things wait.
  const needs = { hosted: {}, others: {} };
  const back = (...times: number[]) => turn('moving-back', [OTHER, ...times.map(text)], host, needs);
  await list.prepare('DROP TRIGGER things_wait_stays').run();
  await list.prepare('UPDATE things SET moves = NULL, waits = NULL WHERE id = ?1').bind(OTHER).run();
  assert.throws(() => back(waits, moves), /only while all Things of the database wait/);
  assert.equal((await line()).waits, null);
  turn('pause', undefined, host);
  assert.throws(() => turn('moving-back', [OTHER, text(waits)], host, { ...needs, past: [OTHER] }), /had a line in the list of the repository once/);
  const ahead = (Math.floor(Date.now() / 900_000) + 3) * 900;
  assert.throws(() => back(ahead), /a time is still to come/);
  back(waits, moves);
  assert.deepEqual(await line(), given);
  // One that had ended, one with another time, and a wait that is not the one in the line.
  back(waits);
  assert.deepEqual(await line(), { ...given, moves: null });
  back(waits, moves);
  back(waits, moves + 900);
  assert.deepEqual(await line(), { ...given, moves: moves + 900 });
  assert.throws(() => back(waits - 900, moves), /another wait/);
  assert.deepEqual(await line(), { ...given, moves: moves + 900 });
  turn('resume', undefined, host);
  assert.equal(await list.prepare('SELECT is_paused FROM gateway').first('is_paused'), 0);
});
