// Runs offline after `npm run setup`. The good Collections are the examples of the pinned stac-opensensor commit, and
// each broken case changes one thing in a copy of one of them.
import assert from 'node:assert/strict';
import childProcess, { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { after, test } from 'node:test';
import { adminErrors } from '../scripts/lib/admin.mjs';
import YAML from 'yaml';
import { build } from '../scripts/build.mjs';
import { CHECK_LIMITS, checkThing, checkThings, sizeError, stacErrors } from '../scripts/lib/collection.mjs';
import { placeErrors, placeNotes } from '../scripts/lib/document.mjs';
import { changedNames, parseEntry, readEntry } from '../scripts/lib/entry.mjs';
import { factsOf, short } from '../scripts/lib/facts.mjs';
import { fetchDocument } from '../scripts/lib/fetch.mjs';
import { GRACE_DAYS, carry, loadHistory, siteOf } from '../scripts/lib/history.mjs';
import { authorOf, ownershipErrors, pathErrors } from '../scripts/lib/ownership.mjs';
import { buildIndex, indexText, renderPage } from '../scripts/lib/network.mjs';
import { ROOT, loadSpec } from '../scripts/lib/spec.mjs';
import { POLICY, STORE_LIMITS, checkStore, rulesOf, verdictOf } from '../scripts/lib/store.mjs';
import { escapeHtml, printable } from '../scripts/lib/text.mjs';
import { HOST_FILE, upload } from '../scripts/store-upload.mjs';

const FIXED = '3f2b9c1e-6a7d-4e58-9b1c-2d4f6a8e0c13';
const MOVING = '7c1e4b9a-3d52-4f86-a0b7-e9d2c5f81a46';
const spec = await loadSpec();
const example = (id) => readFileSync(join(spec.folder, 'examples', `thing=${id}`, 'collection.json'));
const urlOf = (id) => `https://store.example/net/thing=${id}/collection.json`;
const yamlOf = (id) => `collection: ${urlOf(id)}\ncontact: octocat\n`;

const PRIVATE = `collection: ${urlOf(FIXED)}\ncontact_private: true\n`;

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
const goodStore = async () => ({ status: 'valid', errors: [], warnings: [] });
const fast = (pages, extra = {}) => ({ fetcher: serve(pages), waitMs: 0, store: goodStore, ...extra });
const check = (id, body) => checkThing({ name: `${id}.yaml`, id, errors: [], ...parseEntry(yamlOf(id)) }, spec, fast({ [urlOf(id)]: body }));
const changed = (id, change) => {
  const doc = JSON.parse(example(id));
  change(doc);
  return JSON.stringify(doc);
};

test('a good entry passes, with and without notes, with a username and with an email address', () => {
  assert.deepEqual(parseEntry(PRIVATE).errors, []);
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
  ['no contact', `collection: ${urlOf(FIXED)}\n`, /needs contact or contact_private, and not both/],
  ['both contacts', `${yamlOf(FIXED)}contact_private: true\n`, /needs contact or contact_private, and not both/],
  ['contact_private false', PRIVATE.replace('true', 'false'), /contact_private must be equal to constant/],
  ['contact_private as text', PRIVATE.replace('true', '"true"'), /contact_private must be/],
  ['an email in contact_private', PRIVATE.replace('true', 'me@example.org'), /contact_private must be/],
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
  const first = readdirSync(out).filter((n) => n !== 'admin').map(read);
  await make();
  assert.deepEqual(readdirSync(out).filter((n) => n !== 'admin').map(read), first);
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

test('a history that cannot be read does not stop the build and is named in the index', async () => {
  const things = folder({ [`${FIXED}.yaml`]: yamlOf(FIXED) });
  const make = async (page) => build({ things, out: join(scratch, 'lost'), admin: join(scratch, 'none'), now: day(0), site: SITE,
    options: fast({ [`${SITE}/index.json`]: page, [urlOf(FIXED)]: 'null' }) });
  for (const page of [() => new Response('no', { status: 503 }), '<html>', '{}']) {
    const { history, things: [thing] } = await make(page);
    assert.equal(history.status, 'unavailable');
    assert.match(history.message, /could not be read/);
    assert.deepEqual([thing.stale, thing.invalid_since], [false, day(0)]);
  }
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
  assert.ok(results.every((r) => r.status === 'unreachable'));
  assert.match(results.at(-1).errors[0], /the time for this run was used up/);
});

test('the address and the links of a Collection belong together', () => {
  const doc = (...links) => ({ links });
  const errors = (d, url = urlOf(FIXED)) => placeErrors(FIXED, url, d).length;
  assert.equal(errors(JSON.parse(example(FIXED))), 0);
  assert.equal(errors(doc({ rel: 'self', href: urlOf(FIXED) }, { rel: 'root', href: '../catalog.json' })), 0);
  assert.equal(errors(doc(), 'https://store.example/net/collection.json'), 1);
  assert.equal(errors(doc(), urlOf(MOVING)), 1);
  for (const href of ['https://real.example/net/thing=x/collection.json', '../other/catalog.json', './%2e%2e/x.json', 'https://store.example.evil/net/x']) {
    for (const rel of ['self', 'child', 'item']) assert.equal(errors(doc({ rel, href })), 1, `${rel} ${href}`);
  }
});

test('an address outside the store the Collection names gets a note', () => {
  const notes = (id, url) => placeNotes(id, url, JSON.parse(example(id))).length;
  const AZURE = 'b4d9e2a7-5c31-4f08-9e6a-1a7c3f2d8e54';
  assert.equal(notes(FIXED, `https://data.source.coop/walkthru-earth/opensensor-space/thing=${FIXED}/collection.json`), 0);
  assert.equal(notes(MOVING, `https://cairo-bike-sensor.s3.eu-central-1.amazonaws.com/opensensor/thing=${MOVING}/collection.json`), 0);
  assert.equal(notes(AZURE, `https://ridgeairdata.blob.core.windows.net/opensensor/thing=${AZURE}/collection.json`), 0);
  assert.equal(notes(FIXED, `https://copy.example/walkthru-earth/opensensor-space/thing=${FIXED}/collection.json`), 1);
  assert.equal(notes(FIXED, `https://data.source.coop/mallory/opensensor-space/thing=${FIXED}/collection.json`), 1);
});

const HOSTILE = ['<script>alert(1)</script>', '"><img src=x onerror=alert(1)>', "' onmouseover='alert(1)", '&lt;script&gt;', '</td></table><script>', 'javascript:alert(1)'];
test('hostile text cannot leave its place on the page', () => {
  const thing = (change) => ({ id: FIXED, entry: `things/${FIXED}.yaml`, collection: urlOf(FIXED), status: 'valid', title: 'T', mobility: 'fixed',
    grid_code: null, temporal: ['2026-01-01T00:00:00Z', null], updated: '2026-01-01T00:00:00Z', stale: false, errors: [], ...change });
  const page = (change) => renderPage({ generated: day(0), things: [thing(change)] }, { form: true });
  const tags = (html) => html.match(/<[a-z!/][^>]*>/gi).map((t) => t.replace(/href="[^"]*"/, 'href')).join('');
  const plain = tags(page({}));
  assert.doesNotMatch(plain, /<script|style=| on[a-z]+=/i);
  for (const text of HOSTILE) {
    for (const key of ['title', 'mobility', 'grid_code', 'status', 'updated']) {
      const html = page({ [key]: text });
      assert.equal(tags(html).replace(/class="[^"]*"/g, ''), plain.replace(/class="[^"]*"/g, ''), `${key} ${text}`);
    }
    // An address that is not https is shown as text.
    assert.doesNotMatch(page({ collection: text }), /<td><a /);
  }
  assert.match(page({ title: '&lt;b&gt;' }), /&amp;lt;b&amp;gt;/);
  assert.doesNotMatch(page({ collection: 'http://a.example/collection.json' }), /<td><a /);
  // What the page does not show stays off it.
  assert.doesNotMatch(page({ notes: 'NOTES-TEXT', contact: 'me@example.org', errors: ['ERROR-TEXT'] }), /NOTES-TEXT|example\.org|ERROR-TEXT/);
});

test('the policy of the page allows its one style, no script and no other host', () => {
  const html = renderPage({ generated: day(0), things: [] }, { form: true });
  const policy = /Content-Security-Policy" content="([^"]*)"/.exec(html)[1];
  const style = /<style>([^]*?)<\/style>/.exec(html)[1];
  const hash = createHash('sha256').update(style).digest('base64');
  assert.equal(policy, `default-src 'none'; style-src 'sha256-${hash}'; base-uri 'none'; form-action 'none'`);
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
  for (const body of bodies) {
    const { things: [bad, good] } = await build({ things, out: join(scratch, 'hostile'), admin: join(scratch, 'none'), now: day(0),
      options: fast({ [urlOf(FIXED)]: body, [urlOf(MOVING)]: example(MOVING) }) });
    assert.deepEqual([bad.status, good.status], ['invalid', 'valid'], body.slice(0, 80));
    assert.ok(bad.errors.length > 0);
  }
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
  const slow = standIn({ thread: `const end = Date.now() + 6000; while (Date.now() < end) writeFileSync(${JSON.stringify(beat)}, String(Date.now()));` });
  const { status, errors } = await checkThing(entryOf(FIXED), slow, fast(both, { checkLimits: { ms: 2000 } }));
  assert.deepEqual([status, errors], ['invalid', ['the checks of the document took longer than 2 seconds']]);
  const last = readFileSync(beat, 'utf8');
  await new Promise((done) => { setTimeout(done, 300); });
  assert.equal(readFileSync(beat, 'utf8'), last);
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

test('each day reads the Things in another order and gives them back in the same one', async () => {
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

test('the page links to the form only when its sign in works', () => {
  const page = (form) => renderPage({ generated: day(0), things: [] }, { form });
  assert.match(page(true), /<a href="admin\/">add a Thing/);
  assert.doesNotMatch(page(false), /admin\//);
  assert.match(page(false), /CONTRIBUTING\.md">add a Thing/);
});

test('only a maintainer can change a path outside things/', () => {
  const paths = ['things/a.yaml', 'things', '.github/workflows/validate.yml', 'thingsx/a', '.npmrc'];
  assert.equal(pathErrors({ login: 'octocat' }, paths).length, 4);
  assert.equal(pathErrors({ login: 'intake[bot]', intake: true }, paths).length, 4);
  assert.deepEqual(pathErrors({ login: 'boss', maintainer: true }, paths), []);
});

test('the jobs that can sign in run no package and no check, and the settings that protect main are there', () => {
  const read = (path) => readFileSync(join(ROOT, path), 'utf8');
  const { jobs } = YAML.parse(read('.github/workflows/daily.yml'));
  assert.equal(jobs.build.permissions['id-token'], undefined);
  assert.equal(jobs.build.environment, undefined);
  for (const name of ['store', 'deploy']) assert.doesNotMatch(JSON.stringify(jobs[name]), /npm |npx |build\.mjs|validate\.mjs|store-catalog\.mjs|scripts\/lib|validator/);
  // The setup fetches and installs the pinned validator, so only a job that cannot sign in runs it.
  assert.match(JSON.stringify(jobs.build), /npm run setup/);
  assert.deepEqual(Object.keys(jobs).filter((name) => jobs[name].environment === 'catalog'), ['store']);
  // Each job that can sign in. It installs nothing, checks out only this repository and runs only the named scripts.
  const scripts = {
    store: ['scripts/store-upload.mjs'], deploy: [], 'intake-read': ['scripts/intake.mjs read'], 'intake-publish': ['scripts/intake.mjs publish'],
  };
  assert.deepEqual(Object.keys(jobs).filter((name) => jobs[name].permissions['id-token'] || jobs[name].environment), Object.keys(scripts));
  for (const [name, wanted] of Object.entries(scripts)) {
    const { steps } = jobs[name];
    const runs = steps.flatMap(({ run }) => run ?? []).join('\n');
    assert.deepEqual([...runs.matchAll(/\bnode (scripts\/intake\.mjs \S+|\S+)/g)].map((m) => m[1]), wanted, name);
    assert.doesNotMatch(runs, /\b(npm|npx|pnpm|yarn|corepack|pip|pipx|uv|pixi|apt|apt-get|brew|curl|wget|gh|git|docker)\b/, name);
    for (const { uses = '', with: input } of steps) {
      assert.doesNotMatch(uses, /^(actions\/(setup-|cache)|\.|docker:)/, name);
      if (uses.startsWith('actions/checkout@')) assert.deepEqual(input, { 'persist-credentials': false }, name);
    }
  }
  // What the two intake jobs load. The parts that read a Collection are not there, and check loads its own later.
  const loads = (path) => [...read(path).matchAll(/^import [^;]*?'([^']+)';/gms)].map((m) => m[1]).filter((from) => !from.startsWith('node:'));
  assert.deepEqual(loads('scripts/intake.mjs'), ['./lib/intake.mjs', './lib/spec.mjs', './lib/text.mjs']);
  assert.deepEqual(loads('scripts/lib/intake.mjs'), ['./entry-reader.mjs', './text.mjs']);
  assert.deepEqual(loads('scripts/lib/entry-reader.mjs'), ['./spec.mjs']);
  assert.deepEqual([loads('scripts/lib/spec.mjs'), loads('scripts/lib/text.mjs')], [[], []]);
  for (const name of ['intake', 'entry-reader']) assert.doesNotMatch(read(`scripts/lib/${name}.mjs`), /import\(/);
  assert.equal(read('scripts/intake.mjs').split('import(').length, 3);
  assert.match(read('scripts/intake.mjs'), /if \(command === 'check'\) \{\n[^\n]*import\('\.\/lib\/intake-check\.mjs'\), import\('\.\/lib\/spec\.mjs'\)/);
  assert.ok(YAML.parse(read('.github/workflows/validate.yml')).on.pull_request.types.includes('edited'));
  // The last rule that matches a path wins, and one without an owner frees it.
  assert.deepEqual(read('.github/CODEOWNERS').split('\n').filter((l) => l && !l.startsWith('#')).map((l) => l.split(/\s+/).filter(Boolean)),
    [['*', '@walkthru-earth/maintainers'], ['/things/']]);
});

const finding = (rule, change) => ({ rule, severity: 'error', title: 'Title', count: 1, path: 'a/b.json', message: 'text', ...change });
const storeOf = (id) => `https://data.example.org/net/thing=${id}/collection.json`;
const withStore = (id, store) => checkThing({ name: `${id}.yaml`, id, errors: [], entry: { collection: storeOf(id), contact: 'octocat' } }, spec,
  fast({ [storeOf(id)]: example(id) }, { store }));

test('the table of rules fits the pinned validator, and both pins name the same profile', async () => {
  const { INCOMPLETE, RULES } = await import(join(spec.validator, 'src/core/rules.mjs'));
  assert.deepEqual(POLICY, {
    'OST-FIL-001': 'warning', 'OST-LNK-002': 'warning', 'OST-CRL-001': 'unreachable', 'OST-CRL-002': 'warning', 'OST-CRL-008': 'warning',
    'OST-CRL-009': 'warning', 'OST-CRL-010': 'unreachable', 'OST-CRL-011': 'unreachable', 'OST-PQT-015': 'info',
  });
  for (const rule of Object.keys(POLICY)) assert.ok(RULES.has(rule), rule);
  for (const rule of INCOMPLETE) assert.ok(Object.hasOwn(POLICY, rule), `${rule} says that a run is not complete and has no line in POLICY`);
  assert.match(RULES.get('OST-FIL-001').title, /thumbnail/);
  assert.match(RULES.get('OST-LNK-002').title, /not linked by its month Catalog/);
  assert.equal(JSON.parse(readFileSync(join(spec.validator, 'spec.json'), 'utf8')).commit, spec.commit);
});

for (const [what, findings, status, errors, warnings] of [
  ['a missing thumbnail', [finding('OST-FIL-001')], 'valid', [], ['OST-FIL-001']],
  ['File Items that no Catalog links', [finding('OST-LNK-002', { count: 5000 })], 'valid', [], ['OST-LNK-002']],
  ['both of them', [finding('OST-FIL-001'), finding('OST-LNK-002')], 'valid', [], ['OST-FIL-001', 'OST-LNK-002']],
  ['another broken rule', [finding('OST-ITM-005')], 'invalid', ['OST-ITM-005'], []],
  ['another broken rule beside them', [finding('OST-LNK-002'), finding('OST-PQT-001')], 'invalid', ['OST-PQT-001'], ['OST-LNK-002']],
  ['a file that could not be read', [finding('OST-CRL-001')], 'unreachable', ['OST-CRL-001'], []],
  ['a limit that was met', [finding('OST-CRL-002', { severity: 'warning' }), finding('OST-CRL-008', { severity: 'warning' })], 'valid', [], ['OST-CRL-002', 'OST-CRL-008']],
  ['no data file', [finding('OST-CRL-009')], 'valid', [], ['OST-CRL-009']],
  ['a limit that was met and a failed read', [finding('OST-CRL-002', { severity: 'warning' }), finding('OST-CRL-001')], 'unreachable', ['OST-CRL-001'], ['OST-CRL-002']],
  ['a value that stops a check', [finding('OST-CRL-010')], 'unreachable', ['OST-CRL-010'], []],
  ['a broken rule and a failed read', [finding('OST-CRL-001'), finding('OST-ITM-001')], 'invalid', ['OST-ITM-001', 'OST-CRL-001'], []],
  ['a warning and an info', [finding('OST-SER-001', { severity: 'warning' }), finding('OST-CRL-003', { severity: 'info' })], 'valid', [], ['OST-SER-001']],
]) {
  test(`a store with ${what} is ${status}`, async () => {
    const result = await withStore(FIXED, async () => verdictOf(findings));
    const ids = (lines) => lines.map((line) => line.split(' ')[0]);
    assert.deepEqual([result.status, ids(result.errors), ids(result.warnings)], [status, errors, warnings]);
    assert.equal(Boolean(result.facts), status === 'valid');
  });
}

test('the lines about a store are few and short, in the check and in the index', async () => {
  const many = (severity) => Array.from({ length: 99 }, (_, n) => finding(`OST-X-${n}`, { severity, message: `<script>${'x'.repeat(9999)}` }));
  const result = await withStore(FIXED, async () => verdictOf([...many('error'), ...many('warning')]));
  const { things: [thing] } = buildIndex([result], spec, day(0), await loadHistory(undefined));
  for (const [lines, most, length] of [[result.errors, 20, 400], [result.warnings, 20, 400], [thing.errors, 5, 300], [thing.warnings, 5, 300]]) {
    assert.equal(lines.length, most);
    assert.ok(lines.every((line) => line.length <= length));
  }
  assert.doesNotMatch(renderPage({ generated: day(0), things: [thing] }, {}), /OST-|<script/);
});

// The real validator, on the files in its own tests and on the examples of the spec. A folder needs no network.
test('the pinned validator runs in a process of its own and gives a verdict', async () => {
  const store = join(scratch, 'validator-store');
  cpSync(join(spec.validator, 'test/fixtures/store'), store, { recursive: true });
  const [thing] = readdirSync(store).filter((name) => name.startsWith('thing='));
  assert.deepEqual(await checkStore(join(store, thing), spec), { status: 'valid', errors: [], warnings: [] });
  rmSync(join(store, thing, 'thumbnail.png'));
  const bare = await checkStore(join(store, thing), spec);
  assert.deepEqual([bare.status, bare.errors, bare.warnings.length], ['valid', [], 1]);
  assert.match(bare.warnings[0], /^OST-FIL-001 .*thumbnail\.png/);
  const noData = await checkStore(join(spec.folder, 'examples', `thing=${FIXED}`), spec);
  assert.equal(noData.status, 'invalid');
  assert.match(noData.errors[0], /^OST-PAR-001 /);
  assert.equal((await checkStore(folder(), spec)).status, 'unreachable');
  // Our own time is used up, and the Collection was good.
  const late = await checkStore(store, spec, { deadline: Date.now() - 1 });
  assert.deepEqual([late.status, late.errors, late.warnings.length], ['valid', [], 1]);
  // Our own limit cuts the read short.
  const cut = await checkStore(join(store, thing), spec, { limits: { totalBytes: 1 } });
  assert.deepEqual([cut.status, cut.errors], ['valid', []]);
  assert.match(cut.warnings.join('\n'), /^OST-CRL-002 /m);
});

test('a store that answers 403, 429 or 503 to any one read, or to all, is never invalid', { timeout: 60_000 }, async () => {
  const { EntryError, RULES, validate } = await import(join(spec.validator, 'src/index.mjs'));
  const root = join(spec.validator, 'test/fixtures/store');
  const thing = readdirSync(root).filter((name) => name.startsWith('thing=')).sort().at(-1);
  // The Collection names this address too, so the validator also asks for a listing.
  const bucket = 'https://data.example.org/walkthru-earth';
  const base = `${bucket}/opensensor-space/dev/`;
  const bytesOf = (path) => (path.endsWith('.parquet') ? readFileSync(join(root, path))
    : Buffer.from(readFileSync(join(root, path), 'utf8').replaceAll('https://data.source.coop', 'https://data.example.org')));
  const names = readdirSync(join(root, thing), { recursive: true }).map((name) => `${thing}/${name}`).filter((path) => lstatSync(join(root, path)).isFile());
  const listing = `<ListBucketResult><IsTruncated>false</IsTruncated>${names.map((path) => `<Contents><Key>opensensor-space/dev/${path}</Key><Size>${bytesOf(path).length}</Size></Contents>`).join('')}</ListBucketResult>`;
  // busy says for each path whether the store has too much to do.
  const run = async (status, busy) => {
    const asked = [];
    const fetcher = async (url, { headers }) => {
      const path = url.startsWith(`${bucket}?`) ? 'listing' : url.slice(base.length);
      if (!asked.includes(path)) asked.push(path);
      if (busy(path)) return new Response('busy', { status });
      if (path === 'listing') return new Response(listing);
      if (!existsSync(join(root, path))) return new Response('', { status: 404 });
      const bytes = bytesOf(path);
      const last = Number(/^bytes=-(\d+)$/.exec(headers.range ?? '')?.[1]);
      if (!last) return new Response(bytes);
      const from = Math.max(0, bytes.length - last);
      return new Response(bytes.subarray(from), { status: 206, headers: { 'content-range': `bytes ${from}-${bytes.length - 1}/${bytes.length}` } });
    };
    try {
      return { asked, ...verdictOf(rulesOf(await validate(`${base}${thing}/collection.json`, { fetcher, limits: { waitMs: 1 } }), RULES)) };
    } catch (e) {
      // checkStore calls this unreachable, as for a folder with nothing in it.
      assert.ok(e instanceof EntryError);
      return { asked, status: 'unreachable', errors: [e.message] };
    }
  };
  const good = await run(200, () => false);
  assert.deepEqual([good.status, good.errors], ['valid', []]);
  // The files are a part of a real store. Only a run that used the listing can say so.
  assert.deepEqual(good.warnings.map((line) => line.split(' ')[0]), ['OST-COL-006']);
  assert.ok(good.asked.length > 10 && good.asked.includes('listing'));
  for (const status of [403, 429, 503]) {
    assert.equal((await run(status, () => true)).status, 'unreachable');
    for (const path of good.asked) {
      // A store may refuse a listing with 403. Then the links lead to the files.
      const wanted = path === 'listing' && status === 403 ? 'valid' : 'unreachable';
      assert.equal((await run(status, (p) => p === path)).status, wanted, `${status} ${path}`);
    }
  }
});

test('a rule with more findings than a report holds has its whole count', () => {
  const findings = Array.from({ length: 1000 }, (_, n) => finding('OST-LNK-002', { path: `${n}` }));
  const [rule, ...others] = rulesOf({ findings, summary: { by_rule: { 'OST-LNK-002': 4321 } } }, new Map([['OST-LNK-002', { title: 'T' }]]));
  assert.deepEqual([rule.count, rule.path, others], [4321, '0', []]);
});

// A stand in for the pinned validator, run by the real process of checkStore. Whatever does not end in a test ends by
// itself after some seconds and then passes, so a missing limit is a failure and never a hang.
const fakeValidator = (code) => {
  const at = folder();
  mkdirSync(join(at, 'src'));
  writeFileSync(join(at, 'package.json'), '{"type":"module"}');
  writeFileSync(join(at, 'src/index.mjs'), `export class EntryError extends Error {}
export const RULES = new Map();
export const validate = async () => { ${code}; return { findings: [], summary: { by_rule: {} } }; };`);
  return { ...spec, validator: at };
};
for (const [what, code, status, wanted] of [
  ['throws', 'throw new Error("evil")', 'invalid', /failed on this Thing, evil/],
  ['ends its process', 'process.exit(3)', 'invalid', /stopped with 3/],
  ['cannot read the store', 'throw new EntryError("no answer")', 'unreachable', /could not start, no answer/],
  ['hangs', 'const end = Date.now() + 8000; while (Date.now() < end)', 'unreachable', /took too long/],
  ['fills the memory', 'const all = []; while (all.length < 100) all.push(new Array(1e6).fill(0.5))', 'invalid', /stopped with/],
  ['prints without end', 'process.stdout.write("x".repeat(3e6))', 'invalid', /stopped with ERR_CHILD_PROCESS_STDIO_MAXBUFFER/],
  ['prints no report', 'process.stdout.write("hello")', 'invalid', /gave no report/],
]) {
  test(`a check of a store that ${what} marks only its Thing`, { timeout: 30_000 }, async () => {
    const broken = fakeValidator(code);
    const entries = [FIXED, MOVING].map((id) => ({ name: `${id}.yaml`, id, errors: [], entry: { collection: storeOf(id), contact: 'octocat' } }));
    const limits = what === 'hangs' ? { totalMs: 1000, graceMs: 1000 } : {};
    const store = (url) => checkStore(url, url === storeOf(FIXED) ? broken : fakeValidator(''), { limits });
    const [bad, good] = await checkThings(entries, spec, fast(Object.fromEntries([FIXED, MOVING].map((id) => [storeOf(id), example(id)])), { store }));
    assert.deepEqual([bad.status, bad.facts, good.status, good.errors], [status, undefined, 'valid', []]);
    assert.match(bad.errors.join(), wanted);
  });
}

test('a store check that throws in this process marks only its Thing', async () => {
  const store = async (url) => { if (url === storeOf(FIXED)) throw new Error('evil'); return goodStore(); };
  assert.equal((await withStore(MOVING, store)).status, 'valid');
  const bad = await withStore(FIXED, store);
  assert.deepEqual([bad.status, bad.errors], ['invalid', ['the document cannot be read as a Thing, evil']]);
});

test('the process of a store check gets no variable but PATH, and a slow store can end by itself before it is killed', async (t) => {
  const { LIMITS } = await import(join(spec.validator, 'src/index.mjs'));
  const { totalMs, graceMs } = STORE_LIMITS;
  // The last read starts just before totalMs and can take requestMs.
  assert.ok(graceMs >= LIMITS.requestMs + 5000);
  const children = t.mock.method(childProcess, 'execFile');
  syncBuiltinESMExports();
  try {
    assert.equal((await checkStore(storeOf(FIXED), fakeValidator(''))).status, 'valid');
  } finally {
    children.mock.restore();
    syncBuiltinESMExports();
  }
  const [, args, { timeout, killSignal, env }] = children.mock.calls[0].arguments;
  assert.deepEqual([timeout, killSignal, env], [totalMs + graceMs, 'SIGKILL', { PATH: process.env.PATH }]);
  assert.equal(JSON.parse(args.at(-1)).maxFiles, 24);
});

test('each workflow has no permission at the top, pins its actions and keeps no credential after a checkout', () => {
  for (const name of readdirSync(join(ROOT, '.github/workflows'))) {
    const text = readFileSync(join(ROOT, '.github/workflows', name), 'utf8');
    const { permissions, jobs, on: events } = YAML.parse(text);
    assert.deepEqual(permissions, {}, name);
    assert.ok(!Object.hasOwn(events, 'pull_request_target'), name);
    assert.equal(Object.hasOwn(events, 'schedule'), name === 'daily.yml', name);
    for (const line of text.split('\n').filter((l) => /^\s*(- )?uses:/.test(l))) assert.match(line, /@[0-9a-f]{40} # v\d+\.\d+\.\d+$/, name);
    for (const { steps } of Object.values(jobs)) {
      for (const { uses, with: input } of steps) if (uses?.startsWith('actions/checkout@')) assert.equal(input['persist-credentials'], false, name);
    }
  }
});

test('no backup and no key is in the repository, and git ignores one that is put here', () => {
  const git = (...args) => spawnSync('git', args, { cwd: ROOT, encoding: 'utf8' });
  const { status, stdout } = git('ls-files', '-z');
  assert.equal(status, 0);
  const names = ['intake/intake-backup.sql', 'intake/x.sql', 'backup.sqlite', 'key.pem', 'intake/key.pem', 'app.private-key.pem', 'intake/x.key', 'intake/x.p8', 'intake/.dev.vars', 'intake/.dev.vars.production', '.env', 'intake/.env.local'];
  const secret = /(\.(sql|sqlite3?|db|dump|pem|key|p8|p12|pfx)|(^|\/)\.(env|dev\.vars)(\.[^/]*)?)$/;
  for (const name of names) {
    assert.match(name, secret);
    assert.equal(git('check-ignore', '--no-index', '-q', name).status, 0, name);
  }
  assert.deepEqual(stdout.split('\0').filter((path) => secret.test(path)), ['intake/schema.sql']);
  assert.equal(git('check-ignore', '--no-index', '-q', 'intake/schema.sql').status, 1);
  // The commands in the docs write a backup and read a key outside of any repository.
  const docs = readFileSync(join(ROOT, 'docs/intake.md'), 'utf8');
  const paths = [...docs.matchAll(/--output (\S+)|< (\S*\.pem\S*)|\brm (\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]);
  assert.ok(paths.length >= 3);
  for (const path of paths) assert.match(path, /^"\$HOME\//);
});

test('the store plan is kept out of the checkout and uploaded from where it was put', () => {
  const { jobs } = YAML.parse(readFileSync(join(ROOT, '.github/workflows/daily.yml'), 'utf8'));
  const downloads = Object.values(jobs).flatMap(({ steps }) => steps).filter((s) => s.uses?.startsWith('actions/download-artifact@'));
  assert.deepEqual(downloads.map((s) => s.with), ['store-plan', 'intake-queue', 'intake-result']
    .map((name) => ({ name, path: `\${{ runner.temp }}/${name}` })), 'nothing is downloaded into the checkout');
  const { steps } = jobs.store;
  assert.ok(steps.includes(downloads[0]));
  const uploads = steps.filter((s) => s.run?.includes('store-upload.mjs')).map((s) => s.run.trim());
  assert.deepEqual(uploads, ['node scripts/store-upload.mjs "${RUNNER_TEMP}/store-plan" "${STORE_URL}"']);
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
  for (const path of ['scripts', 'spec.json', 'package.json']) cpSync(join(ROOT, path), join(bare, path), { recursive: true });
  const { status, stderr } = spawnSync(process.execPath, [join(bare, 'scripts/store-upload.mjs')], { encoding: 'utf8' });
  assert.equal(status, 2);
  assert.match(stderr, /usage/);
});

const [someone, boss, bot] = [{ login: 'octocat' }, { login: 'boss', maintainer: true }, { login: 'intake[bot]', intake: true }];
const by = (contact) => ({ contact });
const hidden = { contact_private: true };
for (const [what, author, change, allowed] of [
  ['add an entry with the own username', someone, { after: by('OctoCat') }, true],
  ['add an entry with an email address', someone, { after: by('me@example.org') }, true],
  ['add an entry for another user', someone, { after: by('hubot') }, false],
  ['add a private entry', someone, { after: hidden }, false],
  ['change the own entry', someone, { before: by('Octocat'), after: by('octocat') }, true],
  ['hand the own entry over', someone, { before: by('octocat'), after: by('hubot') }, true],
  ['make the own entry private', someone, { before: by('octocat'), after: hidden }, false],
  ['take the entry of another user', someone, { before: by('hubot'), after: by('octocat') }, false],
  ['make the entry of another user private', someone, { before: by('hubot'), after: hidden }, false],
  ['change an entry with an email address', someone, { before: by('me@example.org'), after: by('octocat') }, false],
  ['take a private entry', someone, { before: hidden, after: by('octocat') }, false],
  ['remove a private entry', someone, { before: hidden, removed: true }, false],
  ['change an entry nobody can read', someone, { before: null, after: by('octocat') }, false],
  ['break an entry of another user', someone, { before: by('hubot') }, false],
  ['remove the own entry', someone, { before: by('octocat'), removed: true }, true],
  ['remove the entry of another user', someone, { before: by('hubot'), removed: true }, false],
  ['change a private entry as a maintainer', boss, { before: hidden, after: by('hubot') }, true],
  ['add a private entry as a maintainer', boss, { after: hidden }, true],
  ['add a private entry as the intake', bot, { after: hidden }, true],
  ['remove a private entry as the intake', bot, { before: hidden, removed: true }, true],
  ['change a private entry as the intake', bot, { before: hidden, after: hidden }, false],
  ['break a private entry as the intake', bot, { before: hidden }, false],
  ['remove an entry of a user as the intake', bot, { before: by('hubot'), removed: true }, false],
  ['remove an entry with an email address as the intake', bot, { before: by('me@example.org'), removed: true }, false],
  ['remove an entry nobody can read as the intake', bot, { before: null, removed: true }, false],
  ['add an entry for a user as the intake', bot, { after: by('hubot') }, false],
]) {
  test(`an author ${allowed ? 'can' : 'cannot'} ${what}`, () => {
    assert.equal(ownershipErrors(author, change).length, allowed ? 0 : 1);
  });
}

const eventOf = (login, author_association, { type = 'User', head = 'o/r', base = 'o/r' } = {}) => join(folder({ 'event.json': JSON.stringify({
  pull_request: { user: { login, type }, author_association, head: { repo: head && { full_name: head } }, base: { repo: { full_name: base } } },
}) }), 'event.json');
test('only the named bot on a branch of this repository is the intake', () => {
  const is = (login, change, name = 'intake[bot]') => authorOf(eventOf(login, 'NONE', { type: 'Bot', ...change }), name).intake;
  assert.equal(is('intake[bot]'), true);
  assert.equal(is('other[bot]'), false);
  assert.equal(is('intake[bot]', { type: 'User' }), false);
  assert.equal(is('intake[bot]', { head: 'fork/r' }), false);
  for (const name of ['github-actions[bot]', 'GitHub-Actions[bot]', 'intake', 'a b[bot]', '[bot]']) assert.throws(() => is('intake[bot]', {}, name), /made for the intake/);
  // A fork that was deleted has no head repository.
  assert.equal(is('intake[bot]', { head: null }), false);
  assert.equal(is('intake[bot]', {}, ''), false);
  assert.equal(authorOf(eventOf('intake[bot]', 'NONE', { type: 'Bot' })).intake, false);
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

test('the form and the schema have the same patterns', { skip: !existsSync(join(ROOT, 'admin')) }, () => {
  const { fields } = YAML.parse(readFileSync(join(ROOT, 'admin/config.yml'), 'utf8')).collections[0];
  const { properties } = JSON.parse(readFileSync(join(ROOT, 'schema/entry.schema.json'), 'utf8'));
  // The form is for people with a GitHub account, so it does not offer contact_private.
  assert.deepEqual(fields.map((f) => f.name), Object.keys(properties).filter((name) => name !== 'contact_private'));
  for (const field of fields) {
    const { pattern, maxLength } = properties[field.name];
    if (pattern) assert.equal(new RegExp(field.pattern[0]).source, new RegExp(pattern).source, field.name);
    if (field.maxlength) assert.equal(field.maxlength, maxLength, field.name);
  }
});

test('text from outside cannot be a log command or HTML', () => {
  assert.equal(printable('::error::x'), ': :error::x');
  assert.equal(printable('  ::error::x'), '  : :error::x');
  assert.equal(printable('a ##[error]x'), 'a ## [error]x');
  assert.equal(printable('a\n::error::x'), 'a\\u{a}::error::x');
  assert.equal(escapeHtml('<a href="\'&">'), '&lt;a href=&quot;&#39;&amp;&quot;&gt;');
});

test('the validate command fails a pull request with a bad entry, and passes one with no entry change', () => {
  const tree = (files) => {
    const at = folder();
    mkdirSync(join(at, 'things'));
    for (const [name, text] of Object.entries(files)) writeFileSync(join(at, 'things', name), text);
    return at;
  };
  const run = (base, head, event = eventOf('octocat', 'NONE'), env = {}, paths = ['things/x']) => spawnSync(process.execPath, [join(ROOT, 'scripts/validate.mjs'), '--base', base, '--head', head, '--event', event, '--paths', join(folder({ paths: paths.map((path) => `${path}\0`).join('') }), 'paths')], { encoding: 'utf8', env: { ...process.env, INTAKE_BOT_LOGIN: '', ...env } });
  const base = tree({ [`${FIXED}.yaml`]: yamlOf(FIXED) });
  const same = run(base, tree({ [`${FIXED}.yaml`]: yamlOf(FIXED) }));
  assert.equal(same.status, 0, same.stderr);
  assert.match(same.stdout, /0 entries checked/);
  const bad = run(base, tree({ [`${FIXED}.yaml`]: yamlOf(FIXED), '$(touch x)\n::error::.yaml': 'x' }));
  assert.equal(bad.status, 1, bad.stderr);
  assert.match(bad.stdout, /1 entries checked, 0 removed, 1 failed/);
  assert.doesNotMatch(bad.stdout, /^\s*::/m);
  const gone = run(base, tree({}));
  assert.equal(gone.status, 0, gone.stderr);
  assert.match(gone.stdout, /^removed /m);
  const stolen = run(base, tree({}), eventOf('mallory', 'CONTRIBUTOR'));
  assert.equal(stolen.status, 1);
  assert.match(stolen.stdout, /only its contact or a maintainer/);
  assert.equal(run(base, tree({}), eventOf('mallory', 'MEMBER')).status, 0);
  const taken = run(base, tree({ [`${FIXED}.yaml`]: yamlOf(FIXED).replace('octocat', 'mallory') }), eventOf('mallory', 'NONE'));
  assert.equal(taken.status, 1);
  assert.match(taken.stdout, /the author is mallory/);
  const hiddenBase = tree({ [`${FIXED}.yaml`]: PRIVATE });
  const intake = eventOf('intake[bot]', 'NONE', { type: 'Bot' });
  assert.equal(run(hiddenBase, tree({}), intake, { INTAKE_BOT_LOGIN: 'intake[bot]' }).status, 0);
  assert.equal(run(hiddenBase, tree({}), intake).status, 1);
  const wide = [base, tree({ [`${FIXED}.yaml`]: yamlOf(FIXED) })];
  const outside = run(...wide, undefined, {}, ['things/x', 'admin/config.yml', '\n::error::x']);
  assert.equal(outside.status, 1);
  assert.match(outside.stdout, /refused admin\/config\.yml is outside things\/[^]* 2 failed/);
  assert.doesNotMatch(outside.stdout, /^\s*::/m);
  assert.equal(run(...wide, eventOf('boss', 'MEMBER'), {}, ['admin/config.yml']).status, 0);
  const env = { INTAKE_BOT_LOGIN: 'intake[bot]' };
  const other = PRIVATE.replace(FIXED, MOVING);
  const swap = run(hiddenBase, tree({ [`${MOVING}.yaml`]: other }), intake, env);
  assert.equal(swap.status, 1);
  assert.match(swap.stdout, /refused the intake cannot remove and add entries in one pull request/);
  assert.doesNotMatch(run(hiddenBase, tree({ [`${FIXED}.yaml`]: PRIVATE, [`${MOVING}.yaml`]: other }), intake, env).stdout, /remove and add/);
  assert.doesNotMatch(run(hiddenBase, tree({ [`${MOVING}.yaml`]: other }), eventOf('boss', 'MEMBER')).stdout, /remove and add/);
  // The rule is for the bot only. A person may swap two entries of their own.
  assert.doesNotMatch(run(base, tree({ [`${MOVING}.yaml`]: yamlOf(FIXED).replace(FIXED, MOVING) })).stdout, /remove and add/);
  const shared = run(...wide, undefined, { INTAKE_BOT_LOGIN: 'github-actions[bot]' });
  assert.equal(shared.status, 2);
  assert.match(shared.stderr, /github-actions\[bot\] is refused/);
  // Without the list of paths the check would pass what it did not look at.
  const blind = spawnSync(process.execPath, [join(ROOT, 'scripts/validate.mjs'), '--base', base, '--head', base, '--event', eventOf('octocat', 'NONE')], { encoding: 'utf8' });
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
