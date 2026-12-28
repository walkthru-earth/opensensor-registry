// One Thing of a shared store must not stop the plan for the others. Nothing here reads the network.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import YAML from 'yaml';
import { CHECK_LIMITS } from '../scripts/lib/collection.mjs';
import { MAX_BYTES, guardedStore } from '../scripts/lib/plan-guard.mjs';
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
const guarded = (doc, files, options) => {
  const notes = [];
  const at = `thing=${BAD}`;
  const store = { filesOf: async () => new Map(files.map((path) => [`${at}/${path}`, undefined])), read: async () => page(doc) };
  return { notes, at, guard: guardedStore(folder, store, notes, options) };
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

// The whole command against a store whose listing of one Thing never ends.
test('the daily plan ends in time while the listing of one Thing goes on', { timeout: 90_000 }, async () => {
  const files = storeWith(example(BAD));
  let pages = 0;
  const xml = (inside) => `<?xml version="1.0"?><ListBucketResult>${inside}</ListBucketResult>`;
  const key = (path) => `<Contents><Key>p/${path}</Key><ETag>"x"</ETag></Contents>`;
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
  const { jobs } = YAML.parse(readFileSync(join(ROOT, '.github/workflows/daily.yml'), 'utf8'));
  const step = jobs.build.steps.find((s) => s.run?.includes('store-catalog.mjs'));
  assert.ok(Number(/--minutes (\d+)/.exec(step.run)[1]) + 10 <= step['timeout-minutes']);
  for (const text of ['0', '1.5', '-1', 'x', '']) assert.equal(spawnSync(process.execPath, [SCRIPT, scratch, `--minutes=${text}`]).status, 2, text);
});

test('the upload needs no npm package for the guard', () => {
  const bare = join(scratch, 'bare');
  for (const path of ['scripts', 'spec.json', 'package.json']) cpSync(join(ROOT, path), join(bare, path), { recursive: true });
  const { stderr } = spawnSync(process.execPath, [join(bare, 'scripts/store-upload.mjs')], { encoding: 'utf8' });
  assert.match(stderr, /^usage/);
});
