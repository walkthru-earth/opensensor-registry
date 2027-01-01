// The Things in the public list that have no entry, from the folders of a shared store to each file of the site. The good
// Collection is an example of the pinned stac-opensensor. Nothing leaves this computer.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import YAML from 'yaml';
import { build, deskThings } from '../scripts/build.mjs';
import { readHosted } from '../scripts/lib/hosting.mjs';
import { UNLISTED_FILE, deskEntries, foldersOfIndex, isDeleted, isListing, neutralTitle, readUnlisted, shownOf, unlistedText } from '../scripts/lib/listed.mjs';
import { ROOT, loadSpec } from '../scripts/lib/spec.mjs';
import { copyOf, guidesOf } from '../scripts/network-copy.mjs';
import { checkOnce } from './quick.mjs';

const spec = await loadSpec();
const scratch = mkdtempSync(join(tmpdir(), 'registry-listed-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

const ID = '3f2b9c1e-6a7d-4e58-9b1c-2d4f6a8e0c13';
const MOVING = '7c1e4b9a-3d52-4f86-a0b7-e9d2c5f81a46';
const SITE = 'https://registry.opensensor.space';
const STORE = 'https://data.source.coop/walkthru-earth/opensensor-space/dev';
const urlOf = (id, store = STORE) => `${store}/thing=${id}/collection.json`;
const example = (id) => JSON.parse(readFileSync(join(spec.folder, 'examples', `thing=${id}`, 'collection.json')));
// Each text that an owner types has this word in it.
const BAD = 'Badword';
const typed = (id = ID) => {
  const doc = example(id);
  doc.title = `${BAD} title`;
  doc.description = `${BAD} description`;
  doc.keywords = [...doc.keywords, `${BAD} keyword`];
  doc.providers = doc.providers.map((p) => ({ ...p, name: `${BAD} ${p.name}`, description: BAD }));
  return doc;
};
const day = (n) => new Date(Date.UTC(2026, 11, 1) + n * 86_400_000).toISOString();
const good = { status: 'valid', errors: [], warnings: [], complete: true };
const none = { ended: [], taken: [] };
// What the store says about one folder. By default the data is there.
const DATA = { hasData: true };
const NOTHING = { hasData: false, files: 0, isListed: false, isThere: false };
// sends says whether a file came in the last two days, and root is the root Catalog of the store.
const leftAs = (answer, { sends = true, root } = {}) => async () => ({
  leftIn: async (folder) => (typeof answer === 'function' ? answer(folder) : answer),
  sentSince: async (folder, time) => (typeof sends === 'function' ? sends(folder, time) : sends),
  read: async () => root,
});
const folders = (...ids) => async () => ids.map((id) => `thing=${id}`);

// One run of the build a day, with the index of the day before. pages has the documents of the stores.
const network = (name, { things = {}, form } = {}) => {
  const [at, out] = [join(scratch, `${name}-things`), join(scratch, name)];
  mkdirSync(at);
  for (const [id, text] of Object.entries(things)) writeFileSync(join(at, `${id}.yaml`), text);
  let last;
  return {
    at, out,
    run: async (n, { pages = {}, store = good, listing = folders(ID), open = leftAs(DATA), used = () => none, unlisted = () => [], hosted = {}, place = () => STORE, budgetMs, desk } = {}) => {
      const answers = { ...Object.fromEntries(Object.entries(pages).map(([url, doc]) => [url, JSON.stringify(doc)])), ...(last ? { [`${SITE}/index.json`]: last } : {}) };
      const asked = [];
      const fetcher = async (url) => { asked.push(url); return url in answers ? new Response(answers[url]) : new Response('', { status: 404 }); };
      const index = await build({
        things: at, out, admin: join(scratch, 'none'), now: day(n), site: SITE, form,
        desk: desk ?? ((history, own, now) => deskThings(history, own, now, { place, listing, open, used, unlisted, lists: () => ({ hosted, moving: {} }), ms: 50 })),
        options: { fetcher, waitMs: 0, store: async (url, _, { mode }) => (typeof store === 'function' ? store(url, mode) : store), checkCollection: checkOnce, budgetMs },
      });
      last = readFileSync(join(out, 'index.json'), 'utf8');
      const texts = readdirSync(out, { recursive: true }).filter((path) => /\.(json|html|md)$/.test(path)).map((path) => readFileSync(join(out, path), 'utf8')).join('\n');
      return { index, texts, asked, thing: index.things.find((t) => t.id === ID), page: readFileSync(join(out, 'index.html'), 'utf8'), arabic: readFileSync(join(out, 'ar-EG/index.html'), 'utf8'), catalog: JSON.parse(readFileSync(join(out, 'catalog.json'), 'utf8')) };
    },
  };
};
const childrenOf = ({ catalog }) => catalog.links.filter((l) => l.rel === 'child').map((l) => [l.href, l.title]);

// Each has folders of its own, so some run at the same time.
describe('the public list', { concurrency: 3 }, () => {
  test('a Thing of the desk is in the list with a neutral name, and no text of its owner is in any file', async () => {
    const { thing, texts, page, arabic, catalog, index } = await network('neutral').run(0, { pages: { [urlOf(ID)]: typed() }, store: { ...good, warnings: [`OST-LNK-002 ${BAD}`, `OST-LNK-002 again ${BAD}`, `${BAD} and no rule`] } });
    assert.deepEqual([thing.entry, thing.title, thing.status, thing.collection], [null, 'New sensor 3f2b9c1e', 'valid', urlOf(ID)]);
    assert.deepEqual(thing.warnings, ['OST-LNK-002', 'OST-...']);
    assert.match(thing.grid_code, /^H3-88/);
    assert.deepEqual(childrenOf({ catalog }), [[urlOf(ID), 'New sensor 3f2b9c1e']]);
    assert.doesNotMatch(texts, new RegExp(BAD, 'i'));
    // The page says it in its language, and the row keeps its address.
    assert.match(page, new RegExp(`<tr id="${ID}">\\n<td><a href="${urlOf(ID)}">New sensor <bdi dir="ltr">3f2b9c1e</bdi></a></td>`));
    assert.match(arabic, />حساس جديد <bdi dir="ltr">3f2b9c1e<\/bdi><\/a>/);
    // The copy at the root of the product is made from the same two files.
    const copy = copyOf(catalog, 'https://data.source.coop/walkthru-earth/opensensor-space');
    const guides = guidesOf(copy, index, spec.portolan);
    assert.match(guides['README.md'], /\[New sensor 3f2b9c1e\]/);
    assert.doesNotMatch(JSON.stringify([copy, guides]), new RegExp(BAD, 'i'));
  });

  test('its own name comes with an entry, and it goes when a person takes the entry out again', async () => {
    const net = network('named');
    const pages = { [urlOf(ID)]: typed() };
    assert.equal((await net.run(0, { pages })).thing.title, 'New sensor 3f2b9c1e');
    writeFileSync(join(net.at, `${ID}.yaml`), `collection: ${urlOf(ID)}\nguest: true\n`);
    const used = () => ({ ended: [], taken: [ID] });
    const named = await net.run(1, { pages, used });
    assert.deepEqual(named.index.things.map((t) => [t.entry, t.title]), [[`things/${ID}.yaml`, `${BAD} title`]]);
    assert.match(named.page, new RegExp(`${BAD} title`));
    rmSync(join(net.at, `${ID}.yaml`));
    assert.deepEqual((await net.run(2, { pages, used })).index.things, []);
  });

  test('it comes in with its first check that is good and complete, and no fault before that is shown', async () => {
    const net = network('first');
    const pages = { [urlOf(ID)]: typed() };
    for (const [n, given] of [
      [0, { pages: {} }], [1, { pages: { [urlOf(ID)]: { type: 'Collection' } } }], [2, { pages, store: { ...good, complete: false } }],
      [3, { pages, store: { status: 'invalid', errors: [`OST-PAR-001 ${BAD}`], warnings: [], complete: true } }], [4, { pages, budgetMs: 0 }],
    ]) {
      const { index, texts } = await net.run(n, given);
      assert.deepEqual(index.things, [], String(n));
      assert.ok(!texts.includes(ID), String(n));
    }
    assert.equal((await net.run(5, { pages })).thing.status, 'valid');
    // Then a day with less is no reason to leave.
    assert.equal((await net.run(6, { pages, store: { ...good, complete: false } })).thing.status, 'valid');
  });

  test('a fault of one that is listed shows its rule only, and after 30 days it leaves and can come back', async () => {
    const net = network('grace');
    const pages = { [urlOf(ID)]: typed() };
    await net.run(0, { pages });
    const bad = { status: 'invalid', errors: [`OST-PAR-001 ${BAD}`, `a fault with ${BAD}`], warnings: [], complete: true };
    for (const n of [1, 29, 30]) {
      const { thing, texts } = await net.run(n, { pages, store: bad });
      assert.deepEqual([thing.status, thing.stale, thing.title], ['invalid', true, 'New sensor 3f2b9c1e'], String(n));
      assert.deepEqual([thing.errors, thing.store_mark.errors], [['OST-PAR-001', 'OST-...'], ['OST-PAR-001', 'OST-...']]);
      assert.doesNotMatch(texts, new RegExp(BAD, 'i'));
    }
    for (const n of [31, 32]) assert.deepEqual((await net.run(n, { pages, store: bad })).index.things, [], String(n));
    assert.equal((await net.run(33, { pages })).thing.status, 'valid');
  });

  test('one that a person took out or that names another place is not shown, also when it was the day before', async () => {
    const pages = { [urlOf(ID)]: typed() };
    for (const [what, given] of [
      ['unlisted', { pages, unlisted: () => [ID] }], ['its entry went', { pages, used: () => ({ ended: [], taken: [ID] }) }], ['in hosted.json', { pages, used: () => ({ ended: [[ID, 1]], taken: [] }) }],
      ['its folder went', { pages, listing: folders(MOVING), hosted: { [MOVING]: 1 }, open: leftAs(NOTHING) }], ['not known whom', { pages, unlisted: () => { throw new Error('x'); } }], ['no past', { pages, used: () => { throw new Error('no full history'); } }],
    ]) {
      const net = network(`out-${what.replaceAll(' ', '-')}`);
      assert.equal((await net.run(0, { pages })).index.things.length, 1);
      const { index, texts } = await net.run(1, given);
      assert.deepEqual(index.things, [], what);
      assert.ok(!texts.includes(ID), what);
    }
  });

  test('one that moves is in the list too, with a neutral name and no cell, also when it was fixed the day before', async () => {
    const moves = JSON.parse(JSON.stringify(typed(MOVING)).replaceAll(MOVING, ID));
    const rowOf = ({ title, mobility, status, entry, grid_code: cell }) => [title, mobility, status, entry, cell === null];
    const first = await network('moving').run(0, { pages: { [urlOf(ID)]: moves } });
    assert.deepEqual(rowOf(first.thing), ['New sensor 3f2b9c1e', 'moving', 'valid', null, true]);
    assert.deepEqual(childrenOf(first), [[urlOf(ID), 'New sensor 3f2b9c1e']]);
    assert.doesNotMatch(first.texts, new RegExp(BAD, 'i'));
    const net = network('starts-to-move');
    assert.deepEqual(rowOf((await net.run(0, { pages: { [urlOf(ID)]: typed() } })).thing), ['New sensor 3f2b9c1e', 'fixed', 'valid', null, false]);
    const then = await net.run(1, { pages: { [urlOf(ID)]: moves } });
    assert.deepEqual(rowOf(then.thing), ['New sensor 3f2b9c1e', 'moving', 'valid', null, true]);
    assert.doesNotMatch(then.texts, new RegExp(BAD, 'i'));
  });

  test('no fault of the store or of these Things changes what is said about the entries', async () => {
    const other = 'https://store.example/net';
    const entry = `collection: ${urlOf(ID, other)}\ncontact: octocat\n`;
    const pages = { [urlOf(ID, other)]: example(ID) };
    const alone = await network('alone', { things: { [ID]: entry } }).run(0, { pages, desk: async () => ({ entries: [] }) });
    const NEW = '00000000-0000-4000-8000-000000000001';
    for (const [n, given] of [
      { listing: async () => { throw new Error('HTTP 503'); } }, { listing: () => new Promise(() => {}) }, { used: () => { throw new Error('no'); } }, { place: () => { throw new Error('no'); } }, { listing: folders(NEW) },
    ].entries()) {
      const { index } = await network(`beside-${n}`, { things: { [ID]: entry } }).run(0, { pages, ...given });
      assert.deepEqual(index.things, alone.index.things, String(n));
    }
  });

  test('one that gets no new file stays for as long as its data is there, and it leaves with the run after its data was deleted', async () => {
    const net = network('ended');
    const pages = { [urlOf(ID)]: typed() };
    // An end of the upload changes nothing in the store. So the same files are there each day, long after the 30 days.
    for (const n of [0, 1, 31, 32, 400]) assert.deepEqual([(await net.run(n, { pages })).thing?.status, n], ['valid', n]);
    const others = { listing: folders(MOVING), hosted: { [MOVING]: 1 } };
    for (const n of [401, 402]) {
      const { index, texts } = await net.run(n, { ...others, open: leftAs(NOTHING) });
      assert.deepEqual(index.things, [], String(n));
      assert.ok(!texts.includes(ID), String(n));
    }
    // It comes back with its data.
    assert.equal((await net.run(403, { pages })).thing.title, 'New sensor 3f2b9c1e');
  });

  test('one that fails and sends nothing any more stays for as long as its data is there, with its errors, and one that still sends leaves after 30 days', async () => {
    const pages = { [urlOf(ID)]: typed() };
    const bad = { status: 'invalid', errors: [`OST-PAR-002 ${BAD}`], warnings: [], complete: true };
    const fails = async () => { throw new Error('HTTP 503'); };
    const silent = network('silent');
    await silent.run(0, { pages });
    for (const [n, given] of [[1, { open: leftAs(DATA) }], [31, {}], [400, {}],
      // No answer takes it off on no day.
      [401, { open: leftAs(DATA, { sends: fails }) }], [402, { open: leftAs(fails) }], [403, { open: fails }], [404, { listing: fails }], [405, { budgetMs: 0 }], [406, { pages: {} }]]) {
      const { thing, texts, catalog } = await silent.run(n, { pages, store: bad, open: leftAs(DATA, { sends: false }), ...given });
      assert.deepEqual([thing?.title, thing?.stale], ['New sensor 3f2b9c1e', true], String(n));
      assert.notEqual(thing.status, 'valid', String(n));
      if (n < 406) assert.deepEqual([thing.status, thing.errors, thing.invalid_since], ['invalid', ['OST-PAR-002'], day(1)], String(n));
      assert.deepEqual(childrenOf({ catalog }), [[urlOf(ID), 'New sensor 3f2b9c1e']], String(n));
      assert.doesNotMatch(texts, new RegExp(BAD, 'i'));
    }
    // It sends again and is still wrong.
    assert.deepEqual((await silent.run(407, { pages, store: bad })).index.things, []);
  });

  test('the end of the 30 days asks for a file of the last two days, only when they are over, and only of a Thing with data in this store', async () => {
    const other = 'https://store.example/net';
    const old = (id, url, more) => [id, { id, entry: `things/${id}.yaml`, collection: url, status: 'invalid', invalid_since: day(0), last_checked: day(39), ...more }];
    const ids = [1, 2, 3, 4, 5, 6].map((n) => `00000000-0000-4000-8000-00000000000${n}`);
    const [SENDS, SILENT, EMPTY, EARLY, AWAY, GOOD] = ids;
    const urls = ids.map((id) => urlOf(id, id === AWAY ? other : STORE));
    const history = { status: 'loaded', things: new Map([old(SENDS, urls[0]), old(SILENT, urls[1]), old(EMPTY, urls[2]), old(EARLY, urls[3], { invalid_since: day(11) }), old(AWAY, urls[4]), old(GOOD, urls[5], { status: 'valid', invalid_since: null })]) };
    const own = ids.map((id, n) => ({ name: `${id}.yaml`, id, entry: { collection: urls[n] }, errors: [] }));
    const asked = [];
    const open = leftAs((folder) => (folder.endsWith(EMPTY) ? { hasData: false, files: 1, isListed: true, isThere: true } : DATA), { sends: (folder, time) => { asked.push([folder.slice(6), new Date(time).toISOString()]); return folder.endsWith(SENDS); } });
    const given = { place: () => STORE, used: () => none, unlisted: () => [], lists: () => ({ hosted: {}, moving: {} }), ms: 1000, listing: folders(...ids.filter((id) => id !== AWAY)) };
    const { stays } = await deskThings(history, own, day(40), { ...given, open });
    assert.deepEqual(asked.sort(), [[SENDS, day(38)], [SILENT, day(38)]]);
    assert.deepEqual(ids.map((id, n) => stays({ id, url: urls[n] })), [false, true, false, true, false, true]);
    // The same while it is not known whom a person took out, which says nothing about an entry.
    const unknown = await deskThings(history, own, day(40), { ...given, open, used: () => { throw new Error('no full history'); } });
    assert.deepEqual([unknown.entries, unknown.stays({ id: SILENT, url: urls[1] }), unknown.stays({ id: AWAY, url: urls[4] })], [[], true, false]);
  });

  test('without the last index the root Catalog of the store says which Things to look at, also those that a listing lacks', async () => {
    const pages = { [urlOf(ID)]: typed() };
    const root = (...hrefs) => ({ body: Buffer.from(JSON.stringify({ type: 'Catalog', links: hrefs.map((href) => ({ rel: 'child', href, title: BAD })) })) });
    const linked = root(`./thing=${ID}/collection.json`, './thing=weather/collection.json', './other/catalog.json', `https://evil.example/thing=${MOVING}/collection.json`);
    const others = { listing: folders(MOVING), hosted: { [MOVING]: 1 }, used: () => ({ ended: [[MOVING, 1]], taken: [] }) };
    const fails = async () => { throw new Error('HTTP 503'); };
    for (const [n, given] of [{ ...others }, { listing: fails }, { listing: folders() }].entries()) {
      const { index, texts } = await network(`lost-${n}`).run(0, { pages, ...given, open: leftAs(DATA, { root: linked }) });
      assert.deepEqual(index.things.map((t) => [t.id, t.title, t.status]), [[ID, 'New sensor 3f2b9c1e', 'valid']], String(n));
      assert.doesNotMatch(texts, new RegExp(BAD, 'i'));
    }
    // One whose data is gone or that a person took out does not come in by its link.
    assert.deepEqual((await network('lost-gone').run(0, { ...others, open: leftAs(DATA, { root: linked }) })).index.things, []);
    assert.deepEqual((await network('lost-out').run(0, { pages, ...others, unlisted: () => [ID], open: leftAs(DATA, { root: linked }) })).index.things, []);
    // No such Catalog, one that is none and no answer change nothing else. With the last index it is not read.
    const given = { place: () => STORE, used: () => none, unlisted: () => [], lists: () => ({ hosted: {}, moving: {} }), ms: 30, listing: folders(ID) };
    const reads = [];
    const openWith = (read) => async () => ({ ...await leftAs(DATA)(), read: async (path) => { reads.push(path); return read(); } });
    for (const read of [() => undefined, () => ({ body: Buffer.from('<html>') }), () => ({ body: Buffer.from('{"links":{}}') }), fails, () => new Promise(() => {})]) {
      const { entries } = await deskThings({ status: 'missing', things: new Map() }, [], day(0), { ...given, open: openWith(read) });
      assert.deepEqual(entries.map(({ id }) => id), [ID]);
    }
    assert.deepEqual([...new Set(reads)], ['catalog.json']);
    await deskThings({ status: 'loaded', things: new Map() }, [], day(0), { ...given, open: openWith(() => undefined) });
    assert.equal(reads.length, 5);
  });

  test('a Catalog that this run writes after the check is no warning, and it is one when it is still behind in the next run', async () => {
    const file = (n) => `year=2026/month=12/day=0${n}/data_0315.json`;
    const behind = (n) => ({ ...good, reported: true, late: [{ what: `OST-LNK-002 ${file(n)}`, line: `OST-LNK-002 A title, 1 found, first ${file(n)}, x` }], warnings: [`OST-LNK-002 A title, 1 found, first ${file(n)}, x`, 'OST-FIL-001 x'] });
    const other = 'https://store.example/net';
    const net = network('late', { things: { [MOVING]: `collection: ${urlOf(MOVING, other)}\ncontact: octocat\n` } });
    const pages = { [urlOf(ID)]: typed(), [urlOf(MOVING, other)]: example(MOVING) };
    for (const [n, day_, said] of [[0, 1, []], [1, 2, []], [2, 3, []], [3, 3, ['OST-LNK-002']]]) {
      const { thing, index } = await net.run(n, { pages, store: behind(day_) });
      // The run with no last index says all that it sees.
      assert.deepEqual([thing.warnings, thing.catalogs_late], [[...(n === 0 ? ['OST-LNK-002'] : said), 'OST-FIL-001'], [`OST-LNK-002 ${file(day_)}`]], String(n));
      const theirs = index.things.find((t) => t.id === MOVING);
      assert.deepEqual([theirs.warnings.length, theirs.catalogs_late], [2, null]);
    }
  });

  test('one whose data files are gone leaves also when something else is still in its folder', async () => {
    const pages = { [urlOf(ID)]: typed() };
    for (const [what, given] of [
      ['a picture and Catalogs of the host', { open: leftAs({ ...NOTHING, files: 4 }) }],
      ['its Collection', { pages, open: leftAs({ hasData: false, files: 3, isListed: true, isThere: true }) }],
    ]) {
      const net = network(`rest-${what.length}`);
      await net.run(0, { pages });
      assert.deepEqual((await net.run(1, given)).index.things, [], what);
    }
  });

  test('a listing or an answer that fails, comes late or lacks a part takes no Thing off', async () => {
    const pages = { [urlOf(ID)]: typed() };
    const others = { listing: folders(MOVING), hosted: { [MOVING]: 1 } };
    const fails = async () => { throw new Error('HTTP 503'); };
    const late = () => new Promise(() => {});
    const cases = [
      ['the listing lacks it and its data is there', { ...others, open: leftAs(DATA) }],
      ['its folder gives no answer', { ...others, open: leftAs(fails) }], ['its folder answers late', { ...others, open: leftAs(late) }],
      ['the store cannot be opened', { ...others, open: fails }], ['the store opens late', { ...others, open: late }],
      ['the Collection is there and not listed', { ...others, open: leftAs({ ...NOTHING, isThere: true }) }],
      ['the Collection is listed and not there', { ...others, open: leftAs({ ...NOTHING, files: 1, isListed: true }) }],
      ['only one listing has the folder', { open: leftAs(NOTHING) }], ['only the other one has it', { ...others, open: leftAs({ ...NOTHING, files: 2 }) }],
      // Without a usable listing of the store no folder is asked for.
      ['no listing', { listing: fails, open: leftAs(NOTHING) }], ['a late listing', { listing: late, open: leftAs(NOTHING) }], ['an empty one', { listing: folders(), open: leftAs(NOTHING) }],
      ['one with none of our own', { listing: folders('00000000-0000-4000-8000-000000000001'), hosted: { [MOVING]: 1 }, open: leftAs(NOTHING) }],
    ];
    // Asked of the part that decides, since a whole build for each takes long.
    const history = { status: 'loaded', things: new Map([[ID, { id: ID, entry: null, collection: urlOf(ID) }]]) };
    for (const [what, given] of cases) {
      const { entries, gone } = await deskThings(history, [], day(1), { place: () => STORE, used: () => none, unlisted: () => [], lists: () => ({ hosted: given.hosted ?? {}, moving: {} }), ms: 30, listing: folders(ID), ...given });
      assert.ok(entries.some(({ id }) => id === ID), what);
      assert.equal(gone.size, 0, what);
    }
    // And two of them in the build, where its Collection gives no answer either. It is linked with what was known and its 30 days begin.
    for (const n of [1, 9]) {
      const net = network(`kept-${n}`);
      await net.run(0, { pages });
      assert.equal((await net.run(1, { pages, ...cases[n][1] })).thing.status, 'valid', cases[n][0]);
      const { thing } = await net.run(2, cases[n][1]);
      assert.deepEqual([thing?.title, thing?.status, thing?.stale], ['New sensor 3f2b9c1e', 'unreachable', true], cases[n][0]);
    }
  });

  test('a Thing with an entry leaves too when its data and its Collection are gone, and comes back with them', async () => {
    const pages = { [urlOf(ID)]: example(ID), [urlOf(MOVING)]: typed(MOVING) };
    const used = () => ({ ended: [], taken: [ID, MOVING] });
    const net = network('entry-gone', { things: Object.fromEntries([ID, MOVING].map((id) => [id, `collection: ${urlOf(id)}\ncontact: octocat\n`])) });
    const both = { pages, used, listing: folders(ID, MOVING) };
    const first = await net.run(0, both);
    assert.deepEqual(first.index.things.map((t) => t.title).sort(), [`${BAD} title`, example(ID).title].sort());
    const gone = { used, pages: { [urlOf(MOVING)]: typed(MOVING) }, listing: folders(MOVING), open: leftAs((folder) => (folder === `thing=${ID}` ? NOTHING : DATA)) };
    for (const n of [1, 2]) {
      const { index, texts } = await net.run(n, gone);
      assert.deepEqual(index.things.map((t) => t.id), [MOVING], String(n));
      assert.ok(!texts.includes(ID), String(n));
    }
    // With its Collection there it stays, since an entry can come before the first data.
    const empty = await net.run(3, { ...both, open: leftAs({ hasData: false, files: 1, isListed: true, isThere: true }) });
    assert.equal(empty.index.things.length, 2);
    // No answer keeps it, with what went wrong.
    const silent = await net.run(4, { ...gone, open: leftAs(async () => { throw new Error('HTTP 503'); }) });
    assert.deepEqual([silent.thing.entry, silent.thing.status, silent.thing.stale], [`things/${ID}.yaml`, 'unreachable', true]);
    // The store of another owner is not asked.
    const other = 'https://store.example/net';
    const away = network('entry-away', { things: { [ID]: `collection: ${urlOf(ID, other)}\ncontact: octocat\n` } });
    const asked = [];
    const { thing } = await away.run(0, { pages: { [urlOf(ID, other)]: example(ID) }, listing: folders(MOVING), open: leftAs((folder) => { asked.push(folder); return NOTHING; }) });
    assert.deepEqual([thing.status, asked], ['valid', []]);
  });

  test('only a full and equal answer says that the data of a Thing was deleted', () => {
    const answers = [true, false];
    const isGone = [];
    for (const hasData of [...answers, undefined]) for (const files of [0, 2]) for (const isListed of answers) for (const isThere of answers) for (const isFolder of answers) for (const hasEntry of answers) {
      // An empty folder lists no Collection.
      if (files === 0 && isListed) continue;
      if (isDeleted({ hasData, files, isListed, isThere }, { isFolder, hasEntry })) isGone.push([files, isListed, isThere, isFolder, hasEntry].map(Number).join(' '));
    }
    // files, isListed, isThere, isFolder, hasEntry
    assert.deepEqual(isGone, ['0 0 0 0 1', '0 0 0 0 0', '2 1 1 1 0', '2 0 0 1 1', '2 0 0 1 0']);
  });

  test('without a listing the Things of the last index are looked at, and a person still takes one out', async () => {
    const pages = { [urlOf(ID)]: typed() };
    const listing = async () => { throw new Error('HTTP 503'); };
    const net = network('no-listing');
    await net.run(0, { pages });
    assert.equal((await net.run(1, { pages, listing })).thing.title, 'New sensor 3f2b9c1e');
    // Without the time for it, it stays as the last index has it.
    const late = await net.run(2, { pages, listing, budgetMs: 0 });
    assert.deepEqual([late.thing.title, late.thing.last_checked, late.thing.status], ['New sensor 3f2b9c1e', day(1), 'valid']);
    assert.deepEqual((await net.run(3, { pages, listing, unlisted: () => [ID] })).index.things, []);
    // Only what stands in the index as such a Thing of this store counts.
    const things = [{ id: ID, entry: null, collection: urlOf(ID) }, { id: MOVING, entry: null, collection: urlOf(MOVING, 'https://evil.example') }, { id: 'x', entry: 'things/x.yaml', collection: urlOf('x') }, { id: 'y', collection: urlOf('y') }];
    assert.deepEqual(foldersOfIndex({ things: new Map(things.map((t) => [t.id, t])) }, STORE), [`thing=${ID}`]);
  });

  test('a listing with none of our own Things is no listing, and the Things of the last index stay', async () => {
    const pages = { [urlOf(ID)]: typed() };
    const other = 'https://store.example/net';
    const [NEW, OLD] = ['00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002'];
    const last = { things: new Map([[ID, { id: ID, entry: null, collection: urlOf(ID) }]]) };
    const ownIn = (store) => [{ id: MOVING, entry: { collection: urlOf(MOVING, store) } }, { id: 'x', errors: ['no entry'] }];
    for (const [given, isGood] of [
      // Nothing at all, when we have a Thing of our own there or the last index has one of the desk.
      [{ folders: [] }, false], [{ folders: ['_probe', 'openaq'] }, false], [{ folders: [], history: { things: new Map() } }, true],
      [{ folders: [], history: { things: new Map() }, hosted: { [MOVING]: 1 } }, false],
      // One of ours has to be in it, by hosted.json or by an entry with this store.
      [{ folders: [`thing=${NEW}`], hosted: { [MOVING]: 1 } }, false], [{ folders: [`thing=${NEW}`], entries: ownIn(STORE) }, false], [{ folders: [`thing=${NEW}`], entries: ownIn(other) }, true],
      [{ folders: [`thing=${MOVING}`], hosted: { [MOVING]: 1, [OLD]: 1 } }, true],
    ]) assert.equal(isListing({ store: STORE, hosted: {}, entries: [], history: last, ...given }), isGood, JSON.stringify(given));
    const net = network('empty', { things: { [MOVING]: `collection: ${urlOf(MOVING)}\ncontact: octocat\n` } });
    const given = { pages, used: () => ({ ended: [], taken: [MOVING] }) };
    assert.equal((await net.run(0, { ...given, listing: folders(ID, MOVING) })).thing.status, 'valid');
    const { thing } = await net.run(1, { ...given, listing: folders(NEW) });
    assert.deepEqual([thing.status, thing.last_checked], ['valid', day(1)]);
    // A network with no Thing yet has an empty store.
    assert.deepEqual((await network('empty-new').run(0, { listing: folders() })).index.things, []);
  });

  test('their rows are read too, and those of an entry are not', async () => {
    const other = 'https://store.example/net';
    const modes = {};
    const store = (url, mode) => { modes[url] = mode; return mode === 'deep' ? { status: 'invalid', errors: ['OST-PQT-001 a page'], warnings: [], complete: true } : good; };
    const { index } = await network('deep', { things: { [MOVING]: `collection: ${urlOf(MOVING, other)}\ncontact: octocat\n` } }).run(0, { pages: { [urlOf(MOVING, other)]: example(MOVING), [urlOf(ID)]: typed() }, store });
    assert.deepEqual(modes, { [urlOf(MOVING, other)]: undefined, [urlOf(ID)]: 'deep' });
    assert.deepEqual(index.things.map((t) => [t.id, t.status]), [[MOVING, 'valid']]);
  });

  test('those in the list have their turn before those that are in no list yet', async () => {
    const net = network('turns');
    const pages = { [urlOf(ID)]: typed() };
    await net.run(0, { pages });
    const faulty = Array.from({ length: 30 }, (_, n) => `00000000-0000-4000-8000-0000000000${n + 10}`);
    for (const n of [1, 2]) {
      const { asked } = await net.run(n, { pages, listing: folders(...faulty, ID) });
      assert.equal(asked.filter((url) => url.startsWith(STORE))[0], urlOf(ID), String(n));
    }
  });

  test('the entries come first, and these Things get the time that is left', async () => {
    const other = 'https://store.example/net';
    const net = network('order', { things: { [MOVING]: `collection: ${urlOf(MOVING, other)}\ncontact: octocat\n` } });
    const { asked } = await net.run(0, { pages: { [urlOf(MOVING, other)]: example(MOVING), [urlOf(ID)]: typed() } });
    const of = (url) => asked.indexOf(url);
    assert.ok(of(urlOf(MOVING, other)) >= 0 && of(urlOf(MOVING, other)) < of(urlOf(ID)));
  });

  test('only the folder of a Thing that no person had in hand gives an entry', () => {
    const [A, B, C, D] = [1, 2, 3, 4].map((n) => `00000000-0000-4000-8000-00000000000${n}`);
    const entries = deskEntries({
      folders: [...[D, A, B, C, A].map((id) => `thing=${id}`), 'thing=x', `thing=${ID.toUpperCase()}`, `x/thing=${ID}`, '_probe', 'openaq'], store: STORE,
      used: { ended: [[A, 5]], taken: [B] }, unlisted: [C],
    });
    assert.deepEqual(entries, [{ name: null, id: D, entry: { collection: urlOf(D) }, errors: [] }]);
    assert.equal(neutralTitle(D), 'New sensor 00000000');
    // An entry of a person goes through as it is.
    const thing = { entry: 'things/x.yaml', status: 'invalid', errors: [BAD] };
    assert.equal(shownOf(thing), thing);
  });

  test('the list of those taken out is in order and holds UUIDs only, and the build has the past that it needs', () => {
    const hosted = Object.keys(readHosted());
    for (const id of readUnlisted()) assert.ok(!hosted.includes(id), id);
    assert.equal(readFileSync(UNLISTED_FILE, 'utf8'), unlistedText(readUnlisted()));
    const file = join(scratch, 'unlisted.json');
    for (const text of ['{}', '[1]', '["x"]\n', `["${ID}"]`, `[\n  "${MOVING}",\n  "${ID}"\n]\n`, `[\n  "${ID}",\n  "${ID}"\n]\n`, '[', JSON.stringify([ID.toUpperCase()], null, 2)]) {
      writeFileSync(file, text);
      assert.throws(() => readUnlisted(file), undefined, text);
    }
    writeFileSync(file, unlistedText([MOVING, ID]));
    assert.deepEqual(readUnlisted(file), [ID, MOVING]);
    assert.ok(existsSync(UNLISTED_FILE));
    const { jobs } = YAML.parse(readFileSync(join(ROOT, '.github/workflows/publish.yml'), 'utf8'));
    assert.equal(jobs.build.steps.find((s) => s.uses?.startsWith('actions/checkout@')).with['fetch-depth'], 0);
  });
});
