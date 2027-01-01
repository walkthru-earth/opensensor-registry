import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OTHER, VERSION } from '../test/support.ts';
import { open } from './support.ts';

const { host, prepare, database } = open('development');

test('a second deploy of development changes nothing, and the one of the other side is stopped', async () => {
  prepare();
  const list = await database();
  await list.prepare('INSERT INTO things (id, version) VALUES (?1, ?2)').bind(OTHER, VERSION).run();
  prepare();
  assert.throws(() => prepare(open('production').host), /belongs to .* Nothing is deployed/);
  assert.equal(await list.prepare('SELECT host FROM gateway').first('host'), host);
  assert.equal(await list.prepare('SELECT version FROM things WHERE id = ?1').bind(OTHER).first('version'), VERSION);
});
