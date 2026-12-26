// The check of a store and what it means for a Thing. It needs no network. The validator is the pinned one, and its own
// test files are the good store. Each case changes one thing in a copy.
import assert from 'node:assert/strict';
import childProcess, { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { checkThing, checkThings } from '../scripts/lib/collection.mjs';
import { carry, loadHistory } from '../scripts/lib/history.mjs';
import { checkQueue } from '../scripts/lib/intake-check.mjs';
import { buildIndex, indexText, renderPage } from '../scripts/lib/network.mjs';
import { ROOT, loadSpec } from '../scripts/lib/spec.mjs';
import { NOT_READ, POLICY, STORE_LIMITS, checkStore, selfTest, summaryOf, verdictOf, writerOf } from '../scripts/lib/store.mjs';
import { BASE, webFetcher } from './store-web.mjs';

const spec = await loadSpec();
const real = await import(join(spec.validator, 'src/index.mjs'));
const THING = 'c89980f8-6bf1-4f99-b7ac-3ba7d46b85b0';
const URL_OF_THING = `${BASE}thing=${THING}/collection.json`;
const entry = { name: `${THING}.yaml`, id: THING, errors: [], entry: { collection: URL_OF_THING, contact: 'octocat' } };
const NOW = '2026-12-26T02:41:00.000Z';
const FRESH = '2026-12-23T12:00:00Z';

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'registry-store-')));
after(() => rmSync(scratch, { recursive: true, force: true }));
let folders = 0;
const folder = (files = {}) => {
  folders += 1;
  const at = join(scratch, String(folders));
  mkdirSync(at);
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(at, name, '..'), { recursive: true });
    writeFileSync(join(at, name), text);
  }
  return at;
};

// A copy of the good store under example.org. change gets the folder of the Thing.
const storeWith = (change = () => {}) => {
  const root = folder();
  cpSync(join(spec.validator, 'test/fixtures/store', `thing=${THING}`), join(root, `thing=${THING}`), { recursive: true });
  const at = join(root, `thing=${THING}`);
  for (const name of readdirSync(at, { recursive: true }).filter((n) => /\.(json|md)$/.test(n))) {
    writeFileSync(join(at, name), readFileSync(join(at, name), 'utf8').replaceAll('https://data.source.coop', 'https://data.example.org'));
  }
  change(at);
  return root;
};
const edit = (file, change) => {
  const doc = JSON.parse(readFileSync(file, 'utf8'));
  change(doc);
  writeFileSync(file, JSON.stringify(doc));
};
const updated = (at) => edit(join(at, 'collection.json'), (d) => { d.updated = FRESH; });
const [YEAR, MONTH] = ['year=2026', 'year=2026/month=12'];
const ITEM = `${MONTH}/day=23/data_0315`;
const without = (...names) => (at) => { for (const name of names) rmSync(join(at, name)); };
const guides = (place) => ['catalog.json', 'README.md', 'AGENTS.md'].map((name) => `${place}/${name}`);

// The validator with a web store in the place of the network. It runs in this process, which is fast.
const readsOf = async (web, limits = {}) => {
  const asked = [];
  const { maxFiles, graceMs, ...given } = STORE_LIMITS;
  const report = await real.validate(URL_OF_THING, { maxFiles, limits: { ...given, ...limits, waitMs: 1 }, fetcher: webFetcher({ ...web, asked }) });
  return { asked, report, ...verdictOf(summaryOf(report, real.RULES, './thumbnail.png')) };
};
const ids = (lines) => lines.map((line) => line.split(' ')[0]).filter((word) => word.startsWith('OST-')).sort();

// A stand in for the checkout of the validator, for the real process of checkStore. code is the body of validate.
const HEAD = `import * as real from ${JSON.stringify(pathToFileURL(join(spec.validator, 'src/index.mjs')).href)};
import { webFetcher } from ${JSON.stringify(new URL('./store-web.mjs', import.meta.url).href)};
export const { EntryError, RULES } = real;`;
const FIXTURE = 'test/fixtures/store/thing=6875c9dc-b5ba-4461-9154-ea2770be9879';
const standIn = (code) => {
  const at = folder({ 'package.json': '{"type":"module"}', 'src/index.mjs': `${HEAD}\nexport const validate = async (target, options) => { ${code} };\n` });
  mkdirSync(join(at, FIXTURE, '..'), { recursive: true });
  cpSync(join(spec.validator, FIXTURE), join(at, FIXTURE), { recursive: true });
  return at;
};
const onWeb = (web) => `return real.validate(target, { ...options, limits: { ...options.limits, waitMs: 1 }, fetcher: webFetcher(${JSON.stringify(web)}) });`;
const EMPTY = 'return { findings: [], counts: { data_files: 1 } };';

test('the table names rules the pinned validator has, and both pins name the same profile', async () => {
  const { INCOMPLETE, RULES } = await import(join(spec.validator, 'src/core/rules.mjs'));
  for (const rule of Object.keys(POLICY)) assert.ok(RULES.has(rule), rule);
  assert.deepEqual([...INCOMPLETE].sort(), NOT_READ);
  for (const rule of INCOMPLETE) assert.ok(Object.hasOwn(POLICY, rule), `${rule} says that a run is not complete and has no line in POLICY`);
  assert.match(RULES.get('OST-FIL-001').title, /thumbnail/);
  assert.match(RULES.get('OST-LNK-002').title, /not linked by its month Catalog/);
  assert.equal(JSON.parse(readFileSync(join(spec.validator, 'spec.json'), 'utf8')).commit, spec.commit);
  // README has the same lines.
  const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
  const effect = { warning: 'A warning', unreachable: '`unreachable`', info: 'Not shown' };
  for (const [rule, level] of Object.entries(POLICY)) assert.match(readme, new RegExp(`^\\| \`${rule}\` \\|[^|]*\\| ${effect[level]}`, 'm'), rule);
});

test('the path of a finding says who writes the document', () => {
  for (const [writer, paths] of Object.entries({
    board: ['collection.json', 'README.md', 'AGENTS.md', `${ITEM}.json`, `${ITEM}.parquet`, 'other.png', `${MONTH}/day=23/catalog.json`],
    host: ['catalog.json', 'items.parquet', ...guides(YEAR), ...guides(MONTH)], thumbnail: ['thumbnail.png'], store: ['', URL_OF_THING],
  })) for (const path of paths) assert.equal(writerOf(path, './thumbnail.png'), writer, path);
  for (const name of ['a.png', 'map-1_b.v2.jpg', 'a.jpeg', 'a.webp']) assert.equal(writerOf(name, `./${name}`), 'thumbnail', name);
  // The owner writes the href, and it can never free another document. Each one names the very path of the finding.
  for (const path of [
    'collection.json', 'README.md', 'AGENTS.md', `${ITEM}.json`, `${ITEM}.parquet`, 'data_0315.parquet', 'sub/a.png', `${MONTH}/day=23/a.png`,
    '../a.png', './a.png', '/a.png', '..png', '.a.png', '%2e%2e%2fa.png', 'sub%2Fa.png', 'a%2epng', 'a.png?x', 'a.png#x', 'a.PNG', 'a.Jpg', 'a.gif', 'a.png.json', 'a', 'a\\b.png', 'a.png\n',
  ]) for (const href of [`./${path}`, path]) assert.equal(writerOf(path, href), 'board', JSON.stringify(href));
  for (const path of ['catalog.json', 'items.parquet', ...guides(MONTH)]) assert.equal(writerOf(path, `./${path}`), 'host', path);
  for (const wrong of [undefined, null, 7, {}, ['./thumbnail.png']]) assert.equal(writerOf('thumbnail.png', wrong), 'board');
});

test('the good store is valid and complete, with and without a listing', async () => {
  const good = await readsOf({ root: storeWith() });
  assert.deepEqual([good.status, good.errors, good.warnings, good.complete], ['valid', [], [], true]);
  const closed = await readsOf({ root: storeWith(updated), listing: false });
  assert.deepEqual([closed.status, closed.errors, closed.complete], ['valid', [], true]);
});

const unlist = (at) => edit(join(at, YEAR, 'catalog.json'), (d) => { d.links = d.links.filter((l) => l.rel !== 'child'); });
const HOSTS = {
  'no thumbnail': without('thumbnail.png'),
  'a month the host has not written': (at) => { without(...guides(MONTH))(at); unlist(at); },
  'a year the host has not written': without(...guides(MONTH), ...guides(YEAR)),
  'a new Thing with nothing of the host': without('thumbnail.png', ...guides(MONTH), ...guides(YEAR)),
  'a month Catalog that lacks an Item': (at) => edit(join(at, MONTH, 'catalog.json'), (d) => { d.links.pop(); }),
  'a broken Catalog of the host': (at) => { writeFileSync(join(at, MONTH, 'catalog.json'), '{'); writeFileSync(join(at, YEAR, 'README.md'), 'x'); },
};
const LISTED = {
  'no thumbnail': ['OST-FIL-001'], 'a month the host has not written': ['OST-LNK-003'], 'a year the host has not written': ['OST-LNK-001', 'OST-LNK-003'],
  'a new Thing with nothing of the host': ['OST-FIL-001', 'OST-LNK-001', 'OST-LNK-003'], 'a month Catalog that lacks an Item': ['OST-LNK-002'], 'a broken Catalog of the host': ['OST-DOC-001', 'OST-FIL-003'],
};
for (const [what, change] of Object.entries(HOSTS)) {
  test(`${what} is a warning on every kind of store`, async () => {
    const root = storeWith(change);
    const listed = await readsOf({ root });
    assert.deepEqual([listed.status, listed.errors, ids(listed.warnings)], ['valid', [], LISTED[what]]);
    // A store that lets nobody list it says 404 for a missing object, or 403.
    for (const missing of [404, 403]) {
      const closed = await readsOf({ root, listing: false, missing });
      assert.deepEqual([closed.status, closed.errors], ['valid', []], `${missing}`);
      assert.ok(closed.warnings.length > 0);
    }
  });
}

for (const [what, change, status, rule] of [
  ['a data file whose File Item is gone', without(`${ITEM}.json`), 'invalid', 'OST-PAR-002'],
  ['a File Item whose data file is gone', without(`${ITEM}.parquet`), 'invalid', 'OST-PAR-001'],
  ['a Collection whose README is gone', without('README.md'), 'invalid', 'OST-FIL-002'],
  ['a File Item with a wrong row count', (at) => edit(join(at, `${ITEM}.json`), (d) => { d.assets.data['table:row_count'] += 1; }), 'invalid', 'OST-ITM-005'],
]) {
  test(`${what} marks the Thing`, async () => {
    const result = await readsOf({ root: storeWith(change) });
    assert.equal(result.status, status);
    assert.ok(ids(result.errors).includes(rule), result.errors.join());
    assert.equal(result.complete, true);
  });
}

test('a dead link to a File Item is a warning, and without a listing the store was not checked in full', async () => {
  // An owner deleted both files, and the month Catalog of the host still links them.
  const root = storeWith((at) => { without(`${ITEM}.json`, `${ITEM}.parquet`)(at); updated(at); });
  const listed = await readsOf({ root });
  assert.deepEqual([listed.status, listed.errors, ids(listed.warnings), listed.complete], ['valid', [], ['OST-LNK-001'], true]);
  const closed = await readsOf({ root, listing: false });
  assert.deepEqual([closed.status, closed.errors, closed.complete, closed.warnings[0]], ['valid', [], false, 'the store was not checked in full']);
  assert.ok(ids(closed.warnings).includes('OST-LNK-001'));
});

const finding = (rule, change) => ({ rule, severity: 'error', path: 'collection.json', message: 'text', ...change });
const verdict = (findings, counts = { data_files: 1 }) => verdictOf(summaryOf({ findings, counts }, real.RULES, './thumbnail.png'));

test('one read that fails never marks the Thing while a File Item and its data file were read', async () => {
  const root = storeWith(updated);
  const { asked } = await readsOf({ root });
  const { asked: closed } = await readsOf({ root, listing: false });
  const paths = [...new Set([...asked, ...closed])].map((path) => path.replace(/^thing=[^/]*\//, ''));
  assert.ok(['listing', 'collection.json', 'thumbnail.png', `${MONTH}/catalog.json`, `${ITEM}.json`, `${ITEM}.parquet`].every((path) => paths.includes(path)));
  for (const status of [403, 429, 503]) {
    await assert.rejects(readsOf({ root, busy: { '*': status } }), real.EntryError);
    for (const path of paths.filter((p) => p !== 'collection.json')) {
      for (const listing of [true, false]) {
        const result = await readsOf({ root, listing, busy: { [path]: status } });
        const board = /^(README|AGENTS)\.md$|day=/.test(path);
        assert.deepEqual([result.status, result.errors], ['valid', []], `${status} ${path} ${listing}`);
        if (board) assert.equal(result.complete, false);
        if (path === 'thumbnail.png') assert.equal(result.complete, true);
      }
    }
  }
});

test('a store is unreachable when no File Item was read together with its data file', async () => {
  const root = storeWith(updated);
  const { asked } = await readsOf({ root });
  const files = [...new Set(asked)].map((path) => path.replace(/^thing=[^/]*\//, '')).filter((path) => path.includes('/day='));
  const [items, data] = ['.json', '.parquet'].map((end) => files.filter((path) => path.endsWith(end)).sort());
  assert.deepEqual([items.length, data.length], [3, 3]);
  for (const listing of [true, false]) {
    for (const status of [403, 503]) {
      const check = (paths) => readsOf({ root, listing, busy: Object.fromEntries(paths.map((path) => [path, status])) });
      // The Collection is there each time. The last one has a File Item and a data file, but not of the same name.
      for (const refused of [[...items, ...data], data, items, [items[0], items[1], data[2]]]) {
        const { status: result, errors, complete } = await check(refused);
        assert.deepEqual([result, ids(errors), complete], ['unreachable', ['OST-CRL-001'], false], refused.join());
      }
      for (const refused of [[items[2]], [items[0], data[1]], [...data.slice(1), items[1]]]) {
        const { status: result, errors, warnings, complete } = await check(refused);
        assert.deepEqual([result, errors, complete, warnings[0]], ['valid', [], false, 'the store was not checked in full'], refused.join());
        assert.ok(ids(warnings).includes('OST-CRL-001'));
      }
    }
  }
  // An owner deleted the newest File Item in a store that answers 403 for a missing file.
  const deleted = await readsOf({ root: storeWith((at) => { without(`${ITEM}.json`, `${ITEM}.parquet`)(at); updated(at); }), listing: false, missing: 403 });
  assert.deepEqual([deleted.status, deleted.errors, deleted.complete], ['valid', [], false]);
});

test('of 24 files one that cannot be read is a warning, and all of them are not', () => {
  const day = (n, end) => `${MONTH}/day=23/data_${String(n).padStart(4, '0')}.${end}`;
  const refused = (many, end) => Array.from({ length: many }, (_, n) => finding('OST-CRL-001', { path: day(n, end) }));
  const status = (findings, items, data_files) => verdict(findings, { items, data_files }).status;
  assert.equal(status(refused(1, 'json'), 23, 24), 'valid');
  assert.equal(status(refused(1, 'parquet'), 24, 23), 'valid');
  assert.equal(status(refused(23, 'json'), 1, 24), 'valid');
  assert.equal(status(refused(24, 'json'), 0, 24), 'unreachable');
  assert.equal(status(refused(24, 'parquet'), 24, 0), 'unreachable');
  assert.equal(status([...refused(24, 'json'), ...refused(24, 'parquet')], 0, 0), 'unreachable');
  // A data file that needs no File Item is no pair, and a File Item that is too large was not read.
  assert.equal(status([finding('OST-PAR-003', { severity: 'info', path: day(9, 'parquet') }), ...refused(1, 'json')], 0, 2), 'unreachable');
  assert.equal(status([finding('OST-CRL-008', { path: day(9, 'json') }), ...refused(1, 'json')], 0, 2), 'unreachable');
  // Damage in what was read still marks the Thing.
  assert.equal(status([...refused(1, 'json'), finding('OST-ITM-005', { path: day(5, 'json') })], 23, 24), 'invalid');
});

test('a data file that was not read is not counted again for its unread File Item', () => {
  // The validator counts only the data files it read. So one File Item was read with its data file here, the other one.
  const path = (end) => `${MONTH}/day=23/data_0000.${end}`;
  for (const rule of ['OST-CRL-001', 'OST-CRL-008']) {
    const findings = [finding('OST-CRL-001', { path: path('json') }), finding(rule, { path: path('parquet') })];
    assert.equal(verdict(findings, { data_files: 1 }).status, 'valid', rule);
    assert.equal(verdict(findings, { data_files: 0 }).status, 'unreachable', rule);
  }
});

test('a data file whose File Item is not JSON or not there is no pair, so a failed read still marks the Thing', () => {
  // Two data files were read. One has a File Item that is not JSON or not there, the other one a File Item that was not read.
  const path = (n, end) => `${MONTH}/day=23/data_000${n}.${end}`;
  for (const [rule, end] of [['OST-DOC-001', 'json'], ['OST-PAR-002', 'parquet']]) {
    const findings = [finding(rule, { path: path(0, end) }), finding('OST-CRL-001', { path: path(1, 'json') })];
    const { status, errors } = verdict(findings, { data_files: 2 });
    assert.deepEqual([status, ids(errors)], ['invalid', ['OST-CRL-001', rule]], rule);
  }
});

test('the default check of a Thing runs the validator in its own process on the store of the entry', async () => {
  const check = (change, web = {}) => {
    const root = storeWith(change);
    return checkThing(entry, { ...spec, validator: standIn(onWeb({ root, ...web })) }, { fetcher: webFetcher({ root }), waitMs: 0 });
  };
  const good = await check();
  assert.deepEqual([good.status, good.errors, good.warnings, good.storeChecked, Boolean(good.facts)], ['valid', [], [], true, true]);
  const broken = await check(without(`${ITEM}.parquet`));
  assert.deepEqual([broken.status, ids(broken.errors), broken.facts, broken.storeChecked], ['invalid', ['OST-PAR-001'], undefined, true]);
  // A Collection that names a broken data file as its picture hides nothing.
  for (const path of [`${ITEM}.parquet`, `${ITEM}.json`]) {
    const hidden = await check((at) => { writeFileSync(join(at, path), 'x'); edit(join(at, 'collection.json'), (d) => { d.assets.thumbnail.href = `./${path}`; }); });
    assert.deepEqual([hidden.status, hidden.errors.length], ['invalid', 1], hidden.errors.join());
    assert.match(hidden.errors[0], /^OST-(PQT|DOC)-001 /);
  }
  // The Collection hands over the name of its picture.
  const picture = await check((at) => { without('thumbnail.png')(at); updated(at); }, { listing: false, missing: 403 });
  assert.deepEqual([picture.status, ids(picture.warnings), picture.storeChecked], ['valid', ['OST-CRL-001', 'OST-LNK-005'], true]);
  const silent = await check(undefined, { busy: { '*': 429 } });
  assert.deepEqual([silent.status, silent.warnings], ['unreachable', []]);
  assert.match(silent.errors.join(), /^the store could not be read, /);
});

test('the age of a store does not use up the check, since a long listing is given up', async () => {
  const root = storeWith(updated);
  const { asked, report, status, warnings, complete } = await readsOf({ root, listing: 300_000 });
  assert.equal(asked.filter((path) => path === 'listing').length, STORE_LIMITS.listNames / 1000 + 1);
  assert.deepEqual([status, complete, report.counts.data_files], ['valid', true, 3]);
  assert.ok(ids(warnings).includes('OST-CRL-008'));
  // Without a listing only the Catalogs of the host lead to the files. When they are old, the newest files were not seen.
  const old = await readsOf({ root: storeWith(), listing: 300_000 });
  assert.deepEqual([old.status, old.complete, old.warnings[0]], ['valid', false, 'the store was not checked in full']);
});

test('a run that a limit cuts short says that the store was not checked and marks nothing', async () => {
  for (const limits of [{ totalBytes: 1 }, { totalMs: 1 }]) {
    const { status, errors, warnings, complete } = await readsOf({ root: storeWith() }, limits);
    assert.deepEqual([status, errors, complete, warnings[0]], ['valid', [], false, 'the store was not checked in full']);
    assert.ok(ids(warnings).includes('OST-CRL-002'));
  }
});

test('a gap in the validator is a warning, and an unknown rule keeps its severity', () => {
  const gap = verdict([finding('OST-CRL-010')]);
  assert.deepEqual([gap.status, gap.errors, gap.complete], ['valid', [], false]);
  // The names of the parts of every object are no rules.
  for (const rule of ['OST-NEW-001', 'constructor', 'toString', '__proto__']) assert.equal(verdict([finding(rule)]).status, 'invalid', rule);
  assert.deepEqual(verdict([finding('OST-PQT-015', { severity: 'info' })]).warnings, []);
  assert.equal(verdict([finding('OST-SER-001', { severity: 'warning' })]).warnings.length, 1);
});

test('one rule about documents of two writers gives two lines, and what a report leaves out is counted', () => {
  const both = verdict([finding('OST-DOC-001', { path: `${YEAR}/catalog.json` }), finding('OST-DOC-001', { path: `${ITEM}.json` })]);
  assert.deepEqual([both.status, ids(both.errors), ids(both.warnings)], ['invalid', ['OST-DOC-001'], ['OST-DOC-001']]);
  const findings = Array.from({ length: 1000 }, (_, n) => finding('OST-LNK-002', { path: `${n}` }));
  const { rules: [rule, ...others] } = summaryOf({ findings, findings_left_out: { 'OST-LNK-002': 3321 }, counts: { data_files: 1 } }, real.RULES);
  assert.deepEqual([rule.count, rule.path, others], [4321, '0', []]);
});

test('a store is complete when its newest files were found and read', () => {
  const behind = (actual) => verdict([finding('OST-LNK-005', { severity: 'warning', expected: '2026-12-26T00:00:00Z', actual })]).complete;
  assert.deepEqual(['2026-12-25T00:00:00Z', '2026-12-23T23:59:59Z', 'x', undefined].map(behind), [true, false, false, false]);
  for (const rule of NOT_READ) assert.equal(verdict([finding(rule)]).complete, false, rule);
  assert.equal(verdict([]).complete, true);
  assert.equal(verdict([], { data_files: 0 }).complete, false);
  assert.equal(verdict([finding('OST-CRL-001', { path: 'thumbnail.png' })]).complete, true);
  // A Catalog the host has not written says nothing about the files, and how far the others are behind counts above.
  for (const place of [YEAR, MONTH]) assert.equal(verdict([finding('OST-LNK-001', { path: `${place}/catalog.json` })]).complete, true);
});

test('the lines about a store are few and short, in the check and in the index', async () => {
  const many = (severity) => Array.from({ length: 99 }, (_, n) => finding(`OST-X-${severity}-${n}`, { severity, message: `<script>${'x'.repeat(9999)}` }));
  const root = storeWith();
  const check = (store) => checkThing(entry, spec, { fetcher: webFetcher({ root }), waitMs: 0, store });
  const result = await check(async () => verdict([...many('error'), ...many('warning')]));
  const { things: [thing] } = buildIndex([result], spec, NOW, await loadHistory(undefined));
  for (const [lines, most, length] of [[result.errors, 20, 400], [result.warnings, 20, 400], [thing.errors, 5, 300], [thing.warnings, 5, 300]]) {
    assert.equal(lines.length, most);
    assert.ok(lines.every((line) => line.length <= length));
  }
  assert.doesNotMatch(renderPage({ generated: NOW, things: [thing] }, {}), /OST-|<script/);
  // What checkThing keeps, whatever a check gives.
  const long = Array.from({ length: 99 }, () => 'x'.repeat(9999));
  const loud = await check(async () => ({ status: 'invalid', errors: long, warnings: long }));
  for (const lines of [loud.errors, loud.warnings]) assert.deepEqual([lines.length, lines[0].length], [50, 1500]);
});

test('an index that is too large loses the warnings and keeps when a store was checked', async () => {
  const result = { name: `${THING}.yaml`, id: THING, url: URL_OF_THING, status: 'valid', errors: [], warnings: Array.from({ length: 5 }, () => 'w'.repeat(300)), storeChecked: true };
  const index = buildIndex([result], spec, NOW, await loadHistory(undefined));
  assert.equal(index.things[0].warnings.length, 5);
  const { things: [thing] } = JSON.parse(indexText(index, 1200));
  assert.deepEqual([thing.warnings, thing.store_checked], [[], NOW]);
});

test('the date of the last full check of a store is carried over like the other remembered values', () => {
  const old = '2026-12-20T00:00:00.000Z';
  const now = (result, change = {}) => carry({ id: THING, url: URL_OF_THING, status: 'valid', ...result },
    { things: new Map([[THING, { id: THING, collection: URL_OF_THING, store_checked: old, ...change }]]) }, NOW).store_checked;
  assert.equal(now({ storeChecked: true }), NOW);
  for (const status of ['valid', 'invalid', 'unreachable']) assert.equal(now({ status, storeChecked: false }), old);
  assert.equal(now({ status: 'invalid', storeChecked: true }), NOW);
  assert.equal(now({}, { collection: 'https://data.example.org/other/collection.json' }), null);
  for (const wrong of ['2027-01-01T00:00:00Z', 7, null, 'soon', `${old}<script>`]) assert.equal(now({}, { store_checked: wrong }), null, `${wrong}`);
  assert.equal(carry({ id: THING, url: URL_OF_THING, status: 'valid' }, { things: new Map() }, NOW).store_checked, null);
  // It is no part of the 30 days.
  const failing = carry({ id: THING, url: URL_OF_THING, status: 'invalid' }, { things: new Map([[THING, { collection: URL_OF_THING, title: 'T', store_checked: '2026-01-01T00:00:00Z' }]]) }, NOW);
  assert.deepEqual([failing.stale, failing.invalid_since], [true, NOW]);
});

// Whatever does not end in a test ends by itself after some seconds and then passes, so a missing limit is a failure and
// never a hang.
for (const [what, code, wanted] of [
  ['throws', 'throw new Error(`evil ${"x".repeat(5000)}`);', /the validator failed, evil/],
  ['ends its process', 'process.exit(3);', /stopped with 3/],
  ['is killed by the system', 'process.kill(process.pid, "SIGKILL"); await new Promise((done) => { setTimeout(done, 5000); });', /stopped with SIGKILL/],
  ['hangs', `const end = Date.now() + 8000; while (Date.now() < end); ${EMPTY}`, /stopped with SIGKILL/],
  ['fills the memory', `const all = []; while (all.length < 100) all.push(new Array(1e6).fill(0.5)); ${EMPTY}`, /stopped with/],
  ['prints without end', `process.stdout.write("x".repeat(3e6)); ${EMPTY}`, /stopped with ERR_CHILD_PROCESS_STDIO_MAXBUFFER/],
  ['prints no report', `process.stdout.write("hello"); ${EMPTY}`, /no usable report/],
  ['gives a severity nobody knows', 'return { findings: [{ rule: "OST-ITM-001", severity: "fatal", path: "collection.json", message: "" }], counts: { data_files: 1 } };', /no usable report/],
  ['gives no severity', 'return { findings: [{ rule: "OST-ITM-001", path: "collection.json", message: "" }], counts: { data_files: 1 } };', /no usable report/],
]) {
  test(`a store check that ${what} is our fault, and the Thing stays valid with a warning`, { timeout: 30_000 }, async () => {
    const limits = what === 'hangs' ? { totalMs: 500, graceMs: 500 } : {};
    const result = await checkStore(URL_OF_THING, { ...spec, validator: standIn(code) }, { limits });
    assert.deepEqual([result.status, result.errors, result.warnings.length, result.complete], ['valid', [], 1, false]);
    assert.match(result.warnings[0], /^the store was not checked, /);
    assert.match(result.warnings[0], wanted);
    assert.ok(result.warnings[0].length <= 400);
  });
}

test('a validator that cannot be loaded and a store check that throws are our fault too', async () => {
  const none = await checkStore(URL_OF_THING, { ...spec, validator: folder() });
  assert.deepEqual([none.status, none.complete], ['valid', false]);
  const thrown = await checkThing(entry, spec, { fetcher: webFetcher({ root: storeWith() }), waitMs: 0, store: async () => { throw new Error('evil'); } });
  assert.deepEqual([thrown.status, thrown.errors, thrown.warnings], ['valid', [], ['the store was not checked, evil']]);
  // A long text of the validator about a store it cannot read is cut too.
  const unread = await checkStore(URL_OF_THING, { ...spec, validator: standIn('throw new EntryError("x".repeat(5000));') });
  assert.deepEqual([unread.status, unread.errors[0].length], ['unreachable', 400]);
});

// The processes of store checks that work starts, with what each one gets.
const STORE_CHILD = join(ROOT, 'scripts/lib/store.mjs');
const watched = async (t, work) => {
  const children = t.mock.method(childProcess, 'execFile');
  syncBuiltinESMExports();
  try {
    await work();
  } finally {
    children.mock.restore();
    syncBuiltinESMExports();
  }
  const checks = children.mock.calls.filter(({ arguments: [, args] }) => args.includes(STORE_CHILD));
  return checks.map(({ arguments: [, args, options] }) => ({ input: JSON.parse(args.at(-1)), ...options }));
};

test('the process of a store check has the limits of the README, an empty folder of its own and only PATH', async (t) => {
  const seen = join(folder(), 'seen');
  const validator = standIn(`const { readdirSync, writeFileSync } = await import('node:fs'); writeFileSync(${JSON.stringify(seen)}, JSON.stringify(readdirSync('.'))); ${EMPTY}`);
  const [{ input, cwd, timeout, killSignal, env }] = await watched(t, () => checkStore(URL_OF_THING, { ...spec, validator }, { thumbnail: './a.png' }));
  assert.deepEqual(input, { thumbnail: './a.png', options: { maxFiles: 24, limits: { totalMs: 60_000, totalBytes: 67_108_864, concurrency: 4, listNames: 20_000 } } });
  assert.deepEqual([timeout, killSignal, env], [90_000, 'SIGKILL', { PATH: process.env.PATH }]);
  // The last read starts just before the limit and can take requestMs.
  assert.ok(STORE_LIMITS.graceMs >= real.LIMITS.requestMs + 5000);
  assert.ok(cwd.startsWith(join(tmpdir(), 'opensensor-store-')));
  assert.equal(readFileSync(seen, 'utf8'), '[]');
  assert.equal(existsSync(cwd), false);
});

test('the time that is left in a run is the limit of a store check', async (t) => {
  const quick = { ...spec, validator: standIn(EMPTY) };
  const [{ input, timeout }] = await watched(t, () => checkStore(URL_OF_THING, quick, { deadline: Date.now() + 5000 }));
  assert.ok(input.options.limits.totalMs > 3000 && input.options.limits.totalMs <= 5000);
  assert.equal(timeout, input.options.limits.totalMs + 30_000);
  let late;
  assert.deepEqual(await watched(t, async () => { late = await checkStore(URL_OF_THING, quick, { deadline: Date.now() - 1 }); }), []);
  assert.deepEqual(late, { status: 'valid', errors: [], warnings: ['the store was not checked, the time for this run was used up'], complete: false });
  // checkThings hands the end of its budget over.
  let given;
  const start = Date.now();
  await checkThings([entry], spec, { fetcher: webFetcher({ root: storeWith() }), budgetMs: 100_000, store: async (url, _, { deadline }) => { given = deadline; return verdict([]); } });
  assert.ok(given >= start + 100_000 && given < start + 110_000);
});

test('the check of a row of the intake stops at the Collection', async (t) => {
  const queue = [{ thing: THING, version: 'v', collection: URL_OF_THING }];
  let results;
  const children = await watched(t, async () => { ({ results } = await checkQueue({ queue, spec, options: { fetcher: webFetcher({ root: storeWith() }), waitMs: 0 } })); });
  assert.deepEqual(results.map(({ status }) => status), ['valid']);
  assert.deepEqual(children, []);
});

test('the self test passes with the pinned validator and stops a run when it does not work', async () => {
  await selfTest(spec);
  const wrong = 'return { findings: [{ rule: "OST-ITM-001", severity: "error", path: "collection.json", message: "" }], counts: { data_files: 1 } };';
  for (const code of ['throw new Error("evil");', wrong, 'return { findings: [], counts: { data_files: 0 } };']) {
    await assert.rejects(selfTest({ ...spec, validator: standIn(code) }), /opensensor-validator does not work here, so no Thing was read/);
  }
});

// A copy of this repository with one entry and another validator, whose commands run as in a workflow. Only fetch is not
// the real one.
const repository = (code, before = '') => {
  const at = folder();
  for (const path of ['scripts', 'schema', 'spec.json', 'package.json']) cpSync(join(ROOT, path), join(at, path), { recursive: true });
  symlinkSync(join(ROOT, 'node_modules'), join(at, 'node_modules'));
  mkdirSync(join(at, '.cache/opensensor-validator'), { recursive: true });
  symlinkSync(join(ROOT, '.cache/stac-opensensor'), join(at, '.cache/stac-opensensor'));
  const validator = standIn(code);
  const git = (...args) => spawnSync('git', ['-C', validator, '-c', 'user.name=t', '-c', 'user.email=t@example.org', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).stdout.trim();
  git('init', '--quiet');
  git('add', '.');
  git('commit', '--quiet', '--no-verify', '-m', 'x');
  const commit = git('rev-parse', 'HEAD');
  cpSync(validator, join(at, '.cache/opensensor-validator', commit), { recursive: true });
  edit(join(at, 'spec.json'), (d) => { d.validator.commit = commit; });
  mkdirSync(join(at, 'things'));
  writeFileSync(join(at, 'things', `${THING}.yaml`), `collection: ${URL_OF_THING}\ncontact: octocat\n`);
  const asked = join(at, 'asked');
  writeFileSync(join(at, 'fetch.mjs'), `import { writeFileSync } from 'node:fs';
import { webFetcher } from ${JSON.stringify(new URL('./store-web.mjs', import.meta.url).href)};
const web = webFetcher({ root: ${JSON.stringify(storeWith())} });
globalThis.fetch = (...args) => { writeFileSync(${JSON.stringify(asked)}, 'x'); return web(...args); };
${before}`);
  const run = (script, env = {}) => spawnSync(process.execPath, ['--import', pathToFileURL(join(at, 'fetch.mjs')).href, join(at, 'scripts', script)], { encoding: 'utf8', env: { PATH: process.env.PATH, ...env } });
  return { run, wasRead: () => existsSync(asked) };
};

test('both commands show the warnings of a store as plain text, and the build says when it was last checked', () => {
  const { run } = repository(`if (!target.startsWith('https:')) return real.validate(target, options);
    return { findings: [{ rule: 'OST-CRL-002', severity: 'warning', path: '', message: '##[error]evil\\u001b[2J' }], counts: { data_files: 0 } };`);
  for (const script of ['validate.mjs', 'build.mjs']) {
    const { status, stdout, stderr } = run(script);
    assert.equal(status, 0, stderr);
    assert.match(stdout, /^ {2}warning, the store was not checked in full$/m);
    assert.match(stdout, /^ {2}warning, OST-CRL-002 .*## \[error\]evil\\u\{1b\}\[2J$/m);
    assert.doesNotMatch(stdout, /##\[|\u001b/);
    if (script === 'build.mjs') assert.match(stdout, /^ {2}store last checked in full, never$/m);
  }
});

test('without time the build says in its log what it did not read, and the validate command fails', () => {
  // Each look at the clock comes 11 minutes after the one before, so the time of a run is over before the first read.
  const last = { things: [{ id: THING, collection: URL_OF_THING, status: 'valid', last_checked: '2026-01-01T00:00:00.000Z', store_checked: '2026-01-01T00:00:00.000Z',
    title: 'Kept', mobility: 'moving', bbox: [1, 2, 3, 4], grid_code: null, temporal: ['2026-01-01T00:00:00Z', null], updated: null }] };
  const { run, wasRead } = repository(`if (!target.startsWith('https:')) return real.validate(target, options); ${EMPTY}`, `
let clock = Date.now();
Date.now = () => { clock += 660_000; return clock; };
const stores = globalThis.fetch;
globalThis.fetch = async (url, ...more) => (url === 'https://net.example.org/index.json' ? new Response(${JSON.stringify(JSON.stringify(last))}) : stores(url, ...more));`);
  const kept = run('build.mjs', { SITE_URL: 'https://net.example.org', GITHUB_ACTIONS: 'true' });
  assert.equal(kept.status, 0, kept.stderr);
  assert.match(kept.stdout, /^valid things\/.*, not read in this run, last read 2026-01-01T00:00:00\.000Z$/m);
  assert.match(kept.stdout, /^warning, 1 of 1 Things were not read, the time for this run was used up/m);
  assert.match(kept.stdout, /^::warning title=Not read::1 of 1 Things/m);
  assert.match(kept.stdout, /^1 Things, 1 linked in the Catalog/m);
  const fresh = run('build.mjs');
  assert.equal(fresh.status, 0, fresh.stderr);
  assert.match(fresh.stdout, /^unread things\/.*, not read in this run, last read never$/m);
  assert.match(fresh.stdout, /^1 Things, 0 linked in the Catalog/m);
  const checked = run('validate.mjs');
  assert.equal(checked.status, 1, checked.stderr);
  assert.match(checked.stdout, /^unread .*\n.*not read, the time for this run was used up$/m);
  assert.match(checked.stdout, /1 entries checked, 0 removed, 1 failed/);
  assert.equal(wasRead(), false);
});

test('both commands stop before they read a Thing when the validator does not work', () => {
  const { run, wasRead } = repository('throw new Error("broken pin");');
  for (const script of ['validate.mjs', 'build.mjs']) {
    const { status, stdout, stderr } = run(script);
    assert.notEqual(status, 0);
    assert.match(stderr, /opensensor-validator does not work here, so no Thing was read.*broken pin/);
    assert.doesNotMatch(stdout, /valid/);
    assert.equal(wasRead(), false);
  }
});

test('the pinned checkouts are installed from their lock files with no script, and the validator without its test packages', () => {
  const at = folder();
  for (const path of ['scripts', 'spec.json', 'package.json']) cpSync(join(ROOT, path), join(at, path), { recursive: true });
  const bin = folder({
    git: '#!/bin/sh\nif [ "$3" = rev-parse ]; then basename "$2"; fi\n',
    npm: `#!/bin/sh\necho "$(basename "$(dirname "$PWD")") $*" >> ${JSON.stringify(join(at, 'calls'))}\n`,
  });
  for (const name of ['git', 'npm']) chmodSync(join(bin, name), 0o755);
  const code = `const { checkout, validatorCheckout } = await import(${JSON.stringify(pathToFileURL(join(at, 'scripts/lib/spec.mjs')).href)}); checkout(); validatorCheckout();`;
  const { status, stderr } = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', env: { PATH: `${bin}:/usr/bin:/bin` } });
  assert.equal(status, 0, stderr);
  assert.deepEqual(readFileSync(join(at, 'calls'), 'utf8').trim().split('\n'), [
    'stac-opensensor ci --include=dev --ignore-scripts --no-audit --no-fund --loglevel=error',
    'opensensor-validator ci --omit=dev --ignore-scripts --no-audit --no-fund --loglevel=error',
  ]);
});
