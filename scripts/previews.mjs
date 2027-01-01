#!/usr/bin/env node
// Plans the map preview of each fixed Thing of one store, thing=<uuid>/thumbnail.png, docs/store-catalogs.md#the-map-preview.
//   node scripts/previews.mjs <https://host/bucket/prefix> [--plan <folder>] [--out <folder>] [--minutes <number>]
//
// It runs after store-catalog.mjs and lists nothing. The Catalogs name each File Item, those of the plan in --plan before the
// published ones. The picture is the one of the spec, renderThumbnail in portolan.mjs, so there is no map of anybody else in
// it. It reads with no sign in and never writes into the store. store-upload.mjs does that, in the job that can sign in.
//
// Text of a store reaches the picture only as the id of an H3 cell that lies in the bbox of the Collection.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { factsOf, isInside } from './lib/facts.mjs';
import { LIMITS, OutOfTime, Unreachable, fetchDocument } from './lib/fetch.mjs';
import { MAX_BYTES, MAX_DOCUMENTS } from './lib/plan-guard.mjs';
import { ROOT, loadSpec as loadPins } from './lib/spec.mjs';
import { complain, say } from './lib/text.mjs';
import { UsageError, addressOf, loadSpec, savePlan } from './store-catalog.mjs';

// The name in the Collection, and the File Items that one Thing may cost in a run. A search for one move needs less than 20.
export const PREVIEW = 'thumbnail.png';
export const MAX_ITEMS = 100;
// So one Thing with a slow store cannot use up the time of the others.
const THING_MS = 60_000;
// The signature and the header of a PNG, with its size and kind of colors. One of ours always begins with the same, and so does each other picture with
// 256 x 256 pixels in RGB. So this keeps a photo and a file that is no PNG, and no more.
const HEAD = 33;
// One of ours has about 1 KiB. A larger file is not from here.
const MAX_PICTURE = 256 * 1024;
const ETAG = /^"[0-9a-f]{32}(-[0-9]{1,5})?"$/;
const usage = 'usage: node scripts/previews.mjs <https://host/bucket/prefix> [--plan <folder>] [--out <folder>] [--minutes <number>]';

const linked = (catalog, rel, pattern) => (Array.isArray(catalog?.links) ? catalog.links : [])
  .filter((l) => l?.rel === rel && typeof l.href === 'string').flatMap((l) => pattern.exec(l.href)?.[1] ?? []);
const THING = /^(?:\.\/)?(thing=[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\/collection\.json$/;
const YEAR = /^\.\/(year=[0-9]{4})\/catalog\.json$/;
const MONTH = /^\.\/(month=(?:0[1-9]|1[0-2]))\/catalog\.json$/;
const ITEM = /^\.\/(day=(?:0[1-9]|[12][0-9]|3[01])\/data_[0-9]{4}(?:_[0-9]{2})?\.json)$/;

// Another order on each run, as in checkThings. So slow Things never keep the same others without a picture.
export const inOrder = (things, seed) => things.map((thing) => [createHash('sha256').update(`${seed} ${thing}`).digest('hex'), thing])
  .sort(([a], [b]) => (a < b ? -1 : 1)).map(([, thing]) => thing);

export const thingsOf = (root) => [...new Set(linked(root, 'child', THING))].sort();

// The cells where a fixed Thing was, or why nobody can say. read gives the JSON of a path, or undefined when nothing is there.
//
// The bbox of a Collection covers each cell that the Thing was ever in and never gets smaller. So the cells are all there when
// they fill it, and for a Thing that never moved the newest File Item is enough. One that moved has many files in a row with the
// same cell, so the search goes to the middle between two files with another cell, and then to the middle of the longest rest.
// A cell in which the Thing was only between two files with the same cell is missed when the others fill the bbox without it.
export const cellsOf = async (thing, read, spec) => {
  const { canonical } = spec;
  const collection = await read(`${thing}/collection.json`);
  if (!collection) return { none: 'it has no Collection' };
  if (collection.assets?.thumbnail?.href !== `./${PREVIEW}`) return { none: `its Collection does not name ./${PREVIEW}` };
  const { mobility, bbox } = factsOf(collection, spec);
  if (mobility !== 'fixed') return { none: 'it moves, and only a Thing in one place gets one' };

  const years = linked(collection, 'child', YEAR).sort();
  if (years.length > MAX_DOCUMENTS) return { none: 'its Collection names too many years' };
  const months = [];
  for (const year of years) months.push(...linked(await read(`${thing}/${year}/catalog.json`), 'child', MONTH).sort().map((month) => `${thing}/${year}/${month}`));
  if (months.length > MAX_DOCUMENTS) return { none: 'its Catalogs name too many months' };
  const itemsOf = async (month) => linked(await read(`${month}/catalog.json`), 'item', ITEM).sort().map((item) => `${month}/${item}`);
  let items = months.length > 0 ? await itemsOf(months.at(-1)) : [];
  if (items.length === 0) return { none: 'no Catalog links a File Item of it' };

  // Only cells of one resolution come in here, since h3 never ends with a list of two.
  const cells = new Map();
  const cellAt = async (path) => {
    if (!cells.has(path)) {
      const code = (await read(path))?.properties?.['grid:code'];
      cells.set(path, isInside(code, bbox, spec) && spec.h3.getResolution(code.slice(3)) === canonical.RESOLUTION ? code.slice(3) : null);
    }
    return cells.get(path);
  };
  const found = () => [...new Set(cells.values())].filter(Boolean).sort();
  const isWhole = () => found().length > 0
    && canonical.bboxOf(canonical.geometryOf(found())).every((v, i) => Math.abs(v - bbox[i]) <= canonical.TOLERANCE);

  await cellAt(items.at(-1));
  if (!isWhole()) {
    const earlier = [];
    for (const month of months.slice(0, -1)) earlier.push(...await itemsOf(month));
    items = [...earlier, ...items];
    await cellAt(items[0]);
    const gaps = [[0, items.length - 1]];
    while (cells.size < MAX_ITEMS) {
      const open = gaps.filter(([from, to]) => to - from > 1);
      const moved = open.find(([from, to]) => cells.get(items[from]) !== cells.get(items[to]));
      const gap = moved ?? (isWhole() ? undefined : open.reduce((a, b) => (a && a[1] - a[0] >= b[1] - b[0] ? a : b), undefined));
      if (!gap) break;
      const middle = Math.floor((gap[0] + gap[1]) / 2);
      await cellAt(items[middle]);
      gaps.splice(gaps.indexOf(gap), 1, [gap[0], middle], [middle, gap[1]]);
    }
  }
  return isWhole() ? { cells: found() } : { none: `the cells of ${cells.size} File Items do not fill the bbox of its Collection` };
};

// The cells one by one and never as one shape, since a hole between them stays a hole then. The same cells give the same bytes.
export const drawingOf = (cells, { canonical, portolan }) => portolan.renderThumbnail(cells.map((cell) => canonical.geometryOf([cell]).coordinates));

// Each Thing alone, so a fault of one leaves the others as they are. picture gives the file that is in the store now.
export const planPreviews = async (things, { read, picture, spec, deadline = Infinity }) => {
  const plan = { writes: [], unchanged: 0, notes: [] };
  for (const thing of things) {
    try {
      if (Date.now() >= deadline) throw new OutOfTime();
      const until = Math.min(deadline, Date.now() + THING_MS);
      const { none, cells } = await cellsOf(thing, (path) => read(path, until), spec);
      if (none) {
        plan.notes.push(`${thing} gets no new map preview, ${none}`);
        continue;
      }
      const path = `${thing}/${PREVIEW}`;
      const body = drawingOf(cells, spec);
      const now = await picture(path, until);
      if (now?.body.equals(body)) plan.unchanged += 1;
      else if (now && !now.body.subarray(0, HEAD).equals(body.subarray(0, HEAD))) plan.notes.push(`${path} is not from this script, so it stays`);
      else if (now && !ETAG.test(now.etag)) plan.notes.push(`${path} stays, since the store gave no ETag for it`);
      else plan.writes.push({ path, body, etag: now?.etag });
    } catch (e) {
      plan.notes.push(`${thing} gets no new map preview, ${e.message}`);
    }
  }
  return plan;
};

// The error of the parser repeats what it read, and the log is public.
const jsonOf = (body) => {
  try { return JSON.parse(body); } catch { throw new Error('a document is no JSON'); }
};

// Reads a document of the plan, or the published one. A store that says 404 has none.
export const readerOf = (address, plan, options = {}) => async (path, deadline) => {
  const local = join(plan, path);
  if (existsSync(local)) return jsonOf(readFileSync(local, 'utf8'));
  try {
    return jsonOf(await fetchDocument(`${address}/${path}`, { limits: { ...LIMITS, bytes: MAX_BYTES }, tries: 2, deadline, ...options }));
  } catch (e) {
    if (e instanceof Unreachable && e.message === 'HTTP 404') return undefined;
    throw e;
  }
};

// The picture that is in the store now with its ETag, or undefined. It has the limits of each other read, and a smaller one on its size.
export const pictureOf = (address, { fetcher = fetch, ...options } = {}) => async (path, deadline) => {
  let etag;
  const keep = async (...request) => {
    const answer = await fetcher(...request);
    etag = answer.headers.get('etag');
    return answer;
  };
  try {
    return { body: await fetchDocument(`${address}/${path}`, { limits: { ...LIMITS, bytes: MAX_PICTURE }, tries: 2, deadline, ...options, fetcher: keep }), etag };
  } catch (e) {
    if (e instanceof Unreachable && e.message === 'HTTP 404') return undefined;
    throw e;
  }
};

const run = async (args) => {
  let parsed;
  try {
    parsed = parseArgs({ args, allowPositionals: true, options: {
      plan: { type: 'string', default: 'artifacts/store-catalog' }, out: { type: 'string', default: 'artifacts/previews' }, minutes: { type: 'string', default: '8' },
    } });
  } catch (e) {
    throw new UsageError(e.message);
  }
  const { values, positionals } = parsed;
  if (positionals.length !== 1 || !/^https:/.test(positionals[0])) throw new UsageError('give the https address of one store');
  if (!/^[1-9][0-9]{0,3}$/.test(values.minutes)) throw new UsageError('--minutes takes a whole number');
  const deadline = Date.now() + Number(values.minutes) * 60_000;
  const store = addressOf(positionals[0], {});
  const pins = await loadPins();
  const host = await loadSpec(pins.folder);
  const address = [store.endpoint, store.bucket, store.prefix].filter(Boolean).join('/');
  const read = readerOf(address, resolve(ROOT, values.plan));
  const root = await read('catalog.json', deadline);
  if (!root) throw new Error('the store has no root catalog.json');
  const things = inOrder(thingsOf(root), new Date().toISOString());
  const { writes, unchanged, notes } = await planPreviews(things, { read, picture: pictureOf(address), spec: pins, deadline });
  for (const note of notes) say(`note ${note}`);
  const documents = await savePlan(host, resolve(ROOT, values.out), store, writes, async (folder, all) => { for (const write of all) await folder.write(write); });
  for (const { path, bytes, replaces } of documents) say(`would ${replaces ? 'replace' : 'create'} ${path}, ${bytes} bytes`);
  say(`${things.length} Things linked, ${documents.length} map previews to upload, ${unchanged} unchanged. The store was not changed`);
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    await run(process.argv.slice(2));
  } catch (e) {
    complain(e instanceof UsageError ? `${e.message}\n${usage}` : `failed, ${e.message}`);
    process.exitCode = e instanceof UsageError ? 2 : 1;
  }
}
