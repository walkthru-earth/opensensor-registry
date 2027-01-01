#!/usr/bin/env node
// Checks the Things of the shared store, also those with no entry, docs/hosting.md#the-daily-report. It writes what scripts/report-hosted.mjs sends
// to the gateway, and when each Thing had its turn for the next run. It signs in nowhere and never asks the gateway which Things it has.
//   node scripts/check-hosted.mjs --out <folder> [--last <file of the run before>] [--dev]
// A fault of a Thing is a warning. Only a fault of our own ends it with 1.
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { checkThing, checkThings } from './lib/collection.mjs';
import { entriesIn, readStore } from './lib/development.mjs';
import { entryNames, readEntry } from './lib/entry.mjs';
import { LIMITS, nextOf, resultOf, thingsOf, turnsOf, waitingOf } from './lib/hosted.mjs';
import { HOSTED_DEV_FILE, HOSTED_FILE, readDevSettings, readHosted, readSettings } from './lib/hosting.mjs';
import { ROOT, loadSpec } from './lib/spec.mjs';
import { checkStore, selfTest } from './lib/store.mjs';
import { complain, printable, say } from './lib/text.mjs';

const MAX_LAST = 8 * 1024 * 1024;

// Checks the Collection as the build does, and its folder. Without a Collection that can be read it looks at the folder alone. A fault is looked at a
// second time, since a check between a data file and its File Item misses the one that is on its way.
export const checkFolder = async (entry, spec, { look, ...options }) => {
  let how;
  const twice = async (...args) => {
    how = await look(...args);
    if (resultOf({ status: how.status, store: how }) === 'faults') how = await look(...args);
    return how;
  };
  const checked = await checkThing(entry, spec, { ...options, store: twice });
  if (how !== undefined || checked.status !== 'unreachable') return checked;
  await twice(entry.entry.collection, spec, { deadline: options.deadline });
  return how.folder?.isMissing ? { ...checked, status: how.status, errors: how.errors, store: how } : checked;
};

export const checkHosted = async ({ store, bucket, folders, hosted, entries, turns = {}, now = Date.now(), side = 'production', limits = LIMITS, options = {} }) => {
  const spec = await loadSpec();
  await selfTest(spec);
  const { things, empty } = thingsOf({ folders, hosted, entries });
  const chosen = nextOf(things, turns, now, limits.things);
  const at = Math.floor(now / 1000);
  const made = mkdtempSync(join(tmpdir(), 'opensensor-hosted-'));
  try {
    entriesIn(made, store, chosen.map((id) => `thing=${id}`));
    const turnOf = ({ id }) => (Object.hasOwn(turns, id) ? turns[id] : 0);
    const checked = await checkThings(entryNames(made).map((name) => readEntry(made, name)), spec, {
      budgetMs: limits.budgetMs, shuffle: String(now), lastRead: turnOf, side, check: checkFolder,
      look: (url, pins, given) => checkStore(url, pins, { ...given, bucket, mode: 'deep', limits: { totalMs: limits.thingMs, graceMs: limits.graceMs } }), ...options,
    });
    const results = checked.map((one) => ({ id: one.id, status: one.status, errors: one.errors, result: resultOf(one), late: one.status === 'unread' || one.store?.missed === true, isWaiting: one.store?.folder?.isMissing === true, files: one.store?.folder?.files }));
    // One that had no time keeps its place in the line. Each other one goes to its end, also when the check said nothing, or it would take a place each day.
    const had = Object.fromEntries(results.filter(({ late }) => !late).map(({ id }) => [id, at]));
    const before = Object.fromEntries(things.filter((id) => Object.hasOwn(turns, id)).map((id) => [id, turns[id]]));
    return { report: { at, things: results.filter(({ result }) => result).map(({ id, result }) => [id, result]) }, turns: { ...before, ...had }, results, empty, left: things.length - chosen.length };
  } finally {
    rmSync(made, { recursive: true, force: true });
  }
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { out: { type: 'string' }, last: { type: 'string' }, dev: { type: 'boolean', default: false } } });
  if (!values.out) {
    complain('usage: node scripts/check-hosted.mjs --out <folder> [--last <file>] [--dev]');
    process.exit(2);
  }
  const settings = values.dev ? readDevSettings() : readSettings();
  const { UPSTREAM, BUCKET, PREFIX } = settings;
  const store = `${UPSTREAM}/${BUCKET}/${PREFIX}`;
  const isFile = values.last && existsSync(values.last) && lstatSync(values.last).isFile() && lstatSync(values.last).size <= MAX_LAST;
  const turns = isFile ? turnsOf(readFileSync(values.last, 'utf8')) : {};
  const shared = await readStore(store, { development: values.dev });
  const list = readHosted(values.dev ? HOSTED_DEV_FILE : HOSTED_FILE);
  const { report, turns: next, results, empty, left } = await checkHosted({
    store, bucket: `${UPSTREAM}/${BUCKET}`, folders: (await shared.top()).folders, hosted: list,
    entries: values.dev ? [] : entryNames(join(ROOT, 'things')).map((name) => name.slice(0, -5)), turns, side: values.dev ? 'development' : 'production',
  });
  for (const { id, status, errors, result, late, isWaiting } of results) {
    say(`${result ?? (late ? 'no time' : 'not checked yet')} thing=${id}${isWaiting ? ', with no Collection yet' : ''}`);
    if (result !== 'good') for (const error of errors) say(`  ${status}, ${error}`);
    if (result === 'faults' && process.env.GITHUB_ACTIONS) console.log(`::warning title=Files with a fault::thing=${printable(id)}, see the log of this step. Nothing was stopped, docs/hosting.md`);
  }
  for (const id of empty) say(`no files yet thing=${id}`);
  const late = results.filter((one) => one.late).length;
  say(`${results.length - late} Things had their turn, ${left + late} wait for the next run`);
  // The files of these may never change again, so no later run finds them good.
  const { waiting, unknown } = await waitingOf(results, list, { sizesOf: shared.sizesOf, settings });
  for (const { id, count, word } of waiting) {
    say(`may wait at its first allowance thing=${id}, ${count} files, the check says ${word}. Look at it, and then npm run desk:full${values.dev ? ':dev' : ''} -- ${id}`);
    if (process.env.GITHUB_ACTIONS) console.log(`::warning title=May wait at its first allowance::thing=${printable(id)}, ${count} files, docs/hosting.md#a-thing-that-waits-at-its-first-allowance`);
  }
  if (unknown.length > 0) say(`${unknown.length} Things were not good, and the store did not say in time how many files they have`);
  const out = resolve(values.out);
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'hosted-check.json'), `${JSON.stringify({ ...report, turns: next })}\n`);
  // A listing that got no answer still runs, and would keep the process alive.
  process.exit();
}
