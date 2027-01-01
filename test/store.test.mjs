// The check of a store and what it means for a Thing. It needs no network. The validator is the pinned one, and its own
// test files are the good store. Each case changes one thing in a copy.
import assert from 'node:assert/strict';
import childProcess, { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { checkThing, checkThings } from '../scripts/lib/collection.mjs';
import { isInside, withCell } from '../scripts/lib/facts.mjs';
import { carry, lastRead, loadHistory } from '../scripts/lib/history.mjs';
import { readLanguages } from '../scripts/lib/languages.mjs';
import { buildCatalog, buildIndex, indexText, renderPages } from '../scripts/lib/network.mjs';
import { ROOT, loadSpec } from '../scripts/lib/spec.mjs';
import { NOT_READ, POLICY, STORE_LIMITS, checkStore, isLateCatalog, notChecked, placeOf, selfTest, summaryOf, verdictOf, writerOf } from '../scripts/lib/store.mjs';
import { checkOnce, inTurns } from './quick.mjs';
import { fileOf, monthsBack, writeMonths } from './store-months.mjs';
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

// The validator with a web store in the place of the network. It runs in this process, which is fast. web can have now, the
// time of the run, for files that start after it.
const readsOf = async (web, limits = {}) => {
  const asked = [];
  const { maxFiles, maxMonths, graceMs, ...given } = STORE_LIMITS;
  const report = await real.validate(URL_OF_THING, { maxFiles, maxMonths, now: web.now, limits: { ...given, ...limits, waitMs: 1 }, fetcher: webFetcher({ ...web, asked }) });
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
const onWeb = (web) => `return real.validate(target, { ...options, now: ${JSON.stringify(web.now)}, limits: { ...options.limits, waitMs: 1 }, fetcher: webFetcher(${JSON.stringify(web)}) });`;
const EMPTY = 'return { findings: [], counts: { items: 1, data_files: 1 } };';

test('the table names rules the pinned validator has, and both pins name the same profile', async () => {
  const { INCOMPLETE, PARTIAL, RULES } = await import(join(spec.validator, 'src/core/rules.mjs'));
  for (const rule of Object.keys(POLICY)) assert.ok(RULES.has(rule), rule);
  assert.deepEqual([...INCOMPLETE].sort(), NOT_READ);
  for (const rule of INCOMPLETE) assert.ok(Object.hasOwn(POLICY, rule), `${rule} says that a run is not complete and has no line in POLICY`);
  for (const rule of PARTIAL) assert.equal(POLICY[rule], 'info', `${rule} says what a check was not asked to read`);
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
    host: ['catalog.json', 'items.parquet', ...guides(YEAR), ...guides(MONTH)], thumbnail: ['thumbnail.png'], store: ['', URL_OF_THING, 'raw/', `${YEAR}/month=13/`],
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

test('the mobility of a Collection that is not the one of the newest file is a warning, and each file is compared with itself', async () => {
  const says = (mobility) => (at) => edit(join(at, 'collection.json'), (d) => { d['opensensor:mobility'] = mobility; });
  // Only the Collection says it, such as when its board wrote the setting before the first file of a trip.
  const ahead = await readsOf({ root: storeWith(says('moving')) });
  assert.deepEqual([ahead.status, ids(ahead.errors), ids(ahead.warnings)], ['valid', [], ['OST-COL-009']]);
  assert.deepEqual([ahead.complete, ahead.settled], [true, true]);
  // A File Item that differs from its own data file is broken, whatever the Collection says.
  for (const mobility of ['fixed', 'moving']) {
    const { status, errors } = await readsOf({ root: storeWith((at) => { says(mobility)(at); edit(join(at, `${ITEM}.json`), (d) => { d.properties['opensensor:mobility'] = 'moving'; }); }) });
    assert.equal(status, 'invalid', mobility);
    assert.ok(ids(errors).includes('OST-ITM-008'), errors.join());
    assert.ok(!ids(errors).includes('OST-ITM-002') && !ids(errors).includes('OST-PQT-008'), errors.join());
  }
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

test('what the Catalogs of the shared store lack is a warning only when it is still so after the run that writes them', async () => {
  const pop = (n) => (at) => edit(join(at, MONTH, 'catalog.json'), (d) => { d.links = d.links.filter((l) => l.rel !== 'item' || !l.href.includes(`/${n}.json`)); });
  const SITE = 'https://net.example.org';
  const day = (n) => new Date(Date.parse(NOW) + n * 86_400_000).toISOString();
  const [good, one, two, month, year] = await Promise.all([undefined, pop('data_0315'), (at) => { pop('data_0315')(at); pop('data_0300')(at); }, HOSTS['a month the host has not written'], HOSTS['a year the host has not written']]
    .map((change) => readsOf({ root: storeWith(change) })));
  const LAST = `OST-LNK-002 ${ITEM}.json`;
  const root = storeWith();
  const world = (isOurs = true, site = SITE) => {
    let last;
    return async (n, store) => {
      const history = await loadHistory(site, { waitMs: 0, fetcher: async () => (last ? new Response(last) : new Response('', { status: 404 })) });
      const [result] = await checkThings([entry], spec, { waitMs: 0, checkCollection: checkOnce, fetcher: webFetcher({ root }), store: async () => store, ...(store ? {} : { budgetMs: 0 }) });
      last = indexText(buildIndex([{ ...result, isOurs }], spec, day(n), history));
      const [thing] = JSON.parse(last).things;
      return [ids(thing.warnings), thing.catalogs_late];
    };
  };
  const ours = world();
  // The first run has no last index, so it says all it sees.
  assert.deepEqual(await ours(0, good), [[], []]);
  // A day of new files, and the run writes the Catalog after this. So the next day has other ones.
  assert.deepEqual(await ours(1, one), [[], [LAST]]);
  assert.deepEqual(await ours(2, good), [[], []]);
  // The Catalog stays behind, and newer files do not hide that.
  assert.deepEqual(await ours(3, one), [[], [LAST]]);
  assert.deepEqual(await ours(4, one), [['OST-LNK-002'], [LAST]]);
  assert.deepEqual(await ours(5, one), [['OST-LNK-002'], [LAST]]);
  // A run with no time for the Thing, or with no report on its store, knows nothing new and forgets nothing.
  assert.deepEqual(await ours(6), [['OST-LNK-002'], [LAST]]);
  assert.deepEqual((await ours(7, notChecked('x', true)))[1], [LAST]);
  assert.deepEqual(await ours(8, one), [['OST-LNK-002'], [LAST]]);
  assert.deepEqual(await ours(9, good), [[], []]);
  assert.deepEqual((await ours(10, two))[1], [`OST-LNK-002 ${MONTH}/day=23/data_0300.json`]);
  // A new month and a new year have no Catalog before the run that writes them.
  for (const store of [month, year]) {
    const fresh = world();
    await fresh(0, good);
    const [said, late] = await fresh(1, store);
    assert.deepEqual([said, late.length], [[], ids(store.warnings).length]);
    assert.ok(late.every(isLateCatalog), late.join());
    assert.deepEqual(await fresh(2, store), [ids(store.warnings), late]);
  }
  // The store of another owner, and a run that has no last index.
  const theirs = world(false);
  await theirs(0, good);
  assert.deepEqual(await theirs(1, one), [['OST-LNK-002'], null]);
  const alone = world(true, undefined);
  for (const n of [0, 1]) assert.deepEqual(await alone(n, one), [['OST-LNK-002'], [LAST]]);
});

test('only what a Catalog of a year or month lacks can wait for the next run', async () => {
  const at = 'year=2026/month=12';
  for (const text of [`OST-LNK-002 ${at}/day=23/data_0315_02.json`, `OST-LNK-003 ${at}/catalog.json`, 'OST-LNK-001 year=2026/catalog.json']) assert.ok(isLateCatalog(text), text);
  for (const text of [`OST-LNK-001 ${at}/day=23/data_0315.json`, `OST-LNK-003 ${at}/README.md`, 'OST-FIL-001 thumbnail.png', 'OST-LNK-001 collection.json', `OST-LNK-002 ${at}/day=23/data_0315.json x`, `OST-DOC-001 ${at}/catalog.json`, 5, null]) assert.ok(!isLateCatalog(text), String(text));
  // Two runs name the same one in whatever order the validator finds them.
  const named = ['0315', '0300', '0330'].map((slot) => ({ rule: 'OST-LNK-002', severity: 'error', path: `${at}/day=23/data_${slot}.json`, message: slot }));
  const { late, warnings } = verdictOf(summaryOf({ findings: named, counts: { items: 3, data_files: 3 }, listing: true }, real.RULES));
  assert.deepEqual(late.map(({ what }) => what), [`OST-LNK-002 ${at}/day=23/data_0300.json`]);
  assert.match(warnings[0], /3 found, first \S+data_0300\.json, 0300$/);
  assert.ok(warnings.includes(late[0].line));
  // An error of the board stands beside it and stays.
  const both = await readsOf({ root: storeWith((root) => { HOSTS['a month Catalog that lacks an Item'](root); without(`${MONTH}/day=23/data_0300.json`)(root); }) });
  assert.deepEqual([both.status, ids(both.errors), both.late.length], ['invalid', ['OST-PAR-002'], 1]);
});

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
const verdict = (findings, counts = { items: 1, data_files: 1 }) => verdictOf(summaryOf({ findings, counts }, real.RULES, './thumbnail.png'));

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

test('of all files that are checked one that cannot be read is a warning, and all of them are not', () => {
  const all = STORE_LIMITS.maxFiles;
  const day = (n, end) => `${MONTH}/day=23/data_${String(n).padStart(4, '0')}.${end}`;
  const refused = (many, end) => Array.from({ length: many }, (_, n) => finding('OST-CRL-001', { path: day(n, end) }));
  const status = (findings, items, data_files) => verdict(findings, { items, data_files }).status;
  assert.equal(status(refused(1, 'json'), all - 1, all), 'valid');
  assert.equal(status(refused(1, 'parquet'), all, all - 1), 'valid');
  assert.equal(status(refused(all - 1, 'json'), 1, all), 'valid');
  assert.equal(status(refused(all, 'json'), 0, all), 'unreachable');
  assert.equal(status(refused(all, 'parquet'), all, 0), 'unreachable');
  assert.equal(status([...refused(all, 'json'), ...refused(all, 'parquet')], 0, 0), 'unreachable');
  // A data file that needs no File Item is no pair, and a File Item that is too large was not read.
  assert.equal(status([finding('OST-PAR-003', { severity: 'info', path: day(9, 'parquet') }), ...refused(1, 'json')], 0, 2), 'unreachable');
  assert.equal(status([finding('OST-CRL-008', { path: day(9, 'json') }), ...refused(1, 'json')], 0, 2), 'unreachable');
  // Damage in what was read still marks the Thing.
  assert.equal(status([...refused(1, 'json'), finding('OST-ITM-005', { path: day(5, 'json') })], all - 1, all), 'invalid');
});

test('a data file that was not read is not counted again for its unread File Item', () => {
  // The validator counts only the data files it read. So one File Item was read with its data file here, the other one.
  const path = (end) => `${MONTH}/day=23/data_0000.${end}`;
  for (const rule of ['OST-CRL-001', 'OST-CRL-008']) {
    const findings = [finding('OST-CRL-001', { path: path('json') }), finding(rule, { path: path('parquet') })];
    assert.equal(verdict(findings, { items: 1, data_files: 1 }).status, 'valid', rule);
    assert.equal(verdict(findings, { items: 0, data_files: 0 }).status, 'unreachable', rule);
  }
});

test('a data file whose File Item is not JSON or not there is no pair, so a failed read still marks the Thing', () => {
  // Two data files were read. One has a File Item that is not JSON or not there, the other one a File Item that was not read.
  const path = (n, end) => `${MONTH}/day=23/data_000${n}.${end}`;
  for (const [rule, end] of [['OST-DOC-001', 'json'], ['OST-PAR-002', 'parquet']]) {
    const findings = [finding(rule, { path: path(0, end) }), finding('OST-CRL-001', { path: path(1, 'json') })];
    const { status, errors } = verdict(findings, { items: 0, data_files: 2 });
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

// Stores of many months. Each one is made once, and change gets the folder of its Thing.
const manyMonths = (counts, change = () => {}, late = []) => {
  const root = folder();
  const at = join(root, `thing=${THING}`);
  writeMonths(at, join(spec.validator, 'test/fixtures/store', `thing=${THING}`), spec, counts, late);
  change(at);
  return root;
};
const AGE = monthsBack(36).map(([name]) => name);
const YEARS_3 = [10, 10, 10, ...Array(33).fill(1)];
const damage = (path) => (at) => edit(join(at, `${path}.json`), (d) => { d.assets.data['table:row_count'] += 1; });
const inMonths = (asked) => new Set(asked.map((path) => /year=\d{4}\/month=\d{2}/.exec(path)?.[0]).filter(Boolean));

test('a store of 36 months is checked in full and costs no more than one of 4 months', async () => {
  // Together the newest three months have more files than one check reads.
  const counts = [70, 70, 70, ...Array(33).fill(1)];
  const [old, young] = [manyMonths(counts), manyMonths(counts.slice(0, 4))];
  for (const listing of [true, false]) {
    const [long, short] = [await readsOf({ root: old, listing }), await readsOf({ root: young, listing })];
    for (const { status, errors, warnings, complete, settled, report } of [long, short]) {
      assert.deepEqual([status, errors, warnings, complete, settled, report.counts.data_files], ['valid', [], [], true, true, STORE_LIMITS.maxFiles]);
      assert.ok(report.partial);
    }
    assert.equal(long.asked.length, short.asked.length);
    // A store that needs 1.6 seconds for each answer still ends in time. The files are read side by side, and all else is
    // counted as one after the other.
    const others = long.asked.length - 2 * STORE_LIMITS.maxFiles;
    assert.ok(others > 0 && others < 25, `${others}`);
    assert.ok((2 * STORE_LIMITS.maxFiles / STORE_LIMITS.concurrency + others) * 1600 <= STORE_LIMITS.totalMs, `${others}`);
    assert.deepEqual([...inMonths(long.asked)].sort(), AGE.slice(0, 3).sort());
  }
});

test('a very long listing of an old month costs nothing, and one of the newest month is given up', async () => {
  const listings = (asked) => asked.filter((path) => path === 'listing').length;
  const old = await readsOf({ root: manyMonths(YEARS_3), more: { folder: `${AGE[20]}/day=01`, count: 300_000 } });
  // The Thing, its newest year and three months.
  assert.deepEqual([listings(old.asked), old.status, old.warnings, old.complete, old.settled], [5, 'valid', [], true, true]);
  const web = { root: storeWith(updated), more: { folder: `${MONTH}/day=01`, count: 300_000 } };
  const { asked, report, status, warnings, complete } = await readsOf(web);
  assert.equal(listings(asked), 2 + STORE_LIMITS.listNames / 1000 + 1);
  assert.deepEqual([status, complete, report.counts.data_files], ['valid', true, 3]);
  assert.ok(ids(warnings).includes('OST-CRL-008'));
  // Without a listing only the Catalogs of the host lead to the files. When they are old, the newest files were not seen.
  const behind = await readsOf({ ...web, root: storeWith() });
  assert.deepEqual([behind.status, behind.complete, behind.warnings[0]], ['valid', false, 'the store was not checked in full']);
});

test('a broken file in the newest month marks a store of 36 months, and one in an old month does not', async () => {
  const last = fileOf(AGE[0], 9);
  for (const listing of [true, false]) {
    const broken = await readsOf({ root: manyMonths(YEARS_3, damage(last)), listing });
    assert.deepEqual([broken.status, ids(broken.errors), broken.complete], ['invalid', ['OST-ITM-001', 'OST-ITM-005'], true]);
    assert.ok(broken.errors[0].includes(`${last}.json`));
    // Neither a broken file nor a Catalog of the host is looked at there, also one that gives no answer.
    const web = { root: manyMonths(YEARS_3, damage(fileOf(AGE[20], 0))), listing, busy: { [`${AGE[20]}/catalog.json`]: 503 } };
    const old = await readsOf(web);
    assert.deepEqual([old.status, old.errors, old.warnings, old.complete, old.settled], ['valid', [], [], true, true]);
  }
});

test('months with few files are filled up from the ones before, and no more than three are read', async () => {
  const files = async (counts) => (await readsOf({ root: manyMonths(counts) })).report.counts.data_files;
  assert.deepEqual([await files([1, 1, 250, 30]), await files([1, 1, 1, 30])], [STORE_LIMITS.maxFiles, 3]);
});

test('a file with rows outside its window is found at any place of the last two days', async () => {
  const wrong = async (count, place, listing) => {
    const path = fileOf(AGE[0], count - place);
    const result = await readsOf({ root: manyMonths([count], undefined, [path]), listing });
    assert.ok(result.complete && result.settled, `${count} ${place}`);
    if (result.status === 'invalid') assert.ok(result.errors.every((line) => line.includes(path)), result.errors.join());
    return [result.status, ids(result.errors)];
  };
  // The File Item has the times of the rows, so it does not fit the name either. Place 1 is the newest file.
  const found = ['invalid', ['OST-ITM-001', 'OST-ROW-001']];
  for (const place of [1, 25, 60, 96, STORE_LIMITS.maxFiles]) assert.deepEqual(await wrong(250, place, true), found, `${place}`);
  assert.deepEqual(await wrong(250, 96, false), found);
  // The next older one is what a check still does not see.
  assert.deepEqual(await wrong(250, STORE_LIMITS.maxFiles + 1, true), ['valid', []]);
  // A Thing with fewer files is checked with all it has.
  assert.deepEqual(await wrong(30, 30, true), found);
});

test('a Thing with fewer files than a check reads is checked in full and costs only its own files', async () => {
  for (const count of [1, 30, 100]) {
    const { status, errors, warnings, complete, settled, report, asked } = await readsOf({ root: manyMonths([count]) });
    assert.deepEqual([status, errors, warnings, complete, settled, report.counts.data_files, report.partial], ['valid', [], [], true, true, count, false]);
    assert.ok(asked.length < 2 * count + 25, `${count} ${asked.length}`);
  }
});

test('a good file that came late and that no Catalog links yet does not mark the Thing', async () => {
  const late = fileOf(AGE[0], 100);
  const root = manyMonths([200], (at) => edit(join(at, AGE[0], 'catalog.json'), (d) => { d.links = d.links.filter(({ href }) => !late.endsWith(href.slice(2, -5))); }));
  const { status, errors, warnings, complete } = await readsOf({ root });
  assert.deepEqual([status, errors, ids(warnings), complete], ['valid', [], ['OST-LNK-002'], true]);
});

test('a store that is too slow for all files is no failure, and no mark ends or begins with it', async () => {
  const { status, errors, warnings, complete, settled, report } = await readsOf({ root: manyMonths([250]), delay: 20 }, { totalMs: 400 });
  assert.deepEqual([status, errors, complete, settled], ['valid', [], false, false]);
  assert.ok(ids(warnings).includes('OST-CRL-002'));
  assert.ok(report.counts.data_files < STORE_LIMITS.maxFiles);
});

test('a folder that is no part of the layout never hides that the newest files were read', async () => {
  const { status, errors, warnings, complete, settled } = await readsOf({ root: storeWith(), more: { folder: 'raw', count: 3000 } });
  assert.deepEqual([status, errors, ids(warnings), complete, settled], ['valid', [], ['OST-CRL-008'], true, true]);
});

test('a link of the host to files that their owner deleted does not mark an empty store', async () => {
  // Some stores answer 403 for a file that is gone, also one that can be listed.
  const root = storeWith((at) => rmSync(join(at, `${MONTH}/day=23`), { recursive: true }));
  for (const missing of [404, 403]) {
    const { status, errors, complete, read, settled } = await readsOf({ root, missing });
    assert.deepEqual([status, errors, complete, read, settled], ['valid', [], false, false, true], `${missing}`);
  }
  // Also more links than the validator looks at, which it names with one more rule.
  const many = await readsOf({ root: manyMonths([25], (at) => rmSync(join(at, `${AGE[0]}/day=20`), { recursive: true })), missing: 403 });
  assert.deepEqual([many.status, many.settled, many.report.summary.by_rule['OST-CRL-001'], many.report.summary.by_rule['OST-CRL-008']], ['valid', true, 40, 1]);
  // Only a full listing can tell that. Without one the file can be there.
  const lost = [finding('OST-CRL-009', { path: '' }), finding('OST-CRL-001', { path: `${ITEM}.json` })];
  const status = (listing) => verdictOf(summaryOf({ findings: lost, counts: { items: 0, data_files: 0 }, listing }, real.RULES)).status;
  assert.deepEqual([status(true), status(false)], ['valid', 'unreachable']);
  // A guide of the board that gives no answer still counts.
  assert.equal((await readsOf({ root, missing: 403, busy: { 'README.md': 503 } })).status, 'unreachable');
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

// Gives all files of a month names that the profile does not know, or puts them in a day that is no date.
const wrongNames = (at) => { for (const name of readdirSync(join(at, `${MONTH}/day=23`))) renameSync(join(at, `${MONTH}/day=23`, name), join(at, `${MONTH}/day=23`, name.replace('data_', 'file_'))); };
const wrongDay = (at) => renameSync(join(at, `${MONTH}/day=23`), join(at, `${MONTH}/day=32`));

test('a store with only wrong names is broken by its board, although no data file is found', async () => {
  for (const [change, rule] of [[wrongNames, 'OST-NAM-001'], [wrongDay, 'OST-NAM-002']]) {
    const root = storeWith(change);
    for (const missing of [404, 403]) {
      const { status, errors } = await readsOf({ root, missing });
      assert.deepEqual([status, ids(errors)], ['invalid', [rule]], `${missing}`);
    }
  }
});

test('a File Item that came after an empty listing is judged like any other', async () => {
  const hidden = [`${MONTH}/day=`];
  const good = await readsOf({ root: storeWith(), hidden });
  assert.deepEqual([good.status, good.read], ['valid', true], good.errors.join());
  assert.ok(good.report.summary.by_rule['OST-CRL-009']);
  assert.ok(ids((await readsOf({ root: storeWith(damage(ITEM)), hidden })).errors).includes('OST-ITM-005'));
});

test('one File Item that was read with its data file is enough, however many links are dead', async () => {
  const month = AGE[0];
  for (const [good, dead] of [[1, 1], [1, 21], [2, 23], [STORE_LIMITS.maxFiles, 30]]) {
    const root = manyMonths([good + dead], (at) => { for (let n = 0; n < dead; n += 1) without(`${fileOf(month, n)}.json`, `${fileOf(month, n)}.parquet`)(at); });
    for (const missing of [404, 403]) {
      const { report, status, errors } = await readsOf({ root, missing });
      assert.equal(summaryOf(report, real.RULES).pairs, good, `${good} ${dead} ${missing}`);
      assert.deepEqual([status, errors], ['valid', []]);
    }
  }
  // A File Item whose data file is gone, broken or not read is none, nor is one whose data file had no time.
  const pairs = (findings, items, data_files) => summaryOf({ findings, counts: { items, data_files } }, real.RULES).pairs;
  for (const [rule, end] of [['OST-PAR-001', 'json'], ['OST-PQT-001', 'parquet'], ['OST-CRL-001', 'parquet'], ['OST-CRL-008', 'parquet']]) {
    // The other data file was read, and its File Item was not.
    assert.equal(pairs([finding(rule, { path: `${ITEM}.${end}` }), finding('OST-CRL-001', { path: `${MONTH}/day=23/data_0300.json` })], 1, 1), 0, rule);
  }
  assert.equal(pairs([finding('OST-CRL-002', { path: '' })], 4, 0), 0);
  assert.equal(pairs([finding('OST-CRL-002', { path: '' }), finding('OST-PAR-003', { path: `${ITEM}.parquet` })], 4, 1), 0);
  // A data file that has no File Item and gives no answer takes nothing off a good pair.
  const alone = await readsOf({ root: manyMonths([2], without(`${fileOf(month, 0)}.json`)), busy: { [`${fileOf(month, 0)}.parquet`]: 403 } });
  assert.deepEqual([alone.status, alone.read], ['valid', true]);
  // Nor does a File Item that gives no answer together with its data file. That file is in no count, so only the other one is taken off.
  const [f0, f1] = [0, 1].map((n) => fileOf(month, n));
  const two = await readsOf({ root: manyMonths([3], without(`${f0}.json`)), busy: Object.fromEntries([`${f0}.parquet`, `${f1}.json`, `${f1}.parquet`].map((path) => [path, 403])) });
  assert.deepEqual([two.status, two.read], ['valid', true]);
});

test('files in months to come that hide the newest ones are after the Collection was updated, which marks the Thing', async () => {
  // Three months with one file each of a clock that was ahead, and a broken file in the present month.
  const root = manyMonths([1, 1, 1, 3], (at) => {
    damage(fileOf(AGE[3], 2))(at);
    const { properties } = JSON.parse(readFileSync(join(at, `${fileOf(AGE[3], 2)}.json`), 'utf8'));
    edit(join(at, 'collection.json'), (d) => { d.updated = properties.end_datetime; });
  });
  for (const listing of [true, false]) {
    const { status, errors } = await readsOf({ root, listing });
    assert.deepEqual([status, ids(errors)], ['invalid', ['OST-COL-003']]);
  }
});

test('one rule about documents of two writers gives two lines, and what a report leaves out is counted', () => {
  const both = verdict([finding('OST-DOC-001', { path: `${YEAR}/catalog.json` }), finding('OST-DOC-001', { path: `${ITEM}.json` })]);
  assert.deepEqual([both.status, ids(both.errors), ids(both.warnings)], ['invalid', ['OST-DOC-001'], ['OST-DOC-001']]);
  const findings = Array.from({ length: 1000 }, (_, n) => finding('OST-LNK-002', { path: `${n}` }));
  const { rules: [rule, ...others] } = summaryOf({ findings, findings_left_out: { 'OST-LNK-002': { board: 3321 } }, counts: { data_files: 1 } }, real.RULES);
  assert.deepEqual([rule.count, rule.path, others], [4321, '0', []]);
  // The report can hold more than 1000, and the number of those that are left out is taken as it is.
  const more = summaryOf({ findings: [...findings, ...findings], findings_left_out: { 'OST-LNK-002': { board: 7 } }, counts: { data_files: 1 } }, real.RULES);
  assert.deepEqual(more.rules.map((r) => r.count), [2007]);
  // Each kind counts for its own writer. A finding with no document has the kind board there.
  const kinds = { 'OST-DOC-001': { host: 5, board: 7 }, 'OST-CRL-001': { board: 9 } };
  const { rules } = summaryOf({ findings: [finding('OST-DOC-001', { path: `${ITEM}.json` }), finding('OST-DOC-001', { path: `${YEAR}/catalog.json` }), finding('OST-CRL-001', { path: '' })],
    findings_left_out: kinds, counts: { data_files: 1 } }, real.RULES);
  assert.deepEqual(rules.map((r) => [r.writer, r.count]), [['board', 8], ['host', 6], ['store', 10]]);
});

test('the pinned validator counts what it leaves out in the form that is read here', async () => {
  const root = storeWith((at) => edit(join(at, MONTH, 'catalog.json'), (d) => {
    for (let n = 0; n < 1100; n += 1) {
      const [dd, hh, mm] = [1 + Math.floor(n / 96), Math.floor((n % 96) / 4), (n % 4) * 15].map((part) => String(part).padStart(2, '0'));
      d.links.push({ rel: 'item', href: `./day=${dd}/data_${hh}${mm}.json`, type: 'application/geo+json' });
    }
  }));
  const { report, status, warnings } = await readsOf({ root });
  assert.deepEqual([report.findings_left_out, status], [{ 'OST-LNK-001': { board: 100 } }, 'valid']);
  assert.match(warnings.find((line) => line.startsWith('OST-LNK-001')), /, 1100 found,/);
});

test('a store is complete when its newest files were found and read', () => {
  const behind = (actual) => verdict([finding('OST-LNK-005', { severity: 'warning', expected: '2026-12-26T00:00:00Z', actual })]).complete;
  assert.deepEqual(['2026-12-25T00:00:00Z', '2026-12-23T23:59:59Z', 'x', undefined].map(behind), [true, false, false, false]);
  for (const rule of NOT_READ) assert.equal(verdict([finding(rule)]).complete, false, rule);
  assert.equal(verdict([]).complete, true);
  for (const rule of ['OST-CRL-003', 'OST-CRL-012']) assert.equal(verdict([finding(rule, { severity: 'info', path: '' })]).complete, true, rule);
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
  for (const html of Object.values(renderPages({ generated: NOW, things: [thing] }, readLanguages(), {}))) assert.doesNotMatch(html, /OST-|<script/);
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
  assert.deepEqual(input, { thumbnail: './a.png', options: { maxFiles: 200, maxMonths: 3, limits: { totalMs: 120_000, totalBytes: 67_108_864, concurrency: 8, listNames: 20_000 } } });
  assert.deepEqual([timeout, killSignal, env], [150_000, 'SIGKILL', { PATH: process.env.PATH }]);
  assert.ok(readFileSync(join(ROOT, 'README.md'), 'utf8').includes(`the newest ${STORE_LIMITS.maxFiles} data files`));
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
  assert.deepEqual(late, notChecked('the time for this run was used up', true));
  assert.deepEqual([late.status, late.errors, late.warnings, late.complete, late.missed], ['valid', [], ['the store was not checked, the time for this run was used up'], false, true]);
  // checkThings hands the end of its budget over.
  let given;
  const start = Date.now();
  await checkThings([entry], spec, { fetcher: webFetcher({ root: storeWith() }), budgetMs: 100_000, store: async (url, _, { deadline }) => { given = deadline; return verdict([]); } });
  assert.ok(given >= start + 100_000 && given < start + 110_000);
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
  for (const path of ['scripts', 'schema', 'brand', 'intake/public/lang', 'gateway/src', 'gateway/hosted.json', 'gateway/moving.json', 'places.json', 'spec.json', 'package.json']) cpSync(join(ROOT, path), join(at, path), { recursive: true });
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
  return { run, at, wasRead: () => existsSync(asked) };
};

test('both commands show the warnings of a store as plain text, and the build says when it was last checked', () => {
  const { run } = repository(`if (!target.startsWith('https:')) return real.validate(target, options);
    return { findings: [{ rule: 'OST-CRL-002', severity: 'warning', path: '', message: '##[error]evil\\u001b[2J' }], counts: { data_files: 0 } };`);
  for (const script of ['validate.mjs', 'build.mjs']) {
    const { status, stdout, stderr } = run(script);
    assert.equal(status, 0, stderr);
    assert.match(stdout, /^ {2}warning, the store was not checked in full$/m);
    // The index has no control character, so the build has none to show.
    assert.match(stdout, script === 'build.mjs' ? /^ {2}warning, OST-CRL-002 .*## \[error\]evil \[2J$/m : /^ {2}warning, OST-CRL-002 .*## \[error\]evil\\u\{1b\}\[2J$/m);
    assert.doesNotMatch(stdout, /##\[|\u001b/);
    if (script === 'build.mjs') assert.match(stdout, /^ {2}store last checked in full, never$/m);
  }
});

// What a run makes of a store that was not checked. The Collection is the good one of the fixture unless pages says no.
const SITE = 'https://net.example.org';
const DAY = 86_400_000;
const day = (n) => new Date(Date.UTC(2026, 0, 1) + n * DAY).toISOString();
const GOOD = { status: 'valid', errors: [], warnings: [], complete: true, read: true, settled: true, missed: false, reported: true };
const BROKEN = { ...GOOD, status: 'invalid', errors: ['OST-ITM-001 broken'] };
const SILENT = { ...GOOD, status: 'unreachable', errors: ['OST-CRL-001 no answer'], complete: false, read: false, settled: false };
// One data file was not read.
const PART = { ...GOOD, warnings: ['the store was not checked in full'], complete: false, settled: false };
const LIMIT = notChecked('the validator stopped with SIGKILL');
const MISSED = notChecked('the time for this run was used up', true);
const NO_ANSWER = { busy: { '*': 503 } };
const NO_TIME = { budgetMs: 0 };
const series = (root = storeWith()) => {
  const world = { last: undefined };
  // more is what the store check gives, or how the read of the Collection ends.
  world.run = async (n, more, at = entry) => {
    const history = await loadHistory(SITE, { waitMs: 0, fetcher: async () => (world.last ? new Response(world.last) : new Response('', { status: 404 })) });
    const web = webFetcher({ root, busy: more.busy });
    const [result] = await checkThings([at], spec, { waitMs: 0, checkCollection: checkOnce, store: async () => more, ...(more === NO_TIME ? NO_TIME : {}),
      fetcher: (url, ...rest) => web(url.replace('https://moved.example.org/', BASE), ...rest) });
    const index = buildIndex([result], spec, day(n), history);
    world.last = indexText(index);
    const { things: [thing] } = JSON.parse(world.last);
    return { ...thing, linked: buildCatalog(index, spec, SITE).links.some((l) => l.rel === 'child') };
  };
  return world;
};
const HOME = 'H3-883e62b129fffff';
const NEXT = 'H3-883e62b167fffff';
// A store whose Things moved from HOME to NEXT and back, so far as cells says, one for each data file of the fixture.
const movedStore = (cells) => storeWith((at) => {
  updated(at);
  ['data_0300', 'data_0300_02', 'data_0315'].forEach((name, i) => edit(join(at, MONTH, `day=23/${name}.json`), (d) => { d.properties['grid:code'] = cells[i]; }));
});

test('the cell of a store is that of its newest File Item, also after a movement', async () => {
  for (const [cells, now] of [[[HOME, HOME, NEXT], NEXT], [[HOME, NEXT, HOME], HOME], [[NEXT, NEXT, NEXT], NEXT]]) {
    const { cell, report } = await readsOf({ root: movedStore(cells) });
    assert.equal(cell, now);
    assert.equal(report.places.length, 1);
  }
  const { cellEnd, report } = await readsOf({ root: movedStore([HOME, HOME, NEXT]) });
  assert.equal(cellEnd, report.places[0].stays[1].end);
  // No File Item names a cell, no store was read, and a report of a validator without places.
  assert.equal((await readsOf({ root: movedStore([null, 'x', {}]) })).cell, null);
  assert.equal(LIMIT.cell, null);
  assert.equal(verdict([]).cell, null);
});

test('a Thing that moved shows the cell it is in now, and keeps it when a run has no report of its store', async () => {
  // The Collection of a Thing that moved, with one box over both cells.
  const root = storeWith((at) => edit(join(at, 'collection.json'), (d) => { d.extent.spatial.bbox[0] = [31.483661593741953, 30.053616173112793, 31.50493258006497, 30.06691390684265]; }));
  const { run } = series(root);
  assert.equal((await run(0, { ...GOOD, cell: null })).grid_code, null);
  assert.equal((await run(1, { ...GOOD, cell: HOME })).grid_code, HOME);
  assert.equal((await run(2, { ...GOOD, cell: NEXT })).grid_code, NEXT);
  // Neither a run with no report nor one that did not read the newest files says where the Thing is.
  const old = { ...PART, cell: HOME, cellEnd: '2026-12-23T03:10:00Z' };
  for (const [n, more] of [[3, LIMIT], [4, MISSED], [5, NO_TIME], [6, NO_ANSWER], [7, LIMIT], [7, PART], [7, old]]) assert.equal((await run(n, more)).grid_code, NEXT, `day ${n}`);
  // When the stay goes on to the updated of the Collection, no newer file is missing.
  const { updated: end } = JSON.parse(readFileSync(join(root, `thing=${THING}`, 'collection.json'), 'utf8'));
  assert.equal((await run(7, { ...old, cellEnd: end })).grid_code, HOME);
  await run(7, { ...GOOD, cell: NEXT });
  // Another address is another document, so what the last index said of the old one does not count.
  const moved = { ...entry, entry: { ...entry.entry, collection: URL_OF_THING.replace(BASE, 'https://moved.example.org/') } };
  assert.equal((await run(8, LIMIT, moved)).grid_code, null);
  // A check that stopped still gives a report, and that is no word on the files.
  await run(9, { ...GOOD, cell: NEXT });
  const cut = { ...GOOD, warnings: ['the store was not checked in full'], complete: false, read: false, settled: false, cell: null };
  for (const more of [cut, { ...cut, missed: true }, { ...cut, settled: true }]) assert.equal((await run(10, more)).grid_code, NEXT);
  // The check saw that no file is left, such as when the owner deleted them.
  assert.equal((await run(10, { ...cut, settled: true, noFile: true })).grid_code, null);
  // What was null does not come back.
  assert.equal((await run(10, LIMIT)).grid_code, null);
  // A text that is no cell never reaches the index.
  for (const cell of ['<b>', 8, {}, `${NEXT}\n`, 'H3-']) assert.equal((await run(11, { ...GOOD, cell })).grid_code, null, String(cell));
});

test('the cell of the store comes before that of the bbox, and a moving Thing has none', async () => {
  const { run } = series();
  const { grid_code: own } = await run(0, { ...GOOD, cell: null });
  assert.match(own, /^H3-88/);
  assert.equal((await run(1, { ...GOOD, cell: NEXT })).grid_code, NEXT);
  const facts = { mobility: 'moving', grid_code: null };
  assert.equal(withCell(facts, NEXT), facts);
});

test('a cell counts only when the run knows where the Thing is', () => {
  const at = (change) => placeOf({ complete: false, settled: false, cell: HOME, cellEnd: '2026-12-23T03:10:00Z', ...change }, '2026-12-23T03:10:00.5Z', spec);
  const no = { known: false, cell: null };
  assert.deepEqual(at({}), no);
  // A check can be settled and still not know the newest file, when the store gives no listing and the Catalogs are behind.
  assert.deepEqual(at({ settled: true }), no);
  assert.deepEqual(at({ complete: true }), { known: true, cell: HOME });
  for (const cellEnd of ['2026-12-23T03:10:00.5Z', '2026-12-23T03:20:00Z']) assert.deepEqual(at({ cellEnd }), { known: true, cell: HOME });
  for (const cellEnd of [null, 'x']) assert.deepEqual(at({ cellEnd }), no);
  assert.deepEqual(at({ cell: null }), no);
  assert.deepEqual(at({ cell: null, settled: true }), no);
  assert.deepEqual(at({ cell: null, noFile: true }), { known: true, cell: null });
});

test('the check says that no file is left only when nothing failed on the way to the files', async () => {
  const noFile = async (web, limits) => {
    const { cell, ...how } = await readsOf(web, limits);
    assert.equal(cell, null);
    return how.noFile;
  };
  const empty = storeWith((at) => rmSync(join(at, YEAR), { recursive: true }));
  assert.equal(await noFile({ root: empty }), true);
  // Only the files of the board are gone, and the Catalogs of the host still link them.
  const gone = storeWith((at) => { for (const name of ['data_0300', 'data_0300_02', 'data_0315']) without(`${MONTH}/day=23/${name}.json`, `${MONTH}/day=23/${name}.parquet`)(at); });
  for (const listing of [true, false]) assert.equal(await noFile({ root: gone, listing }), true, String(listing));
  // A Catalog on the way to the files gives no answer, with files and without.
  for (const name of [`${YEAR}/catalog.json`, `${MONTH}/catalog.json`]) {
    for (const root of [storeWith(), gone]) assert.equal(await noFile({ root, listing: false, busy: { [name]: 503 } }), false, name);
  }
  assert.equal(await noFile({ root: storeWith() }, { totalBytes: 45_000 }), false);
});

test('a kept cell lies in the bbox of the Collection of today', () => {
  const box = [31.483661593741953, 30.053616173112793, 31.50493258006497, 30.06691390684265];
  for (const cell of [HOME, NEXT]) assert.equal(isInside(cell, box, spec), true);
  assert.equal(isInside(NEXT, [31.49302267818382, 30.053616173112793, 31.50493258006497, 30.063030478861148], spec), false);
  for (const [cell, bbox] of [[HOME, [10, 10, 11, 11]], [HOME, undefined], [HOME, [1, 2, 3, 4, 5, 6]], [null, box], ['x', box], ['H3-000000000000000', box], ['H3-fffffffffffffff', box]]) assert.equal(isInside(cell, bbox, spec), false);
});

const markIn = (t) => [t.status, t.errors, t.invalid_since, t.unreachable_since];

test('only a full check that finds the store good clears the mark of an earlier check', async () => {
  const { run } = series();
  const first = await run(0, GOOD);
  assert.deepEqual([first.status, first.store_mark, first.linked], ['valid', null, true]);
  await run(1, BROKEN);
  for (const [n, more] of [[2, PART], [3, LIMIT], [4, MISSED], [5, PART]]) {
    const thing = await run(n, more);
    assert.deepEqual(markIn(thing), ['invalid', BROKEN.errors, day(1), null], `day ${n}`);
    // What this run did is a warning, and the facts are the last known ones.
    assert.deepEqual([thing.warnings, thing.last_checked, thing.store_checked, thing.stale, thing.linked, thing.title], [more.warnings, day(n), day(1), true, true, first.title]);
  }
  const good = await run(6, GOOD);
  assert.deepEqual([...markIn(good), good.store_mark, good.unread_ms, good.linked], ['valid', [], null, null, null, 0, true]);
  assert.deepEqual(markIn(await run(7, BROKEN)), ['invalid', BROKEN.errors, day(7), null]);
});

test('a Thing without a mark is not marked since its store was not checked', async () => {
  const { run } = series();
  for (const [n, more] of [PART, LIMIT, MISSED, PART].entries()) {
    const thing = await run(n, more);
    assert.deepEqual([...markIn(thing), thing.store_mark, thing.unread_ms, thing.linked], ['valid', [], null, null, null, 0, true]);
  }
});

test('a mark from the Collection ends with a good read of it, also when the store is not checked', async () => {
  for (const more of [PART, LIMIT, MISSED]) {
    const { run } = series();
    await run(0, GOOD);
    assert.equal((await run(1, NO_ANSWER)).status, 'unreachable');
    const thing = await run(2, more);
    assert.deepEqual([...markIn(thing), thing.linked], ['valid', [], null, null, true]);
  }
});

test('the mark of a store outlives a Collection that gives no answer and a run without time', async () => {
  for (const more of [PART, LIMIT, MISSED]) {
    const { run } = series();
    await run(0, GOOD);
    await run(1, BROKEN);
    const silent = await run(2, NO_ANSWER);
    assert.deepEqual([silent.status, silent.invalid_since, silent.unreachable_since, silent.store_mark], ['unreachable', day(1), day(2), { status: 'invalid', errors: BROKEN.errors }]);
    assert.deepEqual((await run(3, NO_TIME)).store_mark, silent.store_mark);
    const thing = await run(4, more);
    assert.deepEqual([...markIn(thing), thing.linked], ['invalid', BROKEN.errors, day(1), day(2), true]);
    assert.equal((await run(5, GOOD)).status, 'valid');
  }
});

test('a store that could not be read is fine again when a data file is read, and that clears no other mark', async () => {
  const { run } = series();
  await run(0, GOOD);
  await run(1, SILENT);
  for (const [n, more] of [[2, LIMIT], [3, MISSED], [4, { ...PART, read: false }]]) assert.deepEqual(markIn(await run(n, more)), ['unreachable', SILENT.errors, null, day(1)]);
  assert.deepEqual([(await run(5, PART)).status], ['valid']);
  // The store was broken first and silent later. Then a part of it does not show that it is mended.
  await run(6, BROKEN);
  assert.equal((await run(7, SILENT)).status, 'unreachable');
  assert.deepEqual(markIn(await run(8, PART)), ['invalid', BROKEN.errors, day(6), day(7)]);
});

test('the time that our run missed does not count to the 30 days, and the time of a check that had its own does', async () => {
  let { run } = series();
  await run(0, GOOD);
  await run(1, BROKEN);
  // An unread run and two runs without time for the store. Nobody looked at the store for 39 days.
  await run(10, NO_TIME);
  assert.deepEqual([(await run(20, MISSED)).unread_ms, (await run(40, MISSED)).unread_ms], [19 * DAY, 39 * DAY]);
  const again = await run(41, BROKEN);
  assert.deepEqual([again.unread_ms, again.invalid_since, again.linked], [39 * DAY, day(1), true]);
  assert.equal((await run(69, LIMIT)).linked, true);
  const over = await run(70, LIMIT);
  assert.deepEqual([over.status, over.unread_ms, over.linked, over.title, over.bbox], ['invalid', 39 * DAY, false, null, null]);
  // Out of the Catalog it stays out until a full check finds it good.
  assert.equal((await run(71, MISSED)).linked, false);
  assert.equal((await run(72, GOOD)).linked, true);
  for (const more of [PART, LIMIT]) {
    ({ run } = series());
    await run(0, GOOD);
    await run(1, BROKEN);
    assert.equal((await run(30, more)).linked, true);
    assert.deepEqual([(await run(31, more)).linked], [false]);
  }
});

test('a new address starts without the mark and without the wait of the old one', async () => {
  const { run } = series();
  const moved = { ...entry, entry: { ...entry.entry, collection: URL_OF_THING.replace(BASE, 'https://moved.example.org/') } };
  await run(0, GOOD);
  await run(1, BROKEN);
  await run(2, MISSED);
  const thing = await run(3, MISSED, moved);
  assert.deepEqual([...markIn(thing), thing.store_mark, thing.store_waiting_since, thing.linked], ['valid', [], null, null, null, day(3), true]);
});

test('a Thing whose store check was missed goes first in the next run', async () => {
  const { run, ...world } = series();
  const at = async (last) => lastRead(entry, await loadHistory(SITE, { fetcher: async () => new Response(last) }), day(50));
  const read = async (n, more) => {
    const thing = await run(n, more);
    return [thing.store_waiting_since, await at(JSON.stringify({ things: [thing] }))];
  };
  assert.equal(world.last, undefined);
  // A new one waits since its first run, and comes before those that had their turn in that run.
  assert.deepEqual(await read(0, MISSED), [day(0), Date.parse(day(0)) - 1]);
  assert.deepEqual(await read(1, GOOD), [null, Date.parse(day(1))]);
  // It keeps its place while it waits, also over a run that did not read it.
  for (const [n, more] of [[2, MISSED], [3, MISSED], [4, NO_TIME]]) assert.deepEqual(await read(n, more), [day(1), Date.parse(day(1)) - 1]);
  // A check that had its own time was its turn, however it ended, and so was a read that failed.
  assert.deepEqual(await read(5, LIMIT), [null, Date.parse(day(5))]);
  await run(6, MISSED);
  assert.deepEqual(await read(7, NO_ANSWER), [null, Date.parse(day(7))]);
});

test('a last index with a wrong mark or a wrong wait gives neither', async () => {
  const base = { id: THING, collection: URL_OF_THING, status: 'invalid', last_checked: day(2), invalid_since: day(1), title: 'T', mobility: 'moving', bbox: [1, 2, 3, 4], grid_code: null, temporal: [null, null], updated: null };
  const good = { status: 'invalid', errors: ['x'] };
  const next = async (change, more = LIMIT) => {
    const world = series();
    world.last = JSON.stringify({ generated: day(2), things: [{ ...base, store_mark: good, ...change }] });
    return world.run(3, more);
  };
  assert.deepEqual(markIn(await next({})), ['invalid', ['x'], day(1), null]);
  for (const change of [
    { store_mark: null }, { store_mark: 7 }, { store_mark: 'invalid' }, { store_mark: [] }, { store_mark: { status: 'valid' } }, { store_mark: { status: ['invalid'], errors: [] } },
    { store_mark: { status: '__proto__', errors: ['x'] } }, { store_mark: { ...good, status: 'unreachable' } }, { invalid_since: null }, { invalid_since: day(9) }, { status: 'valid' },
  ]) assert.deepEqual([(await next(change)).status, (await next(change)).store_mark], ['valid', null], JSON.stringify(change));
  const long = await next({ store_mark: { status: 'invalid', errors: [7, null, ...Array(50).fill('e'.repeat(100_000))], more: 'x' } });
  assert.deepEqual([Object.keys(long.store_mark), long.store_mark.errors.map((e) => e.length), long.errors.length], [['status', 'errors'], [300, 300, 300], 3]);
  for (const wrong of [day(9), 7, 'soon', null, '2026-02-30T00:00:00Z', [day(1)]]) {
    assert.equal((await next({ store_waiting_since: wrong }, MISSED)).store_waiting_since, day(2), `${wrong}`);
    assert.equal((await next({ store_waiting_since: wrong }, NO_TIME)).store_waiting_since, null, `${wrong}`);
  }
  // The text of a mark is cut with the others when the index is too large.
  const index = { things: [{ errors: ['e'.repeat(300)], warnings: [], store_mark: { status: 'invalid', errors: ['e'.repeat(300)] } }] };
  const { things: [{ store_mark: mark }] } = JSON.parse(indexText(index, 500));
  assert.deepEqual(mark, { status: 'invalid', errors: ['left out, see the log'] });
});

// The next tests run the pinned validator in the process of checkStore, and carry its verdicts from day to day.
// One check for each store and web. No test changes a store after its first check, and one store gives one verdict.
const verdicts = new Map();
const checked = async (web) => {
  const key = JSON.stringify(web);
  if (!verdicts.has(key)) verdicts.set(key, checkStore(URL_OF_THING, { ...spec, validator: standIn(onWeb(web)) }, { thumbnail: './thumbnail.png' }));
  return structuredClone(await verdicts.get(key));
};
// The board always links the year of its Collection, so that link stays.
const noData = (at) => rmSync(join(at, YEAR), { recursive: true });
const wrongRows = (at) => edit(join(at, `${ITEM}.json`), (d) => { d.assets.data['table:row_count'] += 1; });
const both = (...changes) => (at) => { for (const change of changes) change(at); };
// Good on day 0, marked on day 1, and mended on day 2.
const mended = async (good, broken, status, what) => {
  const { run } = series();
  assert.equal((await run(0, await checked(good))).status, 'valid', what);
  const marked = await run(1, await checked(broken));
  assert.deepEqual([marked.status, marked.store_mark?.status], [status, status], what);
  const thing = await run(2, await checked(good));
  assert.deepEqual([...markIn(thing), thing.store_mark, thing.linked], ['valid', [], null, null, null, true], what);
};

test('a Thing with no data file yet loses its mark when its guides are good again', async () => {
  // In the second kind the board linked its year, and the host wrote no Catalog yet.
  const cases = [];
  for (const [kind, change] of [['no data', noData], ['nothing of the host', without(...guides(MONTH), ...guides(YEAR))]]) {
    const root = storeWith(change);
    const gone = storeWith(both(change, without('README.md')));
    for (const web of [{ listing: true }, { listing: false, missing: 404 }, { listing: false, missing: 403 }]) {
      const what = `${kind} ${JSON.stringify(web)}`;
      cases.push([{ root, ...web }, { root, ...web, busy: { '*': 503 } }, 'unreachable', what]);
      // With a listing the second kind has data files that can be read, so one failed read is a warning there.
      if (kind === 'no data' || !web.listing) cases.push([{ root, ...web }, { root, ...web, busy: { 'README.md': 503 } }, 'unreachable', what]);
      cases.push([{ root, ...web }, { root: gone, ...web }, web.missing === 403 ? 'unreachable' : 'invalid', what]);
    }
  }
  await inTurns(cases, (one) => mended(...one));
});

test('a document of the host that is missing or cannot be read does not keep the mark of a mended Thing', async () => {
  const cases = [];
  for (const names of [[`${MONTH}/README.md`, `${MONTH}/AGENTS.md`], [`${YEAR}/README.md`], [...guides(YEAR), ...guides(MONTH), 'thumbnail.png']]) {
    const change = both(without(...names), updated);
    for (const web of [{ listing: true, missing: 403 }, { listing: true }, { listing: false, missing: 403 }, { listing: false }]) {
      // Without a listing and without a Catalog no check finds the broken File Item.
      if (!web.listing && names.length > 2) continue;
      cases.push([{ root: storeWith(change), ...web }, { root: storeWith(both(change, wrongRows)), ...web }, 'invalid', `${names[0]} ${JSON.stringify(web)}`]);
    }
  }
  // A host that is days behind, and an Item that the owner took away while the host still links it.
  cases.push([{ root: storeWith(), listing: false }, { root: storeWith(wrongRows), listing: false }, 'invalid', 'behind']);
  cases.push([{ root: storeWith(both(updated, without(`${ITEM}.json`, `${ITEM}.parquet`))), listing: false }, { root: storeWith(both(updated, wrongRows)), listing: false }, 'invalid', 'taken away']);
  await inTurns(cases, (one) => mended(...one));
});

test('what the board wrote and the check did not read keeps the mark', async () => {
  const { run } = series();
  const good = { root: storeWith(updated), listing: false };
  await run(0, await checked(good));
  await run(1, await checked({ ...good, root: storeWith(both(updated, wrongRows)) }));
  for (const [n, path] of [[2, 'AGENTS.md'], [3, `${ITEM}.parquet`], [4, `${ITEM}.json`]]) {
    assert.equal((await run(n, await checked({ ...good, busy: { [path]: 503 } }))).status, 'invalid', path);
  }
  assert.equal((await run(5, await checked(good))).status, 'valid');
});

test('a Collection that is gone when the check reads it keeps the mark', async () => {
  const root = storeWith(updated);
  // The first read finds the Collection, and each later one gets a 404.
  const gone = `let reads = 0;
    const web = webFetcher({ root: ${JSON.stringify(root)} });
    const fetcher = (url, more) => (url.endsWith('/collection.json') && ++reads > 1 ? Promise.resolve(new Response('', { status: 404 })) : web(url, more));
    return real.validate(target, { ...options, limits: { ...options.limits, waitMs: 1 }, fetcher });`;
  const { run } = series();
  await run(0, await checked({ root }));
  await run(1, await checked({ root: storeWith(both(updated, wrongRows)) }));
  const lost = await checkStore(URL_OF_THING, { ...spec, validator: standIn(gone) });
  assert.deepEqual([lost.status, ids(lost.warnings).includes('OST-LNK-001'), lost.settled], ['valid', true, false], lost.warnings.join());
  // Gone only when it is read again after the listing.
  const later = await checkStore(URL_OF_THING, { ...spec, validator: standIn(gone.replace('> 1', '> 2')) });
  assert.deepEqual([later.status, ids(later.warnings).includes('OST-CRL-001'), later.settled], ['valid', true, false], later.warnings.join());
  assert.equal((await run(2, lost)).status, 'invalid');
  assert.equal((await run(3, await checked({ root }))).status, 'valid');
});

test('each reason for a check that is not complete keeps a mark or does not', () => {
  const settled = (rule, path) => summaryOf({ findings: [finding(rule, { path })], counts: { data_files: 1 } }, real.RULES, './thumbnail.png').settled;
  const [guide, file, host, picture, store] = ['README.md', `${ITEM}.parquet`, `${MONTH}/catalog.json`, 'thumbnail.png', ''];
  const all = [guide, file, host, picture, store];
  for (const [rule, keeps] of Object.entries({
    'OST-CRL-001': [guide, file], 'OST-CRL-002': all, 'OST-CRL-008': [guide, file], 'OST-CRL-009': [], 'OST-CRL-010': [guide, file, store], 'OST-CRL-011': [guide, file], 'OST-CRL-013': [guide, file],
    'OST-LNK-001': [], 'OST-LNK-005': [],
  })) assert.deepEqual(all.filter((path) => !settled(rule, path)), keeps, rule);
  assert.equal(settled('OST-LNK-001', 'collection.json'), false);
  // Only the Collection of the Thing, not every path that ends like it.
  assert.equal(settled('OST-LNK-001', `${MONTH}/day=23/collection.json`), true);
});

test('a check that found no data file since it could not read what leads to them keeps the mark when older ones were left out', async () => {
  const unread = finding('OST-CRL-001', { path: `${MONTH}/catalog.json` });
  const settled = (rule, more, change) => summaryOf({ findings: [finding(rule, { path: '' }), ...more], counts: { items: 0, data_files: 0 }, listing: false, ...change }, real.RULES).settled;
  for (const rule of ['OST-CRL-003', 'OST-CRL-008', 'OST-CRL-012']) {
    assert.deepEqual([settled(rule, [unread]), settled(rule, [unread], { counts: { items: 1, data_files: 1 } }), settled(rule, [unread], { listing: true })], [false, true, true], rule);
  }
  // A Catalog that is beyond a limit of the validator was not read in full, so it counts like one that could not be read.
  assert.equal(settled('OST-CRL-012', [finding('OST-CRL-008', { path: `${MONTH}/catalog.json` })]), false);
  // A listing that fails counts too. A guide of a Catalog leads to nothing, and a folder that is no part of the layout is no sign of older files.
  assert.equal(settled('OST-CRL-012', [finding('OST-CRL-001', { path: '' })]), false);
  assert.equal(settled('OST-CRL-012', [finding('OST-CRL-001', { path: `${MONTH}/README.md` })]), true);
  assert.equal(settled('OST-CRL-009', [unread, finding('OST-CRL-008', { path: 'raw/' })]), true);

  const counts = [2, 2, 2, 2];
  const { run } = series();
  const good = { root: manyMonths(counts), listing: false };
  await run(0, await checked(good));
  assert.equal((await run(1, await checked({ ...good, root: manyMonths(counts, damage(fileOf(AGE[0], 1))) }))).status, 'invalid');
  const nothing = await checked({ ...good, busy: Object.fromEntries(AGE.slice(0, 3).map((month) => [`${month}/catalog.json`, 503])) });
  assert.deepEqual([nothing.status, nothing.complete, nothing.read, nothing.settled], ['valid', false, false, false], nothing.warnings.join());
  assert.deepEqual([(await run(2, nothing)).status, (await run(3, await checked(good))).status], ['invalid', 'valid']);
});

test('a Thing whose newest months hold no file any more loses its mark, whatever the Catalogs of the host still name', async () => {
  const counts = [2, 2, 2, 5];
  const emptied = (at) => { for (const month of AGE.slice(0, 3)) rmSync(join(at, `${month}/day=20`), { recursive: true }); };
  const unlinked = (at) => { emptied(at); for (const month of AGE.slice(0, 3)) edit(join(at, month, 'catalog.json'), (d) => { d.links = d.links.filter((l) => l.rel !== 'item'); }); };
  // Without a listing a store that answers 403 for a missing file does not show that a linked one is gone.
  for (const [change, webs] of [[emptied, [{}, { missing: 403 }, { listing: false }]], [unlinked, [{}, { missing: 403 }, { listing: false }, { listing: false, missing: 403 }]]]) {
    for (const web of webs) {
      const { run } = series();
      await run(0, await checked({ root: manyMonths(counts), ...web }));
      assert.equal((await run(1, await checked({ root: manyMonths(counts, damage(fileOf(AGE[0], 1))), ...web }))).status, 'invalid');
      const thing = await run(2, await checked({ root: manyMonths(counts, change), ...web }));
      assert.deepEqual([thing.status, thing.store_mark, thing.store_checked], ['valid', null, day(1)], JSON.stringify(web));
    }
  }
});

test('an old mark stays when all names of a store are wrong', async () => {
  for (const change of [wrongNames, wrongDay]) {
    const { run } = series();
    await run(0, await checked({ root: storeWith() }));
    await run(1, await checked({ root: storeWith(wrongRows) }));
    const thing = await run(2, await checked({ root: storeWith(change) }));
    assert.deepEqual([thing.status, thing.invalid_since, thing.store_mark?.status], ['invalid', day(1), 'invalid']);
  }
});

test('a marked store of 36 months loses its mark in the first check after it is mended', async () => {
  const [good, broken] = [manyMonths(YEARS_3), manyMonths(YEARS_3, damage(fileOf(AGE[0], 9)))];
  for (const listing of [true, false]) await mended({ root: good, listing }, { root: broken, listing }, 'invalid', `${listing}`);
});

test('files that start after the check never make a store look checked in full, and alone they keep an old mark', async () => {
  const counts = [2, 2, 2];
  for (const listing of [true, false]) {
    const [good, broken] = [{ root: manyMonths(counts), listing }, { root: manyMonths(counts, damage(fileOf(AGE[2], 1))), listing }];
    // The time of the run decides which months are after it. Before all of them nothing can be read.
    const none = await checked({ ...good, now: '2026-09-01T00:00:00Z' });
    assert.deepEqual([none.status, none.complete, none.read, none.settled, ids(none.warnings).includes('OST-NAM-004')], ['valid', false, false, false, true], none.warnings.join());
    // Two of three months are after it, and the files of the first are good.
    const some = await checked({ ...good, now: '2026-10-25T00:00:00Z' });
    assert.deepEqual([some.status, some.complete, some.read, some.settled, ids(some.warnings).includes('OST-NAM-004')], ['valid', false, true, true, true], some.warnings.join());

    const { run } = series();
    await run(0, await checked(good));
    assert.equal((await run(1, await checked(broken))).status, 'invalid');
    const kept = await run(2, none);
    assert.deepEqual([kept.status, kept.invalid_since, kept.store_checked], ['invalid', day(1), day(1)], `${listing}`);
    const ended = await run(3, some);
    assert.deepEqual([ended.status, ended.store_mark, ended.store_checked], ['valid', null, day(1)], `${listing}`);
  }
});

test('a Catalog left over in a folder after the check is checked, and neither it nor its dead links set or keep a mark', async () => {
  const now = '2026-11-25T00:00:00Z';
  const emptied = (at) => {
    rmSync(join(at, `${AGE[0]}/day=20`), { recursive: true });
    const { properties } = JSON.parse(readFileSync(join(at, `${fileOf(AGE[1], 1)}.json`), 'utf8'));
    edit(join(at, 'collection.json'), (d) => { d.updated = properties.end_datetime; });
  };
  const unlinked = (at) => { emptied(at); edit(join(at, AGE[0], 'catalog.json'), (d) => { d.links = d.links.filter((l) => l.rel !== 'item'); }); };
  // More links than the validator reads, so one more rule names the first of the others.
  const counts = [25, 2, 2];
  const broken = await checked({ root: manyMonths(counts, both(emptied, damage(fileOf(AGE[1], 1)))), now });
  for (const [what, change, web, rules, complete] of [
    ['no links', unlinked, {}, [], true],
    ['dead links', emptied, {}, ['OST-LNK-001'], true],
    ['links that cannot be read', emptied, { missing: 403 }, ['OST-CRL-001', 'OST-CRL-008', 'OST-NAM-004'], false],
    ['no listing', emptied, { listing: false }, ['OST-NAM-004'], false],
  ]) {
    const good = await checked({ root: manyMonths(counts, change), now, ...web });
    assert.deepEqual([good.status, good.errors, ids(good.warnings), good.complete, good.settled], ['valid', [], rules, complete, true], what);
    const { run } = series();
    assert.equal((await run(0, broken)).status, 'invalid', what);
    const thing = await run(1, good);
    assert.deepEqual([thing.status, thing.store_mark], ['valid', null], what);
  }
  // With no other file, only a listing that shows the folder empty ends a mark.
  const alone = async (web) => { const { status, settled } = await checked({ root: manyMonths([2], (at) => rmSync(join(at, `${AGE[0]}/day=20`), { recursive: true })), now, ...web }); return [status, settled]; };
  assert.deepEqual([await alone({}), await alone({ missing: 403 }), await alone({ listing: false })], [['valid', true], ['valid', false], ['valid', false]]);
});

test('only a File Item that a listing does not have and that starts after the check is one of a left over Catalog', () => {
  const read = (named, path, more = { listed: false }) => {
    const { rules, settled } = summaryOf({ findings: [finding('OST-CRL-001', { path, ...more }), finding('OST-NAM-004', { severity: 'warning', path: named })], counts: { items: 1, data_files: 1 }, listing: true }, real.RULES);
    return [rules[0].writer, settled];
  };
  for (const named of ['year=2026/', `${MONTH}/`, `${MONTH}/day=23/`, `${ITEM}.parquet`]) assert.deepEqual(read(named, `${ITEM}.json`), ['host', true], named);
  assert.deepEqual(read(`${MONTH}/`, `${ITEM}.json`, {}), ['board', false]);
  assert.deepEqual(read('year=2027/', `${ITEM}.json`), ['board', false]);
  assert.deepEqual(read(`${MONTH}/day=24/`, `${ITEM}.json`), ['board', false]);
  assert.deepEqual(read(`${MONTH}/`, 'README.md'), ['board', false]);
});

test('a dead link of the host to a Catalog leaves a listed store checked in full, and any other failed read does not', async () => {
  const linkMonths = (count) => (at) => edit(join(at, YEAR, 'catalog.json'), (d) => {
    const link = d.links.find((l) => l.rel === 'child');
    for (let n = 0; n < count; n += 1) d.links.push({ ...link, href: `./month=${13 + n}/catalog.json` });
  });
  const linkItem = (at) => edit(join(at, MONTH, 'catalog.json'), (d) => { d.links.push({ ...d.links.find((l) => l.rel === 'item'), href: './day=23/data_0330.json' }); });
  const read = async (change, web = {}) => {
    const { report, status, complete, settled } = await readsOf({ root: storeWith(change), missing: 403, ...web });
    return [report.findings.filter((f) => ['OST-CRL-001', 'OST-CRL-008'].includes(f.rule) && f.path !== 'thumbnail.png').map((f) => `${f.rule} ${f.listed}`).sort(), status, complete, settled];
  };
  assert.deepEqual(await read(without(`${MONTH}/catalog.json`)), [['OST-CRL-001 false'], 'valid', true, true]);
  assert.deepEqual(await read(linkMonths(1)), [['OST-CRL-001 false', 'OST-CRL-008 false'], 'valid', true, true]);
  // The listing has this Catalog, so the read failed.
  assert.deepEqual(await read(() => {}, { busy: { [`${MONTH}/catalog.json`]: 503 } }), [['OST-CRL-001 undefined'], 'valid', false, true]);
  // The File Item can have come after the listing, and then it is the newest one.
  assert.deepEqual(await read(linkItem), [['OST-CRL-001 false', 'OST-CRL-001 false'], 'valid', false, false]);
  // More links than the validator looks at. The first of the others is a Catalog, and nobody knows what comes after it.
  const [found, ...rest] = await read(linkMonths(21));
  assert.deepEqual([found.filter((f) => f === 'OST-CRL-001 false').length, found.filter((f) => f === 'OST-CRL-008 false').length, ...rest], [20, 21, 'valid', false, true]);
});

test('a new invalid takes the place of unreachable', async () => {
  const { run } = series();
  await run(0, GOOD);
  await run(1, SILENT);
  const thing = await run(2, BROKEN);
  assert.deepEqual([thing.store_mark, ...markIn(thing)], [{ status: 'invalid', errors: BROKEN.errors }, 'invalid', BROKEN.errors, day(2), day(1)]);
  // A File Item that was read ends unreachable, and it does not end invalid.
  assert.equal((await run(3, { ...PART, read: true })).status, 'invalid');
});

test('the input of the process is bounded, whatever name a Collection gives its picture', { timeout: 60_000 }, async (t) => {
  const quick = { ...spec, validator: standIn(EMPTY) };
  for (const [thumbnail, wanted] of [
    ['./a.png', './a.png'], [`./${'a'.repeat(194)}.png`, `./${'a'.repeat(194)}.png`], [`./${'a'.repeat(195)}.png`], [`./${'a'.repeat(200_000)}.png`], [`./${'a'.repeat(3_000_000)}.png`],
    ['./README.md'], ['./a.png\n'], [['./a.png']], [{ length: 1 }], [7], [null], [undefined],
  ]) {
    let result;
    const [{ input }] = await watched(t, async () => { result = await checkStore(URL_OF_THING, quick, { thumbnail }); });
    assert.equal(input.thumbnail, wanted);
    assert.deepEqual([result.reported, result.missed, result.warnings], [true, false, []]);
  }
  // The same from the Collection to the end of the check.
  const root = storeWith((at) => edit(join(at, 'collection.json'), (d) => { d.assets.thumbnail.href = `./${'a'.repeat(200_000)}.png`; }));
  const thing = await checkThing(entry, { ...spec, validator: standIn(onWeb({ root })) }, { fetcher: webFetcher({ root }), waitMs: 0 });
  assert.deepEqual([thing.status, thing.store.reported, thing.store.missed], ['valid', true, false]);
});

test('when no store gets a report from the validator, the time of that run does not count', () => {
  const other = '6875c9dc-b5ba-4461-9154-ea2770be9879';
  const old = (id) => [id, { id, collection: URL_OF_THING, status: 'invalid', last_checked: day(1), invalid_since: day(1), title: 'T', store_mark: { status: 'invalid', errors: ['x'] } }];
  const history = { status: 'loaded', message: null, generated: day(1), things: new Map([old(THING), old(other)]) };
  const next = (...stores) => buildIndex(stores.map((store, n) => ({ name: 'x', id: [THING, other][n], url: URL_OF_THING, status: store.status, errors: [], warnings: [], store })), spec, day(11), history)
    .things.map((thing) => thing.unread_ms / DAY);
  assert.deepEqual(next(LIMIT, LIMIT), [10, 10]);
  // One report shows that the validator works. With one store nobody can tell, and a missed check says nothing.
  assert.deepEqual(next(LIMIT, PART), [0, 0]);
  assert.deepEqual(next(LIMIT), [0]);
  assert.deepEqual(next(LIMIT, MISSED), [0, 10]);
});

test('a check is missed only when the run had no time for it or could not start it', async (t) => {
  const stopped = 'return { findings: [{ rule: "OST-CRL-002", severity: "warning", path: "", message: "" }], counts: { data_files: 0 } };';
  const missed = async (code, options) => {
    const { status, missed: is } = await checkStore(URL_OF_THING, { ...spec, validator: standIn(code) }, options);
    return [status, is];
  };
  const soon = () => ({ deadline: Date.now() + 5000 });
  assert.deepEqual(await missed(stopped, { deadline: Date.now() - 1 }), ['valid', true]);
  // The validator that the end of the run stops, and one that another limit stops before.
  const waits = `await new Promise((done) => { setTimeout(done, options.limits.totalMs); }); ${stopped}`;
  const close = () => ({ deadline: Date.now() + 1500 });
  assert.deepEqual(await missed(waits, close()), ['valid', true]);
  assert.deepEqual(await missed(stopped, soon()), ['valid', false]);
  // One that uses up the time of its own had its turn.
  assert.deepEqual(await missed(waits, { limits: { totalMs: 1000 } }), ['valid', false]);
  // What it could not read by then does not mark the store. With all of its own time it does.
  const silent = (code) => code.replace('[{', '[{ rule: "OST-CRL-001", severity: "error", path: "README.md", message: "" }, {');
  assert.deepEqual(await missed(silent(waits), close()), ['valid', true]);
  assert.deepEqual(await missed(silent(stopped), {}), ['unreachable', false]);
  // A broken document that was found by then stays broken.
  const found = waits.replace('[{', '[{ rule: "OST-ITM-001", severity: "error", path: "collection.json", message: "" }, {');
  assert.deepEqual(await missed(found, close()), ['invalid', false]);
  // The same for the first document.
  const first = 'throw new EntryError("no answer");';
  assert.deepEqual(await missed(`await new Promise((done) => { setTimeout(done, options.limits.totalMs); }); ${first}`, close()), ['valid', true]);
  assert.deepEqual(await missed(first, soon()), ['unreachable', false]);
  assert.deepEqual(await missed(stopped, {}), ['valid', false]);
  const hang = `const end = Date.now() + 8000; while (Date.now() < end); ${EMPTY}`;
  assert.deepEqual(await missed(hang, { deadline: Date.now() + 500, limits: { graceMs: 500 } }), ['valid', true]);
  assert.deepEqual(await missed(hang, { limits: { totalMs: 500, graceMs: 500 } }), ['valid', false]);
  // A check that ended, or found something wrong, was not missed, also near the end of a run and with no data file.
  for (const code of [EMPTY, 'return { findings: [], counts: { data_files: 0 } };']) assert.deepEqual(await missed(code, soon()), ['valid', false]);
  assert.deepEqual(await missed(stopped.replace('[{', '[{ rule: "OST-ITM-001", severity: "error", path: "collection.json", message: "" }, {'), soon()), ['invalid', false]);
  // One that started and then failed is a warning and had its turn.
  for (const code of ['throw new Error("x");', 'process.exit(3);', `process.stdout.write("x"); ${EMPTY}`]) assert.deepEqual(await missed(code, {}), ['valid', false]);
  const { TMPDIR } = process.env;
  try {
    const quick = { ...spec, validator: standIn(EMPTY) };
    process.env.TMPDIR = join(scratch, 'no such folder');
    assert.equal((await checkStore(URL_OF_THING, quick)).missed, true);
  } finally {
    if (TMPDIR === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = TMPDIR;
  }
  const child = t.mock.method(childProcess, 'execFile', (file, args, options, done) => { done(Object.assign(new Error('x'), { code: 'EAGAIN', syscall: `spawn ${file}` }), '', ''); });
  syncBuiltinESMExports();
  try {
    assert.equal((await checkStore(URL_OF_THING, spec)).missed, true);
  } finally {
    child.mock.restore();
    syncBuiltinESMExports();
  }
});

test('a pull request fails when the run had no time for the store, and passes when a part of it was checked', () => {
  // The clock goes 11 minutes on with the read of the Collection, so no time is left for the store.
  const late = `
let clock = 0;
const real = Date.now;
Date.now = () => real() + clock;
const stores = globalThis.fetch;
globalThis.fetch = async (...args) => { const answer = await stores(...args); clock = 660_000; return answer; };`;
  const code = `if (!target.startsWith('https:')) return real.validate(target, options);
    return { findings: [{ rule: 'OST-CRL-002', severity: 'warning', path: '', message: '' }], counts: { data_files: 0 } };`;
  const { run } = repository(code, late);
  const checked = run('validate.mjs');
  assert.equal(checked.status, 1, checked.stderr);
  assert.match(checked.stdout, /^unchecked .*\n {2}warning, the store was not checked, the time for this run was used up$/m);
  assert.match(checked.stdout, /1 entries checked, 0 removed, 1 failed/);
  // The daily build does not mark it for that.
  const built = run('build.mjs');
  assert.equal(built.status, 0, built.stderr);
  assert.match(built.stdout, /^valid things\//m);
  assert.match(built.stdout, /^1 Things, 1 linked/m);
  // The end of the run stops the check after two seconds. It fails when no data file was read by then, and passes otherwise.
  // Here the clock stands still until the check of the store starts, so a busy machine cannot use those seconds up before.
  const held = `
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const real = Date.now;
let [clock, asked, since] = [real(), false, undefined];
Date.now = () => (since === undefined ? clock : clock + real() - since);
const stores = globalThis.fetch;
globalThis.fetch = async (...args) => { const answer = await stores(...args); if (!asked) clock += 598_000; asked = true; return answer; };
const make = fs.mkdtempSync;
fs.mkdtempSync = (prefix, ...more) => { if (asked && prefix.endsWith('opensensor-store-')) since ??= real(); return make(prefix, ...more); };
syncBuiltinESMExports();`;
  for (const [files, wanted] of [[0, 1], [1, 0]]) {
    const cut = code.replace('return { findings', 'await new Promise((done) => { setTimeout(done, options.limits.totalMs); }); return { findings').replace('data_files: 0', `items: ${files}, data_files: ${files}`);
    const { status, stdout, stderr } = repository(cut, held).run('validate.mjs');
    assert.equal(status, wanted, stderr);
    assert.match(stdout, wanted ? /^unchecked /m : /^valid .*\n {2}warning, the store was not checked in full$/m);
  }
  const part = repository(code).run('validate.mjs');
  assert.equal(part.status, 0, part.stderr);
  assert.match(part.stdout, /^valid .*\n {2}warning, the store was not checked in full$/m);
});

test('the command stops with an error when the last index cannot be read, and leaves the site that is there', () => {
  // The site has no index on the first run, and on the next one it gives no good answer.
  const { run, at } = repository(`if (!target.startsWith('https:')) return real.validate(target, options); ${EMPTY}`, `
const stores = globalThis.fetch;
globalThis.fetch = async (url, ...more) => (url === 'https://net.example.org/index.json' ? new Response('50% busy', { status: Number(process.env.ANSWER) }) : stores(url, ...more));`);
  const env = { SITE_URL: 'https://net.example.org', GITHUB_ACTIONS: 'true' };
  const first = run('build.mjs', { ...env, ANSWER: '404' });
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stdout, /^::warning title=History::the site has no index\.json/m);
  const index = () => readFileSync(join(at, '_site/index.json'), 'utf8');
  const before = index();
  const { status, stdout, stderr } = run('build.mjs', { ...env, ANSWER: '503' });
  assert.equal(status, 1);
  assert.match(stderr, /^the last index\.json could not be read in 3 tries, HTTP 503\. The build stops here/m);
  assert.doesNotMatch(stderr, /^ {4}at /m);
  assert.match(stdout, /^::error title=History::the last index\.json could not be read in 3 tries, HTTP 503/m);
  assert.doesNotMatch(stdout, /Written to/);
  assert.equal(index(), before);
  // Only the word true lets it go on. GitHub gives false for a run that nobody set it for.
  for (const word of ['false', '', '1']) assert.equal(run('build.mjs', { ...env, ANSWER: '503', WITHOUT_LAST_INDEX: word }).status, 1, word);
  assert.equal(index(), before);
  const lost = run('build.mjs', { ...env, ANSWER: '503', WITHOUT_LAST_INDEX: 'true' });
  assert.equal(lost.status, 0, lost.stderr);
  assert.match(lost.stdout, /^::warning title=History::the last index\.json could not be read in 3 tries, HTTP 503\. This run was started to go on without it/m);
  assert.equal(JSON.parse(index()).history.status, 'unavailable');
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
  for (const path of ['scripts', 'places.json', 'spec.json', 'package.json']) cpSync(join(ROOT, path), join(at, path), { recursive: true });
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
