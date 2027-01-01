#!/usr/bin/env node
// Checks every entry and writes the network site into _site/, or the folder after --out.
// catalog.json, README.md, AGENTS.md, index.json, index.html, favicon.ico, brand/, admin/ when the repository has one, and
// a folder with an index.html for each other language of intake/public/lang/.
// A Thing that fails its check stays in index.json with its status and errors, and leaves catalog.json after 30 days.
// A Thing that got its place from the desk is in it with no entry and a neutral name, docs/hosting.md#the-public-list.
// An entry that points at a place for tests is left out of all of it, docs/environments.md.
// SITE_URL, when set, is where the site is published. The build reads the last index.json there and names it in catalog.json,
// and the pages name each other and the Portolan browser with it.
// FORM_SIGN_IN, when true, says that the sign in of admin/ works, and the page then links to it.
// FORM_GUEST, when true, says that the guest page of the intake Worker works, and the start page of admin/ then links to
// admin/guest.html, the form without an account.
// With --dev <folder> it is about a folder of development, docs/environments.md. It has no entries, so the Things are those that lie in
// the folder, and the site has no address, no history and no form.
// A Thing that fails does not fail the build, since the store of one owner must not stop the network. A Catalog that is not valid does, and so does a last
// index.json that gives any fault but 404, docs/output.md#the-30-days. Nothing is written then. WITHOUT_LAST_INDEX, when true, lets it go on in that case too.
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { adminErrors, brandErrors, withGuestLink } from './lib/admin.mjs';
import { BUDGET_MS, checkThings, stacErrors } from './lib/collection.mjs';
import { developmentStore, entriesIn, foldersOf, readStore } from './lib/development.mjs';
import { entryNames, readEntry } from './lib/entry.mjs';
import { HistoryUnread, isOverdue, lastRead, loadHistory, siteOf } from './lib/history.mjs';
import { listsOf, readSettings } from './lib/hosting.mjs';
import { LANGUAGES, readLanguages } from './lib/languages.mjs';
import { deskEntries, foldersOfIndex, foldersOfRoot, isDeleted, isListing, readUnlisted } from './lib/listed.mjs';
import { buildCatalog, buildIndex, indexText, isCarried, renderAgents, renderPages, renderReadme } from './lib/network.mjs';
import { PLACES } from './lib/places.mjs';
import { ROOT, loadSpec } from './lib/spec.mjs';
import { checkStore, selfTest } from './lib/store.mjs';
import { complain, printable, say } from './lib/text.mjs';
import { usedThings } from './lib/used.mjs';

// The font and the pictures that the page and the form both use.
const BRAND = join(ROOT, 'brand');

export const build = async ({ things, out, admin, brand = BRAND, languages = LANGUAGES, now, site, form = false, guest = false, mayLose = false, desk = async () => ({ entries: [] }), options }) => {
  const hasAdmin = existsSync(admin);
  const changed = [...brandErrors(brand), ...(hasAdmin ? adminErrors(admin) : [])];
  if (changed.length > 0) throw new Error(changed.join(', '));
  const texts = readLanguages(languages);
  const spec = await loadSpec();
  await selfTest(spec);
  // First, since it says which Things were read longest ago. It throws when it cannot be read, and then no Thing is read and out stays as it is.
  const history = await loadHistory(site, { ...options, mayLose });
  const entries = entryNames(things).map((name) => readEntry(things, name));
  const given = { shuffle: now, lastRead: (entry) => lastRead(entry, history, now), ...options };
  const end = Date.now() + (options?.budgetMs ?? BUDGET_MS);
  const checked = await checkThings(entries, spec, given);
  // After the entries and with the time that they left, so many new Things take none from those. Without time each one stays as the last index has it.
  // Those in the last index come before those that are in no list yet, so many that never get good keep no listed one from its turn. Their rows are read
  // too, as in the daily check of the shared store, so none comes in that this one finds at fault.
  const { entries: own, lists, gone = new Set(), stays = () => false, isOurs = () => false } = await desk(history, entries, now);
  const store = options?.store ?? checkStore;
  if (own.length > 0) {
    checked.push(...await checkThings(own, spec, {
      ...given, lists, budgetMs: Math.max(0, end - Date.now()), store: (url, pins, more) => store(url, pins, { ...more, mode: 'deep' }),
      lastRead: (entry) => (history.things.has(entry.id) ? given.lastRead(entry) : Number.MAX_SAFE_INTEGER),
    }));
  }
  // A test never shows in the public list, not even as a Thing that fails and not for the 30 days of one that did pass.
  // Neither does one whose data was deleted from the shared store.
  const results = checked.filter(({ misplaced, id }) => !misplaced && !gone.has(id));
  for (const { name, id, errors: [why] } of checked.filter(({ misplaced }) => misplaced)) {
    say(`left out ${name ?? `thing=${id}`}, ${why}`);
    if (name !== null && process.env.GITHUB_ACTIONS) console.log(`::error title=Entry left out::${printable(name).replaceAll('%', '%25')} is not in the right place, see the log of the build step`);
  }
  const index = buildIndex(results.map((result) => ({ ...result, stays: stays(result), isOurs: isOurs(result) })), spec, now, history);
  const catalog = buildCatalog(index, spec, site);
  const errors = await stacErrors(catalog, spec);
  if (errors.length > 0) throw new Error(`the network Catalog is not valid, ${errors.join(', ')}`);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const json = (doc) => `${JSON.stringify(doc, null, 2)}\n`;
  for (const [name, text] of Object.entries({
    'catalog.json': json(catalog),
    'index.json': indexText(index),
    'README.md': renderReadme(catalog, spec.portolan),
    'AGENTS.md': renderAgents(catalog),
    ...renderPages(index, texts, { form: form && hasAdmin, site }),
  })) {
    mkdirSync(dirname(join(out, name)), { recursive: true });
    writeFileSync(join(out, name), text);
  }
  const copy = (from, name) => cpSync(from, join(out, name), { recursive: true, filter: (path) => basename(path) !== '.DS_Store' });
  copy(brand, 'brand');
  // Browsers ask for this address on their own, also when they show a JSON file.
  copy(join(brand, 'favicon.ico'), 'favicon.ico');
  if (hasAdmin) copy(admin, 'admin');
  if (hasAdmin && guest) writeFileSync(join(out, 'admin/index.html'), withGuestLink(readFileSync(join(admin, 'index.html'), 'utf8')));
  return index;
};

const sharedStore = () => {
  const { UPSTREAM, BUCKET, PREFIX } = readSettings();
  return `${UPSTREAM}/${BUCKET}/${PREFIX}`;
};
const openShared = (store) => readStore(store, { development: false });
// What a store said in time. A fault and a late answer are an error.
const inTime = (answer, ms) => {
  let timer;
  return Promise.race([answer(), new Promise((_, fail) => { timer = setTimeout(() => fail(new Error('it took too long')), ms); })]).finally(() => clearTimeout(timer));
};
// Asks the shared store for the folder of each of these Things alone. gone has those whose data was deleted, and ending those whose 30 days end as
// for any other, since their board still sends. No fault, no late answer and none that lacks a part puts one into either.
const LOOKS = 8;
const SILENT_MS = 2 * 86_400_000;
const lookAt = async (things, folders, open, { history, now, warn, ms }) => {
  const [gone, ending, answered, waiting, there] = [new Set(), new Set(), new Set(), [...things], new Set(folders)];
  const ask = async (at) => {
    for (let thing = waiting.shift(); thing; thing = waiting.shift()) {
      const { id, name, entry } = thing;
      const folder = `thing=${id}`;
      try {
        const left = await at.leftIn(folder);
        if (isDeleted(left, { isFolder: there.has(folder), hasEntry: name !== null })) gone.add(id);
        // A Collection with no data is nothing to keep either.
        else if (isOverdue({ id, url: entry.collection }, history, now) && (left.hasData ? await at.sentSince(folder, Date.parse(now) - SILENT_MS) : left.isListed && left.isThere)) ending.add(id);
        answered.add(id);
      } catch { /* It stays, and the line below counts it. */ }
    }
  };
  await inTime(async () => {
    const at = await open();
    await Promise.all(Array.from({ length: LOOKS }, () => ask(at)));
  }, ms).catch(() => {});
  // After the time no new question starts, and the copies keep out what comes late.
  waiting.length = 0;
  if (answered.size < things.length) warn(`the shared store did not answer for ${things.length - answered.size} Things, so they stay`);
  return { gone: new Set(gone), ending: new Set(ending) };
};

// The Things of the desk in the shared store, docs/hosting.md#the-public-list. No fault here stops the build. Without a listing those of the last index are
// looked at, and when it is not known whom a person took out, none is shown. One of the last index that a listing lacks is looked at too, and it leaves only
// when its data is surely deleted. gone has those with an entry for which this holds. stays says for which Things the 30 days do not end, docs/output.md#the-30-days,
// and isOurs those whose Catalogs the same run of the workflow writes after this build.
export const deskThings = async (history, own, now, { place = sharedStore, listing = (store) => foldersOf(store, { development: false }), open = openShared, used = usedThings, unlisted = readUnlisted, lists = listsOf, ms = 60_000 } = {}) => {
  const warn = (text, title = 'Things with no entry') => {
    say(`warning, ${text}`);
    if (process.env.GITHUB_ACTIONS) console.log(`::warning title=${title}::${printable(text).replaceAll('%', '%25')}`);
  };
  let store;
  let ending = new Set();
  const addressIn = (id) => `${store}/thing=${id}/collection.json`;
  const isOurs = ({ id, url }) => url === addressIn(id);
  const stays = (result) => isOurs(result) && !ending.has(result.id);
  try {
    store = place();
    const known = { store, used: used(), unlisted: unlisted() };
    const { hosted, moving } = lists();
    const listed = async () => {
      const folders = await listing(store);
      if (!isListing({ folders, store, hosted, entries: own, history })) throw new Error('it has none of our Things in it');
      return folders;
    };
    const last = foldersOfIndex(history, store);
    const [folders, linked = []] = await Promise.all([
      inTime(listed, ms).catch((e) => warn(`the shared store gave no usable listing, ${e.message}. Those of the last index are looked at`)),
      history.status === 'loaded' ? [] : inTime(async () => foldersOfRoot(await (await open(store)).read('catalog.json')), ms).catch((e) => warn(`the root Catalog of the shared store could not be read, ${e.message}`)),
    ]);
    let entries = deskEntries({ folders: [...folders ?? [], ...last, ...linked], ...known });
    let gone = new Set();
    // Without a usable listing nobody knows enough to say that a Thing is gone. One that is in no list yet needs no look, since it comes in with data only.
    if (folders) {
      const inIndex = new Set(last);
      const things = [...own.filter(({ id, entry }) => entry?.collection === addressIn(id)), ...entries.filter(({ id }) => inIndex.has(`thing=${id}`))];
      if (things.length > 0) ({ gone, ending } = await lookAt(things, folders, () => open(store), { history, now, warn, ms }));
      for (const { name, id } of things.filter((thing) => gone.has(thing.id))) {
        if (name === null) say(`thing=${id} leaves the list, it has no data`);
        else warn(`things/${name} is not in the list, it has no data and no Collection. A pull request can take the file out`, 'Entry with no data');
      }
      entries = entries.filter(({ id }) => !gone.has(id));
    }
    // The desk gives a place to a Thing that does not move only, so each of these is one with no yes for that.
    return { entries, gone, stays, isOurs, lists: { hosted: { ...hosted, ...Object.fromEntries(entries.map(({ id }) => [id, 1])) }, moving } };
  } catch (e) {
    warn(`no Thing without an entry is shown in this run, ${e.message}`);
    return { entries: [], stays, isOurs };
  }
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { out: { type: 'string' }, dev: { type: 'string' } } });
  const isDev = values.dev !== undefined;
  const out = values.out ? resolve(process.env.INIT_CWD ?? process.cwd(), values.out) : join(ROOT, isDev ? 'artifacts/development-site' : '_site');
  if (isDev && !PLACES.development.folders.includes(values.dev)) {
    complain(`--dev needs a folder of development, ${PLACES.development.folders.join(', ')}`);
    process.exit(2);
  }
  // The output folder is deleted first, so it may only be new, empty or an earlier build.
  if (existsSync(out) && !existsSync(join(out, 'index.json'))) {
    complain(`${out} exists and is not an earlier build`);
    process.exit(2);
  }
  const now = new Date().toISOString();
  const buildDevelopment = async () => {
    const store = developmentStore(values.dev);
    const things = mkdtempSync(join(tmpdir(), 'opensensor-development-'));
    try {
      entriesIn(things, store, await foldersOf(store));
      return await build({ things, out, admin: join(things, 'none'), now, options: { side: 'development' } });
    } finally {
      rmSync(things, { recursive: true, force: true });
    }
  };
  const index = isDev ? await buildDevelopment() : await build({
    things: join(ROOT, 'things'), out, admin: join(ROOT, 'admin'), now,
    site: siteOf(process.env.SITE_URL), form: process.env.FORM_SIGN_IN === 'true', guest: process.env.FORM_GUEST === 'true', mayLose: process.env.WITHOUT_LAST_INDEX === 'true',
    desk: deskThings,
  }).catch((e) => {
    if (!(e instanceof HistoryUnread)) throw e;
    complain(e.message);
    if (process.env.GITHUB_ACTIONS) console.log(`::error title=History::${printable(e.message).replaceAll('%', '%25')}`);
    process.exit(1);
  });
  const { things, history } = index;
  if (history.message) {
    say(`warning, ${history.message}`);
    if (process.env.GITHUB_ACTIONS && history.status !== 'off') console.log(`::warning title=History::${printable(history.message).replaceAll('%', '%25')}`);
  }
  let unread = 0;
  for (const { id, entry: file, status, errors, warnings, stale, store_checked: checked, last_checked: read } of things) {
    const entry = file ?? `thing=${id}, with no entry`;
    const late = status === 'unread' || isCarried({ last_checked: read }, index);
    if (late) unread += 1;
    say(`${status} ${entry}${stale ? ', still linked' : ''}${late ? `, not read in this run, last read ${read ?? 'never'}` : ''}`);
    for (const error of errors) say(`  ${error}`);
    for (const warning of warnings) say(`  warning, ${warning}`);
    if (checked !== read) say(`  store last checked in full, ${checked ?? 'never'}`);
    if (status !== 'valid' && process.env.GITHUB_ACTIONS) {
      console.log(`::warning title=${status} Thing::${printable(entry).replaceAll('%', '%25')} is ${status}, see the log of the build step`);
    }
  }
  if (unread > 0) {
    const message = `${unread} of ${things.length} Things were not read, the time for this run was used up. The next run starts with them`;
    say(`warning, ${message}`);
    if (process.env.GITHUB_ACTIONS) console.log(`::warning title=Not read::${message}`);
  }
  const linked = things.filter((t) => t.status === 'valid' || t.stale).length;
  say(`${things.length} Things, ${linked} linked in the Catalog. Written to ${out}`);
  // A listing that got no answer still runs, and would keep the process alive.
  process.exit();
}
