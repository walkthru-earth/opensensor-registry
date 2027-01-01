#!/usr/bin/env node
// Prints what .github/workflows/dev.yml needs to know about a folder of development, from places.json. It needs no npm package.
//   node scripts/dev-place.mjs <folder>            store= and role= as lines for GITHUB_OUTPUT
//   node scripts/dev-place.mjs <folder> --catalog  the JSON for --host of store-catalog.mjs
import { developmentCatalog, developmentRole, developmentStore } from './lib/development.mjs';
import { complain } from './lib/text.mjs';

try {
  const [folder, option, ...rest] = process.argv.slice(2);
  if (rest.length > 0 || ![undefined, '--catalog'].includes(option)) throw new Error('usage: node scripts/dev-place.mjs <folder> [--catalog]');
  const store = developmentStore(folder);
  console.log(option ? JSON.stringify(developmentCatalog(folder)) : `store=${store}\nrole=${developmentRole()}`);
} catch (e) {
  complain(e.message);
  process.exitCode = 2;
}
