#!/usr/bin/env node
// Checks entries and the Collections they point at.
//   npm run validate                                   every entry of things/
//   npm run validate -- things/<uuid>.yaml ...         these entries
//   npm run validate -- --base <folder> --head <folder> [--event <file> --paths <file>]
//     the entries that differ between two checkouts, as CI does for a pull request.
//     --event is the event file of GitHub. With it the author must be allowed to make each change.
//     --paths has the path of every file the pull request changes, each with a NUL after it
// The exit code is 0 when all pass, 1 when one fails and 2 on a usage error.
import { readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { checkThings } from './lib/collection.mjs';
import { changedNames, entryNames, readEntry } from './lib/entry.mjs';
import { authorOf, mixErrors, ownershipErrors, pathErrors } from './lib/ownership.mjs';
import { ROOT, loadSpec } from './lib/spec.mjs';
import { selfTest } from './lib/store.mjs';
import { complain, say } from './lib/text.mjs';

const from = process.env.INIT_CWD ?? process.cwd();

const selection = () => {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      base: { type: 'string' }, head: { type: 'string' }, event: { type: 'string' }, paths: { type: 'string' },
    },
  });
  if (Boolean(values.base) !== Boolean(values.head) || (values.base && positionals.length > 0)) {
    throw new Error('give entry files, or --base and --head together');
  }
  if (values.event && !values.head) throw new Error('--event goes with --base and --head');
  if (Boolean(values.event) !== Boolean(values.paths)) throw new Error('give --event and --paths together');
  if (values.head) {
    const [base, head] = [values.base, values.head].map((folder) => join(resolve(from, folder), 'things'));
    const { changed, removed } = changedNames(base, head);
    const author = values.event && authorOf(resolve(from, values.event), process.env.INTAKE_BOT_LOGIN);
    const before = entryNames(base);
    const owner = (name, change) => (author ? ownershipErrors(author, {
      before: before.includes(name) ? readEntry(base, name).entry ?? null : undefined, ...change,
    }) : []);
    return {
      entries: changed.map((name) => {
        const entry = readEntry(head, name);
        return { ...entry, errors: [...entry.errors, ...owner(name, { after: entry.entry })] };
      }),
      refused: author ? [
        ...pathErrors(author, readFileSync(resolve(from, values.paths), 'utf8').split('\0').filter(Boolean)),
        ...mixErrors(author, { added: changed.filter((name) => !before.includes(name)), removed }),
      ] : [],
      removed: removed.map((name) => ({ name, errors: owner(name, { removed: true }) })),
    };
  }
  if (positionals.length > 0) {
    return { entries: positionals.map((file) => readEntry(dirname(resolve(from, file)), basename(file))), removed: [] };
  }
  const things = join(ROOT, 'things');
  return { entries: entryNames(things).map((name) => readEntry(things, name)), removed: [] };
};

let chosen;
try {
  chosen = selection();
} catch (e) {
  complain(e.message);
  process.exit(2);
}
let failed = 0;
const spec = chosen.entries.length > 0 ? await loadSpec() : undefined;
if (spec) await selfTest(spec);
for (const error of chosen.refused ?? []) {
  failed += 1;
  say(`refused ${error}`);
}
for (const { name, errors } of chosen.removed) {
  if (errors.length > 0) failed += 1;
  say(`${errors.length > 0 ? 'refused' : 'removed'} ${name}`);
  for (const error of errors) say(`  ${error}`);
}
for (const { name, status: found, errors, collection, warnings, notes = [], store } of await checkThings(chosen.entries, spec)) {
  // No data file was looked at for lack of time, so this cannot pass. A store that was checked in part passes with its warning.
  const status = found === 'valid' && store?.missed && !store.read ? 'unchecked' : found;
  if (status !== 'valid') failed += 1;
  say(`${status} ${name}${collection ? `, ${collection.title}` : ''}`);
  for (const error of errors) say(`  ${error}`);
  for (const warning of warnings) say(`  warning, ${warning}`);
  for (const note of notes) say(`  note, ${note}`);
}
say(`${chosen.entries.length} entries checked, ${chosen.removed.length} removed, ${failed} failed`);
process.exitCode = failed > 0 ? 1 : 0;
