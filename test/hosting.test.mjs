// A place for a Thing that has no store. Nothing here reads the network. The Worker itself is tested in gateway/test/.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import YAML from 'yaml';
import { secretOf } from '../gateway/src/keys.ts';
import { hostThing } from '../scripts/host-thing.mjs';
import { parseEntry } from '../scripts/lib/entry.mjs';
import { boardSettings, checkKeyFile, folderOf, nextVersion, readHosted, readMaster, readSettings, textOf } from '../scripts/lib/hosting.mjs';
import { ROOT, checkout } from '../scripts/lib/spec.mjs';
import { addressOf } from '../scripts/store-catalog.mjs';

const [A, B] = ['a', 'b'].map((x) => `${x.repeat(8)}-0000-4000-8000-${x.repeat(12)}`);
const MASTER = 'canary-master-secret-of-the-tests-0123456789abc';
const NOW = Date.UTC(2026, 11, 28, 12, 0, 0);
const scratch = mkdtempSync(join(tmpdir(), 'registry-hosting-'));
after(() => rmSync(scratch, { recursive: true, force: true }));
let count = 0;
const place = (hosted = {}) => {
  count += 1;
  const at = join(scratch, String(count));
  mkdirSync(join(at, 'things'), { recursive: true });
  const [file, master] = [join(at, 'hosted.json'), join(at, 'master')];
  writeFileSync(file, textOf(hosted));
  writeFileSync(master, `${MASTER}\n`, { mode: 0o600 });
  const list = (inside) => async () => new Response(`<ListBucketResult>${inside}</ListBucketResult>`);
  return { file, things: join(at, 'things'), options: { master, keyFile: join(at, 'board.key') }, empty: list(''), full: list('<Contents><Key>x</Key></Contents>') };
};

test('a Thing is added with a key that the Worker makes again from the list', async () => {
  const { file, things, options, empty } = place({ [B]: 7 });
  const asked = [];
  const { version } = await hostThing(A, options, { file, things, now: NOW, fetcher: (url) => { asked.push(url); return empty(); } });
  assert.equal(version, 20261228120000);
  assert.equal(readFileSync(file, 'utf8'), `{\n  "${A}": 20261228120000,\n  "${B}": 7\n}\n`);
  assert.equal(readFileSync(options.keyFile, 'utf8'), `${await secretOf(MASTER, A, version)}\n`);
  assert.equal(statSync(options.keyFile).mode & 0o777, 0o600);
  assert.deepEqual(asked, [`https://data.source.coop/walkthru-earth?list-type=2&max-keys=1&prefix=opensensor-space%2Fdev%2Fthing%3D${A}%2F`]);
});

test('a new key has a higher version, and no version ever comes back', async () => {
  const { file, things, options } = place({ [A]: 20261228120000 });
  const fetcher = () => assert.fail('a hosted Thing is not looked up');
  await assert.rejects(hostThing(A, options, { file, things, fetcher }), /add --new-key/);
  await assert.rejects(hostThing(B, { ...options, newKey: true }, { file, things, fetcher }), /is not hosted/);
  assert.equal(existsSync(options.keyFile), false);
  assert.equal((await hostThing(A, { ...options, newKey: true }, { file, things, fetcher, now: NOW })).version, 20261228120001);
  assert.equal(nextVersion(undefined, NOW + 1000), 20261228120001);
  assert.equal(nextVersion(20301228120000, NOW), 20301228120001);
});

test('a UUID that is in use is given out only when the maintainer says so', async () => {
  const { file, things, options, empty, full } = place();
  const before = readFileSync(file, 'utf8');
  for (const [fetcher, why] of [[full, /has files of it/], [async () => { throw new Error('x'); }, /did not say/], [async () => new Response('x', { status: 500 }), /did not say/], [async () => new Response('x'), /did not say/]]) {
    await assert.rejects(hostThing(A, options, { file, things, fetcher }), why);
  }
  writeFileSync(join(things, `${A}.yaml`), '');
  await assert.rejects(hostThing(A, options, { file, things, fetcher: empty }), /entry in things/);
  assert.equal(readFileSync(file, 'utf8'), before);
  assert.equal(existsSync(options.keyFile), false);
  await hostThing(A, { ...options, known: true }, { file, things, fetcher: () => assert.fail() });
  assert.deepEqual(Object.keys(readHosted(file)), [A]);
});

test('no key and no master secret lies in this repository, and no key file is overwritten', async () => {
  const { file, things, options, empty } = place();
  const go = (more, id = A) => hostThing(id, { ...options, ...more }, { file, things, fetcher: empty });
  await assert.rejects(go({}, A.toUpperCase()), /UUID/);
  await assert.rejects(go({}, '../x'), /UUID/);
  await assert.rejects(go({ keyFile: join(ROOT, 'docs/x') }), /inside this repository/);
  await assert.rejects(go({ keyFile: join(scratch, 'no/x') }), /does not exist/);
  const link = join(scratch, 'link');
  symlinkSync(join(ROOT, 'docs'), link);
  await assert.rejects(go({ keyFile: join(link, 'x') }), /inside this repository/);
  // The same folder in another spelling, where the disk takes it for the same.
  const other = join(ROOT.toUpperCase(), 'docs');
  if (existsSync(other)) assert.throws(() => checkKeyFile(join(other, 'x')), /inside this repository/);
  writeFileSync(options.keyFile, 'old');
  await assert.rejects(go({}), /exists/);
  assert.equal(readFileSync(options.keyFile, 'utf8'), 'old');
  // A link that leads nowhere would let the key go where it points.
  const dangling = join(scratch, 'dangling');
  symlinkSync(join(scratch, 'elsewhere'), dangling);
  await assert.rejects(go({ keyFile: dangling }), /exists/);

  assert.throws(() => readMaster(join(ROOT, 'package.json')), /inside this repository/);
  symlinkSync(join(ROOT, 'package.json'), join(scratch, 'master-link'));
  assert.throws(() => readMaster(join(scratch, 'master-link')), /inside this repository/);
  assert.throws(() => readMaster(scratch), /not a file/);
  if (process.platform !== 'win32') {
    chmodSync(options.master, 0o644);
    assert.throws(() => readMaster(options.master), /chmod 600/);
    chmodSync(options.master, 0o600);
  }
  writeFileSync(options.master, 'too short');
  rmSync(options.keyFile);
  await assert.rejects(go({}), /43 to 256 characters/);
  assert.equal(existsSync(options.keyFile), false);
});

test('the command shows neither the key nor the master secret', () => {
  const { options } = place();
  const script = join(ROOT, 'scripts/host-thing.mjs');
  // It stops at the UUID or at the key file, so it changes nothing here.
  for (const args of [[], [A], [A, '--master'], ['x', '--master', options.master], [A, '--master', options.master, '--key-file', options.master]]) {
    const { status, stdout, stderr } = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });
    assert.equal(status, 1);
    assert.ok(!`${stdout}${stderr}`.includes(MASTER));
  }
  // A copy of the repository, so that the whole way changes nothing here. --known asks no store.
  const copy = join(scratch, 'copy');
  for (const path of ['scripts', 'gateway/src', 'gateway/hosted.json', 'gateway/wrangler.toml', 'package.json', 'spec.json']) cpSync(join(ROOT, path), join(copy, path), { recursive: true });
  const { status, stdout, stderr } = spawnSync(process.execPath, [join(copy, 'scripts/host-thing.mjs'), A, '--master', options.master, '--key-file', options.keyFile, '--known'], { encoding: 'utf8' });
  assert.equal(status, 0, stderr);
  const key = readFileSync(options.keyFile, 'utf8').trim();
  assert.match(key, /^[A-Za-z0-9_-]{43}$/);
  assert.ok(!`${stdout}${stderr}`.includes(key) && !`${stdout}${stderr}`.includes(MASTER));
  assert.match(stdout, new RegExp(`up\\.s3\\.key_id=${A}\n`));
  assert.ok(readHosted(join(copy, 'gateway/hosted.json'))[A]);
});

test('the list in this repository is one the Worker can use', () => {
  readHosted();
  const { file } = place();
  for (const text of ['[]', 'null', '{"x": 1}\n', `{"${A}": 1}`, `{\n  "${A}": 0\n}\n`, `{\n  "${A}": "1"\n}\n`, `{\n  "${B}": 1,\n  "${A}": 1\n}\n`, `{\n  "${A}": 1,\n  "${A}": 2\n}\n`]) {
    writeFileSync(file, text);
    assert.throws(() => readHosted(file), text);
  }
});

test('the settings fit the limits of a board, and lead to the store that the daily job reads', () => {
  const settings = readSettings();
  const board = Object.fromEntries(boardSettings(A, settings));
  assert.equal(board['up.source_url'], `https://registry.opensensor.space/#${A}`);
  assert.equal(board['up.public_endpoint'], 'https://data.source.coop');
  assert.notEqual(board['up.endpoint'], board['up.public_endpoint']);
  for (const name of ['up.source_url', 'up.public_endpoint', 'up.endpoint']) assert.ok(board[name].length <= 96, name);
  assert.match(board['up.s3.bucket'], /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/);
  assert.match(board['up.prefix'], /^[A-Za-z0-9][\w.-]*(\/[A-Za-z0-9][\w.-]*)*$/);
  assert.ok(board['up.prefix'].length <= 128 && board['up.host_name'].length <= 64);
  assert.match(board['up.s3.key_id'], /^[\x21-\x2b\x2d\x2e\x30-\x7e]{3,128}$/);
  const url = `${folderOf(A, settings)}collection.json`;
  assert.deepEqual(parseEntry(`collection: ${url}\ncontact: octocat\n`).errors, []);
  const { bucket, prefix, endpoint } = addressOf(url.slice(0, url.indexOf('/thing=')), { upload: true });
  assert.deepEqual([endpoint, bucket, prefix], [settings.UPSTREAM, settings.BUCKET, settings.PREFIX]);
});

test('the request form asks what the docs promise, and for no secret', () => {
  const form = readFileSync(join(ROOT, '.github/ISSUE_TEMPLATE/hosting.yml'), 'utf8');
  const { body } = YAML.parse(form);
  const byId = Object.fromEntries(body.filter((part) => part.id).map((part) => [part.id, part]));
  assert.deepEqual(byId.place.attributes.options, ['Outdoors', 'Indoors']);
  for (const id of ['thing', 'board', 'place', 'purpose']) assert.equal(byId[id].validations.required, true, id);
  const terms = byId.terms.attributes.options;
  assert.ok(terms.every(({ required }) => required));
  const text = terms.map(({ label }) => label).join('\n');
  for (const words of [/stays in one place/, /CC BY 4\.0/, /test upload/, /people are at home/, /0\.74 km²/]) assert.match(`${form}${text}`, words);
  const docs = readFileSync(join(ROOT, 'docs/hosting.md'), 'utf8');
  for (const words of [/fixed sensors only/i, /test upload is public/i, /people are at home/, /0\.74 km²/, /--drop <uuid>/, /_probe\/thing=<uuid>/]) assert.match(docs, words);
  assert.doesNotMatch(form, /[\w.]+@[\w.]+/);
});

test('dropping a Thing takes its links out of the root Catalog once its files are gone', () => {
  const folder = checkout();
  const [store, out] = [join(scratch, 'store'), join(scratch, 'store-out')];
  const things = ['3f2b9c1e-6a7d-4e58-9b1c-2d4f6a8e0c13', '7c1e4b9a-3d52-4f86-a0b7-e9d2c5f81a46'];
  for (const id of things) {
    mkdirSync(join(store, `thing=${id}`), { recursive: true });
    cpSync(join(folder, 'examples', `thing=${id}`, 'collection.json'), join(store, `thing=${id}`, 'collection.json'));
  }
  const run = (...args) => spawnSync(process.execPath, [join(ROOT, 'scripts/store-catalog.mjs'), store, '--out', out, ...args], { encoding: 'utf8' });
  assert.equal(run('--host', join(folder, 'fixtures/host.json')).status, 0);
  cpSync(out, store, { recursive: true });
  rmSync(join(store, 'store-catalog-plan.json'));
  rmSync(join(store, `thing=${things[0]}`), { recursive: true });
  // Without --drop the link stays, so the daily job alone never takes a Thing out.
  assert.equal(run().status, 3);
  const dropped = run('--drop', things[0]);
  assert.equal(dropped.status, 0, dropped.stdout);
  for (const name of ['catalog.json', 'README.md']) {
    const text = readFileSync(join(out, name), 'utf8');
    assert.ok(!text.includes(things[0]) && text.includes(things[1]), name);
  }
});
