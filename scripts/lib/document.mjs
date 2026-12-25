// The checks of one Thing Collection that only compute. collection.mjs starts this file as a thread for each Thing and
// stops it when it takes too long, so nothing here can hold up the others.
import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import { factsOf } from './facts.mjs';
import { loadScripts } from './spec.mjs';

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

const profileErrors = (doc, { checks }) => {
  try {
    return checks.validateDocument('collection.json', doc, checks.loadRegistries()).errors;
  } catch (e) {
    return [`the profile check failed on this document, ${e.message}`];
  }
};

const answerOf = ({ id, url, doc }, spec) => {
  const errors = [
    ...placeErrors(id, url, doc),
    ...(doc.id === id ? [] : [`the Collection id ${JSON.stringify(doc.id)} is not the file name ${id}`]),
    ...profileErrors(doc, spec),
  ].slice(0, 50).map((e) => String(e).slice(0, 1500));
  if (errors.length > 0) return { errors };
  try {
    return { errors, facts: factsOf(doc, spec), notes: placeNotes(id, url, doc) };
  } catch (e) {
    return { errors, factsError: `the document cannot be read as a Thing, ${e.message}` };
  }
};

if (!isMainThread && workerData?.doc) parentPort.postMessage(answerOf(workerData, await loadScripts(workerData.folder)));
