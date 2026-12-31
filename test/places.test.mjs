// What keeps a test out of the public list, and every script out of the archive, docs/environments.md. Nothing here reads the network.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { build } from '../scripts/build.mjs';
import { checkThing } from '../scripts/lib/collection.mjs';
import { parseEntry, readEntry } from '../scripts/lib/entry.mjs';
import { readSettings } from '../scripts/lib/hosting.mjs';
import { PLACES, addressError, isArchive, readPlaces, storeError } from '../scripts/lib/places.mjs';
import { ROOT, loadSpec } from '../scripts/lib/spec.mjs';
import { addressOf } from '../scripts/store-catalog.mjs';
import { upload } from '../scripts/store-upload.mjs';
import { checkOnce } from './quick.mjs';

const THING = '3f2b9c1e-6a7d-4e58-9b1c-2d4f6a8e0c13';
const spec = await loadSpec();
const example = JSON.parse(readFileSync(join(spec.folder, 'examples', `thing=${THING}`, 'collection.json'), 'utf8'));
const scratch = mkdtempSync(join(tmpdir(), 'registry-places-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

const { account, production, development, archive } = PLACES;
const base = `https://data.source.coop/${account}`;
const at = (store) => `${store}/thing=${THING}/collection.json`;
// The Collection of a board that sends its files to this product.
const boardIn = (product) => ({ ...example, 'partition:glob': `s3://${account}/${product}/dev/thing=${THING}/year=*/month=*/day=*/*.parquet` });
const goodStore = async () => ({ status: 'valid', errors: [], warnings: [], complete: true });
const optionsFor = (pages, asked = []) => ({
  waitMs: 0, store: goodStore, checkCollection: checkOnce,
  fetcher: async (url) => { asked.push(url); return pages[url] ? new Response(JSON.stringify(pages[url])) : new Response('no', { status: 404 }); },
});
const entryOf = (url) => ({ name: `${THING}.yaml`, id: THING, errors: [], ...parseEntry(`collection: ${url}\ncontact: octocat\n`) });

test('every entry of this repository is in a place that may be in the public list', () => {
  const things = join(ROOT, 'things');
  for (const name of readdirSync(things)) {
    const { id, entry } = readEntry(things, name);
    assert.equal(addressError(id, entry.collection), undefined, name);
  }
});

test('production has a product of its own, and the gateway of production writes into it', () => {
  assert.notEqual(production.product, development.product);
  const { UPSTREAM, BUCKET, PREFIX } = readSettings();
  assert.ok(production.folders.map((folder) => `${base}/${production.product}/${folder}`).includes(`${UPSTREAM}/${BUCKET}/${PREFIX}`));
});

test('an address in our account passes only in a folder of production, in its one spelling', () => {
  for (const folder of production.folders) assert.equal(addressError(THING, at(`${base}/${production.product}/${folder}`)), undefined);
  // Stores of other owners, also at source.coop and under a name like ours.
  for (const url of ['https://store.example/net', 'https://data.source.coop/someone/opensensor-space-dev/dev', `https://store.example/${account}/x`, `https://data.source.coop/${account}-2/x`, `https://${account}.s3.amazonaws.com/dev`]) {
    assert.equal(addressError(THING, at(url)), undefined, url);
  }
  const right = `${base}/${production.product}/${production.folders[0]}`;
  const wrong = [...development.folders, ...archive].map((folder) => at(`${base}/${development.product}/${folder}`));
  wrong.push(at(`${base}/${development.product}`), at(`${base}/${production.product}`), at(`${base}/${production.product}/other`), at(`${base}/${production.product}/_archive`), at(`${right}/sub`),
    at(`${right}/../../${development.product}/dev`), at(`${right}/%2e%2e/%2E%2E/${development.product}/dev`), at(`https://data.source.coop/%77alkthru-earth/${development.product}/dev`),
    at(`https://DATA.source.coop/${account}/${development.product}/dev`), at(`https://data.source.coop:8443/${account}/${production.product}/dev`), at(`https://data.source.coop./${account}/${production.product}/dev`),
    at(`https://data.source.coop//${account}/${development.product}/dev`), at(`https://data.source.coop/${account.toUpperCase()}/${development.product}/dev`),
    at(`https://s3.us-west-2.amazonaws.com/us-west-2.opendata.source.coop/${account}/${development.product}/dev`), at(`https://us-west-2.opendata.source.coop.s3.amazonaws.com/${account}/${development.product}/dev`),
    // Not the one of this Thing.
    `${right}/thing=7c1e4b9a-3d52-4f86-a0b7-e9d2c5f81a46/collection.json`);
  for (const url of wrong) assert.match(addressError(THING, url) ?? '', /not a place of production/, url);
});

test('a Collection that names a store for tests is refused, whatever address leads to it', () => {
  assert.equal(storeError(example), undefined);
  assert.equal(storeError(boardIn(production.product)), undefined);
  assert.match(storeError(boardIn(development.product)), /not the one of production/);
  // A product whose name only starts the same, and the bucket behind the service.
  assert.match(storeError(boardIn(`${production.product}x`)), /not the one of production/);
  assert.match(storeError({ ...example, 'partition:glob': `s3://us-west-2.opendata.source.coop/${account}/${development.product}/dev/*.parquet`, 'storage:schemes': {} }), /not the one of production/);
  // Behind a custom domain nothing has to name the service. The gateway of development is such a platform too.
  for (const schemes of [undefined, {}, { a: { platform: 'https://upload.example', bucket: account } }]) {
    const named = (path) => ({ 'partition:glob': `s3://${account}/${path}/thing=${THING}/*.parquet`, 'storage:schemes': schemes });
    for (const path of [`${development.product}/dev`, `${development.product.toUpperCase()}/dev`, ...archive.map((name) => `${production.product}/${name}`)]) assert.match(storeError(named(path)) ?? '', /not the one of production/, path);
    for (const folder of production.folders) assert.equal(storeError(named(`${production.product}/${folder}`)), undefined);
  }
  assert.equal(storeError({ 'partition:glob': `s3://someone/${development.product}/dev/*.parquet` }), undefined);
  // Another owner, and a bucket of our name at another service.
  assert.equal(storeError({ 'partition:glob': 's3://someone/dev/*.parquet', 'storage:schemes': { a: { platform: 'https://data.source.coop', bucket: 'someone' } } }), undefined);
  assert.equal(storeError({ 'partition:glob': `s3://${account}/dev/*.parquet`, 'storage:schemes': { a: { platform: 'https://s3.example', bucket: account } } }), undefined);
  // What is no such text is a matter of the profile, and never a throw here.
  for (const schemes of [undefined, null, 7, 'x', [null], { a: null }, { a: { platform: 7, bucket: {} } }]) assert.equal(storeError({ 'partition:glob': schemes, 'storage:schemes': schemes }), undefined);
});

test('an entry of a test is invalid in a pull request, and its address is not even read', async () => {
  const asked = [];
  const url = at(`${base}/${development.product}/dev`);
  const found = await checkThing(entryOf(url), spec, optionsFor({ [url]: boardIn(development.product) }, asked));
  assert.deepEqual([found.status, found.misplaced, asked], ['invalid', true, []]);
  const own = at('https://sensors.example/net');
  const behind = await checkThing(entryOf(own), spec, optionsFor({ [own]: boardIn(development.product) }));
  assert.deepEqual([behind.status, behind.misplaced, behind.collection], ['invalid', true, undefined]);
  const good = await checkThing(entryOf(own), spec, optionsFor({ [own]: example }));
  assert.deepEqual([good.status, good.misplaced], ['valid', undefined]);
});

test('the build leaves an entry of a test out of every file, also one that was linked the day before', async () => {
  const things = join(scratch, 'things');
  mkdirSync(things);
  const own = at('https://sensors.example/net');
  writeFileSync(join(things, `${THING}.yaml`), `collection: ${own}\ncontact: octocat\n`);
  const out = join(scratch, 'site');
  const site = 'https://network.example';
  const make = async (doc, last, now) => {
    await build({ things, out, admin: join(scratch, 'none'), now, site, options: optionsFor({ [own]: doc, ...(last ? { [`${site}/index.json`]: last } : {}) }) });
    return JSON.parse(readFileSync(join(out, 'index.json'), 'utf8'));
  };
  const before = await make(example, undefined, '2026-12-30T00:00:00.000Z');
  assert.deepEqual(before.things.map(({ status }) => status), ['valid']);
  const now = await make(boardIn(development.product), before, '2026-12-31T00:00:00.000Z');
  assert.equal(now.history.status, 'loaded');
  assert.deepEqual(now.things, []);
  for (const path of readdirSync(out, { recursive: true }).filter((name) => /\.(json|html|md)$/.test(name))) assert.ok(!readFileSync(join(out, path), 'utf8').includes(THING), path);
});

test('no script lists, plans or writes the archive', () => {
  const inside = archive.flatMap((name) => [development.product, production.product].flatMap((product) => [`${product}/${name}`, `${product}/${name}/enviroplus`, `${product}/dev/${name}`]));
  for (const prefix of inside) {
    for (const store of [`${base}/${prefix}`, `s3://${account}/${prefix}`, `s3://us-west-2.opendata.source.coop/${account}/${prefix}`, `${base}/${prefix.toUpperCase()}/`]) {
      for (const upload of [false, true]) assert.throws(() => addressOf(store, { upload }), /this is the archive/, store);
    }
  }
  assert.ok(isArchive({ bucket: account, prefix: `${development.product}/%61rchive` }));
  // The upload stops before it looks at the plan, and before the first write.
  assert.throws(() => upload(join(scratch, 'no-plan'), `${base}/${development.product}/archive`, () => assert.fail()), /this is the archive/);
  const { status, stderr } = spawnSync(process.execPath, [join(ROOT, 'scripts/store-catalog.mjs'), `${base}/${development.product}/archive`, '--upload'], { encoding: 'utf8' });
  assert.equal(status, 2);
  assert.match(stderr, /this is the archive/);
  // The places for Things and the store of another owner are fine.
  for (const { product, folders } of [production, development]) for (const folder of folders) assert.equal(addressOf(`${base}/${product}/${folder}`, { upload: true, development: product === development.product }).prefix, `${product}/${folder}`);
  assert.equal(addressOf('s3://someone/archive', {}).prefix, 'archive');
});

test('the plan and the upload take the product of development only when they are told so, and then no other one', () => {
  const never = () => assert.fail('nothing may be written');
  for (const store of [`${base}/${development.product}/dev`, `${base}/${development.product}`, `s3://${account}/${development.product}/dev`, `${base}/${development.product.toUpperCase()}/dev`]) {
    for (const mode of [false, true]) assert.throws(() => addressOf(store, { upload: mode }), /the product of development/, store);
    assert.equal(addressOf(store, { development: true }).bucket, account);
    assert.throws(() => upload(join(scratch, 'no-plan'), store, never), /the product of development/);
  }
  for (const store of [`${base}/${production.product}/dev`, 'https://store.example/bucket/net']) {
    assert.throws(() => addressOf(store, { development: true }), /only/);
    assert.throws(() => upload(join(scratch, 'no-plan'), store, never, undefined, true), /only/);
  }
  // The archive stays closed with it.
  assert.throws(() => addressOf(`${base}/${development.product}/archive`, { development: true }), /this is the archive/);
  const run = (script, ...args) => spawnSync(process.execPath, [join(ROOT, 'scripts', script), ...args], { encoding: 'utf8' });
  const wrong = `${base}/${development.product}/dev`;
  for (const { status, stderr } of [run('store-catalog.mjs', wrong), run('network-copy.mjs', `${base}/${development.product}`), run('store-upload.mjs', join(scratch, 'no-plan'), wrong)]) {
    assert.notEqual(status, 0);
    assert.match(stderr, /the product of development/);
  }
});

test('places.json cannot name the archive as a place, or one product for both sides', () => {
  const file = join(scratch, 'places.json');
  const read = (change) => {
    const places = structuredClone(PLACES);
    change(places);
    writeFileSync(file, JSON.stringify(places));
    return readPlaces(file);
  };
  assert.deepEqual(read(() => {}), PLACES);
  for (const name of archive) assert.throws(() => read((p) => { p.development.folders.push(name); }), /names the archive/);
  assert.throws(() => read((p) => { p.development.product = p.production.product; }), /one product for production and development/);
  for (const name of ['', '..', 'a/b', 'A', 'a b']) assert.throws(() => read((p) => { p.development.folders = [name]; }), /no plain folder name/);
  assert.throws(() => read((p) => { p.production.folders = []; }), /no plain folder name/);
  // A name that is missing is none, and not the text undefined.
  for (const change of [(p) => { delete p.account; }, (p) => { delete p.production.product; }, (p) => { delete p.development.product; }, (p) => { p.development.folders = [null]; }]) {
    assert.throws(() => read(change), /no plain folder name/);
  }
});
