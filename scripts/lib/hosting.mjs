// Where a Thing lives that has no store of its own. Walkthru.Earth gives each one a product at source.coop with the UUID as its
// name, since an upload key reaches a whole product. So the address follows from the UUID and an entry needs no field for it.
// This file needs no npm package, since the job that signs in to the store uses it too.
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export const ACCOUNT = 'walkthru-earth';
export const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export const storeOf = (id) => `https://data.source.coop/${ACCOUNT}/${id}`;
export const collectionOf = (id) => `${storeOf(id)}/thing=${id}/collection.json`;

// The Things of the entry folder that are in their hosted product. An entry names only the product of its own UUID here,
// whatever its text says, so no entry can lead a write to another store. The parser of the entries is an npm package, so this
// reads only the plain form, and the plan warns about an entry it does not understand.
export const hostedThings = (folder) => (existsSync(folder) ? readdirSync(folder) : []).sort().filter((name) => name.endsWith('.yaml')).map((name) => name.slice(0, -5))
  .filter((id) => {
    const file = join(folder, `${id}.yaml`);
    if (!UUID.test(id) || !lstatSync(file).isFile()) return false;
    const address = /^collection:[ \t]*(['"]?)(\S+?)\1[ \t]*(?:#.*)?$/m.exec(readFileSync(file, 'utf8'))?.[2];
    return address === collectionOf(id);
  });
