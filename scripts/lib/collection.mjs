// Checks one Thing Collection. The rules are those of stac-opensensor at the commit in spec.json.
//   stac-node-validator, from the lock file of that commit, checks STAC 1.1.0 and every extension schema.
//   validateDocument of its scripts/checks.mjs checks the profile.
// This file adds only that the document is a STAC 1.1.0 Collection with the id of the entry file, and that it belongs
// to the address the entry names. A Collection that passes is then checked with its store, see store.mjs.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { withCell } from './facts.mjs';
import { OutOfTime, Unreachable, fetchDocument } from './fetch.mjs';
import { listsOf, movingError } from './hosting.mjs';
import { addressError, storeError } from './places.mjs';
import { checkStore, notChecked, placeOf } from './store.mjs';

// A check can take the square of the length of a list, so a document of 1 MiB could run for hours. The largest known
// Collection has about 1500 values, and 50 in its longest list. A document that stays under these numbers and is still
// slow is stopped after ms in the thread of document.mjs, and after stacMs in stac-node-validator.
export const CHECK_LIMITS = { values: 20_000, items: 1_000, ms: 20_000, stacMs: 60_000 };

// Runs stac-node-validator on one document with local schemas only. The proxy is a closed port, so a schema that is
// not in spec.json is an error and never a request to an address the document chose.
export const stacErrors = async (doc, spec, ms = CHECK_LIMITS.stacMs) => {
  const unknown = (Array.isArray(doc.stac_extensions) ? doc.stac_extensions : []).filter((url) => !spec.stacSchemas.has(url));
  if (unknown.length > 0) return unknown.map((url) => `stac_extensions names ${url}, which spec.json does not have`);
  const folder = mkdtempSync(join(tmpdir(), 'opensensor-registry-'));
  try {
    const file = join(folder, 'document.json');
    const config = join(folder, 'config.json');
    writeFileSync(file, JSON.stringify(doc));
    writeFileSync(config, JSON.stringify({ schemaMap: [...spec.stacSchemas].map(([url, path]) => `${url}=${path}`) }));
    const cli = join(spec.folder, 'node_modules/stac-node-validator/bin/cli.js');
    const nowhere = 'http://127.0.0.1:9';
    const { error, output } = await new Promise((done) => {
      execFile(process.execPath, [cli, file, '--config', config], {
        timeout: ms,
        killSignal: 'SIGKILL',
        maxBuffer: 16 * 1024 * 1024,
        env: { PATH: process.env.PATH, HTTP_PROXY: nowhere, HTTPS_PROXY: nowhere, http_proxy: nowhere, https_proxy: nowhere },
      }, (e, stdout, stderr) => done({ error: e, output: `${stdout}\n${stderr}` }));
    });
    if (!error) return [];
    const lines = output.split('\n').map((l) => l.trim()).filter((l) => /^--- |^(instancePath|message):/.test(l));
    return [`stac-node-validator, ${lines.slice(0, 12).join(' ').slice(0, 1500) || error.message}`];
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
};

// What the document must be before anything else looks at it.
const shapeError = (doc) => {
  if (doc?.type !== 'Collection') return 'the document is not a STAC Collection';
  // stac-node-validator reads a document with one of these lists as an answer of an API. It then checks the members
  // and not the document, and passes an empty list.
  const list = ['collections', 'features'].find((key) => Object.hasOwn(doc, key));
  if (list) return `a Collection has no ${list}`;
  return doc.stac_version === '1.1.0' ? undefined : 'stac_version is not 1.1.0';
};

// Counts the values without recursion, since a deep document overflows the stack.
export const sizeError = (doc, { values, items }) => {
  const open = [doc];
  for (let count = 1; open.length > 0;) {
    const value = open.pop();
    if (typeof value !== 'object' || value === null) continue;
    const inside = Array.isArray(value) ? value : Object.values(value);
    if (inside.length > items) return `a list or an object of the document has more than ${items} items`;
    count += inside.length;
    if (count > values) return `the document has more than ${values} values`;
    // One by one, since a long list as arguments overflows the stack.
    for (const item of inside) open.push(item);
  }
  return undefined;
};

// Runs document.mjs in a thread of its own, since only another thread can be stopped while it computes.
const checkDocument = async (id, url, doc, spec, ms) => {
  const worker = new Worker(new URL('./document.mjs', import.meta.url), {
    workerData: { id, url, doc, folder: spec.folder }, resourceLimits: { maxOldGenerationSizeMb: 512 },
  });
  let timer;
  try {
    return await new Promise((done, fail) => {
      timer = setTimeout(() => done({ errors: [`the checks of the document took longer than ${ms / 1000} seconds`], late: true }), ms);
      worker.once('message', done).once('error', fail).once('exit', () => fail(new Error('its check ended with no answer')));
    });
  } finally {
    clearTimeout(timer);
    await worker.terminate();
  }
};

// All that is computed from one Collection. It reads no network and no store, so one document gives one answer unless a
// limit of CHECK_LIMITS stops it.
export const checkCollection = async (id, url, doc, spec, limits) => {
  const { errors, late, ...rest } = await checkDocument(id, url, doc, spec, limits.ms);
  return { ...rest, errors: late ? errors : [...errors, ...await stacErrors(doc, spec, limits.stacMs)] };
};

// A fault of the check itself is ours and never marks the Thing.
const storeOf = async (store, url, spec, options, collection) => {
  try {
    return await store(url, spec, { deadline: options?.deadline, thumbnail: collection.assets?.thumbnail?.href });
  } catch (e) {
    return notChecked(e.message, true);
  }
};

// seen has what has to stay known also when a check throws.
const readThing = async ({ name, id, entry, errors }, spec, options, seen) => {
  const result = { name, id, url: entry?.collection, status: 'invalid', errors: [...errors] };
  if (errors.length > 0) return result;
  // misplaced keeps an entry of a test out of the whole output, see build.mjs. Any other fault only marks its Thing.
  const misplaced = (error) => ({ ...result, errors: [error], misplaced: true });
  const elsewhere = addressError(id, entry.collection, options?.side);
  if (elsewhere) return misplaced(elsewhere);
  let collection;
  try {
    collection = JSON.parse((await fetchDocument(entry.collection, options)).toString('utf8'));
  } catch (e) {
    result.status = e instanceof OutOfTime ? 'unread' : e instanceof Unreachable ? 'unreachable' : 'invalid';
    result.errors.push(`${entry.collection}, ${e.message}`);
    return result;
  }
  // Also of a Collection with a fault, so that no place from before it moved is shown for it, see buildIndex.
  if (collection?.['opensensor:mobility'] === 'moving') result.moves = seen.moves = true;
  const limits = { ...CHECK_LIMITS, ...options?.checkLimits };
  const wrong = shapeError(collection) ?? sizeError(collection, limits);
  if (wrong) return { ...result, errors: [wrong] };
  const foreign = storeError(collection, options?.side);
  if (foreign) return misplaced(foreign);
  const unasked = movingError(id, collection, options?.lists ?? listsOf(options?.side));
  if (unasked) return { ...result, errors: [unasked] };
  // Only code that calls checkThing can give another check. The tests give one that runs checkCollection once for each
  // document. Neither an entry, a document nor the environment reaches it.
  const { errors: found, facts, factsError, notes } = await (options?.checkCollection ?? checkCollection)(id, entry.collection, collection, spec, limits);
  result.errors.push(...found);
  if (result.errors.length === 0 && factsError) result.errors.push(factsError);
  if (result.errors.length > 0) return result;
  // The deeper check of the store, its File Items and Parquet files. The pull request check and the daily build use it.
  // It has its own process and time limit. options.store is a stand in in most tests.
  const store = options?.store ?? checkStore;
  const { status, errors: broken, warnings, ...how } = await storeOf(store, entry.collection, spec, options, collection);
  const checked = { ...result, status, errors: broken, warnings, storeChecked: how.complete === true, store: how };
  if (status !== 'valid') return checked;
  const place = placeOf(how, facts.updated, spec);
  return { ...checked, collection, facts: withCell(facts, place.cell), notes, placeKnown: place.known };
};

// Reads and checks one entry. The status is valid, invalid, unreachable, or unread when the time of the run ended first,
// which is no fault of the Thing. The Collection and its facts are given only when valid. store is there only when the
// store had its turn, and says how its check went, see verdictOf in store.mjs. It never throws, since the owner of one
// store must not be able to stop the build of the network.
export const checkThing = async (entry, spec, options) => {
  let result;
  const seen = {};
  try {
    result = await readThing(entry, spec, options, seen);
  } catch (e) {
    result = { ...seen, name: entry.name, id: entry.id, url: entry.entry?.collection, status: 'invalid', errors: [`the document cannot be read as a Thing, ${e.message}`] };
  }
  // Bounded, since a hostile document can make the checks repeat its own text.
  const bounded = (texts = []) => texts.slice(0, 50).map((e) => String(e).slice(0, 1500));
  return { ...result, errors: bounded(result.errors), warnings: bounded(result.warnings) };
};

export const BUDGET_MS = 10 * 60_000;
// How long after the first round the Things that were just sending are looked at again. All of them wait together, so many cost no more than one.
export const AGAIN_MS = 45_000;
const PARALLEL = 8;

// Checks all entries, a few at a time. No read of a Collection goes on after the budget. The checks of one read just
// before that can still add ms and stacMs of CHECK_LIMITS. A check of a store that runs at that time ends within graceMs
// of STORE_LIMITS, and none starts later. A Thing whose Collection was not read in time is unread. A store not checked
// in time is a warning.
// lastRead gives for an entry when it last had its turn, in ms, and the one that waits longest comes first. shuffle is a text
// that is another one in each run. It sets the order of those that were last read at the same time.
// A Thing that was just sending, see onItsWay in store.mjs, gets a second look after all had their first, and that one counts. The first one stays
// when there is no time for another or when that one got no answer. It sets no mark.
// check is checkThing, or one that looks at a Thing in another way and never throws either.
export const checkThings = async (entries, spec, { budgetMs = BUDGET_MS, shuffle, lastRead = () => 0, check = checkThing, againMs = AGAIN_MS, ...options } = {}) => {
  const deadline = Date.now() + budgetMs;
  // Read here, so that a fault in our own lists stops the run and marks no Thing.
  const lists = options.lists ?? listsOf(options.side);
  const results = [];
  const rank = ({ name, id }) => (shuffle ? createHash('sha256').update(`${shuffle} ${name ?? id}`).digest('hex') : '');
  const order = [...entries.entries()].map(([at, entry]) => ({ at, entry, read: lastRead(entry), rank: rank(entry) }));
  order.sort((a, b) => a.read - b.read || (a.rank < b.rank ? -1 : Number(a.rank > b.rank)));
  const round = async (some, work) => {
    const queue = some.values();
    await Promise.all(Array.from({ length: PARALLEL }, async () => { for (const one of queue) await work(one); }));
  };
  const look = (entry) => check(entry, spec, { ...options, lists, deadline });
  await round(order, async ({ at, entry }) => { results[at] = await look(entry); });
  const sending = order.filter(({ at }) => results[at].store?.onItsWay);
  if (sending.length > 0 && Date.now() + againMs < deadline) {
    await new Promise((done) => { setTimeout(done, againMs); });
    await round(sending, async ({ at, entry }) => {
      const second = await look(entry);
      const isAnswer = !['unread', 'unreachable'].includes(second.status) && second.store?.missed !== true && second.store?.reported !== false;
      if (isAnswer) results[at] = second;
    });
  }
  return results;
};
