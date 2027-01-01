// The map preview of a Thing, from the Catalogs that name its File Items to the calls of the AWS CLI. Each store is an object
// in this process. Nothing leaves this computer.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import YAML from 'yaml';
import { BUDGET_MS, CHECK_LIMITS } from '../scripts/lib/collection.mjs';
import { ROOT, loadSpec } from '../scripts/lib/spec.mjs';
import { MAX_ITEMS, PREVIEW, cellsOf, drawingOf, inOrder, pictureOf, planPreviews, readerOf, thingsOf } from '../scripts/previews.mjs';
import { PLAN_FILE, loadSpec as loadStoreSpec, savePlan } from '../scripts/store-catalog.mjs';
import { HOST_FILE, PREVIEW_FILE, upload } from '../scripts/store-upload.mjs';

const spec = await loadSpec();
const { canonical, h3 } = spec;
const scratch = mkdtempSync(join(tmpdir(), 'registry-previews-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

const STORE = 'https://store.example/bucket/net';
const ID = '00000000-0000-4000-8000-000000000001';
const THING = `thing=${ID}`;
// A is in the middle of the ring, so its bbox is inside the one of the ring. FAR is some cells away.
const A = h3.latLngToCell(30.06, 31.49, canonical.RESOLUTION);
const RING = h3.gridRing(A, 1).sort();
const FAR = h3.gridRing(A, 5)[0];
const bboxOf = (...cells) => canonical.bboxOf(canonical.geometryOf(cells));

// A store with one fixed Thing. The cells are those of its File Items in order, one each quarter of an hour.
const storeOf = (cells, { bbox = bboxOf(...new Set(cells.filter(Boolean))), change = () => {}, start = Date.UTC(2026, 11, 30) } = {}) => {
  const files = {};
  const link = (rel, href) => ({ rel, href });
  const add = (path, rel, href) => { (files[path] ??= { links: [] }).links.push(link(rel, href)); };
  const seen = new Set();
  const once = (path, rel, href) => { if (!seen.has(path + href)) { seen.add(path + href); add(path, rel, href); } };
  const collection = `${THING}/collection.json`;
  files[collection] = {
    title: 'Site', 'opensensor:mobility': 'fixed', updated: '2026-12-31T00:00:00Z', links: [], assets: { thumbnail: { href: './thumbnail.png' } },
    extent: { spatial: { bbox: [bbox] }, temporal: { interval: [['2026-12-01T00:00:00Z', null]] } },
  };
  cells.forEach((cell, n) => {
    const [date, time] = new Date(start + n * 900_000).toISOString().split('T');
    const [y, m, d] = date.split('-');
    const item = `./day=${d}/data_${time.slice(0, 2)}${time.slice(3, 5)}.json`;
    once(collection, 'child', `./year=${y}/catalog.json`);
    once(`${THING}/year=${y}/catalog.json`, 'child', `./month=${m}/catalog.json`);
    once(`${THING}/year=${y}/month=${m}/catalog.json`, 'item', item);
    files[`${THING}/year=${y}/month=${m}/${item.slice(2)}`] = { properties: cell ? { 'grid:code': `H3-${cell}` } : {} };
  });
  change(files);
  const asked = [];
  const read = async (path) => { asked.push(path); return structuredClone(files[path]); };
  return { files, asked, read, items: () => asked.filter((path) => path.includes('/day=')) };
};
const many = (cell, n) => Array(n).fill(cell);

test('a Thing that never moved costs one File Item, and the picture is the one of the spec', async () => {
  const store = storeOf(many(A, 500));
  assert.deepEqual(await cellsOf(THING, store.read, spec), { cells: [A] });
  assert.deepEqual(store.items(), [`${THING}/year=2027/month=01/day=04/data_0445.json`]);
  assert.equal(store.asked.length, 5);
  // The same picture as the spec makes for its own example, from the geometry of the File Items.
  const example = (path) => readFileSync(join(spec.folder, 'examples', path));
  const root = JSON.parse(example('catalog.json'));
  const read = async (path) => JSON.parse(example(path));
  let drawn = 0;
  for (const thing of thingsOf(root)) {
    const { cells, none } = await cellsOf(thing, read, spec);
    if (none) { assert.match(none, /^it moves/); continue; }
    drawn += 1;
    assert.ok(drawingOf(cells, spec).equals(example(`${thing}/${PREVIEW}`)), thing);
  }
  assert.equal(drawn, 2);
});

test('each place of a Thing that moved is found with few reads', async () => {
  for (const [what, cells, wanted] of [
    ['once', [...many(FAR, 700), ...many(A, 900)], [A, FAR]],
    ['three times', [...many(RING[0], 10), ...many(RING[2], 900), ...many(FAR, 3), ...many(A, 700)], [A, FAR, RING[0], RING[2]]],
    // The newest and the oldest file are the same, so only the bbox says that there is more.
    ['away and back', [...many(A, 900), ...many(FAR, 200), ...many(A, 900)], [A, FAR]],
    ['in its last file', [...many(FAR, 900), A], [A, FAR]],
  ]) {
    const store = storeOf(cells);
    assert.deepEqual(await cellsOf(THING, store.read, spec), { cells: wanted.sort() }, what);
    assert.ok(store.items().length < 60, `${what}, ${store.items().length}`);
    assert.equal(new Set(store.items()).size, store.items().length, what);
  }
});

test('a Thing whose cells are not all found gets no picture, and the search has an end', async () => {
  const gone = storeOf(many(A, 3000), { bbox: bboxOf(A, FAR) });
  assert.match((await cellsOf(THING, gone.read, spec)).none, /^the cells of 100 File Items do not fill the bbox/);
  assert.equal(gone.items().length, MAX_ITEMS);
  // With few files the search ends when each one was read.
  const few = storeOf(many(A, 5), { bbox: bboxOf(A, FAR) });
  assert.match((await cellsOf(THING, few.read, spec)).none, /of 5 File Items/);
  for (const [what, change, wanted] of [
    ['moves', (f) => { f[`${THING}/collection.json`]['opensensor:mobility'] = 'moving'; }, /^it moves/],
    ['names another picture', (f) => { f[`${THING}/collection.json`].assets.thumbnail.href = 'https://evil.example/x.png'; }, /does not name/],
    ['names none', (f) => { delete f[`${THING}/collection.json`].assets; }, /does not name/],
    ['has no Collection', (f) => { delete f[`${THING}/collection.json`]; }, /no Collection/],
    ['has no File Item yet', (f) => { f[`${THING}/collection.json`].links = []; }, /links a File Item/],
    ['has no Catalog yet', (f) => { delete f[`${THING}/year=2026/catalog.json`]; }, /links a File Item/],
    ['names many years', (f) => { f[`${THING}/collection.json`].links = Array.from({ length: 401 }, (_, n) => ({ rel: 'child', href: `./year=${1000 + n}/catalog.json` })); }, /too many years/],
  ]) assert.match((await cellsOf(THING, storeOf([A, A], { change }).read, spec)).none ?? '', wanted, what);
});

test('no text of a store reaches the picture or an address but a cell in the bbox and a name of the layout', async () => {
  const last = `${THING}/year=2026/month=12/day=30/data_0015.json`;
  for (const code of [`H3-${FAR}`, 'H3-000000000000000', 'H3-fffffffffffffff', `H3-${h3.cellToChildren(A, 9)[0]}`, A, 7, null, '../x', { toString: 'x' }]) {
    const store = storeOf([A, A], { change: (f) => { f[last].properties['grid:code'] = code; } });
    // The one before is good and fills the bbox.
    assert.deepEqual(await cellsOf(THING, store.read, spec), { cells: [A] }, String(code?.length));
  }
  const store = storeOf([A, A], { change: (f) => {
    f[`${THING}/collection.json`].links.push({ rel: 'child', href: 'https://evil.example/year=2030/catalog.json' }, { rel: 'child', href: './year=2030/../catalog.json' }, { rel: 'child', href: 7 }, null);
    f[`${THING}/year=2026/month=12/catalog.json`].links.push({ rel: 'item', href: './day=31/../../x.json' }, { rel: 'item', href: './day=31/data_0000.parquet' }, { rel: 'item', href: './day=31/data_0000.json\n' });
  } });
  assert.deepEqual(await cellsOf(THING, store.read, spec), { cells: [A] });
  assert.ok(store.asked.every((path) => path in store.files), store.asked.join('\n'));
  assert.deepEqual(thingsOf({ links: [
    { rel: 'child', href: `./${THING}/collection.json` }, { rel: 'child', href: `${THING}/collection.json` }, { rel: 'item', href: `./${THING}x/collection.json` },
    { rel: 'child', href: './thing=../collection.json' }, { rel: 'child', href: './openaq/catalog.json' },
  ] }), [THING]);
});

const etagOf = (body) => `"${createHash('md5').update(body).digest('hex')}"`;
const plan = (store, now = {}, options = {}) => planPreviews([THING], {
  read: store.read, picture: async (path) => (path in now ? { body: now[path], etag: etagOf(now[path]) } : undefined), spec, ...options,
});
const PATH = `${THING}/${PREVIEW}`;

test('a picture is written once, and again only when the cells change', async () => {
  const first = await plan(storeOf(many(A, 20)));
  assert.deepEqual(first.writes.map((w) => [w.path, w.etag]), [[PATH, undefined]]);
  const now = { [PATH]: first.writes[0].body };
  // More files in the same cell change nothing.
  assert.deepEqual(await plan(storeOf(many(A, 300)), now), { writes: [], unchanged: 1, notes: [] });
  const moved = await plan(storeOf([...many(A, 300), ...many(FAR, 2)]), now);
  assert.deepEqual(moved.writes.map((w) => [w.path, w.etag]), [[PATH, etagOf(now[PATH])]]);
  assert.ok(!moved.writes[0].body.equals(now[PATH]));
  // A picture that somebody else put there stays, and so does ours when the cells are not all found.
  for (const body of [Buffer.from('a photo'), Buffer.alloc(0), Buffer.concat([now[PATH].subarray(0, 16), Buffer.alloc(900)])]) {
    const other = await plan(storeOf(many(A, 20)), { [PATH]: body });
    assert.deepEqual([other.writes, other.unchanged], [[], 0]);
    assert.match(other.notes[0], /is not from this script, so it stays$/);
  }
  assert.deepEqual((await plan(storeOf([A], { bbox: bboxOf(A, FAR) }), now)).writes, []);
});

test('a fault of one Thing leaves the others as they are, and the time has an end', async () => {
  const good = storeOf(many(A, 20));
  const other = THING.replace(/1$/, '2');
  const read = async (path) => {
    if (path.startsWith(other)) throw new Error('HTTP 503');
    return good.read(path);
  };
  const { writes, notes } = await planPreviews([other, THING], { read, picture: async () => undefined, spec });
  assert.deepEqual(writes.map((w) => w.path), [PATH]);
  assert.deepEqual(notes, [`${other} gets no new map preview, HTTP 503`]);
  // A Collection with a wrong bbox is a fault too.
  const broken = storeOf([A], { change: (f) => { f[`${THING}/collection.json`].extent = 7; } });
  assert.match((await plan(broken)).notes[0], /bbox cannot be used/);
  const late = await plan(good, {}, { deadline: Date.now() - 1 });
  assert.deepEqual(late.writes, []);
  assert.match(late.notes[0], /time for this run was used up/);
  // Each read gets the time of its Thing and never more than that of the run.
  const given = [];
  const deadline = Date.now() + 5_000;
  await plan({ read: async (path, until) => { given.push(until); return good.read(path); } }, {}, { deadline });
  assert.ok(given.length > 3 && given.every((until) => until === deadline));
});

test('a document of the plan comes before the published one, and a missing one is no fault', async () => {
  const at = join(scratch, 'plan');
  mkdirSync(join(at, THING), { recursive: true });
  writeFileSync(join(at, 'catalog.json'), '{"from": "plan"}');
  const asked = [];
  const answers = { [`${STORE}/${THING}/collection.json`]: [200, '{"from": "store"}'], [`${STORE}/bad.json`]: [200, '{'], [`${STORE}/down.json`]: [503, ''] };
  const fetcher = async (url) => { asked.push(url); const [status, body] = answers[url] ?? [404, '']; return new Response(body, { status }); };
  const read = readerOf(STORE, at, { fetcher, waitMs: 1 });
  assert.deepEqual(await read('catalog.json'), { from: 'plan' });
  assert.deepEqual(asked, []);
  assert.deepEqual(await read(`${THING}/collection.json`), { from: 'store' });
  assert.equal(await read('none.json'), undefined);
  await assert.rejects(read('bad.json'), /^Error: a document is no JSON$/);
  await assert.rejects(read('down.json'), /HTTP 503/);
});

test('the read of the present picture has an end and a size, and a store with no usable ETag keeps its file', async () => {
  const good = storeOf(many(A, 20));
  const [{ body }] = (await plan(good)).writes;
  const etag = etagOf(body);
  const answer = (bytes, tag = etag) => async () => new Response(bytes, { headers: tag ? { etag: tag } : {} });
  const from = (fetcher) => pictureOf(STORE, { fetcher, waitMs: 1 });
  assert.deepEqual(await from(answer(body))(PATH), { body, etag });
  assert.equal(await from(async () => new Response('', { status: 404 }))(PATH), undefined);
  const notes = async (fetcher, options) => {
    const { writes, notes: [note] } = await planPreviews([THING], { read: good.read, picture: from(fetcher), spec, ...options });
    assert.deepEqual(writes, []);
    return note;
  };
  assert.match(await notes(answer(Buffer.alloc(300 * 1024))), /is larger than 262144 bytes/);
  assert.match(await notes(async () => new Response('', { status: 503 })), /HTTP 503/);
  const moved = Buffer.concat([body, Buffer.from('x')]);
  for (const tag of [null, 'W/"x"', '--debug']) assert.match(await notes(answer(moved, tag)), /gave no ETag/, tag);
  // A store that never answers this one read costs the time of its Thing and no more.
  const silent = (url, { signal }) => new Promise((_, fail) => { signal.addEventListener('abort', () => fail(signal.reason)); });
  const start = Date.now();
  assert.match(await notes(silent, { deadline: start + 300 }), /time for this run was used up/);
  assert.ok(Date.now() - start < 5_000);
});

test('the order is another one on each run and has each Thing once', () => {
  const things = Array.from({ length: 30 }, (_, n) => `thing=${n}`);
  const orders = ['a', 'b', 'a'].map((seed) => inOrder(things, seed));
  assert.deepEqual(orders[0], orders[2]);
  assert.notDeepEqual(orders[0], orders[1]);
  for (const order of orders) assert.deepEqual([...order].sort(), [...things].sort());
  assert.match(readFileSync(join(ROOT, 'scripts/previews.mjs'), 'utf8'), /const things = inOrder\(thingsOf\(root\), new Date\(\)\.toISOString\(\)\);/);
});

test('only the map preview of a Thing is uploaded, as a picture and with its condition', async () => {
  const out = join(scratch, 'out');
  const store = await loadStoreSpec(spec.folder);
  const { writes } = await plan(storeOf(many(A, 20)));
  // The job of the spec never writes this name, so the script has its own way for it.
  await assert.rejects(savePlan(store, join(scratch, 'refused'), {}, writes), /not a catalog host file/);
  const all = [...writes, { path: PATH.replace(/1\//, '2/'), body: writes[0].body, etag: etagOf('old') }];
  await savePlan(store, out, {}, all, async (folder, list) => { for (const write of list) await folder.write(write); });
  const calls = [];
  assert.equal(upload(out, STORE, (args) => calls.push(args.join(' ')), PREVIEW_FILE), 2);
  assert.ok(calls[0].includes(` --key net/${PATH} `) && calls[0].endsWith(' --content-type image/png --cache-control no-cache --if-none-match *'), calls[0]);
  assert.ok(calls[1].endsWith(` --if-match ${etagOf('old')}`), calls[1]);
  // A refused one does not keep the others back, and the step still says that it failed.
  const sent = [];
  const refuse = (args) => { sent.push(args[args.indexOf('--key') + 1]); if (sent.length === 1) throw Object.assign(new Error('x'), { stderr: 'PreconditionFailed' }); };
  assert.throws(() => upload(out, STORE, refuse, PREVIEW_FILE), /^Error: 1 of 2 files, thing=\S+ was not uploaded, PreconditionFailed$/);
  assert.deepEqual(sent, all.map(({ path }) => `net/${path}`));
  // The other uploads take no picture, and this one takes nothing else.
  assert.throws(() => upload(out, STORE, () => assert.fail()), /not a name a catalog host may write/);
  assert.ok(!HOST_FILE.test(PATH));
  const names = [`${THING}/collection.json`, `${THING}/README.md`, 'catalog.json', `${THING}/year=2026/catalog.json`, 'thumbnail.png', `${THING}/year=2026/thumbnail.png`, `x/${PATH}`, `${PATH}/`, `${PATH}\n`, `${THING}/thumbnailxpng`, `${THING.toUpperCase()}/thumbnail.png`];
  for (const [n, path] of names.entries()) {
    const at = join(scratch, `name-${n}`);
    mkdirSync(at);
    writeFileSync(join(at, PLAN_FILE), JSON.stringify({ documents: [{ path, bytes: 1, sha256: 'x', replaces: null }] }));
    assert.throws(() => upload(at, STORE, () => assert.fail(), PREVIEW_FILE), /not a name of a map preview/, path);
  }
});

test('no fault of the map previews holds up anything else', () => {
  const { jobs } = YAML.parse(readFileSync(join(ROOT, '.github/workflows/publish.yml'), 'utf8'));
  const [build, store] = [jobs.build.steps, jobs.store.steps];
  assert.deepEqual(build.slice(-2).map((s) => s.name), ['Plan the map previews', 'Hand the map previews over']);
  const from = store.findIndex((s) => s.with?.name === 'map-previews');
  assert.equal(store[from - 1].name, 'Upload the copy of the network Catalog');
  assert.equal(store[from + 1].name, 'Upload the map previews');
  // Only the reports on the other parts come later, and they ask for nothing of this.
  assert.ok(store.slice(from + 2).every((s) => /^Report /.test(s.name) && !/preview|drawn/.test(JSON.stringify(s))));
  for (const step of [...build.slice(-2), ...store.slice(from, from + 2)]) {
    assert.equal(step['continue-on-error'], true, step.name);
    assert.ok(step['timeout-minutes'] <= 10, step.name);
  }
  // The limit of the job would end the whole run, so it is never the first one that is reached. Ten minutes are for the setup.
  const minutes = build.reduce((sum, step) => sum + (step['timeout-minutes'] ?? 0), 0);
  const check = (BUDGET_MS + CHECK_LIMITS.ms + CHECK_LIMITS.stacMs) / 60_000;
  assert.ok(minutes + check + 10 <= jobs.build['timeout-minutes'], `${minutes} and ${check}`);
  const { run, 'timeout-minutes': limit } = build.find((s) => s.name === 'Plan the map previews');
  assert.ok(Number(/--minutes (\d+)/.exec(run)[1]) < limit);
});
