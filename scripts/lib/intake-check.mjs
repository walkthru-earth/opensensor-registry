// Runs the checks of this registry on the waiting registrations, docs/intake.md. This is the part of the intake that
// reads documents from outside, so daily.yml runs it in a job that cannot sign in anywhere.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkThings } from './collection.mjs';
import { readEntry } from './entry.mjs';
import { UUID, entryText } from './intake.mjs';
import { say } from './text.mjs';

// Enough for each row of a full queue to use all of its time, so each row gets a try. The job in
// daily.yml has more. The check of the store would not fit, docs/intake.md. The pull request of a row gets it.
export const BUDGET_MS = 25 * 60_000;

// An entry file is written and read back, as for a pull request. The result has no text, only how each check ended.
export const checkQueue = async ({ queue, spec, options = {} }) => {
  if (queue.some(({ thing }) => !UUID.test(thing))) throw new Error('the queue has a row with a wrong id');
  const folder = mkdtempSync(join(tmpdir(), 'opensensor-intake-'));
  const results = [];
  try {
    const rows = new Map(queue.map((row) => [row.thing, row]));
    const entries = [...rows].map(([thing, row]) => {
      writeFileSync(join(folder, `${thing}.yaml`), entryText(row));
      return readEntry(folder, `${thing}.yaml`);
    });
    // One try for a store, since a row that got no answer is checked again tomorrow.
    for (const { id, status } of await checkThings(entries, spec, { tries: 1, budgetMs: BUDGET_MS, store: false, ...options })) {
      // A row not read in time gives no result, so it waits for the next run and the day does not count as silent.
      if (status !== 'unread') results.push({ thing: id, version: rows.get(id).version, status });
      // Not the errors, since they repeat text of a submission nobody has looked at.
      say(`${status} ${id}`);
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
  return { results };
};
