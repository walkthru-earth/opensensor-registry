// A run that meets an upload. A board sends a data file, then its File Item and then the Collection, so a check can find the first alone. That
// marks no Thing, and a data file that stays alone still does. The validator is the pinned one, and its own test files are the store.
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { checkHosted } from '../scripts/check-hosted.mjs';
import { AGAIN_MS, BUDGET_MS, checkThings } from '../scripts/lib/collection.mjs';
import { loadHistory } from '../scripts/lib/history.mjs';
import { LIMITS, linesOf, resultOf } from '../scripts/lib/hosted.mjs';
import { buildIndex, indexText } from '../scripts/lib/network.mjs';
import { loadSpec } from '../scripts/lib/spec.mjs';
import { STORE_LIMITS, notChecked, summaryOf, unlessOnItsWay, verdictOf } from '../scripts/lib/store.mjs';
import { checkOnce } from './quick.mjs';
import { BASE, webFetcher } from './store-web.mjs';

const spec = await loadSpec();
const real = await import(join(spec.validator, 'src/index.mjs'));
const ID = 'c89980f8-6bf1-4f99-b7ac-3ba7d46b85b0';
const THING = `thing=${ID}`;
const entry = { name: `${ID}.yaml`, id: ID, errors: [], entry: { collection: `${BASE}${THING}/collection.json`, contact: 'octocat' } };
const DAY = 'year=2026/month=12/day=23';
const [LAST, BEFORE] = [`${DAY}/data_0315`, `${DAY}/data_0300`];
const at = (text) => Date.parse(`2026-12-${text}Z`);
const LATER = at('26T02:50:00');

const scratch = mkdtempSync(join(tmpdir(), 'registry-sending-'));
after(() => rmSync(scratch, { recursive: true, force: true }));
cpSync(join(spec.validator, 'test/fixtures/store', THING), join(scratch, THING), { recursive: true });
for (const name of readdirSync(join(scratch, THING), { recursive: true }).filter((n) => /\.(json|md)$/.test(n))) {
  const file = join(scratch, THING, name);
  const text = readFileSync(file, 'utf8').replaceAll('https://data.source.coop', 'https://data.example.org');
  writeFileSync(file, name === 'collection.json' ? JSON.stringify({ ...JSON.parse(text), updated: '2026-12-23T12:00:00Z' }) : text);
}

// What the real validator says about the store while the files in gone are not there yet.
const { maxFiles, maxMonths, graceMs, ...given } = STORE_LIMITS;
// isHosted reads it as the check of the hosted Things does.
const readAt = async (gone = [], isHosted = false) => {
  const fetcher = webFetcher({ root: scratch, hidden: gone, busy: Object.fromEntries(gone.map((name) => [name, 404])) });
  const report = await real.validate(entry.entry.collection, {
    maxFiles, maxMonths, now: new Date(LATER).toISOString(), ...(isHosted ? { mode: 'deep', thing: true, bucket: BASE.slice(0, BASE.indexOf('/opensensor-space')) } : {}), limits: { ...given, waitMs: 1 }, fetcher,
  });
  return verdictOf(summaryOf(report, real.RULES, './thumbnail.png'));
};
const [WHOLE, ALONE, OTHER, TWO] = await Promise.all([[], [`${LAST}.json`], [`${BEFORE}.json`], [`${LAST}.json`, `${BEFORE}.json`]].map((gone) => readAt(gone)));

// Runs a check with one answer after the other, and says how often the store was read.
const web = webFetcher({ root: scratch });
const runOf = async (answers, more = {}) => {
  let asked = 0;
  const store = async () => { asked += 1; return structuredClone(answers[Math.min(asked, answers.length) - 1]); };
  const [found] = await checkThings([entry], spec, { waitMs: 0, againMs: 1, checkCollection: checkOnce, fetcher: web, store, ...more });
  return { ...found, asked };
};

test('a data file alone is named, and nothing else is', () => {
  assert.equal(WHOLE.status, 'valid');
  assert.equal(WHOLE.onItsWay, null);
  assert.equal(ALONE.status, 'invalid');
  assert.deepEqual(ALONE.errors.map((line) => line.split(' ')[0]), ['OST-PAR-002']);
  assert.equal(ALONE.onItsWay, `${LAST}.parquet`);
  // Two at once are no upload, since a board sends one pair after the other.
  assert.equal(TWO.status, 'invalid');
  assert.equal(TWO.onItsWay, null);
  // Beside another fault it does not matter.
  const rules = [{ rule: 'OST-PAR-002', severity: 'error', writer: 'board', count: 1, path: `${LAST}.parquet`, message: 'x' }, { rule: 'OST-ITM-001', severity: 'error', writer: 'board', count: 1, path: 'x', message: 'x' }];
  assert.equal(verdictOf({ rules, pairs: 1, complete: true, settled: true }).onItsWay, null);
  assert.equal(verdictOf({ rules: rules.slice(1), pairs: 1, complete: true, settled: true }).onItsWay, null);
  assert.equal(verdictOf({ rules: rules.slice(0, 1), pairs: 1, complete: true, settled: true }).onItsWay, `${LAST}.parquet`);
});

test('the build takes the second answer when it met an upload', async () => {
  const good = await runOf([ALONE, WHOLE]);
  assert.deepEqual([good.status, good.errors, good.asked, good.store.complete], ['valid', [], 2, true]);
  assert.deepEqual([(await runOf([WHOLE])).asked, (await runOf([TWO])).asked], [1, 1], 'a good one and another fault are read once');
});

test('a data file that stays without its File Item is an error', async () => {
  const bad = await runOf([ALONE, ALONE]);
  assert.deepEqual([bad.status, bad.asked], ['invalid', 2]);
  assert.match(bad.errors.join(), /OST-PAR-002/);
  const worse = await runOf([ALONE, TWO]);
  assert.equal(worse.status, 'invalid');
});

test('another file in the second look is the next pair of a board that catches up', async () => {
  const found = await runOf([OTHER, ALONE]);
  assert.deepEqual([found.status, found.errors, found.asked], ['valid', [], 2]);
  assert.match(found.warnings.join('\n'), /the board was sending its newest file\nOST-PAR-002/);
});

test('a young file has the time in which a board tries again', () => {
  // The window of data_0315 ends at 03:30, and the board has until 04:00.
  const said = (now) => unlessOnItsWay(ALONE, { seen: ALONE.onItsWay, now: at(now) }).status;
  assert.deepEqual(['23T03:30:20', '23T03:59:59', '23T04:00:00', '24T02:50:00'].map(said), ['valid', 'valid', 'invalid', 'invalid']);
  // A name that lies ahead is young only when it is as near.
  assert.deepEqual(['22T07:30:00', '23T03:00:00', '23T03:00:01'].map(said), ['invalid', 'invalid', 'valid']);
  // A name with no time is never young.
  assert.equal(unlessOnItsWay({ ...ALONE, onItsWay: 'x.parquet' }, { seen: 'x.parquet', now: 0 }).status, 'invalid');
  assert.equal(unlessOnItsWay(TWO, { now: at('23T03:30:20') }).status, 'invalid');
});

test('with no time for a second look nothing is decided', async () => {
  const start = Date.now();
  const found = await runOf([ALONE, WHOLE], { budgetMs: 30_000, againMs: 30_000 });
  assert.ok(Date.now() - start < 10_000);
  assert.deepEqual([found.status, found.asked, found.store.complete, found.store.settled], ['valid', 1, false, false]);
  // A second look that did not come to an end does not count either.
  const missed = await runOf([ALONE, { ...WHOLE, missed: true, warnings: ['late'] }]);
  assert.deepEqual([missed.asked, missed.store.missed], [2, false]);
  // The store is away in the second look, or the check of it ended by a fault of ours. The first answer stays.
  for (const second of [{ ...WHOLE, status: 'unreachable', errors: ['OST-CRL-001 no answer'] }, notChecked('the validator stopped with SIGKILL')]) {
    const first = await runOf([ALONE, second]);
    assert.deepEqual([first.asked, first.status, first.errors], [2, 'valid', []]);
    assert.match(first.warnings.join(), /the board was sending its newest file/);
  }
  let reads = 0;
  const away = await runOf([ALONE], { tries: 1, fetcher: (...args) => { reads += 1; return reads === 1 ? web(...args) : new Response('busy', { status: 503 }); } });
  assert.deepEqual([away.status, away.asked, reads], ['valid', 1, 2]);
  assert.ok(AGAIN_MS * 4 < Math.min(BUDGET_MS, LIMITS.budgetMs));
});

test('an upload sets no mark and ends none', async () => {
  const noTime = { budgetMs: 30_000, againMs: 30_000 };
  let last;
  const day = async (n, answers, more) => {
    const history = await loadHistory('https://net.example.org', { waitMs: 0, fetcher: async () => (last ? new Response(last) : new Response('', { status: 404 })) });
    last = indexText(buildIndex([await runOf(answers, more)], spec, new Date(LATER + n * 86_400_000).toISOString(), history));
    return JSON.parse(last).things[0];
  };
  assert.equal((await day(0, [WHOLE])).status, 'valid');
  const met = await day(1, [ALONE], noTime);
  assert.deepEqual([met.status, met.store_mark], ['valid', null]);
  // One that had a mark keeps it until a whole look finds nothing.
  assert.equal((await day(2, [ALONE])).status, 'invalid');
  assert.equal((await day(3, [ALONE], noTime)).status, 'invalid');
  assert.equal((await day(4, [ALONE, WHOLE])).status, 'valid');
});

test('many Things that were sending wait together and only they are read again', { timeout: 60_000 }, async () => {
  const ids = Array.from({ length: 40 }, (_, n) => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`);
  const asked = new Map();
  const check = async ({ id }) => {
    asked.set(id, (asked.get(id) ?? 0) + 1);
    const isSending = Number(id.slice(0, 8)) % 2 === 0 && asked.get(id) === 1;
    return { id, status: 'valid', errors: [], warnings: [], store: { onItsWay: isSending ? `${LAST}.parquet` : null } };
  };
  const start = Date.now();
  const found = await checkThings(ids.map((id) => ({ id, name: `${id}.yaml`, errors: [] })), spec, { check, againMs: 200 });
  assert.ok(Date.now() - start < 2000, 'one wait for all 20');
  assert.deepEqual(found.map(({ id }) => id), ids);
  for (const id of ids) assert.equal(asked.get(id), Number(id.slice(0, 8)) % 2 === 0 ? 2 : 1);
});

// The check of the hosted Things, which reads the rows too and feeds the report to the gateway.
const hostedRun = async (answers, { folder = THING, fetcher = web, ...options } = {}) => {
  let asked = 0;
  const look = async () => { asked += 1; return structuredClone(answers[Math.min(asked, answers.length) - 1]); };
  const { report, results } = await checkHosted({ store: BASE.slice(0, -1), folders: [folder], hosted: {}, entries: [], now: LATER, options: { waitMs: 0, againMs: 1, checkCollection: checkOnce, fetcher, look, ...options } });
  if (report.things.length === 0) assert.match(linesOf(results[0]).join('\n'), /^not checked yet thing=\S+(, with no Collection yet)?\n {2}\S/);
  return { things: report.things, asked };
};

test('the report has the second answer too, also for a Collection that is behind', async () => {
  const [whole, alone] = await Promise.all([readAt([], true), readAt([`${LAST}.json`], true)]);
  assert.deepEqual([whole.folder.result, alone.folder.result], ['good', 'faults']);
  assert.equal(alone.onItsWay, `${LAST}.parquet`);
  assert.equal(resultOf({ status: whole.status, store: whole }), 'good');
  assert.deepEqual(await hostedRun([alone, whole]), { things: [[ID, 'good']], asked: 2 });
  assert.deepEqual(await hostedRun([alone, alone]), { things: [[ID, 'faults']], asked: 2 });
  assert.deepEqual(await hostedRun([alone], { budgetMs: 30_000, againMs: 30_000 }), { things: [], asked: 1 }, 'not known is not reported');
  // The pair is there and the Collection comes next.
  const behind = verdictOf({ rules: [{ rule: 'OST-CRL-008', severity: 'warning', writer: 'board', count: 1, path: 'collection.json', message: 'x' }], pairs: 1, complete: true, settled: false });
  assert.equal(behind.onItsWay, 'collection.json');
  const open = { ...behind, folder: { ...whole.folder, result: 'open' } };
  assert.deepEqual(await hostedRun([open, whole]), { things: [[ID, 'good']], asked: 2 });
  assert.deepEqual(await hostedRun([open, open]), { things: [], asked: 2 }, 'one that stays behind is no fault');
});

test('the log says why a Thing is not decided, and nothing about a good one', () => {
  const one = { id: ID, status: 'valid', errors: [], warnings: ['the board was sending its newest file'], late: false, isWaiting: false };
  assert.deepEqual(linesOf(one), [`not checked yet ${THING}`, '  the board was sending its newest file']);
  assert.deepEqual(linesOf({ ...one, result: 'good', isWaiting: true }), [`good ${THING}, with no Collection yet`]);
  assert.deepEqual(linesOf({ ...one, result: 'faults', status: 'invalid', errors: ['x'] }), [`faults ${THING}`, '  invalid, OST-..., with no more in this log']);
  assert.deepEqual(linesOf({ ...one, late: true, warnings: [] }), [`no time ${THING}`]);
});

test('a folder with no Collection yet gets the second look too', async () => {
  const fetcher = async () => new Response('', { status: 404 });
  const said = (files, onItsWay = null) => ({ ...WHOLE, status: files === 'good' ? 'valid' : 'invalid', errors: files === 'good' ? [] : ['OST-PAR-002 alone'], onItsWay, folder: { ...WHOLE.folder, collection: 'missing', isMissing: true, files, result: files === 'good' ? 'good' : 'faults' } });
  const alone = said('fault', `${LAST}.parquet`);
  assert.deepEqual(await hostedRun([alone, said('good')], { fetcher, tries: 1 }), { things: [[ID, 'good']], asked: 2 });
  assert.deepEqual(await hostedRun([alone, alone], { fetcher, tries: 1 }), { things: [[ID, 'faults']], asked: 2 });
  assert.deepEqual(await hostedRun([alone], { fetcher, tries: 1, budgetMs: 30_000, againMs: 30_000 }), { things: [], asked: 1 });
});
