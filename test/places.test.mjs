// What keeps a test out of the public list, and every script out of the archive, docs/environments.md. Nothing here reads the network.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { build } from '../scripts/build.mjs';
import { checkThing, checkThings } from '../scripts/lib/collection.mjs';
import { developmentCatalog, developmentRole, developmentStore, entriesIn } from '../scripts/lib/development.mjs';
import { parseEntry, readEntry } from '../scripts/lib/entry.mjs';
import { HOSTED_DEV_FILE, HOSTED_FILE, MOVING_DEV_FILE, MOVING_FILE, listsOf, readSettings } from '../scripts/lib/hosting.mjs';
import { PLACES, addressError, isArchive, readPlaces, storeError } from '../scripts/lib/places.mjs';
import { ROOT, loadSpec } from '../scripts/lib/spec.mjs';
import { addressOf } from '../scripts/store-catalog.mjs';
import { COPY_FILE, upload } from '../scripts/store-upload.mjs';
import { checkOnce } from './quick.mjs';
import YAML from 'yaml';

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
    for (const mode of [false, true]) assert.throws(() => addressOf(store, { upload: mode }), /the product of development.*add --development/, store);
    assert.throws(() => upload(join(scratch, 'no-plan'), store, never), /the product of development/);
  }
  for (const store of [`${base}/${development.product}/dev`, `s3://${account}/${development.product}/dev/`, `s3://us-west-2.opendata.source.coop/${account}/${development.product}/dev`]) assert.match(addressOf(store, { development: true }).prefix, /\/dev$/);
  for (const store of [`${base}/${production.product}/dev`, 'https://store.example/bucket/net']) {
    assert.throws(() => addressOf(store, { development: true }), /only/);
    assert.throws(() => upload(join(scratch, 'no-plan'), store, never, undefined, true), /only/);
  }
  // The archive stays closed with it.
  assert.throws(() => addressOf(`${base}/${development.product}/archive`, { development: true }), /this is the archive/);
  const run = (script, ...args) => spawnSync(process.execPath, [join(ROOT, 'scripts', script), ...args], { encoding: 'utf8' });
  const wrong = `${base}/${development.product}/dev`;
  for (const { status, stderr } of [run('store-catalog.mjs', wrong), run('previews.mjs', wrong), run('store-upload.mjs', join(scratch, 'no-plan'), wrong, '--previews'), run('network-copy.mjs', `${base}/${development.product}`), run('store-upload.mjs', join(scratch, 'no-plan'), wrong)]) {
    assert.notEqual(status, 0);
    assert.match(stderr, /the product of development/);
  }
});

test('a plan and an upload take only the folders for Things in our account, and the copy only the root of production', () => {
  const never = () => assert.fail('nothing may be written');
  const { product, folders } = production;
  for (const folder of folders) assert.equal(addressOf(`${base}/${product}/${folder}/`, {}).prefix, `${product}/${folder}`);
  for (const path of [product, `${product}/poc`, `${product}/${folders[0]}/sub`, `${product}/${folders[0].toUpperCase()}`, `${product}x/${folders[0]}`, `${product}//${folders[0]}`, `${product}/poc/../${folders[0]}`, 'else']) {
    for (const store of [`${base}/${path}`, `s3://${account}/${path}`, `s3://us-west-2.opendata.source.coop/${account}/${path}`]) {
      for (const mode of [false, true]) assert.throws(() => addressOf(store, { upload: mode }), /not a place of production/, store);
    }
    assert.throws(() => upload(join(scratch, 'no-plan'), `${base}/${path}`, never), /not a place of production/, path);
  }
  assert.equal(addressOf(`${base}/${product}`, { copy: true }).prefix, product);
  for (const folder of folders) {
    assert.throws(() => addressOf(`${base}/${product}/${folder}`, { copy: true }), /The copy goes to the root/);
    assert.throws(() => upload(join(scratch, 'no-plan'), `${base}/${product}/${folder}`, never, COPY_FILE), /The copy goes to the root/);
  }
});

test('a folder of production with the name of the product of development is not development', () => {
  for (const path of [`${production.product}/${development.product}`, `${production.product}/dev/${development.product}/dev`, `${development.product}/dev/sub`, `${development.product}/other`, development.product]) {
    assert.throws(() => addressOf(`${base}/${path}`, { development: true }), /a folder of the product of development only/, path);
  }
  assert.throws(() => addressOf(`s3://someone/${account}/${development.product}/dev`, { development: true }), /only/);
  for (const folder of development.folders) assert.equal(addressOf(`${base}/${development.product}/${folder}`, { development: true }).prefix, `${development.product}/${folder}`);
});

test('a folder of another owner may have the name of our account', () => {
  for (const url of [`https://data.source.coop/someone/${account}/net`, `https://data.source.coop/someone/${account}/${development.product}/dev`, `https://s3.us-west-2.amazonaws.com/us-west-2.opendata.source.coop/someone/${account}/net`]) {
    assert.equal(addressError(THING, at(url)), undefined, url);
  }
  // But no way around it back into our account.
  for (const path of [`someone%2F..%2F${account}`, `someone/%2e%2e/${account}`, `someone%2F..%2F..%2F${account}`]) {
    assert.match(addressError(THING, at(`https://data.source.coop/${path}/${development.product}/dev`)) ?? '', /not a place of production/, path);
  }
  const schemes = { a: { platform: 'https://data.source.coop', bucket: 'someone' } };
  for (const path of [`${account}/net`, `${account}/${development.product}/dev`, `${account}/archive`]) assert.equal(storeError({ 'partition:glob': `s3://someone/${path}/*.parquet`, 'storage:schemes': schemes }), undefined, path);
  for (const path of [`${account}/net`, `net/${account}/${production.product}`]) assert.equal(addressOf(`s3://someone/${path}`, {}).prefix, path);
});

test('the copy of the network Catalog names no option that its script does not have', () => {
  for (const path of [`${development.product}`, `${development.product}/dev`, `${production.product}/dev`]) {
    const { status, stderr } = spawnSync(process.execPath, [join(ROOT, 'scripts/network-copy.mjs'), `${base}/${path}`], { encoding: 'utf8' });
    assert.notEqual(status, 0);
    assert.match(stderr, /The copy goes to the root of the product of production/, path);
    assert.doesNotMatch(stderr, /--development/, path);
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

const dev = YAML.parse(readFileSync(join(ROOT, '.github/workflows/dev.yml'), 'utf8'));

test('the run of development takes a folder of development only, and never the archive', () => {
  assert.deepEqual(dev.on.workflow_dispatch.inputs.folder.options, development.folders);
  assert.equal(developmentRole(), `arn:aws:iam::${account}--${development.run.account}:role/FullAccess`);
  for (const run of [undefined, {}, { account: 'registry-catalog' }, { account: '' }, { account: 'x/y-dev' }]) assert.throws(() => developmentRole({ ...PLACES, development: { ...development, run } }), /no account with a plain name/);
  for (const folder of development.folders) {
    assert.equal(developmentStore(folder), `${base}/${development.product}/${folder}`);
    assert.equal(developmentCatalog(folder).id, `opensensor-development-${folder}`);
  }
  // The job that signs in has no node_modules, so the script must work without them.
  const bare = join(scratch, 'bare');
  for (const path of ['scripts', 'places.json', 'spec.json', 'package.json']) cpSync(join(ROOT, path), join(bare, path), { recursive: true });
  const place = (...args) => spawnSync(process.execPath, [join(bare, 'scripts/dev-place.mjs'), ...args], { encoding: 'utf8' });
  assert.equal(place('dev').stdout, `store=${developmentStore('dev')}\nrole=${developmentRole()}\n`);
  assert.deepEqual(JSON.parse(place('poc', '--catalog').stdout), developmentCatalog('poc'));
  for (const folder of [...archive, 'things', '', 'dev/../archive', '../opensensor-space/dev', 'dev\nrole=x']) {
    assert.throws(() => developmentStore(folder), /folders of development/);
    for (const args of [[folder], [folder, '--catalog']]) {
      const { status, stdout } = place(...args);
      assert.deepEqual([status, stdout], [2, ''], folder);
    }
    assert.equal(spawnSync(process.execPath, [join(ROOT, 'scripts/build.mjs'), `--dev=${folder}`, '--out', join(scratch, 'never')]).status, 2, folder);
  }
});

test('the workflow of development starts by hand only and names nothing of production', () => {
  assert.deepEqual(Object.keys(dev.on), ['workflow_dispatch']);
  assert.deepEqual(Object.keys(dev.jobs), ['build', 'store', 'hosted', 'report']);
  const { build: reads, store } = dev.jobs;
  assert.deepEqual(reads.permissions, { contents: 'read' });
  assert.equal(reads.environment, undefined);
  assert.deepEqual(store.permissions, { contents: 'read', 'id-token': 'write' });
  assert.equal(store.environment, 'catalog-dev');
  const text = JSON.stringify(dev);
  assert.doesNotMatch(text, /\bvars\.|github-pages|pages@|deploy-pages|archive/);
  assert.ok(!text.includes(`${account}/${production.product}`));
  // The folder that a person chose reaches a shell line as a variable only.
  for (const { steps } of [reads, store]) for (const { run = '' } of steps) assert.doesNotMatch(run, /\$\{\{/);
  // The job that signs in installs nothing, reads the place from its own checkout and keeps the plan out of it.
  const runs = store.steps.flatMap(({ run }) => run ?? []).join('\n');
  assert.deepEqual([...runs.matchAll(/\bnode (\S+)/g)].map((m) => m[1]), ['scripts/dev-place.mjs', 'scripts/store-upload.mjs']);
  assert.doesNotMatch(runs, /\b(npm|npx|pnpm|yarn|curl|wget|gh|git|docker|pip|apt)\b/);
  for (const { uses = '' } of store.steps) assert.doesNotMatch(uses, /^(actions\/(setup-|cache)|\.|docker:)/);
  assert.deepEqual(store.steps.filter((s) => s.uses?.startsWith('actions/download-artifact@')).map((s) => s.with), [{ name: 'store-plan', path: '${{ runner.temp }}/store-plan' }]);
  assert.equal(store.steps.find(({ id }) => id === 'login').with['role-to-assume'], '${{ steps.place.outputs.role }}');
  // Both scripts are told the side, so an address of production is refused.
  for (const { run = '' } of [...reads.steps, ...store.steps]) if (/store-(catalog|upload)\.mjs/.test(run)) assert.match(run, / --development$/);
  assert.doesNotMatch(JSON.stringify(store), /needs\.build\.outputs\.(?!plan(ned)?\b)/);
  const step = reads.steps.find((s) => s.run?.includes('store-catalog.mjs'));
  assert.ok(Number(/--minutes (\d+)/.exec(step.run)[1]) < step['timeout-minutes']);
});

test('the build of development lists the Things of its folder and leaves out one that names production', async () => {
  const things = join(scratch, 'development');
  mkdirSync(things);
  const other = THING.replace(/^3/, '4');
  entriesIn(things, developmentStore('dev'), [`thing=${THING}`, `thing=${other}`, 'thing=x', 'admin', '..']);
  assert.deepEqual(readdirSync(things).sort(), [`${THING}.yaml`, `${other}.yaml`]);
  assert.deepEqual(readEntry(things, `${THING}.yaml`).errors, []);
  const url = (id) => `${developmentStore('dev')}/thing=${id}/collection.json`;
  const pages = { [url(THING)]: boardIn(development.product), [url(other)]: JSON.parse(JSON.stringify(boardIn(production.product)).replaceAll(THING, other)) };
  const run = (options) => build({ things, out: join(scratch, 'development-site'), admin: join(scratch, 'none'), now: '2026-12-31T00:00:00Z', options });
  const index = await run({ ...optionsFor(pages), side: 'development' });
  assert.deepEqual(index.things.map(({ id }) => id), [THING]);
  // Without the side it is the public list, and none of them may be in it.
  assert.deepEqual((await run(optionsFor(pages))).things, []);
});

test('a hosted Thing that moves is marked without the yes of its owner, and a yes counts on its own side only', async () => {
  const id = '7c1e4b9a-3d52-4f86-a0b7-e9d2c5f81a46';
  const moving = JSON.parse(readFileSync(join(spec.folder, 'examples', `thing=${id}`, 'collection.json'), 'utf8'));
  assert.equal(moving['opensensor:mobility'], 'moving');
  const check = async (url, lists, more = {}) => {
    const [found] = await checkThings([{ name: `${id}.yaml`, id, errors: [], ...parseEntry(`collection: ${url}\ncontact: octocat\n`) }], spec, { ...optionsFor({ [url]: moving }), lists, ...more });
    return [found.status, found.errors, found.misplaced];
  };
  const own = `https://sensors.example/net/thing=${id}/collection.json`;
  const yes = { [id]: '2026-10-01T00:00:00Z' };
  const [status, errors, misplaced] = await check(own, { hosted: { [id]: 1 }, moving: {} });
  assert.deepEqual([status, errors.length, misplaced], ['invalid', 1, undefined]);
  assert.match(errors[0], /no yes of its owner/);
  assert.deepEqual(await check(own, { hosted: { [id]: 1 }, moving: yes }), ['valid', [], undefined]);
  // One in the store of its owner needs none, and the real lists have no such Thing.
  assert.deepEqual(await check(own, { hosted: {}, moving: {} }), ['valid', [], undefined]);
  assert.deepEqual(await check(own), ['valid', [], undefined]);
  // Without lists of its own a run reads those of its side.
  assert.notDeepEqual([HOSTED_FILE, MOVING_FILE], [HOSTED_DEV_FILE, MOVING_DEV_FILE]);
  const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
  assert.deepEqual([listsOf(), listsOf('development')], [{ hosted: read(HOSTED_FILE), moving: read(MOVING_FILE) }, { hosted: read(HOSTED_DEV_FILE), moving: read(MOVING_DEV_FILE) }]);
});
