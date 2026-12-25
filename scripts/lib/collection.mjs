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
import { factsOf } from './facts.mjs';
import { Unreachable, fetchDocument } from './fetch.mjs';
import { checkStore } from './store.mjs';

// Runs stac-node-validator on one document with local schemas only. The proxy is a closed port, so a schema that is
// not in spec.json is an error and never a request to an address the document chose.
export const stacErrors = async (doc, spec) => {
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
        timeout: 60_000,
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

export const collectionErrors = async (id, doc, spec) => {
  if (doc?.type !== 'Collection') return ['the document is not a STAC Collection'];
  // stac-node-validator reads a document with one of these lists as an answer of an API. It then checks the members
  // and not the document, and passes an empty list.
  const list = ['collections', 'features'].find((key) => Object.hasOwn(doc, key));
  if (list) return [`a Collection has no ${list}`];
  if (doc.stac_version !== '1.1.0') return ['stac_version is not 1.1.0'];
  const errors = [];
  if (doc.id !== id) errors.push(`the Collection id ${JSON.stringify(doc.id)} is not the file name ${id}`);
  let profile;
  try {
    profile = spec.checks.validateDocument('collection.json', doc, spec.checks.loadRegistries()).errors;
  } catch (e) {
    profile = [`the profile check failed on this document, ${e.message}`];
  }
  return [...errors, ...profile, ...await stacErrors(doc, spec)];
};

// The registered address is the collection.json of a Thing folder, and the self, child and item links of the document
// stay in that folder. A board writes relative links and no self link, so a plain copy on another host passes this.
export const placeErrors = (id, url, doc) => {
  const folder = url.slice(0, url.lastIndexOf('/') + 1);
  if (!folder.endsWith(`/thing=${id}/`)) return [`the address does not end in thing=${id}/collection.json`];
  return (Array.isArray(doc?.links) ? doc.links : []).filter((l) => ['self', 'child', 'item'].includes(l?.rel))
    .filter(({ href }) => !URL.canParse(href, url) || !new URL(href, url).href.startsWith(new URL(folder).href))
    .map(({ rel, href }) => `the ${rel} link ${href} leaves the folder of the registered address`);
};

// The Collection names its store in partition:glob and storage:schemes. When the address is not in that store it can
// be a custom domain or a copy. A machine cannot tell, so this is a note for the reviewer and not an error.
export const placeNotes = (id, url, doc) => {
  const [, scheme, bucket, prefix] = /^(s3|gs|az):\/\/([^/]+)\/(.*?)thing=/.exec(doc['partition:glob'] ?? '') ?? [];
  const entry = Object.values(doc['storage:schemes'] ?? {}).find((s) => (scheme === 'az' ? s?.container : s?.bucket) === bucket);
  const platform = scheme === 'gs' ? 'https://storage.googleapis.com' : String(entry?.platform ?? '')
    .replace(/\{(bucket|region|account)\}/g, (_, key) => entry[key] ?? '');
  const { host, pathname } = new URL(url);
  const store = URL.canParse(platform) ? new URL(platform).host : undefined;
  const end = `/${prefix}thing=${id}/collection.json`;
  const inStore = store && ((host === store && (pathname === `/${bucket}${end}` || (store.startsWith(`${bucket}.`) && pathname === end)))
    || (host === `${bucket}.${store}` && pathname === end));
  return inStore ? [] : [`the Collection says its data is in ${scheme}://${bucket}/${prefix} on ${store ?? 'a store it does not name'}, `
    + `and the address is on ${host}. Look whether this is the store of the owner or a copy`];
};

const readThing = async ({ name, id, entry, errors }, spec, options) => {
  const result = { name, id, url: entry?.collection, status: 'invalid', errors: [...errors] };
  if (errors.length > 0) return result;
  let collection;
  try {
    collection = JSON.parse((await fetchDocument(entry.collection, options)).toString('utf8'));
  } catch (e) {
    result.status = e instanceof Unreachable ? 'unreachable' : 'invalid';
    result.errors.push(`${entry.collection}, ${e.message}`);
    return result;
  }
  result.errors.push(...placeErrors(id, entry.collection, collection));
  result.errors.push(...await collectionErrors(id, collection, spec));
  if (result.errors.length > 0) return result;
  // The deeper check of the store, its File Items and Parquet files. Both the pull request check and the daily build use
  // it. A test gives a stand in as options.store.
  const { status, errors: broken, warnings } = await (options?.store ?? checkStore)(entry.collection, spec, { deadline: options?.deadline });
  Object.assign(result, { warnings, errors: broken });
  if (status !== 'valid') return { ...result, status };
  return { ...result, status: 'valid', collection, facts: factsOf(collection, spec), notes: placeNotes(id, entry.collection, collection) };
};

// Reads and checks one entry. The status is valid, invalid or unreachable. The Collection and its facts are given only
// when valid. It never throws, since the owner of one store must not be able to stop the build of the network.
export const checkThing = async (entry, spec, options) => {
  let result;
  try {
    result = await readThing(entry, spec, options);
  } catch (e) {
    result = { name: entry.name, id: entry.id, url: entry.entry?.collection, status: 'invalid', errors: [`the document cannot be read as a Thing, ${e.message}`] };
  }
  // Bounded, since a hostile document can make the checks repeat its own text.
  const bounded = (texts = []) => texts.slice(0, 50).map((e) => String(e).slice(0, 1500));
  return { ...result, errors: bounded(result.errors), warnings: bounded(result.warnings) };
};

export const BUDGET_MS = 10 * 60_000;
const PARALLEL = 8;

// Checks all entries, a few at a time and in a fixed total time. Those not read in time are unreachable for this run,
// and like any failing Thing they keep their history and stay linked. shuffle is a text such as the day. It gives another
// order for each value, so the same slow stores cannot take the time of the same others every day.
export const checkThings = async (entries, spec, { budgetMs = BUDGET_MS, shuffle, ...options } = {}) => {
  const deadline = Date.now() + budgetMs;
  const results = [];
  const rank = ({ name }) => createHash('sha256').update(`${shuffle} ${name}`).digest('hex');
  const order = [...entries.entries()];
  if (shuffle) order.sort(([, a], [, b]) => (rank(a) < rank(b) ? -1 : 1));
  const queue = order.values();
  await Promise.all(Array.from({ length: PARALLEL }, async () => {
    for (const [at, entry] of queue) results[at] = await checkThing(entry, spec, { ...options, deadline });
  }));
  return results;
};
