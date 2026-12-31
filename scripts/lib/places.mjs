// The places of Walkthru.Earth at source.coop, from places.json, docs/environments.md. Production is for the public, and all else
// has a product of its own. A place marks a test, not a flag that somebody can forget.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './spec.mjs';

const SERVICE = 'source.coop';
const NAME = /^[a-z0-9_][a-z0-9-]*$/;

export const readPlaces = (file = join(ROOT, 'places.json')) => {
  const places = JSON.parse(readFileSync(file, 'utf8'));
  const { account, production, development, archive } = places;
  for (const { product, folders } of [production, development]) {
    if (![account, product, ...folders, ...archive].every((name) => NAME.test(name)) || folders.length === 0) throw new Error('places.json has a name that is no plain folder name');
    // Nothing here ever writes into the archive, so no place can be in it.
    if (folders.some((name) => archive.includes(name))) throw new Error('places.json names the archive as a place for Things');
  }
  if (!development.folders.includes(development.gateway.folder)) throw new Error('places.json has a gateway that writes into no folder of development');
  if (!NAME.test(development.run.account)) throw new Error('places.json has a name of an account that is no plain name');
  if (production.product === development.product) throw new Error('places.json has one product for production and development');
  return places;
};
export const PLACES = readPlaces();

const segmentsOf = (path) => {
  let text = path;
  try { text = decodeURIComponent(path); } catch { /* compared as it is */ }
  return text.toLowerCase().split('/');
};

// Whether an address is in the archive of our account, which no script may list, plan or write.
export const isArchive = ({ bucket, prefix }, { account, archive } = PLACES) => {
  const names = segmentsOf(`${bucket}/${prefix}`);
  return names.includes(account) && names.some((name) => archive.includes(name));
};

export const storesOf = (side, places = PLACES) => places[side].folders.map((folder) => `https://data.${SERVICE}/${places.account}/${places[side].product}/${folder}`);

// Why an entry may not be in the public list, or undefined. The run of development asks the same for its own side. An address that
// is not in our account is no matter of this check. One that is has exactly one spelling, so no other way to write it leads around it.
export const addressError = (id, url, side = 'production', places = PLACES) => {
  const { hostname, pathname, href } = new URL(url);
  if (!`${hostname}${pathname}`.toLowerCase().includes(SERVICE) || !segmentsOf(pathname).includes(places.account)) return undefined;
  const right = storesOf(side, places).map((store) => `${store}/thing=${id}/collection.json`);
  return right.includes(href) ? undefined : `the address is in the account ${places.account} at ${SERVICE} and is not a place of ${side}. A test Thing has no entry, see docs/environments.md`;
};

// The same for the store that a Collection names. The address can be a custom domain or a redirect and say nothing, but a board
// writes where its files go. The document is one of a stranger, so only its texts are compared.
export const storeError = (collection, side = 'production', places = PLACES) => {
  const glob = String(collection['partition:glob']);
  const schemes = Object.values(collection['storage:schemes'] ?? {});
  const atService = [glob, ...schemes.flatMap((s) => [s?.platform, s?.bucket])].some((text) => String(text).toLowerCase().includes(SERVICE));
  const isOurs = segmentsOf(glob).includes(places.account) || schemes.some((s) => s?.bucket === places.account);
  if (!atService || !isOurs || glob.startsWith(`s3://${places.account}/${places[side].product}/`)) return undefined;
  return `the Collection names a store in the account ${places.account} that is not the one of ${side}. A test Thing has no entry, see docs/environments.md`;
};
