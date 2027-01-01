// Runs offline after `npm run setup`. The good Collections are the examples of the pinned stac-opensensor commit, and
// each broken case changes one thing in a copy of one of them.
import assert from 'node:assert/strict';
import childProcess, { execFile, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { after, test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { adminErrors, brandErrors } from '../scripts/lib/admin.mjs';
import YAML from 'yaml';
import { build } from '../scripts/build.mjs';
import { CHECK_LIMITS, checkThing, checkThings, sizeError, stacErrors } from '../scripts/lib/collection.mjs';
import { placeErrors, placeNotes } from '../scripts/lib/document.mjs';
import { changedNames, parseEntry, readEntry } from '../scripts/lib/entry.mjs';
import { checkedFacts, factsOf, short } from '../scripts/lib/facts.mjs';
import { fetchDocument } from '../scripts/lib/fetch.mjs';
import { GRACE_DAYS, HistoryUnread, carry, lastRead, loadHistory, siteOf } from '../scripts/lib/history.mjs';
import { authorOf, ownershipErrors, pathErrors } from '../scripts/lib/ownership.mjs';
import { LANGUAGES, readLanguages } from '../scripts/lib/languages.mjs';
import { buildCatalog, buildIndex, indexText, renderPages, renderReadme } from '../scripts/lib/network.mjs';
import { ROOT, loadSpec } from '../scripts/lib/spec.mjs';
import { escapeHtml, printable } from '../scripts/lib/text.mjs';
import { HOST_FILE, upload } from '../scripts/store-upload.mjs';
import { checkOnce, inTurns } from './quick.mjs';

const FIXED = '3f2b9c1e-6a7d-4e58-9b1c-2d4f6a8e0c13';
const MOVING = '7c1e4b9a-3d52-4f86-a0b7-e9d2c5f81a46';
const spec = await loadSpec();
// The page at the top of the site, which is in English.
const languages = readLanguages();
const renderPage = (index, options) => renderPages(index, languages, options)['index.html'];
const example = (id) => readFileSync(join(spec.folder, 'examples', `thing=${id}`, 'collection.json'));
const urlOf = (id) => `https://store.example/net/thing=${id}/collection.json`;
const yamlOf = (id) => `collection: ${urlOf(id)}\ncontact: octocat\n`;

const GUEST = `collection: ${urlOf(FIXED)}\nguest: true\n`;

// spawnSync that lets other processes run at the same time.
const node = (args, env = process.env) => new Promise((done) => {
  execFile(process.execPath, args, { encoding: 'utf8', env }, (error, stdout, stderr) => done({ status: error ? error.code : 0, stdout, stderr }));
});

const scratch = mkdtempSync(join(tmpdir(), 'registry-test-'));
after(() => rmSync(scratch, { recursive: true, force: true }));
let folders = 0;
const folder = (files = {}) => {
  folders += 1;
  const at = join(scratch, String(folders));
  mkdirSync(at);
  for (const [name, text] of Object.entries(files)) writeFileSync(join(at, name), text);
  return at;
};

// A stand in for fetch. pages maps a URL to a body or to a function that gives a Response.
const serve = (pages) => async (url) => {
  const page = pages[url];
  if (page === undefined) return new Response('no', { status: 404 });
  return typeof page === 'function' ? page() : new Response(page);
};
// The check of the store reads the network in a process of its own, so a stand in takes its place too.
// The tests of that check are in store.test.mjs.
const goodStore = async () => ({ status: 'valid', errors: [], warnings: [], complete: true });
const fast = (pages, extra = {}) => ({ fetcher: serve(pages), waitMs: 0, store: goodStore, checkCollection: checkOnce, ...extra });
const check = (id, body) => checkThing({ name: `${id}.yaml`, id, errors: [], ...parseEntry(yamlOf(id)) }, spec, fast({ [urlOf(id)]: body }));
const changed = (id, change) => {
  const doc = JSON.parse(example(id));
  change(doc);
  return JSON.stringify(doc);
};

test('a good entry passes, with and without notes, with a username, with an email address and of a guest', () => {
  assert.deepEqual(parseEntry(GUEST).errors, []);
  assert.deepEqual(parseEntry(yamlOf(FIXED).replace('octocat', 'me.too+things@mail.example.org')).errors, []);
  assert.deepEqual(parseEntry(yamlOf(FIXED)).errors, []);
  assert.deepEqual(parseEntry(`${yamlOf(FIXED)}notes: ${'x'.repeat(280)}\n`).errors, []);
});

for (const [what, text, wanted] of [
  ['an http URL', yamlOf(FIXED).replace('https', 'http'), /collection must match/],
  ['a signed URL', yamlOf(FIXED).replace('.json', '.json?sig=secret'), /collection must match/],
  ['a URL with a user', yamlOf(FIXED).replace('store.', 'me:pw@store.'), /collection must match/],
  ['a relative URL', 'collection: ./collection.json\ncontact: octocat\n', /collection must match/],
  ['an extra field', `${yamlOf(FIXED)}title: Mine\n`, /additional properties "title"/],
  ['a contact that is no whole email address', yamlOf(FIXED).replace('octocat', 'me@example'), /contact must match/],
  ['two email addresses', yamlOf(FIXED).replace('octocat', 'me@example.org,you@example.org'), /contact must match/],
  ['a contact with markup', yamlOf(FIXED).replace('octocat', '<b>me@example.org'), /contact must match/],
  ['an email in notes', `${yamlOf(FIXED)}notes: write to me@example.org\n`, /notes must NOT/],
  ['notes that are too long', `${yamlOf(FIXED)}notes: ${'x'.repeat(281)}\n`, /notes must NOT have more than 280/],
  ['a contact that is not a username', yamlOf(FIXED).replace('octocat', '-a--b'), /contact must match/],
  ['no contact', `collection: ${urlOf(FIXED)}\n`, /needs one of contact and guest, and not both/],
  ['a contact and guest', `${yamlOf(FIXED)}guest: true\n`, /needs one of contact and guest, and not both/],
  // The mark of an older form. No entry may have it.
  ['contact_private', `collection: ${urlOf(FIXED)}\ncontact_private: true\n`, /additional properties "contact_private"/],
  ['contact_private beside guest', `${GUEST}contact_private: true\n`, /additional properties "contact_private"/],
  ['contact_private beside a contact', `${yamlOf(FIXED)}contact_private: true\n`, /additional properties "contact_private"/],
  ['guest false', GUEST.replace('true', 'false'), /guest must be equal to constant/],
  ['guest as text', GUEST.replace('true', '"true"'), /guest must be/],
  ['a name in guest', GUEST.replace('true', 'Someone'), /guest must be/],
  ['a list', '- a\n', /must be object/],
  ['an empty file', '', /must be object/],
  ['a duplicate key', `${yamlOf(FIXED)}contact: other\n`, /not valid YAML/],
  ['a custom tag', 'collection: !!js/function "x"\ncontact: a\n', /not valid YAML/],
  ['an alias', `collection: &a ${urlOf(FIXED)}\ncontact: *a\n`, /not valid YAML/],
]) {
  test(`an entry with ${what} fails`, () => {
    const { errors } = parseEntry(text);
    assert.match(errors.join('\n'), wanted);
    assert.doesNotMatch(errors.join('\n'), /example\.org|secret/);
  });
}

test('a file name, a link and a large file are refused', () => {
  const at = folder({ 'site.yaml': yamlOf(FIXED), [`${FIXED}.yaml`]: `${yamlOf(FIXED)}#${'x'.repeat(5000)}` });
  symlinkSync('/etc/hosts', join(at, `${MOVING}.yaml`));
  assert.match(readEntry(at, 'site.yaml').errors[0], /not a lower case UUID/);
  assert.match(readEntry(at, `${FIXED}.yaml`).errors[0], /larger than/);
  assert.match(readEntry(at, `${MOVING}.yaml`).errors[0], /not a regular file/);
});

test('the changed entries come from two folders', () => {
  const base = folder({ a: '1', b: '1', c: '1' });
  const head = folder({ a: '1', b: '2', d: '1' });
  assert.deepEqual(changedNames(base, head), { changed: ['b', 'd'], removed: ['c'] });
});

test('good Collections are valid', async () => {
  for (const id of [FIXED, MOVING]) {
    const { status, errors } = await check(id, example(id));
    assert.deepEqual([status, errors], ['valid', []]);
  }
});

for (const [what, body, wanted] of [
  ['the id of another Thing', changed(FIXED, (d) => { d.id = MOVING; }), /is not the file name/],
  ['another STAC version', changed(FIXED, (d) => { d.stac_version = '1.0.0'; }), /not 1\.1\.0/],
  ['another type', changed(FIXED, (d) => { d.type = 'Catalog'; }), /not a STAC Collection/],
  ['JSON null', 'null', /not a STAC Collection/],
  ['a self link on another host', changed(FIXED, (d) => { d.links.push({ rel: 'self', href: 'https://real.example/collection.json', type: 'application/json' }); }), /the self link .* leaves the folder/],
  ['links that are not a list', changed(FIXED, (d) => { d.links = 7; }), /links/],
  ['links that are not objects', changed(FIXED, (d) => { d.links = [null, 'x', { rel: 'self' }]; }), /links/],
  ['no JSON', '<html>', /JSON/],
  ['no license', changed(FIXED, (d) => { delete d.license; }), /license/],
  ['a unit the registry does not have', changed(FIXED, (d) => {
    d.item_assets.data['table:columns'].find((c) => c['opensensor:property'] && c.unit).unit = 'furlong';
  }), /unit/],
  // The profile does not look at these two, so only stac-node-validator finds them.
  ['keywords that are not a list', changed(FIXED, (d) => { d.keywords = 'air'; }), /stac-node-validator/],
  ['a schema nobody pinned', changed(FIXED, (d) => { d.stac_extensions.push('https://evil.example/s.json'); }), /spec\.json does not have/],
]) {
  test(`a Collection with ${what} is invalid`, async () => {
    const { status, errors, collection } = await check(FIXED, body);
    assert.equal(status, 'invalid');
    assert.match(errors.join('\n'), wanted);
    assert.equal(collection, undefined);
  });
}

test('the fetch limits hold', async () => {
  const at = 'https://a.example/x';
  const to = (location, status = 302) => () => new Response(null, { status, headers: { location } });
  const get = (pages, extra) => fetchDocument(at, fast(pages, extra));
  assert.equal(String(await get({ [at]: to('/y'), 'https://a.example/y': 'ok' })), 'ok');
  await assert.rejects(get({ [at]: to('http://a.example/y'), 'http://a.example/y': 'ok' }), /not https/);
  let hops = 0;
  const loop = () => { hops += 1; return to(at)(); };
  await assert.rejects(get({ [at]: loop }), /more than 3 times/);
  assert.equal(hops, 4);
  const limits = { bytes: 10, ms: 1000, redirects: 3 };
  assert.equal(String(await get({ [at]: 'x'.repeat(10) }, { limits })), 'x'.repeat(10));
  await assert.rejects(get({ [at]: 'x'.repeat(11) }, { limits }), /larger than 10 bytes/);
  const never = async (url, { signal }) => new Promise((_, no) => { signal.addEventListener('abort', () => no(signal.reason)); });
  // The timer of AbortSignal.timeout does not keep Node running, so this one does.
  const alive = setTimeout(() => {}, 5000);
  await assert.rejects(fetchDocument(at, { fetcher: never, tries: 1, limits: { ...limits, ms: 20 } }), /TimeoutError/);
  clearTimeout(alive);
});

test('a store that fails once is read again, a broken rule is not', async () => {
  const at = 'https://a.example/x';
  let calls = 0;
  const flaky = () => { calls += 1; return new Response('ok', { status: calls < 3 ? 503 : 200 }); };
  assert.equal(String(await fetchDocument(at, fast({ [at]: flaky }))), 'ok');
  assert.equal(calls, 3);
  let large = 0;
  const big = () => { large += 1; return new Response('x'.repeat(99)); };
  await assert.rejects(fetchDocument(at, fast({ [at]: big }, { limits: { bytes: 1, ms: 1000, redirects: 0 } })));
  assert.equal(large, 1);
});

test('the build links valid Things and marks the others', async () => {
  const gone = '00000000-0000-4000-8000-000000000001';
  const things = folder(Object.fromEntries([FIXED, MOVING, gone].map((id) => [`${id}.yaml`, yamlOf(id)])));
  const title = '<script>alert(1)</script> ](https://evil.example)';
  const pages = { [urlOf(FIXED)]: changed(FIXED, (d) => { d.title = title; }), [urlOf(MOVING)]: example(MOVING) };
  const out = join(scratch, 'site');
  const admin = folder({ 'index.html': 'cms', SHA256SUMS: '' });
  const now = '2026-12-25T00:00:00.000Z';
  const make = () => build({ things, out, admin, now, options: fast(pages) });
  await make();
  const read = (name) => readFileSync(join(out, name), 'utf8');
  const catalog = JSON.parse(read('catalog.json'));
  assert.equal(catalog.title, 'OpenSensor.Space network');
  assert.match(read('index.html'), /<title>OpenSensor\.Space network<\/title>[^]*<h1>OpenSensor\.Space network<\/h1>/);
  const children = catalog.links.filter((l) => l.rel === 'child');
  assert.deepEqual(children.map((l) => [l.href, l.title]).sort(), [[urlOf(FIXED), title], [urlOf(MOVING), 'Cairo bike sensor']]);
  const index = JSON.parse(read('index.json'));
  assert.deepEqual(index.things.map((t) => t.status), ['unreachable', 'valid', 'valid']);
  const [lost, fixed, moving] = index.things;
  assert.equal(lost.id, gone);
  assert.match(lost.errors[0], /HTTP 404/);
  assert.equal(fixed.mobility, 'fixed');
  assert.match(fixed.grid_code, /^H3-88[0-9a-f]{13}$/);
  assert.equal(moving.grid_code, null);
  assert.doesNotMatch(read('index.html'), /<script/);
  assert.doesNotMatch(read('README.md'), /[^\\]<script/);
  assert.equal(read('admin/index.html'), 'cms');
  // Every file the build writes itself, in the folders of the languages too.
  const written = () => readdirSync(out, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => relative(out, join(e.parentPath, e.name)))
    .filter((n) => !/^(admin|brand)\//.test(n)).sort();
  assert.deepEqual(written(), ['AGENTS.md', 'README.md', ...languages.slice(1).map((l) => `${l.tag}/index.html`), 'catalog.json', 'favicon.ico', 'index.html', 'index.json'].sort());
  const first = written().map(read);
  // The sign in is not said to work, so no page links to the form.
  for (const path of written().filter((n) => n.endsWith('.html'))) assert.doesNotMatch(read(path), /admin\//, path);
  // What an earlier build left behind goes.
  mkdirSync(join(out, 'fr'));
  writeFileSync(join(out, 'fr/index.html'), 'old');
  await make();
  assert.deepEqual(written().map(read), first);
});

test('the cell of the index is the one the File Items name', async () => {
  const items = join(spec.folder, 'examples', `thing=${FIXED}`);
  const item = readdirSync(items, { recursive: true }).find((p) => /data_[0-9]{4}\.json$/.test(p));
  const things = folder({ [`${FIXED}.yaml`]: yamlOf(FIXED) });
  const index = await build({ things, out: join(scratch, 'cell'), admin: join(scratch, 'none'), now: 'now',
    options: fast({ [urlOf(FIXED)]: example(FIXED) }) });
  assert.equal(index.things[0].grid_code, JSON.parse(readFileSync(join(items, item), 'utf8')).properties['grid:code']);
});

const SITE = 'https://net.example/reg';
const day = (n) => new Date(Date.UTC(2026, 0, 1) + n * 86_400_000).toISOString();

test('a failing Thing stays linked with its last known data for the grace period, then leaves the Catalog', async () => {
  const things = folder({ [`${FIXED}.yaml`]: yamlOf(FIXED) });
  const out = join(scratch, 'grace');
  let last;
  const run = async (n, body) => {
    const pages = { [`${SITE}/index.json`]: last, [urlOf(FIXED)]: body };
    if (body === undefined) delete pages[urlOf(FIXED)];
    if (last === undefined) delete pages[`${SITE}/index.json`];
    await build({ things, out, admin: join(scratch, 'none'), now: day(n), site: SITE, options: fast(pages) });
    last = readFileSync(join(out, 'index.json'), 'utf8');
    const catalog = JSON.parse(readFileSync(join(out, 'catalog.json'), 'utf8'));
    return { index: JSON.parse(last), thing: JSON.parse(last).things[0], children: catalog.links.filter((l) => l.rel === 'child'), catalog };
  };
  const good = await run(0, example(FIXED));
  assert.equal(good.index.history.status, 'missing');
  assert.deepEqual([good.thing.stale, good.thing.invalid_since, good.thing.unreachable_since], [false, null, null]);
  assert.deepEqual(good.catalog.links[0], { rel: 'self', href: `${SITE}/catalog.json`, type: 'application/json' });

  const down = await run(1);
  assert.equal(down.index.history.status, 'loaded');
  assert.deepEqual([down.thing.status, down.thing.stale, down.thing.unreachable_since], ['unreachable', true, day(1)]);
  for (const key of ['title', 'bbox', 'grid_code', 'mobility', 'temporal', 'updated']) assert.deepEqual(down.thing[key], good.thing[key]);
  assert.deepEqual(down.children, good.children);
  assert.match(readFileSync(join(out, 'index.html'), 'utf8'), /last known data shown/);

  // From unreachable to invalid the count goes on.
  const broken = await run(10, 'null');
  assert.deepEqual([broken.thing.status, broken.thing.unreachable_since, broken.thing.invalid_since, broken.thing.stale], ['invalid', day(1), day(10), true]);
  const lastDay = await run(1 + GRACE_DAYS - 1);
  assert.equal(lastDay.children.length, 1);
  const over = await run(1 + GRACE_DAYS);
  assert.deepEqual([over.thing.stale, over.thing.title, over.children.length], [false, null, 0]);
  assert.equal(over.thing.unreachable_since, day(1));
  assert.match(over.thing.errors[0], /HTTP 404/);
  const back = await run(40, example(FIXED));
  assert.deepEqual([back.thing.status, back.thing.unreachable_since, back.thing.invalid_since, back.children.length], ['valid', null, null, 1]);
});

test('a last index that cannot be read stops the build before a Thing is read, and what was built stays', async () => {
  const things = folder({ [`${FIXED}.yaml`]: yamlOf(FIXED) });
  const out = join(scratch, 'lost');
  // Each answer of the site in its order, and the last one again after that.
  let mayLose = false;
  const make = async (...answers) => {
    const asked = [];
    const { fetcher, ...options } = fast({ [urlOf(FIXED)]: 'null' });
    const site = async (url, ...more) => {
      asked.push(url);
      if (url !== `${SITE}/index.json`) return fetcher(url, ...more);
      const answer = answers.length > 1 ? answers.shift() : answers[0];
      if (answer instanceof Error) throw answer;
      return typeof answer === 'number' ? new Response('no', { status: answer }) : new Response(answer);
    };
    const index = await build({ things, out, admin: join(scratch, 'none'), now: day(1), site: SITE, mayLose, options: { ...options, fetcher: site } }).catch((e) => e);
    return { index, tries: asked.filter((url) => url === `${SITE}/index.json`).length, others: asked.filter((url) => url !== `${SITE}/index.json`).length };
  };
  const last = JSON.stringify({ things: [{ id: FIXED, collection: urlOf(FIXED), status: 'invalid', stale: true, title: 'Kept', invalid_since: day(0), last_checked: day(0) }] });
  const good = await make(last);
  assert.deepEqual([good.index.history.status, good.tries, good.index.things[0].invalid_since], ['loaded', 1, day(0)]);
  const files = () => readdirSync(out, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name)).sort().map((path) => [path, readFileSync(path, 'base64'), statSync(path).mtimeMs]);
  const before = files();
  assert.ok(before.length > 5);
  for (const [answers, why] of [
    [[503], /HTTP 503/], [[403], /HTTP 403/], [[429], /HTTP 429/], [[410], /HTTP 410/], [[new TypeError('x')], /no answer, TypeError/], [['<html>'], /it is not JSON/], [[''], /it is not JSON/],
    [[last.slice(0, -5)], /it is not JSON/], [['{}'], /no list of things/], [['null'], /no list of things/], [['{"things": {}}'], /no list of things/],
    // One try that says something else than 404 is enough, since the index may be there.
    [[503, 404, 404], /HTTP 503/], [[404, 404, '<html>'], /it is not JSON/],
  ]) {
    const { index, tries, others } = await make(...answers);
    assert.ok(index instanceof HistoryUnread, `${answers}`);
    assert.match(index.message, /^the last index\.json could not be read in 3 tries, .*what is published stays as it is/);
    assert.match(index.message, why);
    assert.deepEqual([tries, others], [3, 0], `${answers}`);
    assert.deepEqual(files(), before);
  }
  // A short fault costs nothing, also an answer that is no index.
  for (const answers of [[503, last], ['<html>', '{}', last], [new TypeError('x'), 404, last]]) {
    const wanted = answers.length;
    const { index, tries } = await make(...answers);
    assert.deepEqual([index.history.status, tries, index.things[0].invalid_since], ['loaded', wanted, day(0)]);
  }
  // The site says each time that it has none, as on the first run.
  const first = await make(404);
  assert.deepEqual([first.index.history.status, first.tries, first.index.things[0].invalid_since, first.index.things[0].stale], ['missing', 3, day(1), false]);
  assert.match(first.index.history.message, /has no index\.json/);
  // A person let this run go on. It still tries as often, says what happened, and uses an index that can be read.
  mayLose = true;
  for (const answer of [503, '<html>', '{}']) {
    const { index, tries } = await make(answer);
    assert.deepEqual([index.history.status, tries, index.things[0].invalid_since, index.things[0].stale], ['unavailable', 3, day(1), false]);
    assert.match(index.history.message, /^the last index\.json could not be read in 3 tries, .*what only that file knew is lost$/);
    assert.equal(JSON.parse(readFileSync(join(out, 'index.json'), 'utf8')).history.status, 'unavailable');
  }
  const kept = await make(503, last);
  assert.deepEqual([kept.index.history.status, kept.index.things[0].invalid_since, kept.index.things[0].title], ['loaded', day(0), good.index.things[0].title]);
  assert.equal((await make(404)).index.history.status, 'missing');
  assert.equal((await loadHistory(undefined)).status, 'off');
  assert.equal(siteOf('https://a.example/x/'), 'https://a.example/x');
  assert.throws(() => siteOf('http://a.example'), /not an https address/);
});

test('the history of another address or from the future is not used', () => {
  const old = { id: FIXED, collection: urlOf(FIXED), title: 'Old', invalid_since: day(0) };
  const with_ = (change) => ({ things: new Map([[FIXED, { ...old, ...change }]]) });
  const now = (change, url = urlOf(FIXED)) => carry({ id: FIXED, url, status: 'invalid' }, with_(change), day(5));
  assert.equal(now({}).known.title, 'Old');
  assert.equal(now({}, 'https://other.example/collection.json').known, undefined);
  assert.equal(now({ invalid_since: day(9) }).invalid_since, day(5));
  assert.equal(now({ invalid_since: 7 }).invalid_since, day(5));
});

test('slow hosts are read side by side and cannot use more than the time of the run', async () => {
  const ids = Array.from({ length: 24 }, (_, n) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`);
  const entries = [...ids, FIXED].map((id) => ({ name: `${id}.yaml`, id, errors: [], entry: { collection: urlOf(id), contact: 'octocat' } }));
  let [open, most] = [0, 0];
  const slow = (url, { signal }) => new Promise((_, no) => {
    open += 1;
    most = Math.max(most, open);
    signal.addEventListener('abort', () => { open -= 1; no(signal.reason); });
  });
  const alive = setTimeout(() => {}, 20_000);
  const start = Date.now();
  const results = await checkThings(entries, spec, { fetcher: slow, waitMs: 0, budgetMs: 300 });
  clearTimeout(alive);
  assert.ok(Date.now() - start < 3000);
  assert.equal(most, 8);
  assert.deepEqual(results.map((r) => r.id), [...ids, FIXED]);
  assert.ok(results.every((r) => r.status === 'unread'));
  assert.match(results.at(-1).errors[0], /the time for this run was used up/);
});

test('the address and the links of a Collection belong together', () => {
  const doc = (...links) => ({ links });
  const errors = (d, url = urlOf(FIXED)) => placeErrors(FIXED, url, d).length;
  assert.equal(errors(JSON.parse(example(FIXED))), 0);
  assert.equal(errors(doc({ rel: 'self', href: urlOf(FIXED) }, { rel: 'root', href: '../catalog.json' })), 0);
  assert.equal(errors(doc(), 'https://store.example/net/collection.json'), 1);
  assert.equal(errors(doc(), urlOf(MOVING)), 1);
  for (const href of ['https://real.example/net/thing=x/collection.json', '../other/catalog.json', './%2e%2e/x.json', 'https://store.example.evil/net/x', `../thing=${FIXED}-copy/catalog.json`]) {
    for (const rel of ['self', 'child', 'item']) assert.equal(errors(doc({ rel, href })), 1, `${rel} ${href}`);
  }
});

test('an address outside the store the Collection names gets a note', async () => {
  const notes = (id, url) => placeNotes(id, url, JSON.parse(example(id))).length;
  const AZURE = 'b4d9e2a7-5c31-4f08-9e6a-1a7c3f2d8e54';
  assert.equal(notes(FIXED, `https://data.source.coop/walkthru-earth/opensensor-space/thing=${FIXED}/collection.json`), 0);
  assert.equal(notes(MOVING, `https://cairo-bike-sensor.s3.eu-central-1.amazonaws.com/opensensor/thing=${MOVING}/collection.json`), 0);
  assert.equal(notes(AZURE, `https://ridgeairdata.blob.core.windows.net/opensensor/thing=${AZURE}/collection.json`), 0);
  assert.equal(notes(FIXED, `https://copy.example/walkthru-earth/opensensor-space/thing=${FIXED}/collection.json`), 1);
  assert.equal(notes(FIXED, `https://data.source.coop/mallory/opensensor-space/thing=${FIXED}/collection.json`), 1);
  // The check of a Thing hands the note on.
  const checked = await check(FIXED, example(FIXED));
  assert.equal(checked.status, 'valid');
  assert.match(checked.notes.join(), /the address is on store\.example/);
});

const HOSTILE = ['<script>alert(1)</script>', '"><img src=x onerror=alert(1)>', "' onmouseover='alert(1)", '&lt;script&gt;', '</td></table><script>', 'javascript:alert(1)'];
test('hostile text cannot leave its place on the page', () => {
  const thing = (change) => ({ id: FIXED, entry: `things/${FIXED}.yaml`, collection: urlOf(FIXED), status: 'valid', title: 'T', mobility: 'fixed',
    grid_code: null, temporal: ['2026-01-01T00:00:00Z', null], updated: '2026-01-01T00:00:00Z', stale: false, errors: [], ...change });
  for (const path of Object.keys(renderPages({ things: [] }, languages, {}))) {
    const page = (change) => renderPages({ generated: day(0), things: [thing(change)] }, languages, { form: true, site: SITE })[path];
    const tags = (html) => html.match(/<[a-z!/][^>]*>/gi).map((t) => t.replace(/href="[^"]*"/, 'href')).join('');
    assert.doesNotMatch(tags(page({})), /<script|style=| on[a-z]+=/i);
    for (const key of ['title', 'mobility', 'grid_code', 'status', 'updated']) {
      // A value that is not known has a bdi of its own, so harmless text is what to compare with.
      const plain = tags(page({ [key]: 'x' })).replace(/class="[^"]*"/g, '');
      for (const text of HOSTILE) assert.equal(tags(page({ [key]: text })).replace(/class="[^"]*"/g, ''), plain, `${key} ${text}`);
    }
    for (const text of HOSTILE) {
      // An address that is not https is shown as text.
      assert.doesNotMatch(page({ collection: text }), /<td><a /);
    }
    assert.ok(page({ collection: 'https://a.example/"><script>&' }).includes('<a href="https://a.example/&quot;&gt;&lt;script&gt;&amp;">'));
    assert.match(page({ title: '&lt;b&gt;' }), /&amp;lt;b&amp;gt;/);
    assert.doesNotMatch(page({ collection: 'http://a.example/collection.json' }), /<td><a /);
    // What the page does not show stays off it.
    assert.doesNotMatch(page({ notes: 'NOTES-TEXT', contact: 'me@example.org', errors: ['ERROR-TEXT'] }), /NOTES-TEXT|example\.org|ERROR-TEXT/);
  }
});

// Embeddings, overrides and isolates, which reach past the end of a text.
const BIDI = /[\u202a-\u202e\u2066-\u2069]/;
const TITLES = [
  ['Roof \u202eevil\u202c \u2067north\u2069', 'Roof evil north'],
  ['\u202a\u202b\u202c\u202d\u202e\u2066\u2067\u2068\u2069x', 'x'],
  ['one\r\ntwo\u2028three\u2029four\tfive\u0085six\u0000seven', 'one two three four five six seven'],
  // Arabic with tashkeel, Arabic with Latin, Persian with ZWNJ, an emoji with ZWJ, and the marks LRM, RLM and ALM.
  ...['حَسَّاسُ الهَواءِ', 'محطة OpenSensor رقم 3 (Cairo)', 'خانه\u200cها', 'Family \u{1f468}\u200d\u{1f469}\u200d\u{1f467} roof', 'a\u200eb\u200fc\u061cd'].map((title) => [title, title]),
];

test('a title keeps the text of any direction and loses what changes the direction around it', () => {
  const titleOf = (title) => factsOf(JSON.parse(changed(FIXED, (d) => { d.title = title; })), spec).title;
  for (const [given, shown] of TITLES) assert.equal(titleOf(given), shown);
  // The title is made clean before it is cut, so what is removed takes no place in it.
  assert.equal(titleOf(`${'\u202e'.repeat(300)}${'x'.repeat(200)}`), 'x'.repeat(200));
  // Nothing to see is no title.
  for (const title of ['\u202e\u2069', ' \u202e\n\u2028', '\u200d\u200f', '\u061c \u200c']) assert.throws(() => titleOf(title), /title cannot be used/, JSON.stringify(title));
});

test('no file of the site has an override of a title, also not one of an earlier index', async () => {
  const ids = TITLES.map((_, n) => `00000000-0000-4000-8000-00000000000${n}`);
  const things = folder(Object.fromEntries(ids.map((id) => [`${id}.yaml`, yamlOf(id)])));
  const out = join(scratch, 'direction');
  const files = ['index.json', 'catalog.json', 'README.md', 'index.html', 'ar-EG/index.html'];
  const old = (n) => ({ id: ids[n], collection: urlOf(ids[n]), title: TITLES[n][0], mobility: 'fixed', bbox: [1, 2, 3, 4], grid_code: null, temporal: [day(0), null], updated: day(0), last_checked: day(0) });
  // The titles come from an earlier index, once of failing Things and once of valid ones that this run has no time for.
  for (const [state, extra] of [[{ status: 'unreachable', unreachable_since: day(0) }, {}], [{ status: 'valid' }, { budgetMs: 0 }]]) {
    const last = JSON.stringify({ generated: day(0), things: ids.map((_, n) => ({ ...old(n), ...state })) });
    const index = await build({ things, out, admin: join(scratch, 'none'), now: day(1), site: SITE, options: fast({ [`${SITE}/index.json`]: last }, extra) });
    assert.deepEqual(index.things.map((t) => t.title), TITLES.map(([, shown]) => shown));
    const [json, catalog, readme, ...pages] = files.map((name) => readFileSync(join(out, name), 'utf8'));
    for (const text of [json, catalog, readme, ...pages]) assert.doesNotMatch(text, BIDI);
    assert.deepEqual(JSON.parse(catalog).links.filter((l) => l.rel === 'child').map((l) => l.title).sort(), TITLES.map(([, shown]) => shown).sort());
    for (const [, shown] of TITLES) {
      assert.ok(readme.includes(`[${shown}](`), shown);
      for (const html of pages) assert.ok(html.includes(`"><bdi>${shown}</bdi></a></td>`), shown);
    }
  }
  // One with nothing left is not linked.
  const last = JSON.stringify({ generated: day(0), things: [{ ...old(0), title: '\u202e', status: 'unreachable', unreachable_since: day(0) }] });
  const { things: [thing] } = await build({ things, out, admin: join(scratch, 'none'), now: day(1), site: SITE, options: fast({ [`${SITE}/index.json`]: last }) });
  assert.deepEqual([thing.title, thing.stale], [null, false]);
});

test('the page keeps each value apart from the direction of the text around it', () => {
  const thing = { id: FIXED, entry: `things/${FIXED}.yaml`, collection: urlOf(FIXED), status: 'valid', title: 'T', mobility: 'fixed', grid_code: 'H3-88', temporal: [day(0), null],
    updated: day(0), last_checked: day(0), stale: false };
  const cells = (change) => [...renderPage({ generated: day(1), things: [{ ...thing, ...change }] }, {}).matchAll(/<td>(.*)<\/td>/g)].map((m) => m[1]);
  const [date, time] = ['<bdi dir="ltr">2026-01-01</bdi>', '<bdi dir="ltr">2026-01-01 00:00</bdi>'];
  assert.deepEqual(cells({}), [`<a href="${urlOf(FIXED)}"><bdi>T</bdi></a>`, `<span class="valid">valid, last read ${date}</span>`, 'fixed', '<bdi dir="ltr">H3-88</bdi>', date, time]);
  assert.equal(cells({ title: null })[0], `<a href="${urlOf(FIXED)}"><bdi dir="ltr">${FIXED}</bdi></a>`);
  assert.equal(cells({ title: null, id: null, collection: null })[0], `<bdi dir="ltr">things/${FIXED}.yaml</bdi>`);
  assert.deepEqual(cells({ status: 'new', mobility: 'flying', last_checked: null }).slice(1, 3), ['<span class="new"><bdi>new</bdi></span>', '<bdi>flying</bdi>']);
  assert.deepEqual(cells({ mobility: null, grid_code: null, temporal: null, updated: null }).slice(2), ['', '', '', '']);
  assert.match(renderPage({ generated: day(1), things: [] }, {}), /Last run <bdi dir="ltr">2026-01-02 00:00 UTC<\/bdi>/);
});

test('no style names the left or the right side', () => {
  const page = /<style>([^]*?)<\/style>/.exec(renderPage({ generated: day(0), things: [] }, {}))[1];
  for (const css of [page, readFileSync(join(ROOT, 'intake/public/form.css'), 'utf8')]) {
    assert.doesNotMatch(css.replace(/\/\*[^]*?\*\//g, ''), /\b(left|right)\b/i);
    // Four values name the right side second and the left side last. Four corners do the same.
    for (const [rule, values] of css.matchAll(/(?:margin|padding|inset|border-(?:width|style|color|radius)|scroll-(?:margin|padding))\s*:\s*([^;}]*)/g)) {
      const parts = values.match(/(?:[^\s(]|\([^)]*\))+/g);
      assert.ok(parts.length < 4, rule);
    }
  }
});

test('the policy of each page allows its one style, no script and no other host', () => {
  for (const html of Object.values(renderPages({ generated: day(0), things: [] }, languages, { form: true, site: SITE }))) {
    const policy = /Content-Security-Policy" content="([^"]*)"/.exec(html)[1];
    const style = /<style>([^]*?)<\/style>/.exec(html)[1];
    const hash = createHash('sha256').update(style).digest('base64');
    assert.equal(policy, `default-src 'none'; style-src 'sha256-${hash}'; font-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'`);
    assert.doesNotMatch(html, /<script|<iframe|http-equiv="refresh"| on[a-z]+=| style=/i);
  }
});

// Shapes a document can take after its owner changes it, with no pull request. No schema is trusted to stop them.
const EVIL = [undefined, null, 0, -1, 1e308, NaN, '', 'x', [], [[]], [null], [[null]], {}, { bbox: null }, { bbox: [null] }, { interval: [] }, [['a', 'b', 'c', 'd']],
  [[1e308, 1, 1e308, 2]], [[1, 2, 3]], [[1, 91, 2, 92]], [['2026-99-99T00:00:00Z', null]], [[{}, {}]], 'x'.repeat(5000), true, { length: 4 }];
const PLACES = [['title'], ['opensensor:mobility'], ['updated'], ['extent'], ['extent', 'spatial'], ['extent', 'spatial', 'bbox'], ['extent', 'temporal'],
  ['extent', 'temporal', 'interval'], ['links'], ['partition:glob'], ['storage:schemes'], ['stac_extensions'], ['id'], ['type'], ['stac_version']];
const evilOnes = (id) => PLACES.flatMap((place) => EVIL.map((value) => {
  const doc = JSON.parse(example(id));
  place.slice(0, -1).reduce((at, key) => at[key], doc)[place.at(-1)] = value;
  return [`${place.join('.')} = ${JSON.stringify(value)?.slice(0, 40)}`, doc];
}));

test('the facts of a hostile Collection are refused or in shape, never more', () => {
  for (const id of [FIXED, MOVING]) {
    for (const [what, doc] of evilOnes(id)) {
      let facts;
      try {
        facts = factsOf(doc, spec);
      } catch (e) {
        assert.match(e.message, /cannot be used$/, what);
        continue;
      }
      assert.ok(facts.title.length <= 200 && facts.bbox.every(Number.isFinite) && facts.temporal.length === 2, what);
      assert.doesNotThrow(() => renderPage({ generated: day(0), things: [{ ...facts, errors: [] }] }, {}), what);
    }
  }
  for (const change of [(d) => { d.extent.spatial.bbox = [[1, 2, 'x', 3, 4, 5]]; }, (d) => { d.extent.spatial.bbox = [[1, 2, 3, 91]]; },
    (d) => { d.extent.spatial.bbox = [[-181, 2, 3, 4]]; }, (d) => { d.updated = `2026-01-01T00:00:00.${'0'.repeat(500)}Z`; }]) {
    assert.throws(() => factsOf(JSON.parse(changed(FIXED, change)), spec), /cannot be used/);
  }
  for (const doc of [null, 7, 'x', [], {}]) assert.throws(() => factsOf(doc, spec), /cannot be used/);
});

test('a Collection that looks like the answer of an API is refused, since the STAC schemas would be skipped', async () => {
  for (const key of ['collections', 'features']) {
    for (const value of [[], [{}], null]) {
      const { status, errors } = await check(FIXED, changed(FIXED, (d) => { d[key] = value; delete d.license; }));
      assert.deepEqual([status, errors], ['invalid', [`a Collection has no ${key}`]]);
    }
  }
});

test('an offset in a time is turned into UTC', () => {
  const doc = JSON.parse(changed(FIXED, (d) => { d.updated = '2026-10-24T15:14:50.412+02:00'; }));
  assert.equal(factsOf(doc, spec).updated, '2026-10-24T13:14:50.412Z');
});

test('one hostile Collection does not stop the build of the others', async () => {
  const things = folder({ [`${FIXED}.yaml`]: yamlOf(FIXED), [`${MOVING}.yaml`]: yamlOf(MOVING) });
  const list = (key, change) => changed(FIXED, (d) => { d[key] = []; change(d); });
  const bodies = [
    list('collections', (d) => { d.extent.spatial = {}; }),
    list('features', (d) => { d.extent.spatial.bbox = null; }),
    list('collections', (d) => { d.extent.spatial.bbox = [[1e308, 1, 1e308, 2]]; }),
    list('collections', (d) => { d['opensensor:mobility'] = 'moving'; delete d.extent.spatial; }),
    changed(FIXED, (d) => { d.type = ['Collection']; }),
    changed(FIXED, (d) => { d.type = 'Catalog'; }),
    changed(FIXED, (d) => { d.links = { length: 1 }; }),
    'null', '7', '[]', '"x"',
  ];
  await inTurns([...bodies.entries()], async ([n, body]) => {
    const { things: [bad, good] } = await build({ things, out: join(scratch, `hostile-${n}`), admin: join(scratch, 'none'), now: day(0),
      options: fast({ [urlOf(FIXED)]: body, [urlOf(MOVING)]: example(MOVING) }) });
    assert.deepEqual([bad.status, good.status], ['invalid', 'valid'], body.slice(0, 80));
    assert.ok(bad.errors.length > 0);
  });
});

test('a throw while one Thing is read marks only that Thing', async () => {
  // Its thread cannot start its checks.
  const broken = { ...spec, folder: join(scratch, 'nowhere') };
  const result = await checkThing({ name: `${FIXED}.yaml`, id: FIXED, errors: [], ...parseEntry(yamlOf(FIXED)) }, broken, fast({ [urlOf(FIXED)]: example(FIXED) }));
  assert.deepEqual([result.status, result.collection], ['invalid', undefined]);
  assert.match(result.errors[0], /cannot be read as a Thing, .*nowhere/);
});

test('a document with far too many values is refused before any check runs', async () => {
  const wide = (n) => changed(FIXED, (d) => { d.item_assets.data['table:columns'] = Array.from({ length: n }, () => ({})); });
  const start = Date.now();
  const { status, errors } = await check(FIXED, wide(300_000));
  assert.deepEqual([status, errors], ['invalid', ['a list or an object of the document has more than 1000 items']]);
  assert.ok(Date.now() - start < 2000);
  const many = changed(FIXED, (d) => { d.extra = Array.from({ length: 30 }, () => Array(900).fill(0)); });
  assert.deepEqual((await check(FIXED, many)).errors, ['the document has more than 20000 values']);
  const keys = changed(FIXED, (d) => { d.extra = Object.fromEntries(Array.from({ length: 1001 }, (_, n) => [`k${n}`, 0])); });
  assert.match((await check(FIXED, keys)).errors[0], /more than 1000 items/);
  const deep = `${'['.repeat(400_000)}${']'.repeat(400_000)}`;
  assert.equal((await check(FIXED, changed(FIXED, () => {}).replace('{', `{"extra":${deep},`))).status, 'invalid');
  // Ten times more than any example has still passes.
  for (const id of [FIXED, MOVING]) assert.equal(sizeError(JSON.parse(example(id)), { values: CHECK_LIMITS.values / 10, items: CHECK_LIMITS.items / 10 }), undefined);
  assert.equal(sizeError([1, 2, [3]], { values: 5, items: 3 }), undefined);
  assert.match(sizeError([1, 2, [3]], { values: 4, items: 3 }), /more than 4 values/);
});

// A stand in for the pinned checkout. thread runs in the thread of a Thing before its checks, and cli is the STAC validator.
// Whatever does not end in a test ends by itself after some seconds, so a missing limit is a failure and never a hang.
const standIn = ({ thread = '', cli = '' }) => {
  const at = folder();
  mkdirSync(join(at, 'scripts'));
  mkdirSync(join(at, 'node_modules/stac-node-validator/bin'), { recursive: true });
  symlinkSync(join(spec.folder, 'node_modules/h3-js'), join(at, 'node_modules/h3-js'));
  for (const name of ['canonical', 'checks', 'portolan']) {
    writeFileSync(join(at, `scripts/${name}.mjs`), `export * from ${JSON.stringify(pathToFileURL(join(spec.folder, `scripts/${name}.mjs`)).href)};\n`);
  }
  writeFileSync(join(at, 'scripts/canonical.mjs'), `import { writeFileSync } from 'node:fs';\nimport { workerData } from 'node:worker_threads';\n${thread}\n`, { flag: 'a' });
  writeFileSync(join(at, 'node_modules/stac-node-validator/bin/cli.js'), cli);
  return { ...spec, folder: at };
};
const entryOf = (id) => ({ name: `${id}.yaml`, id, errors: [], ...parseEntry(yamlOf(id)) });
const both = { [urlOf(FIXED)]: example(FIXED), [urlOf(MOVING)]: example(MOVING) };

test('a document whose check does not end marks only its own Thing, and the others are still read', { timeout: 60_000 }, async () => {
  // Eight of them take every place, so the good Thing gets its turn only when they are stopped.
  const ids = Array.from({ length: 8 }, (_, n) => `00000000-0000-4000-8000-00000000000${n}`);
  const slow = standIn({ thread: `const end = Date.now() + 12_000; while (workerData.id !== '${FIXED}' && Date.now() < end);` });
  const pages = { ...Object.fromEntries(ids.map((id) => [urlOf(id), changed(FIXED, (d) => { d.id = id; })])), [urlOf(FIXED)]: example(FIXED) };
  const results = await checkThings([...ids, FIXED].map(entryOf), slow, fast(pages, { checkLimits: { ms: 5000 } }));
  for (const result of results.slice(0, 8)) assert.deepEqual([result.status, result.errors], ['invalid', ['the checks of the document took longer than 5 seconds']]);
  assert.deepEqual([results[8].status, results[8].errors], ['valid', []]);
});

test('a thread that takes too long is stopped and does not go on in the background', { timeout: 20_000 }, async () => {
  const beat = join(folder(), 'beat');
  const ran = join(folder(), 'ran');
  const slow = standIn({ thread: `const end = Date.now() + 6000; while (Date.now() < end) writeFileSync(${JSON.stringify(beat)}, String(Date.now()));`, cli: `require('node:fs').writeFileSync(${JSON.stringify(ran)}, 'x');` });
  const { status, errors } = await checkThing(entryOf(FIXED), slow, fast(both, { checkLimits: { ms: 2000 } }));
  assert.deepEqual([status, errors], ['invalid', ['the checks of the document took longer than 2 seconds']]);
  const last = readFileSync(beat, 'utf8');
  await new Promise((done) => { setTimeout(done, 300); });
  assert.equal(readFileSync(beat, 'utf8'), last);
  // Its document is not handed to the STAC validator either.
  assert.equal(existsSync(ran), false);
});

test('the tests run a check that threw again the next time', async () => {
  // A thread cannot load its checks from a folder that is not there.
  const own = { ...spec, folder: join(folder(), 'none') };
  const once = () => checkOnce(FIXED, urlOf(FIXED), JSON.parse(example(FIXED)), own, CHECK_LIMITS);
  await assert.rejects(once());
  own.folder = spec.folder;
  assert.deepEqual((await once()).errors, []);
});

test('a thread that uses too much memory marks only its own Thing', { timeout: 60_000 }, async () => {
  // 800 MB, more than the limit of the thread and less than Node.js allows without one.
  const large = standIn({ thread: `const held = []; if (workerData.id === '${FIXED}') while (held.length < 100) held.push(Array(1e6).fill(0.5));` });
  const [bad, good] = await checkThings([FIXED, MOVING].map(entryOf), large, fast(both));
  assert.deepEqual([bad.status, good.status, good.errors], ['invalid', 'valid', []]);
  assert.match(bad.errors.join(), /cannot be read as a Thing, .*memory limit/);
});

test('a thread that ends with no answer marks only its own Thing', { timeout: 20_000 }, async () => {
  const silent = standIn({ thread: `if (workerData.id === '${FIXED}') process.exit(0);` });
  const [bad, good] = await checkThings([FIXED, MOVING].map(entryOf), silent, fast(both, { checkLimits: { ms: 5000 } }));
  assert.deepEqual([bad.status, bad.errors], ['invalid', ['the document cannot be read as a Thing, its check ended with no answer']]);
  assert.deepEqual([good.status, good.errors], ['valid', []]);
});

test('a STAC validator that does not answer and ignores SIGTERM is killed, and its Thing is marked', { timeout: 20_000 }, async () => {
  const pid = join(folder(), 'pid');
  const deaf = standIn({ cli: `process.on('SIGTERM', () => {}); require('node:fs').writeFileSync(${JSON.stringify(pid)}, String(process.pid)); setTimeout(() => {}, 8000);` });
  const start = Date.now();
  const { status, errors } = await checkThing(entryOf(FIXED), deaf, fast(both, { checkLimits: { stacMs: 2000 } }));
  assert.ok(Date.now() - start < 7000);
  assert.equal(status, 'invalid');
  assert.match(errors.join(), /^stac-node-validator, /);
  assert.throws(() => process.kill(Number(readFileSync(pid, 'utf8')), 0), { code: 'ESRCH' });
});

test('without other limits a thread has 20 seconds and the STAC validator has 60', async (t) => {
  const timers = t.mock.method(globalThis, 'setTimeout');
  const children = t.mock.method(childProcess, 'execFile');
  // Gives the replaced function to the modules that import it by name.
  syncBuiltinESMExports();
  try {
    assert.equal((await checkThing(entryOf(FIXED), standIn({}), fast(both))).status, 'valid');
    // The build checks the network Catalog with this call.
    assert.deepEqual(await stacErrors({}, standIn({})), []);
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
  assert.deepEqual(timers.mock.calls.map((c) => c.arguments[1]), [20_000]);
  assert.deepEqual(children.mock.calls.map((c) => [c.arguments[2].timeout, c.arguments[2].killSignal]), [[60_000, 'SIGKILL'], [60_000, 'SIGKILL']]);
});

test('a document both validators accept and the index cannot show marks only its own Thing', async () => {
  const body = changed(FIXED, (d) => { d.updated = d.updated.replace(/(\.\d+)?Z$/, (end) => `${end.length > 1 ? end.slice(0, -1) : '.'}${'0'.repeat(500)}Z`); });
  const doc = JSON.parse(body);
  assert.deepEqual(spec.checks.validateDocument('collection.json', doc, spec.checks.loadRegistries()).errors, []);
  assert.deepEqual(await stacErrors(doc, spec), []);
  const things = folder({ [`${FIXED}.yaml`]: yamlOf(FIXED), [`${MOVING}.yaml`]: yamlOf(MOVING) });
  const { things: [bad, good] } = await build({ things, out: join(scratch, 'refused'), admin: join(scratch, 'none'), now: day(0),
    options: fast({ ...both, [urlOf(FIXED)]: body }) });
  assert.deepEqual([bad.status, bad.errors], ['invalid', ['the document cannot be read as a Thing, updated cannot be used']]);
  assert.deepEqual([good.status, good.errors], ['valid', []]);
});

test('the STAC validator cannot be sent to an address a document names', async () => {
  let asked = 0;
  const server = createServer((_, answer) => { asked += 1; answer.end('{}'); });
  await new Promise((ready) => { server.listen(0, '127.0.0.1', ready); });
  const url = `http://127.0.0.1:${server.address().port}/schema.json`;
  try {
    // Members of such a list are validated too, and their extensions were never compared with spec.json.
    const member = JSON.parse(changed(FIXED, (d) => { d.stac_extensions = [url]; }));
    assert.equal((await stacErrors({ collections: [member] }, spec)).length, 1);
    assert.equal(asked, 0);
  } finally {
    server.close();
  }
});

test('long text of a Collection cannot fill the index', () => {
  assert.equal([...short('😀'.repeat(300))].length, 200);
  assert.equal(short('a\ud800'), 'a\ufffd');
  const facts = factsOf(JSON.parse(changed(FIXED, (d) => { d.title = 'x'.repeat(100_000); })), spec);
  const result = { name: `${FIXED}.yaml`, id: FIXED, url: urlOf(FIXED), status: 'valid', errors: [], facts };
  const none = { status: 'off', message: null, things: new Map() };
  const { things: [thing, bad] } = buildIndex([result, { ...result, facts: undefined, status: 'invalid', errors: Array(50).fill('e'.repeat(1500)) }], spec, day(0), none);
  assert.equal(thing.title.length, 200);
  assert.ok(bad.errors.length === 5 && bad.errors.every((e) => e.length === 300));
  const index = { things: [thing, bad] };
  const whole = Buffer.byteLength(indexText(index));
  assert.deepEqual(JSON.parse(indexText(index, whole)), index);
  assert.deepEqual(JSON.parse(indexText(index, whole - 1)).things[1].errors, ['left out, see the log']);
  assert.throws(() => indexText(index, 100), /larger than 100 bytes/);
});

test('a history with bad facts is not shown', () => {
  const old = { id: FIXED, collection: urlOf(FIXED), title: 'Old', mobility: 'fixed', bbox: [1, 2, 3, 4], grid_code: null, temporal: [null, null], updated: null };
  const index = (change) => buildIndex([{ name: `${FIXED}.yaml`, id: FIXED, url: urlOf(FIXED), status: 'invalid', errors: ['x'] }], spec, day(1),
    { status: 'loaded', message: null, things: new Map([[FIXED, { ...old, ...change }]]) }).things[0];
  assert.deepEqual([index({}).stale, index({}).title], [true, 'Old']);
  for (const change of [{ bbox: 'x' }, { temporal: null }, { updated: {} }, { mobility: '<b>' }]) assert.deepEqual([index(change).stale, index(change).title], [false, null]);
});

test('a Thing that was fixed and now moves with a fault shows no place from before, for as long as it has one', async () => {
  const things = folder({ [`${FIXED}.yaml`]: yamlOf(FIXED) });
  const out = join(scratch, 'moved-away');
  let last;
  const run = async (n, doc) => {
    const pages = { ...(doc ? { [urlOf(FIXED)]: doc } : {}), ...(last ? { [`${SITE}/index.json`]: last } : {}) };
    await build({ things, out, admin: join(scratch, 'none'), now: day(n), site: SITE, options: fast(pages) });
    last = readFileSync(join(out, 'index.json'), 'utf8');
    return { thing: JSON.parse(last).things[0], all: ['index.html', 'README.md', 'catalog.json'].map((name) => readFileSync(join(out, name), 'utf8')).join('') + last };
  };
  const good = (await run(0, example(FIXED))).thing;
  assert.match(good.grid_code, /^H3-/);
  const gone = { mobility: 'moving', bbox: null, grid_code: null, stale: true, title: good.title, temporal: good.temporal };
  const shown = (thing) => Object.fromEntries(Object.keys(gone).map((key) => [key, thing[key]]));
  // A fault of the Collection, one of its shape, then no answer at all and a fault with no word about moving.
  for (const [n, doc] of [[1, changed(FIXED, (d) => { d['opensensor:mobility'] = 'moving'; d.license = 7; })], [2, '{"opensensor:mobility":"moving"}'], [3], [4, 'null']]) {
    const { thing, all } = await run(n, doc);
    assert.deepEqual(shown(thing), gone, `day ${n}`);
    assert.ok(!all.includes(good.grid_code) && !all.includes(good.grid_code.slice(3)), `day ${n}`);
  }
  // It has its place again when it is good again.
  assert.deepEqual((await run(5, example(FIXED))).thing.grid_code, good.grid_code);
  // The same when a check itself throws on the document.
  const broken = await run(6, changed(FIXED, (d) => { d['opensensor:mobility'] = 'moving'; d['partition:glob'] = { toString: null }; }));
  assert.deepEqual(shown(broken.thing), gone);
  assert.ok(!broken.all.includes(good.grid_code));
  // Only a row of the last index may lack it, and only a moving one.
  assert.throws(() => factsOf(JSON.parse(changed(FIXED, (d) => { d['opensensor:mobility'] = 'moving'; d.extent.spatial.bbox = [null]; })), spec), /bbox/);
  const old = { title: 'Old', mobility: 'moving', bbox: null, grid_code: null, temporal: [null, null], updated: null };
  assert.equal(checkedFacts(old, spec, { isKnown: true }).bbox, null);
  for (const change of [{ mobility: 'fixed' }, { grid_code: good.grid_code }]) assert.throws(() => checkedFacts({ ...old, ...change }, spec, { isKnown: true }), /bbox/);
});

test('each run reads the Things in another order and gives them back in the same one', async () => {
  const ids = Array.from({ length: 30 }, (_, n) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`);
  const entries = ids.map((id) => ({ name: `${id}.yaml`, id, errors: [], entry: { collection: urlOf(id), contact: 'octocat' } }));
  const orderOf = async (shuffle) => {
    const asked = [];
    const results = await checkThings(entries, spec, { shuffle, waitMs: 0, tries: 1, fetcher: async (url) => { asked.push(url); return new Response('', { status: 404 }); } });
    assert.deepEqual(results.map((r) => r.id), ids);
    return asked.join();
  };
  const [one, two] = [await orderOf('2026-01-01'), await orderOf('2026-01-02')];
  assert.notEqual(one, two);
  assert.equal(one, await orderOf('2026-01-01'));
  assert.equal(await orderOf(undefined), ids.map(urlOf).join());
});

// The rest of this part is about Things a run has no time for. That limit is ours and never marks a Thing.
const thingIds = (count) => Array.from({ length: count }, (_, n) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`);
const childrenOf = (index) => buildCatalog(index, spec, SITE).links.filter((l) => l.rel === 'child').map((l) => l.href);
// One run as build makes it, without the files. last is the text of the index before, and the answer is the next one.
const runOf = async (ids, now, last, options) => {
  const history = await loadHistory(SITE, fast(last === undefined ? {} : { [`${SITE}/index.json`]: last }));
  const results = await checkThings(ids.map(entryOf), spec, { lastRead: (entry) => lastRead(entry, history, now), ...options });
  const text = indexText(buildIndex(results, spec, now, history));
  return { text, index: JSON.parse(text), children: childrenOf(JSON.parse(text)) };
};
const noTime = { ...fast({}), budgetMs: 0 };
const DAY = 86_400_000;

test('with more Things than the time is enough for, the others keep their status and stay linked, and the next run starts with them', { timeout: 180_000 }, async () => {
  const ids = thingIds(12);
  const things = folder(Object.fromEntries(ids.map((id) => [`${id}.yaml`, yamlOf(id)])));
  const out = join(scratch, 'budget');
  const page = (id) => example(FIXED).toString().replaceAll(FIXED, id);
  let last;
  // Only the first served reads get an answer. The others hang until the time of the run ends.
  const run = async (n, served, budgetMs) => {
    const asked = [];
    const fetcher = async (url, { signal }) => {
      if (url === `${SITE}/index.json`) return last === undefined ? new Response('', { status: 404 }) : new Response(last);
      asked.push(ids.find((id) => url === urlOf(id)));
      if (asked.length <= served) return new Response(page(asked.at(-1)));
      return new Promise((_, no) => { signal.addEventListener('abort', () => no(signal.reason)); });
    };
    await build({ things, out, admin: join(scratch, 'none'), now: day(n), site: SITE, options: { fetcher, waitMs: 0, store: goodStore, budgetMs } });
    last = readFileSync(join(out, 'index.json'), 'utf8');
    const catalog = JSON.parse(readFileSync(join(out, 'catalog.json'), 'utf8'));
    return { asked, index: JSON.parse(last), children: catalog.links.filter((l) => l.rel === 'child').length };
  };
  const alive = setInterval(() => {}, 1000);
  try {
    const first = await run(0, 12, 60_000);
    assert.deepEqual([first.children, first.index.things.every((t) => t.last_checked === day(0))], [12, true]);

    const short = await run(1, 3, 1000);
    const read = short.asked.slice(0, 3);
    assert.equal(short.children, 12);
    for (const [n, thing] of short.index.things.entries()) {
      const before = first.index.things[n];
      if (read.includes(thing.id)) assert.equal(thing.last_checked, short.index.generated);
      else assert.deepEqual(thing, before, 'all that was said stays, with its date');
    }
    const html = readFileSync(join(out, 'index.html'), 'utf8');
    assert.equal(html.match(/valid, last read <bdi dir="ltr">2026-01-01</g).length, 9);

    const next = await run(2, 12, 60_000);
    assert.deepEqual(next.asked.slice(9).sort(), read.sort(), 'those read in the last run come last');
    assert.ok(next.index.things.every((t) => t.last_checked === day(2) && t.status === 'valid'));
  } finally {
    clearInterval(alive);
  }
});

test('a Thing that is not read on 31 runs in a row stays in the Catalog, valid or failing', async () => {
  const good = await runOf([FIXED, MOVING], day(0), undefined, fast({ [urlOf(FIXED)]: example(FIXED), [urlOf(MOVING)]: example(MOVING) }));
  // MOVING fails on the next day, so its count has begun.
  let last = await runOf([FIXED, MOVING], day(1), good.text, fast({ [urlOf(FIXED)]: example(FIXED) }));
  const then = last.index.things;
  assert.deepEqual(then.map((t) => [t.status, t.stale, t.unreachable_since]), [['valid', false, null], ['unreachable', true, day(1)]]);
  for (let n = 2; n <= 40; n += 1) {
    last = await runOf([FIXED, MOVING], day(n), last.text, noTime);
    assert.deepEqual(last.index.things, then, `run ${n}`);
    assert.deepEqual(last.children.toSorted(), [urlOf(FIXED), urlOf(MOVING)]);
  }
  // The 39 days without a read do not count when it fails again. 29 more days with a read do.
  const read = fast({ [urlOf(FIXED)]: example(FIXED) });
  const out = 41 + GRACE_DAYS - 1;
  for (let n = 41; n <= out; n += 1) {
    last = await runOf([FIXED, MOVING], day(n), last.text, read);
    const [, thing] = last.index.things;
    assert.deepEqual([thing.stale, thing.unreachable_since, thing.unread_ms, thing.last_checked], [n < out, day(1), 39 * DAY, day(n)], `day ${n}`);
    assert.equal(last.children.length, n < out ? 2 : 1);
  }
  // Out of the Catalog it stays out, and a run without time does not bring it back.
  last = await runOf([FIXED, MOVING], day(out + 1), last.text, noTime);
  assert.deepEqual(last.children, [urlOf(FIXED)]);
  // A good read ends the count, and the next failure starts at zero.
  last = await runOf([MOVING], day(out + 2), last.text, fast({ [urlOf(MOVING)]: example(MOVING) }));
  assert.deepEqual([last.index.things[0].status, last.index.things[0].unread_ms], ['valid', 0]);
  last = await runOf([MOVING], day(out + 3), last.text, fast({}));
  assert.deepEqual([last.index.things[0].unreachable_since, last.index.things[0].unread_ms, last.children.length], [day(out + 3), 0, 1]);
});

test('a store that gives no answer in its own time is unreachable, and one that our time cut off is not read', async () => {
  const alive = setInterval(() => {}, 1000);
  const hang = (url, { signal }) => new Promise((_, no) => { signal.addEventListener('abort', () => no(signal.reason)); });
  const halfway = async (url, { signal }) => new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array(1)); signal.addEventListener('abort', () => c.error(signal.reason)); } }));
  const busy = async () => new Response('', { status: 503 });
  const slowly = async () => { await new Promise((done) => { setTimeout(done, 100); }); return busy(); };
  const one = async (options) => (await checkThings([entryOf(FIXED)], spec, { waitMs: 0, store: goodStore, ...options }))[0];
  const limits = { bytes: 1000, ms: 50, redirects: 3 };
  try {
    for (const fetcher of [hang, halfway, busy]) assert.equal((await one({ fetcher, limits, budgetMs: 10_000 })).status, 'unreachable');
    // Cut off in the first try, in the only try, between two tries, and before any try.
    for (const options of [{ fetcher: hang, budgetMs: 100, tries: 1 }, { fetcher: halfway, budgetMs: 100, tries: 1 }, { fetcher: hang, budgetMs: 100 }, { fetcher: halfway, budgetMs: 100 }, { fetcher: busy, budgetMs: 100, waitMs: 200 }, { fetcher: slowly, budgetMs: 150 }, { fetcher: hang, budgetMs: 0 }]) {
      const { status, errors } = await one(options);
      assert.deepEqual([status, errors.length], ['unread', 1]);
      assert.match(errors[0], /not read, the time for this run was used up/);
    }
    // All tries ended by themselves, with less time left than one read may take.
    assert.equal((await one({ fetcher: busy, budgetMs: 10_000 })).status, 'unreachable');
    // An answer that breaks a rule needs no more time.
    assert.equal((await one({ fetcher: async () => new Response('x'), budgetMs: 100 })).status, 'invalid');
  } finally {
    clearInterval(alive);
  }
});

test('a store that gives no answer leaves the Catalog after 30 days, also when some runs had no time for it', async () => {
  let last = await runOf([FIXED], day(0), undefined, fast({ [urlOf(FIXED)]: example(FIXED) }));
  // One day in three has no time, so by day 46 there were 15 of them and 30 others since day 1.
  for (let n = 1; n <= 46; n += 1) {
    last = await runOf([FIXED], day(n), last.text, n % 3 === 0 ? noTime : fast({}));
    assert.deepEqual([last.index.things[0].status, last.index.things[0].unreachable_since], ['unreachable', day(1)]);
    assert.equal(last.children.length, n >= 46 ? 0 : 1, `day ${n}`);
  }
});

test('the time without a read counts as time and not as runs, and a wrong value in the last index gives no more days', async () => {
  const good = await runOf([FIXED], day(0), undefined, fast({ [urlOf(FIXED)]: example(FIXED) }));
  // Four runs on one day, two of them without time. From the read at 6 hours to the unread run at 18 hours are 12 hours.
  let last = await runOf([FIXED], day(1), good.text, fast({}));
  for (const [at, options] of [[1.25, fast({})], [1.5, noTime], [1.75, noTime], [2, fast({})]]) last = await runOf([FIXED], day(at), last.text, options);
  assert.deepEqual([last.index.things[0].unread_ms, last.index.things[0].unreachable_since], [DAY / 2, day(1)]);
  // The other kind of failure does not start the count again.
  last = await runOf([FIXED], day(3), last.text, fast({ [urlOf(FIXED)]: 'null' }));
  assert.deepEqual([last.index.things[0].status, last.index.things[0].unread_ms, last.index.things[0].unreachable_since], ['invalid', DAY / 2, day(1)]);

  // First failure on day 1, last read on day 35, so at most 34 days can have had no read.
  const old = { ...good.index.things[0], status: 'unreachable', unreachable_since: day(1), last_checked: day(35) };
  const next = async (unread, generated = day(35), options = fast({}), change = {}) => (await runOf([FIXED], day(36), JSON.stringify({ generated, things: [{ ...old, unread_ms: unread, ...change }] }), options)).index.things[0];
  for (const most of [10 * DAY, 34 * DAY]) assert.deepEqual([(await next(most)).stale, (await next(most)).unread_ms], [true, most]);
  for (const wrong of [34 * DAY + 1, 1e300, -1, -40 * DAY, 10.5, `${10 * DAY}`, [10 * DAY], {}, true, null, undefined]) {
    for (const options of [fast({}), noTime]) {
      const thing = await next(wrong, day(35), options);
      assert.deepEqual([thing.stale, thing.unread_ms], [false, 0], JSON.stringify(wrong));
    }
  }
  // The date of the last index is as hostile. One that is not after the last read and not in the future adds nothing.
  for (const generated of [day(99), day(2), 'soon', 7, null, undefined, '2026-02-30T00:00:00Z']) assert.equal((await next(0, generated)).unread_ms, 0, `${generated}`);
  assert.equal((await next(0, day(35.5))).unread_ms, DAY / 2);
  // A first failure after the last read cannot take time from before it.
  assert.equal((await next(0, day(35.5), fast({}), { unreachable_since: day(35.25) })).unread_ms, DAY / 4);
});

test('a failure at an old address says nothing about the new one, which gets its own 30 days', async () => {
  const [a, b] = [entryOf(FIXED), entryOf(FIXED)];
  b.entry = { ...b.entry, collection: `https://other.example/thing=${FIXED}/collection.json` };
  const bad = { [a.entry.collection]: 'null', [b.entry.collection]: 'null' };
  const good = { [a.entry.collection]: example(FIXED), [b.entry.collection]: example(FIXED) };
  for (const gap of [false, true]) {
    let text;
    const run = async (n, entry, pages) => {
      const history = await loadHistory(SITE, fast(text === undefined ? {} : { [`${SITE}/index.json`]: text }));
      const results = await checkThings([entry], spec, { lastRead: (e) => lastRead(e, history, day(n)), ...(pages ? fast(pages) : noTime) });
      text = indexText(buildIndex(results, spec, day(n), history));
      const { things: [thing] } = JSON.parse(text);
      return { thing, linked: childrenOf(JSON.parse(text)).length };
    };
    await run(0, a, good);
    await run(1, a, bad);
    await run(20, a, bad);
    if (gap) assert.deepEqual((({ thing: t }) => [t.status, t.invalid_since, t.unread_ms])(await run(50, b)), ['unread', null, 0]);
    for (const n of [51, 52]) {
      const { thing } = await run(n, b, bad);
      assert.deepEqual([thing.status, thing.invalid_since, thing.unreachable_since, thing.unread_ms], ['invalid', day(51), null, 0]);
    }
    // Once it was good at the new address it is linked there, and a new failure leaves it 30 days.
    assert.equal((await run(53, b, good)).linked, 1);
    for (const n of [54, 54 + GRACE_DAYS - 1]) assert.equal((await run(n, b, bad)).linked, 1, `day ${n}`);
    assert.equal((await run(54 + GRACE_DAYS, b, bad)).linked, 0);
  }
});

test('a day that is not in the calendar is no date, and an offset or a long fraction is', () => {
  const checked = (last) => {
    const old = { id: FIXED, collection: urlOf(FIXED), status: 'valid', last_checked: last };
    return carry({ id: FIXED, url: urlOf(FIXED), status: 'unread' }, { things: new Map([[FIXED, old]]) }, '2028-12-31T00:00:00.000Z').last_checked;
  };
  for (const wrong of ['2026-02-30T00:00:00Z', '2026-02-29T00:00:00Z', '2026-04-31T12:00:00Z', '2026-02-30T00:00:00+02:00', '2026-13-01T00:00:00Z', '2026-01-32T00:00:00Z', '2026-00-10T00:00:00Z', '2026-01-00T00:00:00Z']) assert.equal(checked(wrong), null, wrong);
  assert.equal(checked('2026-02-28T00:00:00Z'), '2026-02-28T00:00:00.000Z');
  assert.equal(checked('2028-02-29T00:00:00Z'), '2028-02-29T00:00:00.000Z');
  // With the offset it is another day in UTC.
  assert.equal(checked('2026-03-01T01:00:00+02:00'), '2026-02-28T23:00:00.000Z');
  assert.equal(checked('2026-01-31T23:00:00-02:00'), '2026-02-01T01:00:00.000Z');
  assert.equal(checked(`2026-02-28T00:00:00.${'1'.repeat(40)}Z`), '2026-02-28T00:00:00.111Z');
});

test('two builds on one day read the Things in another order', async () => {
  const ids = thingIds(20);
  const things = folder(Object.fromEntries(ids.map((id) => [`${id}.yaml`, yamlOf(id)])));
  const orderAt = async (now) => {
    const asked = [];
    await build({ things, out: join(scratch, 'ties'), admin: join(scratch, 'none'), now, options: { ...fast({}), tries: 1, fetcher: async (url) => { asked.push(url); return new Response('', { status: 404 }); } } });
    return asked;
  };
  const [one, two] = [await orderAt('2026-01-01T02:41:00.000Z'), await orderAt('2026-01-01T02:41:00.001Z')];
  assert.deepEqual(one.toSorted(), two.toSorted());
  assert.notDeepEqual(one, two);
});

test('a new Thing that was not read is in the index as unread, not in the Catalog, and first in the next run', async () => {
  const good = await runOf([FIXED], day(0), undefined, fast({ [urlOf(FIXED)]: example(FIXED) }));
  const late = await runOf([FIXED, MOVING], day(1), good.text, noTime);
  assert.deepEqual(late.children, [urlOf(FIXED)]);
  const none = { title: null, mobility: null, bbox: null, grid_code: null, temporal: null, updated: null };
  assert.deepEqual(late.index.things[1], { id: MOVING, entry: `things/${MOVING}.yaml`, collection: urlOf(MOVING), status: 'unread', errors: [], warnings: [],
    last_checked: null, invalid_since: null, unreachable_since: null, store_checked: null, unread_ms: 0, stale: false,
    store_mark: null, store_waiting_since: null, catalogs_late: null, ...none });
  assert.match(renderPage(late.index, {}), /<td><span class="unread">unread<\/span><\/td>/);
  // A second run without time changes nothing, and it is still first.
  const again = await runOf([FIXED, MOVING], day(2), late.text, noTime);
  assert.deepEqual(again.index.things, late.index.things);
  const history = await loadHistory(SITE, fast({ [`${SITE}/index.json`]: again.text }));
  assert.deepEqual([FIXED, MOVING].map((id) => lastRead(entryOf(id), history, day(3))), [Date.parse(day(0)), 0]);
  // No last index means nothing to keep, for each Thing.
  const { index, children } = await runOf([FIXED], day(1), undefined, noTime);
  assert.deepEqual([index.things[0].status, index.things[0].last_checked, children], ['unread', null, []]);
  // An entry with a wrong form needs no read, so it is invalid also without time.
  const [wrong] = await checkThings([{ name: 'x.yaml', errors: ['wrong'] }], spec, noTime);
  assert.equal(wrong.status, 'invalid');
});

test('the Thing that was read longest ago is read first, and the text of the run orders only those read at the same time', async () => {
  const ids = thingIds(20);
  const age = (id) => (ids.indexOf(id) * 7) % 5;
  const orderOf = async (shuffle) => {
    const asked = [];
    await checkThings(ids.map(entryOf), spec, { shuffle, lastRead: ({ id }) => age(id), tries: 1, fetcher: async (url) => { asked.push(ids.find((id) => url === urlOf(id))); return new Response('', { status: 404 }); } });
    return asked;
  };
  const [one, two] = [await orderOf(day(1)), await orderOf(day(2))];
  for (const order of [one, two]) assert.deepEqual(order.map(age), ids.map(age).toSorted());
  assert.notDeepEqual(one, two);
});

test('a last index with other values cannot give a status, a date or an old address to a Thing that was not read', async () => {
  const { index } = await runOf([FIXED], day(0), undefined, fast({ [urlOf(FIXED)]: example(FIXED) }));
  const next = (change) => runOf([FIXED], day(5), JSON.stringify({ things: [{ ...index.things[0], ...change }] }), noTime);
  const warnings = ['the store was not checked in full'];
  const kept = await next({ warnings });
  assert.deepEqual([kept.index.things[0], kept.children.length], [{ ...index.things[0], warnings }, 1]);
  const failing = { status: 'invalid', invalid_since: day(0), last_checked: day(1) };
  assert.deepEqual([(await next(failing)).index.things[0].stale, (await next({ ...failing, stale: 'x' })).index.things[0].stale], [true, true]);
  for (const change of [
    { status: 'listed' }, { status: 'listed', listed_since: day(0) }, { status: '<b>', '<b>_since': day(0) }, { status: ['valid'] }, { status: 'unread' }, { status: null }, { status: '<script>' },
    { last_checked: day(9) }, { last_checked: 7 }, { last_checked: null }, { last_checked: 'soon' }, { last_checked: [day(0)] },
    { collection: urlOf(MOVING) }, { title: '' }, { title: null }, { bbox: 'x' }, { mobility: '<b>' },
    { ...failing, invalid_since: null }, { ...failing, invalid_since: day(9) }, { ...failing, invalid_since: day(2) }, { ...failing, status: 'unreachable' },
  ]) {
    const { index: { things: [thing] }, children } = await next(change);
    assert.deepEqual([thing.status, thing.last_checked, thing.stale, thing.title, children], ['unread', null, false, null, []], JSON.stringify(change));
  }
  // The count is the one of the dates, whatever stale says.
  const old = { ...failing, invalid_since: '2025-11-01T00:00:00.000Z', stale: true };
  assert.deepEqual([(await next(old)).index.things[0].stale, (await next(old)).children], [false, []]);
  // A very long fraction is still a time for Date.parse. It is written again, and lines are few and short.
  const long = `2025-12-31T00:00:00.${'0'.repeat(5000)}Z`;
  assert.ok(!Number.isNaN(Date.parse(long)));
  const { things: [thing] } = (await next({ ...failing, last_checked: long, invalid_since: long, unreachable_since: long, store_checked: long,
    errors: [7, { a: 1 }, ...Array(50).fill('e'.repeat(100_000))], warnings: 'w'.repeat(100) })).index;
  const time = '2025-12-31T00:00:00.000Z';
  assert.deepEqual([thing.last_checked, thing.invalid_since, thing.unreachable_since, thing.store_checked], [time, time, time, time]);
  assert.deepEqual([thing.errors.map((e) => e.length), thing.warnings], [[300, 300, 300], []]);
});

// The links of a page, as addresses, when the site is at SITE.
const linksOf = (html, path) => [...html.matchAll(/<a href="([^"]*)"/g)].map((m) => new URL(m[1], `${SITE}/${path}`).href);

test('each page links the same files and the other languages from its own folder', () => {
  const pages = renderPages({ generated: day(0), things: [] }, languages, { form: true, site: SITE });
  assert.deepEqual(Object.keys(pages), languages.map(({ tag }) => (tag === 'en' ? 'index.html' : `${tag}/index.html`)));
  const homes = languages.map(({ tag }) => (tag === 'en' ? `${SITE}/` : `${SITE}/${tag}/`));
  for (const [n, [path, html]] of Object.entries(pages).entries()) {
    const { tag, dir } = languages[n];
    assert.ok(html.includes(`<html lang="${tag}" dir="${dir}">`));
    // The form is last, since the style makes the last one the main button.
    assert.deepEqual(linksOf(html, path), [...homes.filter((_, i) => i !== n), `${SITE}/catalog.json`, `${SITE}/index.json`,
      'https://browser.portolan-sdi.org/#/external/net.example/reg/catalog.json', `${SITE}/admin/`]);
    for (const other of languages) assert.equal(html.includes(`" lang="${other.tag}" dir="${other.dir}" hreflang="${other.tag}">${other.name}</a>`), other.tag !== tag);
    assert.deepEqual([...html.matchAll(/<link rel="alternate" hreflang="([^"]*)" href="([^"]*)">/g)].map((m) => [m[1], m[2]]),
      [...languages.map((l, i) => [l.tag, homes[i]]), ['x-default', `${SITE}/`]]);
  }
  // Without the address of the site a page does not guess it.
  for (const html of Object.values(renderPages({ generated: day(0), things: [] }, languages, { form: true }))) assert.doesNotMatch(html, /rel="alternate"|portolan|https:/);
});

test('one new language file makes a page, with its missing texts marked as English', async () => {
  const at = join(scratch, 'three-languages');
  cpSync(LANGUAGES, at, { recursive: true });
  const en = languages[0];
  const own = ['status_valid', 'status_carried', 'status_unreachable', 'head_cell', 'last_run'];
  const pair = (group, key) => [key, { en: en[group][key], text: `Nuqneh ${en[group][key]}` }];
  writeFileSync(join(at, 'tlh.json'), JSON.stringify({ tag: 'tlh', name: "Klingon's", dir: 'ltr', shared: { ...Object.fromEntries([pair('shared', 'made_by')]), language: { en: en.shared.language, text: '"Hol" title="x' } }, network: Object.fromEntries(own.map((key) => pair('network', key))) }));
  const three = readLanguages(at);
  const out = join(scratch, 'three');
  await build({ things: folder(), out, admin: join(scratch, 'none'), languages: at, now: day(0), site: SITE, form: true, options: fast({}) });
  const html = readFileSync(join(out, 'tlh/index.html'), 'utf8');
  const english = (text) => `<bdi lang="en" dir="ltr">${text}</bdi>`;
  for (const part of ['<html lang="tlh" dir="ltr">', `<title lang="en" dir="ltr">${en.network.title}</title>`, `<h1>${english(en.network.title)}</h1>`, `<th>${english('Status')}</th><th>`,
    '<th>Nuqneh Cell</th>', '<p>Nuqneh Last run <bdi dir="ltr">2026-01-01 00:00 UTC</bdi>.</p>', 'aria-label="&quot;Hol&quot; title=&quot;x">', '<footer>Nuqneh Made by <span',
    `<link rel="alternate" hreflang="tlh" href="${SITE}/tlh/">`, '<a href="https://browser.portolan-sdi.org/#/external/net.example/reg/catalog.json">']) assert.ok(html.includes(part), part);
  for (const path of ['index.html', 'ar-EG/index.html']) assert.match(readFileSync(join(out, path), 'utf8'), /href="(?:\.\.\/)?tlh\/" lang="tlh" dir="ltr" hreflang="tlh">Klingon&#39;s<\/a>/);
  // With no form on the site the link goes to the guide, whatever the setting says.
  assert.match(html, /CONTRIBUTING\.md">/);
  assert.doesNotMatch(html, /admin\//);
  const label = renderPages({ generated: day(0), things: [] }, [en, { ...languages[1], missing: ['shared.language'] }], {});
  assert.match(label[`${languages[1].tag}/index.html`], /<nav class="languages" aria-label="[^"]+" lang="en">/);
  // A broken file stops the build before it writes or deletes anything.
  writeFileSync(join(at, 'tlh.json'), '{');
  await assert.rejects(build({ things: folder(), out, admin: join(scratch, 'none'), languages: at, now: day(0), options: fast({}) }), /tlh\.json is not JSON/);
  assert.equal(readFileSync(join(out, 'tlh/index.html'), 'utf8'), html);
  // The text of the last known data is English here, and the word in it is not.
  const things = [{ status: 'unreachable', stale: true, last_checked: day(0) }, { status: 'invalid', mobility: 'fixed' }];
  const cells = renderPages({ generated: day(1), things }, three, {})['tlh/index.html'];
  assert.ok(cells.includes(`<span class="unreachable">Nuqneh ${english('<bdi lang="tlh" dir="ltr">Nuqneh unreachable</bdi>, last known data shown')}, last read <bdi dir="ltr">2026-01-01</bdi></span>`));
  assert.ok(cells.includes(`<span class="invalid">${english('invalid')}</span></td>\n<td>${english('fixed')}</td>`));
});

test('the Arabic page has no English word of the build, and the files for machines stay in English', async () => {
  const [en, ar] = ['en', 'ar-EG'].map((tag) => languages.find((l) => l.tag === tag));
  const things = ['valid', 'invalid', 'unreachable', 'unread'].map((status, n) => ({ status, mobility: n % 2 ? 'moving' : 'fixed', stale: n === 2, last_checked: day(n % 2) }));
  const html = renderPages({ generated: day(1), things }, languages, { form: true, site: SITE })['ar-EG/index.html'];
  assert.doesNotMatch(html, /lang="en" dir="ltr">(?!English)/);
  // The class names are for the style and stay as they are.
  for (const { status } of things) assert.ok(html.includes(`<span class="${status}">${ar.network[`status_${status}`]}`), status);
  for (const key of ['title', 'description', 'grace', 'status_valid', 'mobility_moving', 'add_link']) assert.ok(!html.includes(`>${en.network[key]}<`), key);
  const catalog = buildCatalog({ things: [] }, spec, SITE);
  assert.deepEqual([catalog.title, catalog.description], [en.network.title, en.network.description]);
});

test('a link with the UUID of a Thing opens its row in each language, and the row stands out', () => {
  const ids = [FIXED, FIXED.replace(/^./, 'a')];
  const things = [...ids.map((id) => ({ id, status: 'valid' })), { id: '"><b>', status: 'invalid' }, { entry: 'x.yaml', status: 'invalid' }];
  for (const html of Object.values(renderPages({ generated: day(0), things }, languages, {}))) {
    assert.deepEqual([...html.matchAll(/ id="([^"]*)"/g)].map(([, id]) => id), ids);
    for (const id of ids) assert.ok(html.includes(`<tr id="${id}">\n<td>`));
    assert.match(html, /\ntr:target \{ [^}]*background: var\(--head\);[^}]*outline: /);
  }
});

test('Cairo has the letters docs/brand.md names, and each page names it after Quicksand', () => {
  const [, range] = /```text\n(U\+20,[^`]*)\n```/.exec(readFileSync(join(ROOT, 'docs/brand.md'), 'utf8'));
  for (const html of Object.values(renderPages({ generated: day(0), things: [] }, languages, {}))) {
    assert.ok(html.includes(`unicode-range: ${range}; }`));
    assert.match(html, /font: [^;]* Quicksand, Cairo, system-ui, sans-serif;/);
  }
});

test('a title in the README of the site cannot become another character', () => {
  const line = (title) => /^- (.*)$/m.exec(renderReadme({ links: [{ rel: 'child', title, href: 'https://a.example/' }] }, spec.portolan))[1];
  for (const [title, shown] of [['&lt;b&gt; &#60; &#x3C; &amp;', '\\&lt;b\\&gt; \\&#60; \\&#x3C; \\&amp;'], ['\\&lt;', '\\\\\\&lt;'], ['R&D & co; [x]', 'R&D & co; \\[x\\]'], ['x ` y', 'x \\` y']]) {
    assert.equal(line(title), `[${shown}](<https://a.example/>)`);
  }
  const evil = renderReadme({ links: [{ rel: 'child', title: 'x', href: 'https://a.example/`b`](https://evil.example/)/collection.json' }] }, spec.portolan);
  assert.ok(evil.includes('[x](<https://a.example/%60b%60%5D(https://evil.example/)/collection.json>)'));
});

test('a line of the errors and warnings follows the rule of a title', () => {
  const none = { status: 'off', message: null, things: new Map() };
  const given = TITLES.map(([text]) => text).slice(0, 5);
  const wanted = TITLES.map(([, shown]) => shown).slice(0, 5);
  const result = { name: `${FIXED}.yaml`, id: FIXED, url: urlOf(FIXED), status: 'invalid', errors: given, warnings: given, store: {} };
  const { things: [thing] } = buildIndex([result], spec, day(0), none);
  assert.deepEqual([thing.errors, thing.warnings, thing.store_mark.errors], [wanted, wanted, wanted]);
});

test('the page links to the form only when its sign in works', () => {
  const page = (form) => renderPage({ generated: day(0), things: [] }, { form });
  assert.match(page(true), /<a href="admin\/">add a Thing/);
  assert.doesNotMatch(page(false), /admin\//);
  assert.match(page(false), /CONTRIBUTING\.md">add a Thing/);
});

test('only a maintainer can change a path outside things/', () => {
  const paths = ['things/a.yaml', 'things', '.github/workflows/validate.yml', 'thingsx/a', '.npmrc'];
  assert.equal(pathErrors({ login: 'octocat' }, paths).length, 4);
  assert.equal(pathErrors({ login: 'registry[bot]', bot: true }, paths).length, 4);
  assert.deepEqual(pathErrors({ login: 'boss', maintainer: true }, paths), []);
});

test('the jobs that can sign in run no package and no check, and the settings that protect main are there', () => {
  const read = (path) => readFileSync(join(ROOT, path), 'utf8');
  const [daily, called] = ['daily', 'publish'].map((name) => YAML.parse(read(`.github/workflows/${name}.yml`)));
  const { publish, ...own } = daily.jobs;
  const jobs = { ...called.jobs, ...own };
  // The limit is on build, store and deploy as one. On each of them it would let the build of another run in between, or throw a job out. A merged entry
  // never waits for hosted and report, and each limit has a name of its own, since one that waits is thrown out by the next of the same name.
  assert.deepEqual(publish, {
    name: 'Publish', concurrency: { group: 'daily', 'cancel-in-progress': false }, uses: './.github/workflows/publish.yml',
    permissions: { contents: 'read', pages: 'write', 'id-token': 'write' },
    // Off by default, and only a start by hand can set it. The event is asked too, so nothing else ever does.
    with: { without_last_index: "${{ github.event_name == 'workflow_dispatch' && inputs.without_last_index }}" },
  });
  const { description, ...input } = daily.on.workflow_dispatch.inputs.without_last_index;
  assert.match(description, /lost for good, see docs\/output\.md/);
  assert.deepEqual([input, Object.keys(daily.on.workflow_dispatch.inputs)], [{ type: 'boolean', default: false }, ['without_last_index']]);
  assert.deepEqual([daily.concurrency, called.concurrency, called.on], [undefined, undefined, { workflow_call: { inputs: { without_last_index: { type: 'boolean', default: false } } } }]);
  // It reaches the build as a value of the environment and no other step.
  assert.deepEqual(called.jobs.build.steps.filter((step) => JSON.stringify(step).includes('without_last_index')).map(({ run, env }) => [run, env.WITHOUT_LAST_INDEX]), [['node scripts/build.mjs', '${{ inputs.without_last_index }}']]);
  for (const name of ['store', 'deploy']) assert.doesNotMatch(JSON.stringify(called.jobs[name]), /without_last_index/);
  assert.deepEqual(Object.entries(jobs).filter(([, { concurrency }]) => concurrency !== undefined).map(([name, { concurrency }]) => [name, concurrency]),
    ['hosted', 'report'].map((group) => [group, { group, 'cancel-in-progress': false }]));
  assert.equal(jobs.build.permissions['id-token'], undefined);
  assert.equal(jobs.build.environment, undefined);
  for (const name of ['store', 'deploy', 'report']) assert.doesNotMatch(JSON.stringify(jobs[name]), /npm |npx |build\.mjs|validate\.mjs|store-catalog\.mjs|network-copy\.mjs|previews\.mjs|scripts\/lib|validator/);
  // The setup fetches and installs the pinned validator, so only a job that cannot sign in runs it.
  assert.match(JSON.stringify(jobs.build), /npm run setup/);
  assert.deepEqual(Object.keys(jobs), ['build', 'store', 'deploy', 'hosted', 'report']);
  assert.deepEqual(Object.keys(jobs).filter((name) => jobs[name].environment === 'catalog'), ['store']);
  // Each job that can sign in. It installs nothing, checks out only this repository and runs only the named scripts.
  const scripts = { store: Array(3).fill('scripts/store-upload.mjs'), deploy: [], report: ['scripts/report-hosted.mjs'] };
  assert.deepEqual(Object.keys(jobs).filter((name) => jobs[name].permissions['id-token'] || jobs[name].environment), Object.keys(scripts));
  for (const [name, wanted] of Object.entries(scripts)) {
    const { steps } = jobs[name];
    const runs = steps.flatMap(({ run }) => run ?? []).join('\n');
    assert.deepEqual([...runs.matchAll(/\bnode (\S+)/g)].map((m) => m[1]), wanted, name);
    assert.doesNotMatch(runs, /\b(npm|npx|pnpm|yarn|corepack|pip|pipx|uv|pixi|apt|apt-get|brew|curl|wget|gh|git|docker)\b/, name);
    for (const { uses = '', with: input } of steps) {
      assert.doesNotMatch(uses, /^(actions\/(setup-|cache)|\.|docker:)/, name);
      if (uses.startsWith('actions/checkout@')) assert.deepEqual(input, { 'persist-credentials': false }, name);
    }
  }
  // No workflow names a secret, and the check knows the bot from a variable.
  for (const name of ['daily', 'publish', 'dev', 'test', 'validate']) assert.doesNotMatch(read(`.github/workflows/${name}.yml`), /\bsecrets\b/, name);
  assert.deepEqual(YAML.parse(read('.github/workflows/validate.yml')).jobs.entries.steps.at(-1).env, { INTAKE_BOT_LOGIN: '${{ vars.INTAKE_BOT_LOGIN }}' });
  assert.ok(YAML.parse(read('.github/workflows/validate.yml')).on.pull_request.types.includes('edited'));
  // The last rule that matches a path wins, and one without an owner frees it.
  assert.deepEqual(read('.github/CODEOWNERS').split('\n').filter((l) => l && !l.startsWith('#')).map((l) => l.split(/\s+/).filter(Boolean)),
    [['*', '@walkthru-earth/maintainers'], ['/things/']]);
});

test('each workflow has no permission at the top, pins its actions and keeps no credential after a checkout', () => {
  for (const name of readdirSync(join(ROOT, '.github/workflows'))) {
    const text = readFileSync(join(ROOT, '.github/workflows', name), 'utf8');
    const { permissions, jobs, on: events } = YAML.parse(text);
    assert.deepEqual(permissions, {}, name);
    assert.ok(!Object.hasOwn(events, 'pull_request_target'), name);
    assert.equal(Object.hasOwn(events, 'schedule'), name === 'daily.yml', name);
    for (const line of text.split('\n').filter((l) => /^\s*(- )?uses:/.test(l) && !(name === 'daily.yml' && l === '    uses: ./.github/workflows/publish.yml'))) assert.match(line, /@[0-9a-f]{40} # v\d+\.\d+\.\d+$/, name);
    for (const { steps = [] } of Object.values(jobs)) {
      for (const { uses, with: input } of steps) if (uses?.startsWith('actions/checkout@')) assert.equal(input['persist-credentials'], false, name);
    }
  }
});

test('no backup and no key is in the repository, and git ignores one that is put here', () => {
  const git = (...args) => spawnSync('git', args, { cwd: ROOT, encoding: 'utf8' });
  const { status, stdout } = git('ls-files', '-z');
  assert.equal(status, 0);
  // A guide names a file of the tables only by its real name.
  for (const guide of ['AGENTS.md', 'README.md', ...readdirSync(new URL('../docs/', import.meta.url)).filter((name) => name.endsWith('.md')).map((name) => `docs/${name}`)]) {
    for (const [name] of readFileSync(new URL(`../${guide}`, import.meta.url), 'utf8').matchAll(/\b\d{4}_[a-z]+\.sql\b/g)) assert.ok(existsSync(new URL(`../gateway/migrations/${name}`, import.meta.url)), `${guide} names ${name}`);
  }
  const names = ['intake/intake-backup.sql', 'intake/x.sql', 'backup.sqlite', 'key.pem', 'intake/key.pem', 'app.private-key.pem', 'intake/x.key', 'intake/x.p8', 'intake/.dev.vars', 'intake/.dev.vars.production', '.env', 'intake/.env.local', 'gateway/migrations/backup.sql', 'gateway/things.sql'];
  const secret = /(\.(sql|sqlite3?|db|dump|pem|key|p8|p12|pfx)|(^|\/)\.(env|dev\.vars)(\.[^/]*)?)$/;
  for (const name of names) {
    assert.match(name, secret);
    assert.equal(git('check-ignore', '--no-index', '-q', name).status, 0, name);
  }
  // The tables of the gateway are the one exception. They make tables and put nothing into them.
  const tables = stdout.split('\0').filter((path) => /^gateway\/migrations\/\d{4}_[a-z]+\.sql$/.test(path));
  assert.ok(tables.length > 0);
  for (const path of tables) {
    const text = readFileSync(join(ROOT, path), 'utf8').replace(/^--.*$/gm, '')
      // What a trigger takes away of its own Thing is no data.
      .replace(/^BEGIN\n  DELETE FROM \w+ WHERE yes = NEW\.yes;\nEND;$/gm, '')
      // A trigger can be made again under its name in the same file. It holds no data either.
      .replace(/^DROP TRIGGER (\w+);\n(?=CREATE TRIGGER \1 )/gm, '');
    assert.ok(text.length < 5000 && !/\bINTO\b|^\s*(?:UPDATE|DELETE|DROP|REPLACE)\b/im.test(text), path);
    assert.doesNotMatch(text, /[0-9a-f]{8}-[0-9a-f]{4}-/);
  }
  assert.deepEqual(stdout.split('\0').filter((path) => secret.test(path) && !tables.includes(path)), []);
  // The commands in the docs read a key and delete it outside of any repository.
  const docs = readFileSync(join(ROOT, 'docs/guest.md'), 'utf8');
  const paths = [...docs.matchAll(/--output (\S+)|< ("[^"]*\.pem")|\brm ("[^"]*"|\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]);
  assert.ok(paths.length >= 2);
  for (const path of paths) assert.match(path, /^"\$HOME\//);
});

test('nothing is published when the build failed', () => {
  const { jobs } = YAML.parse(readFileSync(join(ROOT, '.github/workflows/publish.yml'), 'utf8'));
  // Without one of these words GitHub adds success() to a condition.
  const always = /always\(|failure\(|cancelled\(/;
  const { steps } = jobs.build;
  const at = steps.findIndex((s) => s.run === 'node scripts/build.mjs');
  assert.ok(at > 0);
  assert.equal(steps[at]['continue-on-error'], undefined);
  assert.equal(jobs.build['continue-on-error'], undefined);
  assert.ok(steps.slice(0, at).every((s) => !/upload|deploy/.test(s.uses ?? '')));
  assert.match(steps[at + 1].uses, /^actions\/upload-pages-artifact@/);
  for (const step of steps.slice(at + 1)) assert.doesNotMatch(String(step.if), always, step.name);
  assert.deepEqual(Object.keys(jobs).sort(), ['build', 'deploy', 'store']);
  for (const name of ['store', 'deploy']) {
    assert.equal(jobs[name].needs, 'build');
    assert.doesNotMatch(jobs[name].if, always, name);
  }
});

test('the guide for agents and the page in each language say which failing Things stay linked after the 30 days', async () => {
  const out = join(scratch, 'grace-text');
  await build({ things: folder({ [`${FIXED}.yaml`]: yamlOf(FIXED) }), out, admin: join(scratch, 'none'), now: day(0), options: fast({ [urlOf(FIXED)]: example(FIXED) }) });
  const read = (path) => readFileSync(join(out, path), 'utf8');
  assert.match(read('AGENTS.md'), /failed for less than 30 days\.[^]*In the shared store of this network a Thing that fails and sends nothing any more stays linked after that, for as long as its data is there\./);
  const said = { en: /stays in the Catalog for 30 days\..* In the shared store a Thing that fails and sends nothing any more stays for as long as its data is there/,
    'ar-EG': /بيفضل في الكتالوج 30 يوم\..* وفي مساحة التخزين المشتركة، .*ومبقاش يبعت حاجة بيفضل طول ما بياناته موجودة/ };
  assert.deepEqual(Object.keys(said).sort(), languages.map((l) => l.tag).sort(), 'a new language needs its line here');
  for (const [n, { tag }] of languages.entries()) assert.match(read(n === 0 ? 'index.html' : `${tag}/index.html`), said[tag], tag);
});

test('the store plan is kept out of the checkout and uploaded from where it was put', () => {
  const { jobs } = YAML.parse(readFileSync(join(ROOT, '.github/workflows/publish.yml'), 'utf8'));
  const downloads = jobs.store.steps.filter((s) => s.uses?.startsWith('actions/download-artifact@'));
  assert.deepEqual(downloads.map((s) => s.with), ['store-plan', 'network-copy', 'map-previews'].map((name) => ({ name, path: `\${{ runner.temp }}/${name}` })), 'nothing is downloaded into the checkout');
  const { steps } = jobs.store;
  for (const name of ['build', 'deploy']) assert.ok(!jobs[name].steps.some((s) => s.uses?.startsWith('actions/download-artifact@')), name);
  const uploads = steps.filter((s) => s.run?.includes('store-upload.mjs')).map((s) => s.run.trim());
  assert.deepEqual(uploads, ['node scripts/store-upload.mjs "${RUNNER_TEMP}/store-plan" "${STORE_URL}"',
    'node scripts/store-upload.mjs "${RUNNER_TEMP}/network-copy" "${COPY_URL}" --network-copy',
    'node scripts/store-upload.mjs "${RUNNER_TEMP}/map-previews" "${STORE_URL}" --previews']);
});

const STORE = 'https://store.example/bucket/net';
const planned = (change = () => {}) => {
  const at = folder();
  const month = `thing=${FIXED}/year=2026/month=10`;
  mkdirSync(join(at, month), { recursive: true });
  const documents = [`${month}/catalog.json`, 'README.md'].map((path, n) => {
    writeFileSync(join(at, path), `body ${n}`);
    return { path, bytes: 6, sha256: createHash('sha256').update(`body ${n}`).digest('hex'), content_type: 'x', replaces: n ? `"${'a'.repeat(32)}"` : null };
  });
  change(documents, at);
  writeFileSync(join(at, 'store-catalog-plan.json'), JSON.stringify({ documents }));
  return at;
};
test('the upload writes the planned files with a condition on each', () => {
  const calls = [];
  assert.equal(upload(planned(), STORE, (args) => calls.push(args.join(' '))), 2);
  assert.match(calls[0], new RegExp(`--endpoint-url https://store\\.example .*--bucket bucket --key net/thing=${FIXED}/year=2026/month=10/catalog\\.json .*application/json --cache-control no-cache --if-none-match \\*$`));
  assert.match(calls[1], /--key net\/README\.md .*--if-match "a{32}"$/);
  const source = readFileSync(join(spec.folder, 'scripts/catalog-host.mjs'), 'utf8');
  const uuid = /^const UUID = '(.+)';$/m.exec(source)?.[1] ?? spec.canonical.UUID;
  const wanted = /^const HOST_FILE = new RegExp\(`(.+)`\);$/m.exec(source)[1].replaceAll('\\\\', '\\');
  assert.equal(HOST_FILE.source.replaceAll('\\/', '/'), wanted.replace('${UUID}', uuid));
});
for (const [what, change, wanted] of [
  ['the Collection of a Thing', (d) => { d[1].path = `thing=${FIXED}/collection.json`; }, /not a name a catalog host may write/],
  ['a name outside the folder', (d) => { d[1].path = '../README.md'; }, /not a name/],
  ['a file twice', (d) => { d.push(d[0]); }, /twice/],
  ['another content', (d, at) => { writeFileSync(join(at, 'README.md'), 'evil 1'); }, /not the file of the plan/],
  ['another size', (d) => { d[1].bytes = 7; }, /planned size/],
  ['a missing file', (d, at) => { rmSync(join(at, 'README.md')); }, /not in the folder/],
  ['a file the plan does not name', (d, at) => { writeFileSync(join(at, 'x'), ''); }, /not in the plan/],
  ['a link', (d, at) => { rmSync(join(at, 'README.md')); symlinkSync('/etc/hosts', join(at, 'README.md')); }, /not a file/],
  ['a link to the same content', (d, at) => { cpSync(join(at, 'README.md'), join(scratch, 'same')); rmSync(join(at, 'README.md')); symlinkSync(join(scratch, 'same'), join(at, 'README.md')); d[1].bytes = lstatSync(join(at, 'README.md')).size; }, /not a file/],
  ['a folder that is a link', (d, at) => { symlinkSync('/etc', join(at, 'etc')); }, /not in the plan/],
  ['an option as ETag', (d) => { d[1].replaces = '--debug'; }, /no usable ETag/],
  ['no ETag key', (d) => { delete d[1].replaces; }, /no usable ETag/],
]) {
  test(`an upload with ${what} is refused before the first write`, () => {
    const calls = [];
    assert.throws(() => upload(planned(change), STORE, (args) => calls.push(args)), wanted);
    assert.equal(calls.length, 0);
  });
}
test('the upload needs https and no npm package, and stops at the first failed write', () => {
  assert.throws(() => upload(planned(), 'http://store.example/bucket/net', () => {}), /not an https address/);
  assert.throws(() => upload(planned(), 's3://bucket/net', () => {}), /not an https address/);
  let calls = 0;
  assert.throws(() => upload(planned(), STORE, () => { calls += 1; throw Object.assign(new Error('x'), { stderr: 'PreconditionFailed' }); }), /was not uploaded, PreconditionFailed/);
  assert.equal(calls, 1);
  const bare = folder();
  for (const path of ['scripts', 'places.json', 'spec.json', 'package.json']) cpSync(join(ROOT, path), join(bare, path), { recursive: true });
  const { status, stderr } = spawnSync(process.execPath, [join(bare, 'scripts/store-upload.mjs')], { encoding: 'utf8' });
  assert.equal(status, 2);
  assert.match(stderr, /usage/);
});

const [someone, boss, bot] = [{ login: 'octocat' }, { login: 'boss', maintainer: true }, { login: 'registry[bot]', bot: true }];
const by = (contact) => ({ contact });
const visitor = { guest: true };
for (const [what, author, change, allowed] of [
  ['add an entry with the own username', someone, { after: by('OctoCat') }, true],
  ['add an entry with an email address', someone, { after: by('me@example.org') }, true],
  ['add an entry for another user', someone, { after: by('hubot') }, false],
  ['change the own entry', someone, { before: by('Octocat'), after: by('octocat') }, true],
  ['hand the own entry over', someone, { before: by('octocat'), after: by('hubot') }, true],
  ['take the entry of another user', someone, { before: by('hubot'), after: by('octocat') }, false],
  ['change an entry with an email address', someone, { before: by('me@example.org'), after: by('octocat') }, false],
  ['change an entry nobody can read', someone, { before: null, after: by('octocat') }, false],
  ['break an entry of another user', someone, { before: by('hubot') }, false],
  ['remove the own entry', someone, { before: by('octocat') }, true],
  ['remove the entry of another user', someone, { before: by('hubot') }, false],
  ['remove an entry of a user as the bot', bot, { before: by('hubot') }, false],
  ['remove an entry with an email address as the bot', bot, { before: by('me@example.org') }, false],
  ['remove an entry nobody can read as the bot', bot, { before: null }, false],
  ['change an entry of a user as the bot', bot, { before: by('hubot'), after: by('hubot') }, false],
  ['add an entry for a user as the bot', bot, { after: by('hubot') }, false],
  ['add an entry with an email address as the bot', bot, { after: by('me@example.org') }, false],
  ['add an entry of a guest', someone, { after: visitor }, false],
  ['add an entry of a guest as the bot', bot, { after: visitor }, true],
  ['add an entry of a guest as a maintainer', boss, { after: visitor }, true],
  ['take an entry of a guest', someone, { before: visitor, after: by('octocat') }, false],
  ['change an entry of a guest', someone, { before: visitor, after: visitor }, false],
  ['remove an entry of a guest', someone, { before: visitor }, false],
  ['change an entry of a guest as the bot', bot, { before: visitor, after: visitor }, false],
  ['remove an entry of a guest as the bot', bot, { before: visitor }, false],
  ['break an entry of a guest as the bot', bot, { before: visitor }, false],
  ['turn an entry of a user into one of a guest as the bot', bot, { before: by('hubot'), after: visitor }, false],
  ['give an entry of a guest a contact as the bot', bot, { before: visitor, after: by('hubot') }, false],
  ['change an entry of a guest as a maintainer', boss, { before: visitor, after: by('hubot') }, true],
  ['remove an entry of a guest as a maintainer', boss, { before: visitor }, true],
  ['take the contact out of the own entry', someone, { before: by('octocat'), after: visitor }, false],
]) {
  test(`an author ${allowed ? 'can' : 'cannot'} ${what}`, () => {
    assert.equal(ownershipErrors(author, change).length, allowed ? 0 : 1);
  });
}

const eventOf = (login, author_association, { type = 'User', head = 'o/r', base = 'o/r' } = {}) => join(folder({ 'event.json': JSON.stringify({
  pull_request: { user: { login, type }, author_association, head: { repo: head && { full_name: head } }, base: { repo: { full_name: base } } },
}) }), 'event.json');
test('only the named bot on a branch of this repository is the bot of the registry', () => {
  const is = (login, change, name = 'registry[bot]') => authorOf(eventOf(login, 'NONE', { type: 'Bot', ...change }), name).bot;
  assert.equal(is('registry[bot]'), true);
  assert.equal(is('other[bot]'), false);
  assert.equal(is('registry[bot]', { type: 'User' }), false);
  assert.equal(is('registry[bot]', { head: 'fork/r' }), false);
  for (const name of ['github-actions[bot]', 'GitHub-Actions[bot]', 'registry', 'a b[bot]', '[bot]']) assert.throws(() => is('registry[bot]', {}, name), /made for this registry/);
  // A fork that was deleted has no head repository.
  assert.equal(is('registry[bot]', { head: null }), false);
  assert.equal(is('registry[bot]', {}, ''), false);
  assert.equal(authorOf(eventOf('registry[bot]', 'NONE', { type: 'Bot' })).bot, false);
});
test('only an owner or a member is a maintainer', () => {
  const is = (association) => authorOf(eventOf('a', association)).maintainer;
  assert.deepEqual(['OWNER', 'MEMBER', 'COLLABORATOR', 'CONTRIBUTOR', 'FIRST_TIME_CONTRIBUTOR', 'NONE', undefined].map(is),
    [true, true, false, false, false, false, false]);
  assert.throws(() => authorOf(join(folder({ e: '{}' }), 'e')), /names no pull request author/);
});

test('the copy of the form is the one SHA256SUMS names', { skip: !existsSync(join(ROOT, 'admin')) }, async () => {
  const admin = join(ROOT, 'admin');
  assert.deepEqual(adminErrors(admin), []);
  const copy = join(scratch, 'admin');
  const fresh = () => { rmSync(copy, { recursive: true, force: true }); cpSync(admin, copy, { recursive: true }); };
  fresh();
  writeFileSync(join(copy, 'sveltia-cms.js'), 'x');
  assert.match(adminErrors(copy).join(), /sveltia-cms\.js is not the file/);
  await assert.rejects(build({ things: folder(), out: join(scratch, 'refused'), admin: copy, now: day(0) }), /sveltia-cms\.js/);
  fresh();
  writeFileSync(join(copy, 'chunks/new.js'), 'x');
  assert.match(adminErrors(copy).join(), /new\.js is not in SHA256SUMS/);
  fresh();
  rmSync(join(copy, 'chunks/ai.js'));
  assert.match(adminErrors(copy).join(), /ai\.js is in SHA256SUMS and missing/);
  // The site gets the same bytes.
  const out = join(scratch, 'with-admin');
  await build({ things: folder(), out, admin, now: day(0) });
  for (const path of readdirSync(admin, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name).slice(admin.length + 1))) {
    assert.ok(readFileSync(join(out, 'admin', path)).equals(readFileSync(join(admin, path))), path);
  }
});

test('the logo, icons and font are on the site and come from it', { skip: !existsSync(join(ROOT, 'admin')) }, async () => {
  assert.deepEqual(brandErrors(join(ROOT, 'brand')), []);
  const copy = join(scratch, 'brand');
  cpSync(join(ROOT, 'brand'), copy, { recursive: true });
  writeFileSync(join(copy, 'logo.png'), 'x');
  rmSync(join(copy, 'favicon.ico'));
  assert.deepEqual(brandErrors(copy), ['brand/logo.png is not the file SHA256SUMS names', 'brand/favicon.ico is in SHA256SUMS and missing']);
  // The build stops on it too, and writes no site.
  const refused = join(scratch, 'refused-brand');
  await assert.rejects(build({ things: folder(), out: refused, admin: join(scratch, 'none'), brand: copy, now: day(0) }), /brand\/logo\.png is not the file/);
  assert.equal(existsSync(refused), false);

  const out = join(scratch, 'with-brand');
  await build({ things: folder(), out, admin: join(ROOT, 'admin'), now: day(0), form: true });
  assert.match(readFileSync(join(out, 'index.html'), 'utf8'), /<a href="admin\/">/);
  const read = (path) => readFileSync(join(out, path));
  // Each address that a page names is a file of the site, of the type its name says.
  const starts = { png: '89504e470d0a1a0a', ico: '00000100', webp: '52494646', woff2: '774f4632', svg: Buffer.from('<svg ').toString('hex') };
  const config = YAML.parse(read('admin/config.yml').toString());
  const used = ['/favicon.ico', config.logo.src];
  for (const [page, base] of [['index.html', '/'], ...languages.slice(1).map((l) => [`${l.tag}/index.html`, `/${l.tag}/`]), ['admin/index.html', '/admin/']]) {
    const html = read(page).toString();
    const named = [...html.matchAll(/<(?:img|link)[^>]* (?:src|href)="([^"]*)"|url\(([^)]*)\)/g)].map((m) => m[1] ?? m[2]);
    assert.ok(named.some((path) => path.endsWith('brand/favicon.png')) && named.some((path) => path.endsWith('brand/quicksand.woff2')), page);
    for (const path of named) {
      assert.doesNotMatch(path, /^[a-z]+:|^\/\//i);
      used.push(new URL(path, `https://site.example${base}`).pathname);
    }
  }
  for (const path of used) assert.ok(read(path).toString('hex').startsWith(starts[path.split('.').at(-1)]), path);
  for (const name of ['walkthru-earth', 'source-cooperative-light', 'source-cooperative-dark']) {
    assert.doesNotMatch(read(`brand/${name}.svg`).toString().replace('xmlns="http://www.w3.org/2000/svg"', ''), /<script|href|url\(|:\/\/| on[a-z]+=/i, name);
  }
  // The names the CMS 5.28.1 knows. It ignores any other, and the form would lose its look with no error here.
  assert.deepEqual([Object.keys(config.logo), Object.keys(config.theme), Object.keys(config.theme.colors), Object.keys(config.theme.fonts)],
    [['src'], ['colors', 'fonts', 'border_radius'], ['accent', 'neutral'], ['body']]);
});

test('the form draws Arabic letters in Cairo and all others in Quicksand', { skip: !existsSync(join(ROOT, 'admin')) }, () => {
  const read = (path) => readFileSync(join(ROOT, 'admin', path), 'utf8');
  const faces = [...read('index.html').matchAll(/@font-face \{([^}]*)\}/g)].map(([, text]) => Object.fromEntries(
    [...text.replace(/\/\*[^]*?\*\//g, '').matchAll(/([a-z-]+):([^;]*);/g)].map(([, name, value]) => [name, value.trim()])));
  // Of two faces with one name and the same weights the browser asks the last one first.
  assert.deepEqual(faces.map((face) => /brand\/(\w+)\.woff2/.exec(face.src)[1]), ['cairo', 'quicksand']);
  const [cairo, quicksand] = faces;
  const { body } = YAML.parse(read('config.yml')).theme.fonts;
  assert.deepEqual(faces.map((face) => face['font-family']), [body, body]);
  assert.equal(cairo['font-weight'], quicksand['font-weight']);
  assert.equal(quicksand['unicode-range'], undefined);
  const range = cairo['unicode-range'].split(',').map((part) => /^U\+([0-9A-F]+)(?:-([0-9A-F]+))?$/.exec(part.trim()))
    .map(([, from, to = from]) => [parseInt(from, 16), parseInt(to, 16)]);
  const inRange = (letter) => range.some(([from, to]) => letter.codePointAt(0) >= from && letter.codePointAt(0) <= to);
  const arabic = new Set((read('config.yml') + read('locales/ar.json')).match(/\p{Script_Extensions=Arabic}/gu));
  assert.ok(arabic.size > 30);
  assert.deepEqual([...arabic].filter((letter) => !inRange(letter)), []);
  assert.deepEqual([...'azAZ09.,-/@'].filter(inRange), []);
});

test('the form and the schema have the same patterns', { skip: !existsSync(join(ROOT, 'admin')) }, () => {
  const { fields } = YAML.parse(readFileSync(join(ROOT, 'admin/config.yml'), 'utf8')).collections[0];
  const { properties } = JSON.parse(readFileSync(join(ROOT, 'schema/entry.schema.json'), 'utf8'));
  // The form is for people with a GitHub account, so it does not offer guest.
  assert.deepEqual(fields.map((f) => f.name), Object.keys(properties).filter((name) => name !== 'guest'));
  for (const field of fields) {
    const { pattern, maxLength } = properties[field.name];
    // Each entry needs the address of a Thing folder, placeErrors asks for it. The schema leaves that to it, the form does not.
    const rule = field.pattern[0].replace(/thing=(\[0-9a-f\]\{\d+\}-?){5}\//, '');
    assert.equal(rule === field.pattern[0], field.name !== 'collection');
    if (pattern) assert.equal(new RegExp(rule).source, new RegExp(pattern).source, field.name);
    if (field.maxlength) assert.equal(field.maxlength, maxLength, field.name);
  }
});

test('the page of the form may talk to GitHub and the sign in Worker of base_url, and to no other host', { skip: !existsSync(join(ROOT, 'admin')) }, () => {
  const { base_url: worker } = YAML.parse(readFileSync(join(ROOT, 'admin/config.yml'), 'utf8')).backend;
  const [, policy] = /http-equiv="Content-Security-Policy"\s+content="([^"]*)"/.exec(readFileSync(join(ROOT, 'admin/index.html'), 'utf8'));
  // All of it, so each change of the policy is a change here too.
  assert.deepEqual(policy.split('; '), ["default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "font-src 'self'",
    "img-src 'self' blob: data: https://avatars.githubusercontent.com", 'media-src blob:', 'frame-src blob:', 'manifest-src blob:',
    "connect-src 'self' blob: data: https://api.github.com https://sveltia-cms-auth.walkthru-earth.workers.dev", "object-src 'none'", "base-uri 'self'", "form-action 'none'"]);
  const [, allowed] = /connect-src ([^;"]*)/.exec(policy);
  assert.deepEqual(allowed.trim().split(/\s+/).sort(), ["'self'", 'blob:', 'data:', 'https://api.github.com', new URL(worker).origin].sort());
});

test('the CMS gets its translations from this site, and no other request changes', { skip: !existsSync(join(ROOT, 'admin')) }, () => {
  const read = (path) => readFileSync(join(ROOT, 'admin', path), 'utf8');
  // The address is taken from the CMS itself, so an update of only one of the two files fails here.
  const cms = read('sveltia-cms.js');
  const from = [...cms.matchAll(/https:\/\/unpkg\.com\/@sveltia\/cms@([0-9.]+)\/locales(?=`)/g)];
  assert.equal(from.length, 1);
  const [[address, version]] = from;
  const pins = ['locales.js', 'index.html', 'config.yml'].map((path) => /(?:cms@|Sveltia CMS )([0-9]+\.[0-9]+\.[0-9]+)/.exec(read(path))[1]);
  assert.deepEqual(pins, [version, version, version]);

  const calls = [];
  const answer = {};
  const window = { fetch(...args) { calls.push([this, args]); return answer; } };
  runInNewContext(read('locales.js'), { window });
  const options = { signal: 'x' };
  const sent = (...args) => {
    assert.equal(window.fetch(...args), answer);
    const [self, passed] = calls.pop();
    assert.equal(self, window);
    assert.equal(passed.length, args.length);
    assert.equal(passed[1], args[1]);
    return passed[0];
  };
  const files = readdirSync(join(ROOT, 'admin/locales'));
  assert.ok(files.includes('ar.json'));
  // The names the CMS knows. It never asks for a file with another name.
  const known = /`(ar,bg,[A-Za-z,-]+)`\.split/.exec(cms)[1].split(',');
  for (const name of known) assert.equal(sent(`${address}/${name}.json`, options), `locales/${name}.json`);
  for (const file of files) {
    assert.ok(known.includes(file.replace(/\.json$/, '')), file);
    assert.ok(JSON.parse(read(`locales/${file}`)).save, file);
  }
  for (const other of [`${address}/ar.json?x`, `${address}/../ar.json`, `${address}/x/ar.json`, `${address}/ar.js`, `x${address}/ar.json`,
    address.replace(version, '0.0.1') + '/ar.json', `https://unpkg.com/@sveltia/cms@${version}/package.json`, 'https://api.github.com/user',
    'config.yml', new URL(`${address}/ar.json`), new Request('https://api.github.com/user')]) assert.equal(sent(other, options), other);
  sent('config.yml');

  // It must run before the CMS, so neither script may wait.
  const scripts = [...read('index.html').matchAll(/<script\s+([^>]*)>/g)].map(([, attributes]) => attributes);
  assert.deepEqual(scripts.map((text) => /src="([^"]*)"/.exec(text)[1]), ['locales.js', 'sveltia-cms.js', 'form.js']);
  for (const text of scripts) assert.doesNotMatch(text, /async|defer|type=/);
});

test('each field of the form has a label and a hint in Arabic', { skip: !existsSync(join(ROOT, 'admin')) }, () => {
  const { fields } = YAML.parse(readFileSync(join(ROOT, 'admin/config.yml'), 'utf8')).collections[0];
  for (const field of fields) {
    for (const option of ['label', 'hint']) {
      assert.match(field[`${option}_localized`]?.ar ?? '', /[\u0621-\u064a]/, `${field.name} ${option}`);
      // Digits are 0 to 9, and there are no vowel marks.
      assert.doesNotMatch(field[`${option}_localized`].ar, /[\u064b-\u065f\u0660-\u0669\u06f0-\u06f9]/, `${field.name} ${option}`);
    }
  }
});

test('text from outside cannot be a log command or HTML', () => {
  assert.equal(printable('::error::x'), ': :error::x');
  assert.equal(printable('  ::error::x'), '  : :error::x');
  assert.equal(printable('a ##[error]x'), 'a ## [error]x');
  assert.equal(printable('a\n::error::x'), 'a\\u{a}::error::x');
  assert.equal(escapeHtml('<a href="\'&">'), '&lt;a href=&quot;&#39;&amp;&quot;&gt;');
});

test('the validate command fails a pull request with a bad entry, and passes one with no entry change', async () => {
  const tree = (files) => {
    const at = folder();
    mkdirSync(join(at, 'things'));
    for (const [name, text] of Object.entries(files)) writeFileSync(join(at, 'things', name), text);
    return at;
  };
  const run = (base, head, event = eventOf('octocat', 'NONE'), env = {}, paths = ['things/x']) => node([join(ROOT, 'scripts/validate.mjs'), '--base', base, '--head', head, '--event', event, '--paths', join(folder({ paths: paths.map((path) => `${path}\0`).join('') }), 'paths')], { ...process.env, INTAKE_BOT_LOGIN: '', ...env });
  const base = tree({ [`${FIXED}.yaml`]: yamlOf(FIXED) });
  const guestBase = tree({ [`${FIXED}.yaml`]: GUEST });
  const bot = eventOf('registry[bot]', 'NONE', { type: 'Bot' });
  const wide = [base, tree({ [`${FIXED}.yaml`]: yamlOf(FIXED) })];
  const env = { INTAKE_BOT_LOGIN: 'registry[bot]' };
  const other = GUEST.replace(FIXED, MOVING);
  // No run changes a file, so they go side by side.
  const [same, bad, gone, stolen, member, taken, outside, boss, swap, botAdds, unnamed, guestLost, guestKept, guestFake, old, seized, shared, blind] = await inTurns([
    [base, tree({ [`${FIXED}.yaml`]: yamlOf(FIXED) })],
    [base, tree({ [`${FIXED}.yaml`]: yamlOf(FIXED), '$(touch x)\n::error::.yaml': 'x' })],
    [base, tree({})],
    [base, tree({}), eventOf('mallory', 'CONTRIBUTOR')],
    [base, tree({}), eventOf('mallory', 'MEMBER')],
    [base, tree({ [`${FIXED}.yaml`]: yamlOf(FIXED).replace('octocat', 'mallory') }), eventOf('mallory', 'NONE')],
    [...wide, undefined, {}, ['things/x', 'admin/config.yml', '\n::error::x']],
    [...wide, eventOf('boss', 'MEMBER'), {}, ['admin/config.yml']],
    [guestBase, tree({ [`${MOVING}.yaml`]: other }), bot, env],
    // A copy at an address of its own is not online, so an add stops at the store and not at a rule.
    [tree({}), guestBase, bot, env],
    [tree({}), guestBase, bot],
    // An entry of a guest is not removed by the bot, and the reason says who may. Its fields alone are fine.
    [guestBase, tree({}), bot, env],
    [guestBase, tree({}), eventOf('boss', 'MEMBER')],
    [tree({}), guestBase, eventOf('mallory', 'NONE'), env],
    [tree({}), tree({ [`${FIXED}.yaml`]: GUEST.replace('guest', 'contact_private') }), bot, env],
    // What nobody can read on main is not a new entry, so nobody takes it over with a contact of their own.
    [tree({ [`${FIXED}.yaml`]: GUEST.replace('guest', 'contact_private') }), tree({ [`${FIXED}.yaml`]: yamlOf(FIXED).replace('octocat', 'mallory') }), eventOf('mallory', 'NONE'), env],
    [...wide, undefined, { INTAKE_BOT_LOGIN: 'github-actions[bot]' }],
  ], (args) => run(...args)).then(async (runs) => [...runs,
    // Without the list of paths the check would pass what it did not look at.
    await node([join(ROOT, 'scripts/validate.mjs'), '--base', base, '--head', base, '--event', eventOf('octocat', 'NONE')])]);
  assert.equal(same.status, 0, same.stderr);
  assert.match(same.stdout, /0 entries checked/);
  assert.equal(bad.status, 1, bad.stderr);
  assert.match(bad.stdout, /1 entries checked, 0 removed, 1 failed/);
  assert.doesNotMatch(bad.stdout, /^\s*::/m);
  assert.equal(gone.status, 0, gone.stderr);
  assert.match(gone.stdout, /^removed /m);
  assert.equal(stolen.status, 1);
  assert.match(stolen.stdout, /only its contact or a maintainer/);
  assert.equal(member.status, 0);
  assert.equal(taken.status, 1);
  assert.match(taken.stdout, /the author is mallory/);
  assert.equal(outside.status, 1);
  assert.match(outside.stdout, /refused admin\/config\.yml is outside things\/[^]* 2 failed/);
  assert.doesNotMatch(outside.stdout, /^\s*::/m);
  assert.equal(boss.status, 0);
  assert.equal(swap.status, 1);
  assert.match(swap.stdout, /refused [^]*the bot can only add an entry with guest/);
  assert.match(botAdds.stdout, /unreachable/);
  assert.doesNotMatch(botAdds.stdout, /refused|contact|maintainer|outside|can only add/);
  assert.match(unnamed.stdout, /only the bot of this registry or a maintainer can add an entry with guest/);
  assert.equal(old.status, 1);
  assert.match(old.stdout, /additional properties "contact_private"/);
  assert.equal(seized.status, 1);
  assert.match(seized.stdout, /only a maintainer can change or remove this entry/);
  assert.deepEqual([guestLost.status, guestKept.status, guestFake.status], [1, 0, 1]);
  assert.match(guestLost.stdout, /the bot can only add an entry with guest/);
  assert.match(guestFake.stdout, /only the bot of this registry or a maintainer can add an entry with guest/);
  assert.equal(shared.status, 2);
  assert.match(shared.stderr, /github-actions\[bot\] is refused/);
  assert.equal(blind.status, 2);
});

// The writer itself is the spec's and is tested there. These are the parts this repository adds around it.
test('the store writer links only File Items with a Parquet file, and never writes into the store', () => {
  const store = join(scratch, 'store');
  const thing = `thing=${FIXED}`;
  cpSync(join(spec.folder, 'examples', thing), join(store, thing), { recursive: true });
  const files = () => readdirSync(store, { recursive: true }).sort();
  for (const path of files().filter((p) => /year=[0-9]{4}\/(month=[0-9]{2}\/)?(catalog\.json|README\.md|AGENTS\.md)$/.test(p))) rmSync(join(store, path));
  const itemsOf = () => files().filter((p) => /data_[0-9]{4}(_[0-9]{2})?\.json$/.test(p));
  // The writer reads only the names of File Items, so a copy with the name of a further file is one more.
  const [one] = itemsOf();
  cpSync(join(store, one), join(store, one.replace(/\.json$/, '_02.json')));
  const items = itemsOf();
  for (const item of items) rmSync(join(store, item.replace(/json$/, 'parquet')), { force: true });
  for (const item of items.slice(1)) writeFileSync(join(store, item.replace(/json$/, 'parquet')), 'x');
  const before = files();
  const out = join(scratch, 'store-out');
  const host = join(spec.folder, 'fixtures/host.json');
  const cli = (...args) => spawnSync(process.execPath, [join(ROOT, 'scripts/store-catalog.mjs'), ...args], { encoding: 'utf8' });
  const run = cli(store, '--host', host, '--out', out);
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /1 File Items with no Parquet file/);
  assert.match(run.stdout, /Dry run, the store was not changed/);
  assert.deepEqual(files(), before);
  const linked = readdirSync(out, { recursive: true }).filter((p) => /month=[0-9]{2}\/catalog\.json$/.test(p))
    .flatMap((p) => JSON.parse(readFileSync(join(out, p), 'utf8')).links.filter((l) => l.rel === 'item'));
  assert.equal(linked.length, items.length - 1);
  assert.equal(cli(store, '--upload').status, 2);
  assert.equal(cli('https://user:secret@host.example/b/p').status, 2);
  const plain = cli('s3://b/p', '--endpoint', 'http://store.example', '--region', 'x', '--out', out);
  assert.equal(plain.status, 2);
  assert.match(plain.stderr, /credentials go over https/);
});
