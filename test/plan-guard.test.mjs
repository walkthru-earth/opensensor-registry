// One Thing of a shared store must not stop the plan for the others. Nothing here reads the network.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import YAML from 'yaml';
import { CHECK_LIMITS } from '../scripts/lib/collection.mjs';
import { MAX_BYTES, MAX_FILES, MAX_STORED, guardedStore } from '../scripts/lib/plan-guard.mjs';
import { ROOT, checkout } from '../scripts/lib/spec.mjs';
import { plannedFiles } from '../scripts/store-upload.mjs';

const folder = checkout();
const SCRIPT = join(ROOT, 'scripts/store-catalog.mjs');
const HOST = join(folder, 'fixtures/host.json');
const BAD = '3f2b9c1e-6a7d-4e58-9b1c-2d4f6a8e0c13';
const GOOD = '7c1e4b9a-3d52-4f86-a0b7-e9d2c5f81a46';
const scratch = mkdtempSync(join(tmpdir(), 'registry-guard-'));
after(() => rmSync(scratch, { recursive: true, force: true }));
const example = (id) => JSON.parse(readFileSync(join(folder, 'examples', `thing=${id}`, 'collection.json'), 'utf8'));
const itemOf = (id) => readdirSync(join(folder, 'examples', `thing=${id}`), { recursive: true }).find((path) => /data_[0-9_]*\.json$/.test(path));

// The example with a link for each of these years, as a board writes one for each year from its start to updated.
const withYears = (first, last) => {
  const doc = example(BAD);
  const child = doc.links.find((l) => l.rel === 'child');
  const [, year] = /year=(\d{4})/.exec(child.href);
  const years = Array.from({ length: last - first + 1 }, (_, i) => JSON.parse(JSON.stringify(child).replaceAll(year, String(first + i))));
  doc.links = doc.links.filter((l) => l.rel !== 'child').toSpliced(doc.links.indexOf(child), 0, ...years);
  return doc;
};
const START = new Date(example(BAD).extent.temporal.interval[0][0]).getUTCFullYear();

// A Collection that follows the profile and names each year since then.
const since = (first) => {
  const doc = withYears(first, new Date(example(BAD).updated).getUTCFullYear());
  doc.extent.temporal.interval[0][0] = `${first}-01-01T00:00:00Z`;
  return doc;
};

// One that was updated so many hours from now.
const ahead = (hours) => {
  const updated = new Date(Date.now() + hours * 60 * 60_000);
  return { ...withYears(START, updated.getUTCFullYear()), updated: updated.toISOString() };
};

let count = 0;
// A store of two Things with one file each.
const storeWith = (collection) => {
  count += 1;
  const store = join(scratch, `store-${count}`);
  for (const id of [BAD, GOOD]) {
    const at = join(store, `thing=${id}`);
    mkdirSync(join(at, itemOf(id), '..'), { recursive: true });
    writeFileSync(join(at, itemOf(id)), '{}');
    writeFileSync(join(at, itemOf(id).replace(/json$/, 'parquet')), 'x');
    writeFileSync(join(at, 'collection.json'), JSON.stringify(id === BAD ? collection : example(id)));
  }
  return store;
};
const plan = (store, ...args) => {
  const out = `${store}-out`;
  const run = spawnSync(process.execPath, [SCRIPT, store, '--host', HOST, '--out', out, ...args], { encoding: 'utf8' });
  const root = existsSync(join(out, 'catalog.json')) ? JSON.parse(readFileSync(join(out, 'catalog.json'), 'utf8')) : undefined;
  return { ...run, out, linked: root?.links.filter((l) => l.rel === 'child').map((l) => l.href) };
};

test('a Collection that ends with the last file of tomorrow is planned', () => {
  // The last file that is allowed ends less than 48 hours from now.
  const { status, linked, stderr } = plan(storeWith(ahead(47)));
  assert.equal(status, 0, stderr);
  assert.equal(linked.length, 2);
});

test('a good Thing is planned as before', () => {
  const { status, linked, stderr, stdout } = plan(storeWith(example(BAD)));
  assert.equal(status, 0, stderr);
  assert.deepEqual(linked, [BAD, GOOD].map((id) => `./thing=${id}/collection.json`));
  assert.doesNotMatch(stdout, /would stop/);
});

// Each of these follows the profile or breaks the planner, and none is larger than the gateway takes.
const long = 'x'.repeat(60_000);
const hostile = {
  'half a character in the title': [{ title: 'a\ud800' }, /its title is no text/],
  'a title too long for a pattern': [{ title: long }, /its title is no text/],
  'no title': [{ title: undefined }, /its title is no text/],
  'a start in the year 1200': [since(1200), /Catalog documents, and 400 are the limit/],
  'a date more than two days ahead': [ahead(49), /updated is more than two days ahead/],
  'too many values': [{ keywords: Array.from({ length: CHECK_LIMITS.items + 1 }, (_, i) => `k${i}`) }, /more than 1000 items/],
};
for (const [name, [change, why]] of Object.entries(hostile)) {
  test(`a Collection with ${name} leaves out its own Thing and no other`, () => {
    const { status, linked, stdout, stderr, out } = plan(storeWith({ ...example(BAD), ...change }));
    assert.equal(status, 4, stderr);
    assert.deepEqual(linked, [`./thing=${GOOD}/collection.json`]);
    assert.match(stdout, why);
    // The plan is one that the upload takes.
    assert.ok(plannedFiles(out).every(({ path }) => !path.includes(BAD)));
  });
}

const page = (doc) => ({ body: Buffer.from(typeof doc === 'string' ? doc : JSON.stringify(doc)) });
const guarded = (doc, files, options, total, from = folder) => {
  const notes = [];
  const at = `thing=${BAD}`;
  const store = { ...(total ? { totals: new Map([[at, total]]) } : {}), filesOf: async () => new Map(files.map((path) => [`${at}/${path}`, undefined])), read: async () => page(doc) };
  return { notes, at, guard: guardedStore(from, store, notes, options) };
};

test('a month with more files than an upload takes leaves out its Thing', async () => {
  const [, year, month] = /year=(\d{4})\/month=(\d{2})/.exec(itemOf(BAD));
  const two = (n) => String(n).padStart(2, '0');
  const files = [];
  for (let day = 1; day <= 28; day += 1) {
    for (let slot = 0; slot < 96; slot += 1) {
      for (let number = 2; number < 30; number += 1) files.push(`year=${year}/month=${month}/day=${two(day)}/data_${two(Math.floor(slot / 4))}${two((slot % 4) * 15)}_${two(number)}.json`);
    }
  }
  const { notes, at, guard } = guarded(example(BAD), files);
  await guard.store.filesOf(at);
  assert.equal(String((await guard.store.read(`${at}/collection.json`)).body), '{}');
  assert.match(notes[0], new RegExp(`catalog\\.json would have more than ${MAX_BYTES} bytes`));
  await guard.stop();
});

test('a file more than one day ahead is not linked', async (t) => {
  // The last moment of a day, so that one hour more or less would show.
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 9, 27, 23, 59, 59, 999) });
  const day = (ahead) => new Date(Date.now() + ahead * 24 * 60 * 60_000).toISOString().slice(0, 10).split('-');
  const name = ([y, m, d]) => `year=${y}/month=${m}/day=${d}/data_0000.json`;
  const files = [name(day(0)), name(day(1)), name(day(2)), name(['2099', '01', '01']), 'collection.json'];
  const { notes, at, guard } = guarded(example(BAD), files);
  assert.deepEqual([...(await guard.store.filesOf(at)).keys()], [files[0], files[1], files[4]].map((path) => `${at}/${path}`));
  assert.match(notes[0], /has 2 files more than one day ahead/);
  await guard.stop();
});

test('a check that takes too long is stopped, and what the planner refuses itself is left to it', async () => {
  const slow = guarded(example(BAD), [], { ms: 1 });
  assert.equal(String((await slow.guard.store.read(`${slow.at}/collection.json`)).body), '{}');
  assert.match(slow.notes[0], /took longer than 0\.001 seconds/);
  await slow.guard.stop();
  const docs = [{ ...example(BAD), title: long }, example(BAD), '{', '[]'];
  const seen = [];
  for (const doc of docs) {
    const one = guarded(doc, []);
    const { body } = await one.guard.store.read(`${one.at}/collection.json`);
    seen.push([body.length === 2 && one.notes.length === 1, one.notes.length]);
    await one.guard.stop();
  }
  // The planner itself reports the last two.
  assert.deepEqual(seen, [[true, 1], [false, 0], [false, 0], [false, 0]]);
});

// Each of these has a text of its owner in the line that the planner of the spec or the guard prints on a computer.
const WORD = 'Badword';
const withLink = (doc) => ({ ...doc, links: [...doc.links, { rel: 'child', href: `./year=${WORD}/catalog.json`, title: WORD }] });
const spoken = {
  'is no JSON': [`${WORD} {`, 'it is no JSON'],
  'has another type': [{ ...example(BAD), type: WORD }, 'it is not a Collection'],
  'has another id': [{ ...example(BAD), id: WORD }, 'its id is not the one of its folder'],
  'has a wrong link': [withLink(example(BAD)), 'it does not follow the profile in \\d+ points'],
};
for (const [name, [doc, why]] of Object.entries(spoken)) {
  test(`with a limit on the time no text of a Collection that ${name} is in the log`, () => {
    const store = storeWith({});
    writeFileSync(join(store, `thing=${BAD}`, 'collection.json'), typeof doc === 'string' ? doc : JSON.stringify(doc));
    writeFileSync(join(store, `thing=${BAD}`, itemOf(BAD), '..', `${WORD}.txt`), '');
    const { status, linked, stdout, stderr } = plan(store, '--minutes', '5');
    assert.equal(status, 4, stderr);
    assert.deepEqual(linked, [`./thing=${GOOD}/collection.json`]);
    assert.doesNotMatch(stdout + stderr, new RegExp(WORD));
    assert.match(stdout, new RegExp(`^note thing=${BAD} has a collection\\.json that is not valid, ${why}$`, 'm'));
    assert.match(stdout, /^note thing=\S+ has 1 files with another name .*, first one with a name that is not shown$/m);
  });
}

test('without that limit the log says all, for an owner on a computer', () => {
  const store = storeWith({ ...example(BAD), id: WORD });
  writeFileSync(join(store, `thing=${BAD}`, itemOf(BAD), '..', `${WORD}.txt`), '');
  const { stdout } = plan(store);
  assert.match(stdout, new RegExp(`its id ${WORD} is not the one of its folder`));
  assert.match(stdout, new RegExp(`first year=\\S+/${WORD}\\.txt$`, 'm'));
  assert.doesNotMatch(stdout, /^note \S+ has a collection\.json/m);
});

test('a reason from the check of the Catalogs comes without its detail in a shared store', async () => {
  // No document that is known gets that far, so the code of the spec is a copy that throws with the title in its error.
  const copy = join(scratch, 'spec');
  mkdirSync(copy);
  for (const name of readdirSync(folder)) if (name !== 'scripts') symlinkSync(join(folder, name), join(copy, name));
  cpSync(join(folder, 'scripts'), join(copy, 'scripts'), { recursive: true });
  const file = join(copy, 'scripts/portolan.mjs');
  const text = readFileSync(file, 'utf8');
  const start = 'export const buildThingCatalogs = (';
  assert.equal(text.split(start).length, 2);
  writeFileSync(file, `${text.replace(start, 'const unused = (')}\nexport const buildThingCatalogs = ({ title }) => { throw new Error(title); };\n`);
  for (const [options, end] of [[{}, `, ${WORD}`], [{ minutes: 5 }, '']]) {
    const { notes, at, guard } = guarded({ ...example(BAD), title: WORD }, [], options, undefined, copy);
    await guard.store.read(`${at}/collection.json`);
    await guard.stop();
    assert.deepEqual(notes, [`${at} would stop the plan for all, its Catalogs cannot be made${end}`]);
  }
});

test('the first file that lies ahead is named only when a board can have written it', async () => {
  const name = 'year=2099/month=01/day=01/';
  for (const [file, options, said] of [['data_0000.json', { minutes: 5 }, `${name}data_0000.json`], [`${WORD}.json`, {}, `${name}${WORD}.json`], [`${WORD}.json`, { minutes: 5 }, 'one with a name that is not shown']]) {
    const { notes, at, guard } = guarded(example(BAD), [`${name}${file}`], options);
    await guard.store.filesOf(at);
    await guard.stop();
    assert.deepEqual(notes, [`${at} has 1 files more than one day ahead, first ${said}. They are not linked`]);
  }
});

test('one guard goes on with a new thread after a Thing with a problem', async () => {
  const docs = { [BAD]: { ...example(BAD), title: long }, [GOOD]: example(GOOD) };
  const { store, stop } = guardedStore(folder, { read: async (path) => page(docs[path.slice('thing='.length, -'/collection.json'.length)]) }, []);
  const sizes = [];
  for (const id of [BAD, GOOD, BAD, GOOD]) sizes.push((await store.read(`thing=${id}/collection.json`)).body.length > 2);
  assert.deepEqual(sizes, [false, true, false, true]);
  await stop();
});

test('a folder with too many files loses its turn, keeps its links and holds up nobody', { timeout: 60_000 }, async () => {
  const notes = [];
  const never = `thing=${BAD}`;
  const store = { filesOf: (at) => (at === never ? new Promise(() => {}) : Promise.resolve(new Map([[`${at}/x`, undefined]]))), read: async () => undefined };
  const { store: seen, listed, stop } = guardedStore(folder, store, notes, { minutes: 0.007 });
  const start = Date.now();
  assert.equal((await seen.filesOf(never)).size, 0);
  assert.ok(Date.now() - start < 2000);
  assert.equal((await seen.filesOf(`thing=${GOOD}`)).size, 1);
  assert.equal(listed.cut, true);
  assert.match(notes[0], /was not listed to its end/);
  // A listing that fails in time is still an error of the store.
  const broken = guardedStore(folder, { filesOf: () => Promise.reject(new Error('no answer')) }, [], { minutes: 1 });
  await assert.rejects(broken.store.filesOf(never), /no answer/);
  await stop();
});

// The names of the files of so many days of the year before the example, which is over. A Parquet file and a File Item for each 15 minutes.
const card = (days) => Array.from({ length: days }, (_, day) => new Date(Date.UTC(START - 1, 0, 1 + day)).toISOString().split(/[-T]/)).flatMap(([y, m, d]) => (
  Array.from({ length: 96 }, (_, slot) => `year=${y}/month=${m}/day=${d}/data_${String(Math.floor(slot / 4)).padStart(2, '0')}${String((slot % 4) * 15).padStart(2, '0')}`)
    .flatMap((name) => [`${name}.parquet`, `${name}.json`])));
const seen = async (files, total, options = { minutes: 30 }) => {
  const { notes, at, guard } = guarded(since(START - 1), files, options, total);
  await guard.store.filesOf(at);
  const { body } = await guard.store.read(`${at}/collection.json`);
  await guard.stop();
  return { notes, isIn: body.length > 2, full: guard.listed.full };
};

test('a full card of a year and the Things of today are in the plan', async () => {
  const files = card(365);
  assert.equal(files.length, 70_080);
  // The largest Parquet file and File Item of the public store on 2026-12-28, for each 15 minutes.
  assert.deepEqual(await seen(files, { files: files.length, bytes: 35_040 * (17_522 + 3805) }), { notes: [], isIn: true, full: false });
  // Nothing compressed and one file more for each hour.
  assert.deepEqual((await seen(files, { files: files.length * 1.25, bytes: 43_800 * (50_000 + 3805) })).notes, []);
  // The two real Things on that day.
  for (const total of [{ files: 1035, bytes: 5_539_418 }, { files: 1033, bytes: 9_300_813 }]) assert.deepEqual(await seen(card(6), total), { notes: [], isIn: true, full: false });
});

test('a Thing with too many files or bytes is named and left out, only in a shared store', async () => {
  const most = { files: MAX_FILES, bytes: MAX_STORED };
  assert.deepEqual(await seen(card(1), most), { notes: [], isIn: true, full: false });
  for (const more of [{ files: MAX_FILES + 1 }, { bytes: MAX_STORED + 1 }]) {
    const { notes, isIn, full } = await seen(card(1), { ...most, ...more });
    assert.deepEqual([notes.length, isIn, full], [1, false, true]);
    assert.match(notes[0], new RegExp(`^thing=${BAD} has \\d+ files with 4\\.0 GiB, and 200000 files or 4 GiB are the limit`));
    // An owner with a store of their own has no such limit.
    assert.deepEqual(await seen(card(1), { ...most, ...more }, {}), { notes: [], isIn: true, full: false });
  }
  // A folder on a computer has no sizes, so its files are counted.
  assert.equal((await seen(Array.from({ length: MAX_FILES + 1 }, (_, i) => `x${i}`))).full, true);
});

// A listing of a store over http.
const xml = (inside) => `<?xml version="1.0"?><ListBucketResult>${inside}</ListBucketResult>`;
const key = (path, bytes = 1) => `<Contents><Key>p/${path}</Key><ETag>"x"</ETag><Size>${bytes}</Size></Contents>`;

test('the daily plan leaves out a Thing with too many bytes, keeps its link and ends red', { timeout: 60_000 }, async () => {
  const files = storeWith(example(BAD));
  let isWhole = true;
  const names = (id) => [itemOf(id), itemOf(id).replace(/json$/, 'parquet'), 'collection.json'];
  const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://x');
    if (url.searchParams.has('list-type')) {
      const prefix = url.searchParams.get('prefix').slice('p/'.length);
      if (prefix === '') return response.end(xml(`<IsTruncated>false</IsTruncated>${[BAD, GOOD].map((id) => `<CommonPrefixes><Prefix>p/thing=${id}/</Prefix></CommonPrefixes>`).join('')}`));
      if (!isWhole) return response.end(xml(`<IsTruncated>true</IsTruncated>${key(`${prefix}x`)}`));
      // Two pages, and only both together are above the limit. The File Item of the second one has no Parquet file, so the plan skips it.
      if (prefix.includes(BAD) && !url.searchParams.has('continuation-token')) return response.end(xml(`<IsTruncated>true</IsTruncated><NextContinuationToken>2</NextContinuationToken>${names(BAD).map((path) => key(`${prefix}${path}`)).join('')}`));
      if (prefix.includes(BAD)) return response.end(xml(`<IsTruncated>false</IsTruncated>${key(`${prefix}${itemOf(BAD).replace(/data_.*/, 'data_2345_99.json')}`, MAX_STORED)}`));
      return response.end(xml(`<IsTruncated>false</IsTruncated>${names(GOOD).map((path) => key(`${prefix}${path}`)).join('')}`));
    }
    const file = join(files, decodeURIComponent(url.pathname).slice('/b/p/'.length));
    if (existsSync(file)) return response.end(readFileSync(file));
    response.statusCode = 404;
    return response.end('<Error><Code>NoSuchKey</Code></Error>');
  });
  await new Promise((ready) => { server.listen(0, '127.0.0.1', ready); });
  const run = async (name, ...args) => {
    const out = join(scratch, name);
    const child = spawn(process.execPath, [SCRIPT, `http://127.0.0.1:${server.address().port}/b/p`, '--host', HOST, '--out', out, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (text) => { output += text; });
    const code = await new Promise((done) => { child.on('close', done); });
    return { code, output, out, paths: code === 1 ? [] : plannedFiles(out).map(({ path }) => path) };
  };
  try {
    // Without the time for a shared store both are planned, and that root is the published one from here on.
    const before = await run('own');
    assert.equal(before.code, 0, before.output);
    cpSync(before.out, files, { recursive: true });
    writeFileSync(join(files, `thing=${GOOD}`, 'collection.json'), JSON.stringify({ ...example(GOOD), title: 'Another title' }));
    const full = await run('full', '--minutes', '30');
    assert.equal(full.code, 4, full.output);
    assert.match(full.output, new RegExp(`thing=${BAD} has 4 files with 4\\.0 GiB`));
    assert.ok(full.paths.includes('catalog.json') && full.paths.every((path) => !path.includes(BAD)), full.paths.join());
    const { links } = JSON.parse(readFileSync(join(full.out, 'catalog.json'), 'utf8'));
    assert.deepEqual(links.filter((l) => l.rel === 'child').map((l) => l.href), [BAD, GOOD].map((id) => `./thing=${id}/collection.json`));
    // One that never wrote a Collection makes the run red too.
    rmSync(join(files, 'catalog.json'));
    rmSync(join(files, `thing=${BAD}`, 'collection.json'));
    const bare = await run('bare', '--minutes', '30');
    assert.equal(bare.code, 4, bare.output);
    assert.match(bare.output, new RegExp(`thing=${BAD} has 4 files`));
    // A listing that says there is more and not where is an error, and no small Thing.
    isWhole = false;
    const cut = await run('cut', '--minutes', '30');
    assert.equal(cut.code, 1);
    assert.match(cut.output, /cut a listing short/);
  } finally {
    server.closeAllConnections();
    await new Promise((done) => { server.close(done); });
  }
});

// The whole command against a store whose listing of one Thing never ends.
test('the daily plan ends in time while the listing of one Thing goes on', { timeout: 90_000 }, async () => {
  const files = storeWith(example(BAD));
  let pages = 0;
  const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://x');
    if (url.searchParams.has('list-type')) {
      const prefix = url.searchParams.get('prefix').slice('p/'.length);
      if (prefix === '') return response.end(xml(`<IsTruncated>false</IsTruncated>${[BAD, GOOD].map((id) => `<CommonPrefixes><Prefix>p/thing=${id}/</Prefix></CommonPrefixes>`).join('')}`));
      if (prefix.includes(BAD)) {
        pages += 1;
        return setTimeout(() => response.end(xml(`<IsTruncated>true</IsTruncated><NextContinuationToken>${pages}</NextContinuationToken>${key(`${prefix}x${pages}`)}`)), 20);
      }
      return response.end(xml(`<IsTruncated>false</IsTruncated>${[itemOf(GOOD), itemOf(GOOD).replace(/json$/, 'parquet'), 'collection.json'].map((path) => key(`${prefix}${path}`)).join('')}`));
    }
    const file = join(files, decodeURIComponent(url.pathname).slice('/b/p/'.length));
    if (existsSync(file)) return response.end(readFileSync(file));
    response.statusCode = 404;
    return response.end('<Error><Code>NoSuchKey</Code></Error>');
  });
  await new Promise((ready) => { server.listen(0, '127.0.0.1', ready); });
  const out = join(scratch, 'endless');
  const child = spawn(process.execPath, [SCRIPT, `http://127.0.0.1:${server.address().port}/b/p`, '--host', HOST, '--out', out, '--minutes', '1'], { stdio: ['ignore', 'pipe', 'inherit'] });
  let output = '';
  child.stdout.on('data', (text) => { output += text; });
  const code = await new Promise((done) => { child.on('close', done); });
  server.closeAllConnections();
  await new Promise((done) => { server.close(done); });
  assert.equal(code, 3, output);
  assert.match(output, new RegExp(`thing=${BAD} was not listed to its end`));
  assert.ok(pages > 10);
  assert.ok(plannedFiles(out).some(({ path }) => path.startsWith(`thing=${GOOD}/year=`)));
});

test('the daily run gives its listings less time than its step', () => {
  const { jobs } = YAML.parse(readFileSync(join(ROOT, '.github/workflows/publish.yml'), 'utf8'));
  const step = jobs.build.steps.find((s) => s.run?.includes('store-catalog.mjs'));
  assert.ok(Number(/--minutes (\d+)/.exec(step.run)[1]) + 10 <= step['timeout-minutes']);
  for (const text of ['0', '1.5', '-1', 'x', '']) assert.equal(spawnSync(process.execPath, [SCRIPT, scratch, `--minutes=${text}`]).status, 2, text);
});

test('the upload needs no npm package for the guard', () => {
  const bare = join(scratch, 'bare');
  for (const path of ['scripts', 'places.json', 'spec.json', 'package.json']) cpSync(join(ROOT, path), join(bare, path), { recursive: true });
  const { stderr } = spawnSync(process.execPath, [join(bare, 'scripts/store-upload.mjs')], { encoding: 'utf8' });
  assert.match(stderr, /^usage/);
});
