// What the run of development needs, docs/environments.md. It has no entries. The Things of a folder are the ones that lie in it.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PLACES, storesOf } from './places.mjs';

const THING = /^thing=([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/;

export const developmentStore = (folder, places = PLACES) => {
  const at = places.development.folders.indexOf(folder);
  if (at < 0) throw new Error(`give one of the folders of development, ${places.development.folders.join(', ')}`);
  return storesOf('development', places)[at];
};

// The service account that the job which writes signs in as. The end -dev keeps out each account of production.
export const developmentRole = ({ account, development: { run } } = PLACES) => {
  if (typeof run?.account !== 'string' || !/^[a-z0-9][a-z0-9-]*-dev$/.test(run.account)) throw new Error('development.run in places.json has no account with a plain name that ends in -dev');
  return `arn:aws:iam::${account}--${run.account}:role/FullAccess`;
};

// The id and the texts for a root Catalog that is not there yet. One that is there keeps its own.
export const developmentCatalog = (folder, { development: { run } } = PLACES) => ({ id: `opensensor-development-${folder}`, title: `${run.title}, ${folder}`, description: run.description });

// A store that is read with no sign in, and the names directly in its folder. The client is the one of the store plan, loaded only here, since the other
// scripts that use this file run where nothing is installed.
export const readStore = async (store, { development = true } = {}) => {
  const [{ addressOf, loadSpec, openS3 }, { checkout }] = await Promise.all([import('../store-catalog.mjs'), import('./spec.mjs')]);
  return openS3(await loadSpec(checkout()), addressOf(store, { development }));
};
export const foldersOf = async (store, options) => (await (await readStore(store, options)).top()).folders;

// One entry for each Thing, for a build that knows entries only. A name that is no Thing is left out.
export const entriesIn = (out, store, folders) => {
  for (const id of folders.map((name) => THING.exec(name)?.[1]).filter(Boolean)) {
    writeFileSync(join(out, `${id}.yaml`), `collection: ${store}/thing=${id}/collection.json\nguest: true\n`);
  }
};
