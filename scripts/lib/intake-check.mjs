// Runs the checks of this registry on the waiting registrations, docs/intake.md. This is the part of the intake that
// reads documents from outside, so daily.yml runs it in a job that cannot sign in anywhere.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import YAML from 'yaml';
import { checkThings } from './collection.mjs';
import { readEntry } from './entry.mjs';
import { UUID } from './intake.mjs';
import { say } from './text.mjs';

// The library quotes each value, so a text can never become a key. Double quotes let entryIsOf read it without a package.
export const entryText = ({ collection, notes }) => YAML.stringify(
  { collection, contact_private: true, ...(notes ? { notes } : {}) },
  { lineWidth: 0, defaultStringType: 'QUOTE_DOUBLE', defaultKeyType: 'PLAIN' },
);

// An entry file is written and read back, as for a pull request.
export const checkQueue = async ({ queue, spec, options = {} }) => {
  if (queue.some(({ thing }) => !UUID.test(thing))) throw new Error('the queue has a row with a wrong id');
  const folder = mkdtempSync(join(tmpdir(), 'opensensor-intake-'));
  const results = [];
  try {
    const rows = new Map(queue.map((row) => [row.thing, { version: row.version, text: entryText(row) }]));
    const entries = [...rows].map(([thing, { text }]) => {
      writeFileSync(join(folder, `${thing}.yaml`), text);
      return readEntry(folder, `${thing}.yaml`);
    });
    // One try for a store, since a row that got no answer is checked again tomorrow.
    for (const { id, status } of await checkThings(entries, spec, { tries: 1, ...options })) {
      results.push({ thing: id, status, ...rows.get(id) });
      // Not the errors, since they repeat text of a submission nobody has looked at.
      say(`${status} ${id}`);
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
  return { results };
};
