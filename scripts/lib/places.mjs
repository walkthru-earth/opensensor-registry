// The places of Walkthru.Earth at source.coop, from places.json, docs/environments.md. Production is for the public, and all else
// has a product of its own. A place marks a test, not a flag that somebody can forget.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './spec.mjs';

const SERVICE = 'source.coop';
// A name that is missing is no name. A pattern alone would take it for the text undefined.
const isName = (name) => typeof name === 'string' && /^[a-z0-9_][a-z0-9-]*$/.test(name);

export const readPlaces = (file = join(ROOT, 'places.json')) => {
  const places = JSON.parse(readFileSync(file, 'utf8'));
  const { account, production, development, archive } = places;
  for (const { product, folders } of [production, development]) {
    if (![account, product, ...folders, ...archive].every(isName) || folders.length === 0) throw new Error('places.json has a name that is no plain folder name');
    // Nothing here ever writes into the archive, so no place can be in it.
    if (folders.some((name) => archive.includes(name))) throw new Error('places.json names the archive as a place for Things');
  }
  if (production.product === development.product) throw new Error('places.json has one product for production and development');
  return places;
};
export const PLACES = readPlaces();

const segmentsOf = (path) => {
  let text = path;
  try { text = decodeURIComponent(path); } catch { /* compared as it is */ }
  return text.toLowerCase().split('/');
};

// The folders below our account that a path leads to, or undefined when it is the one of somebody else. The account is the first name or the
// one after the service. Anywhere else it is a folder of another owner who chose the same name.
const inAccount = (path, account) => {
  const names = [];
  for (const name of segmentsOf(path)) {
    if (name === '..') names.pop();
    else if (name !== '' && name !== '.') names.push(name);
  }
  const at = names.findIndex((name, i) => name === account && (i === 0 || names[i - 1].includes(SERVICE)));
  return at < 0 ? undefined : names.slice(at + 1);
};

// Whether an address is in the archive of our account, which no script may list, plan or write. The names count wherever they stand, since
// one address too many is refused here rather than one too few.
export const isArchive = ({ bucket, prefix }, { account, archive } = PLACES) => {
  const names = segmentsOf(`${bucket}/${prefix}`);
  return names.includes(account) && names.some((name) => archive.includes(name));
};

// Why a script may not plan or write at an address, or undefined. In our account only the folders of one side are right, in one spelling,
// so a wrong setting brings no test into a run of production and no run into a folder that is not for Things. The copy of the network
// Catalog goes to the root of the product of production and to no folder. With development no store of another owner is right.
export const targetError = ({ bucket, prefix }, { development = false, copy = false } = {}, places = PLACES) => {
  const { account, production, development: tests } = places;
  const path = `${bucket}/${prefix}`;
  const inside = inAccount(path, account);
  if (!inside && !development) return undefined;
  const { product, folders } = development ? tests : production;
  const right = copy ? [`${account}/${product}`] : folders.map((folder) => `${account}/${product}/${folder}`);
  if (right.includes(bucket.includes(SERVICE) ? prefix : path)) return undefined;
  if (development) return `--development goes with a folder of the product of development only, ${right.join(', ')}`;
  const why = inside[0] === tests.product ? 'this is the product of development, so a run of production may not use it' : `this is in the account ${account} and not a place of production`;
  if (copy) return `${why}. The copy goes to the root of the product of production, ${right[0]}`;
  return `${why}. ${inside[0] === tests.product ? 'For a test add --development' : `Give ${right.join(' or ')}`}`;
};

// Whether an address is a folder of production, for one that addressOf took.
export const isProduction = (address, places = PLACES) => inAccount(`${address.bucket}/${address.prefix}`, places.account) !== undefined && !targetError(address, {}, places);

export const storesOf = (side, places = PLACES) => places[side].folders.map((folder) => `https://data.${SERVICE}/${places.account}/${places[side].product}/${folder}`);

// Why an entry may not be in the public list, or undefined. The run of development asks the same for its own side. An address that
// is not in our account is no matter of this check. One that is has exactly one spelling, so no other way to write it leads around it.
export const addressError = (id, url, side = 'production', places = PLACES) => {
  const { hostname, pathname, href } = new URL(url);
  // Another host says nothing about the service, so the host is part of the path here.
  if (!`${hostname}${pathname}`.toLowerCase().includes(SERVICE) || !inAccount(`${hostname}/${pathname}`, places.account)) return undefined;
  const right = storesOf(side, places).map((store) => `${store}/thing=${id}/collection.json`);
  return right.includes(href) ? undefined : `the address is in the account ${places.account} at ${SERVICE} and is not a place of ${side}. A test Thing has no entry, see docs/environments.md`;
};

// The same for the store that a Collection names. The address can be a custom domain or a redirect and say nothing, but a board
// writes where its files go. The document is one of a stranger, so only its texts are compared.
export const storeError = (collection, side = 'production', places = PLACES) => {
  const { account, production, development, archive } = places;
  const glob = String(collection['partition:glob']);
  const schemes = Object.values(collection['storage:schemes'] ?? {});
  const atService = [glob, ...schemes.flatMap((s) => [s?.platform, s?.bucket])].some((text) => String(text).toLowerCase().includes(SERVICE));
  const inside = inAccount(glob.replace(/^[a-z0-9+.-]+:\/\//i, ''), account);
  // Behind a custom domain nothing has to name the service, and the account with one of its products says it too.
  const isProduct = [production, development].some(({ product }) => product === inside?.[0]);
  const isOurs = isProduct || (atService && (inside !== undefined || schemes.some((s) => s?.bucket === account)));
  // The folder is not compared, since an example of the spec has its Thing directly in the product. The address of an entry has it.
  if (!isOurs || (glob.startsWith(`s3://${account}/${places[side].product}/`) && !inside.some((name) => archive.includes(name)))) return undefined;
  return `the Collection names a store in the account ${account} that is not the one of ${side}. A test Thing has no entry, see docs/environments.md`;
};

// Whether an address is exactly a place for this Thing in the shared store of one side. addressError compares the same way, and a test holds the two
// together.
export const isPlaceOf = (id, url, side = 'production', places = PLACES) => storesOf(side, places).some((store) => new URL(url).href === `${store}/thing=${id}/collection.json`);
