#!/usr/bin/env node
// Plans the copy of the network Catalog at the root of the product, the folder above the shared store, docs/network-copy.md.
//   node scripts/network-copy.mjs <https://host/bucket/prefix> [--site <folder>] [--out <folder>]
//
// It runs after build.mjs and takes catalog.json and index.json from the site that build made, so both addresses list the
// same Things. The texts are in store-root/. It reads the three files that are there now, with no sign in, and never writes
// into the store. store-upload.mjs does that with the plan, in the job that can sign in.
//
// It stops and plans nothing when
// 1. the new Catalog is not valid or links no Thing, or loses one only because this run could not read the last index
// 2. a file that is there now is not from here and has no copy with the same bytes in the archive.
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { stacErrors } from './lib/collection.mjs';
import { NETWORK_ID, childrenOf, hrefInMarkdown, inMarkdown } from './lib/network.mjs';
import { ROOT, loadSpec as loadPins } from './lib/spec.mjs';
import { complain, say } from './lib/text.mjs';
import { UsageError, addressOf, loadSpec, openS3, savePlan } from './store-catalog.mjs';

// Where the files that had these names before the copy are kept.
export const ARCHIVE = '_archive/air-quality-archive';
// A line of both guides in store-root/. It tells the next run that the file is its own, so it stays as it is for good.
export const OWN_LINE = 'The daily build of the OpenSensor registry writes this file.';
const TEXTS = join(ROOT, 'store-root');
const usage = 'usage: node scripts/network-copy.mjs <https://host/bucket/prefix> [--site <folder>] [--out <folder>]';

// The Catalog of the site with an address of its own and a link to the one it is a copy of. Every other field and link is
// the same. The links to the two guides are relative and lead to those beside the copy.
export const copyOf = (catalog, address) => {
  const site = catalog.links.find((l) => l.rel === 'self')?.href;
  if (!site) throw new Error('the network Catalog has no self link, so nobody can say what this is a copy of. Set SITE_URL for the build');
  return { ...catalog, links: [
    { rel: 'self', href: `${address}/catalog.json`, type: 'application/json' },
    { rel: 'canonical', href: site, type: 'application/json', title: 'The network Catalog of the registry' },
    ...catalog.links.filter((l) => l.rel !== 'self'),
  ] };
};

// One line for each Thing of the Catalog. A title is text of its owner. The other values are facts that the build checked.
const lineOf = (link, thing, site, escapeText) => {
  const kind = { fixed: 'a sensor in one place', moving: 'a sensor that moves' }[thing.mobility];
  const since = thing.temporal?.[0]?.slice(0, 10);
  return `- [${inMarkdown(link.title, escapeText)}](<${site}/#${thing.id}>)${kind ? `, ${kind}` : ''}${since ? `, data since ${since}` : ''}, `
    + `[collection.json](<${hrefInMarkdown(link.href)}>)`;
};

export const guidesOf = (copy, index, { escapeText }, texts = TEXTS) => {
  const site = copy.links.find((l) => l.rel === 'canonical').href.replace(/\/catalog\.json$/, '');
  const things = new Map(index.things.map((t) => [t.collection, t]));
  const children = childrenOf(copy);
  // True until the hosted Things have their public folder. Then no address begins like this and the line is gone.
  const inDev = children.filter((l) => l.href.startsWith(`${dirname(copy.links[0].href)}/dev/`)).length;
  const lines = [...children.map((link) => lineOf(link, things.get(link.href), site, escapeText)),
    ...(inDev > 0 ? ['', `${inDev} of these Things still ${inDev === 1 ? 'keeps its' : 'keep their'} files in \`dev/\`, until the public folder opens.`] : [])].join('\n');
  return Object.fromEntries(['README.md', 'AGENTS.md'].map((name) => {
    const text = readFileSync(join(texts, name), 'utf8');
    // The texts are for people who read them outside of this repository, so they have whole addresses.
    for (const part of [OWN_LINE, site, copy.links[0].href]) if (!text.includes(part)) throw new Error(`store-root/${name} does not have ${part}`);
    return [name, text.replace('{{things}}', () => lines)];
  }));
};

const catalogOf = (page) => {
  try {
    const doc = JSON.parse(page.body.toString('utf8'));
    return doc?.id === NETWORK_ID && Array.isArray(doc.links) && doc.links.some((l) => l?.rel === 'canonical') ? doc : undefined;
  } catch {
    return undefined;
  }
};
const isOwn = (name, page) => (name === 'catalog.json' ? Boolean(catalogOf(page)) : page.body.toString('utf8').split('\n').includes(OWN_LINE));

// The Things that the copy links now, that still have an entry and that the new one lacks. A run with the last index knows why
// a Thing left. One without it may only have forgotten it.
const forgotten = (before, copy, index) => {
  if (!before || index.history.status === 'loaded') return [];
  const [links, entries] = [childrenOf(copy), index.things].map((all) => new Set(all.map((t) => t.href ?? t.collection)));
  return childrenOf(before).map((l) => l.href).filter((href) => entries.has(href) && !links.has(href));
};

// Reads the store and gives { writes, unchanged }. The Catalog is the last one, since it links the two others.
export const planCopy = async (store, copy, guides, index) => {
  if (childrenOf(copy).length === 0) throw new Error('the network Catalog links no Thing, so the copy stays as it is');
  const files = { ...guides, 'catalog.json': `${JSON.stringify(copy, null, 2)}\n` };
  const now = Object.fromEntries(await Promise.all(Object.keys(files).map(async (name) => [name, await store.read(name)])));
  const lost = forgotten(now['catalog.json'] && catalogOf(now['catalog.json']), copy, index);
  if (lost.length > 0) throw new Error(`the last index was not read, and without it ${lost.length} Things would leave the copy, first ${lost[0]}. It stays as it is`);
  const writes = [];
  for (const [path, text] of Object.entries(files)) {
    const body = Buffer.from(text);
    const page = now[path];
    if (page?.body.equals(body)) continue;
    if (page && !isOwn(path, page) && !(await store.read(`${ARCHIVE}/${path}`))?.body.equals(page.body)) {
      throw new Error(`${path} is not from this script, and ${ARCHIVE}/${path} is not a copy of it. So nothing is replaced`);
    }
    writes.push({ path, body, etag: page?.etag });
  }
  return { writes, unchanged: Object.keys(files).length - writes.length };
};

const run = async (args) => {
  let parsed;
  try {
    parsed = parseArgs({ args, allowPositionals: true, options: { site: { type: 'string', default: '_site' }, out: { type: 'string', default: 'artifacts/network-copy' } } });
  } catch (e) {
    throw new UsageError(e.message);
  }
  const { values, positionals } = parsed;
  if (positionals.length !== 1 || !/^https?:/.test(positionals[0])) throw new UsageError('give the address of the root of one product');
  const store = addressOf(positionals[0], {});
  const read = (name) => JSON.parse(readFileSync(resolve(ROOT, values.site, name), 'utf8'));
  const index = read('index.json');
  const copy = copyOf(read('catalog.json'), [store.endpoint, store.bucket, store.prefix].filter(Boolean).join('/'));
  const pins = await loadPins();
  const spec = await loadSpec(pins.folder);
  const guides = guidesOf(copy, index, pins.portolan);
  const errors = [...await stacErrors(copy, pins), ...spec.markdownErrors('catalogReadme', guides['README.md'], copy), ...spec.markdownErrors('catalogAgents', guides['AGENTS.md'], copy)];
  if (errors.length > 0) throw new Error(`the copy is not valid, ${errors.join(', ')}`);
  const { writes, unchanged } = await planCopy(await openS3(spec, store), copy, guides, index);
  const documents = await savePlan(spec, resolve(ROOT, values.out), store, writes);
  for (const { path, bytes, replaces } of documents) say(`would ${replaces ? 'replace' : 'create'} ${path}, ${bytes} bytes`);
  say(`${childrenOf(copy).length} Things in the copy, ${documents.length} files to upload, ${unchanged} unchanged. The store was not changed`);
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    await run(process.argv.slice(2));
  } catch (e) {
    complain(e instanceof UsageError ? `${e.message}\n${usage}` : `failed, ${e.message}`);
    process.exitCode = e instanceof UsageError ? 2 : 1;
  }
}
