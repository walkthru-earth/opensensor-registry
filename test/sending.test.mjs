// A run that meets an upload. A board sends a data file, then its File Item and then the Collection, so a check can find the first alone. That
// marks no Thing, and a data file that stays alone after the time of its board still does. The validator is the pinned one, and its own test files are the store.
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
import { STORE_LIMITS, notChecked, summaryOf, verdictOf } from '../scripts/lib/store.mjs';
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
const MINUTE = 60_000;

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
// uploaded is when the files were sent, a minute ago when nothing is said.
const readAt = async (gone = [], { isHosted = false, uploaded = LATER - MINUTE, root = scratch, now = LATER } = {}) => {
  const fetcher = webFetcher({ root, uploaded, hidden: gone, busy: Object.fromEntries(gone.map((name) => [name, 404])) });
  const report = await real.validate(entry.entry.collection, {
    maxFiles, maxMonths, now: new Date(now).toISOString(), ...(isHosted ? { mode: 'deep', thing: true, bucket: BASE.slice(0, BASE.indexOf('/opensensor-space')) } : {}), limits: { ...given, waitMs: 1 }, fetcher,
  });
  return verdictOf(summaryOf(report, real.RULES, './thumbnail.png'));
};
const LOST = [`${LAST}.json`];
const [WHOLE, ALONE, TWO, FAULT] = await Promise.all([readAt(), readAt(LOST), readAt([...LOST, `${BEFORE}.json`]), readAt(LOST, { uploaded: LATER - 76 * MINUTE })]);

// The same store with the Collection from before the last file.
const behind = mkdtempSync(join(tmpdir(), 'registry-behind-'));
after(() => rmSync(behind, { recursive: true, force: true }));
cpSync(join(scratch, THING), join(behind, THING), { recursive: true });
writeFileSync(join(behind, THING, 'collection.json'), JSON.stringify({ ...JSON.parse(readFileSync(join(scratch, THING, 'collection.json'), 'utf8')), updated: '2026-12-23T03:15:00Z' }));
const behindSince = (hours) => readAt([], { root: behind, uploaded: LATER - hours * 60 * MINUTE });

// Runs a check with one answer after the other, and says how often the store was read.
const web = webFetcher({ root: scratch });
const runOf = async (answers, more = {}) => {
  let asked = 0;
  const store = async () => { asked += 1; return structuredClone(answers[Math.min(asked, answers.length) - 1]); };
  const [found] = await checkThings([entry], spec, { waitMs: 0, againMs: 1, checkCollection: checkOnce, fetcher: web, store, ...more });
  return { ...found, asked };
};

const ruleIds = (lines) => lines.map((line) => line.split(' ')[0]).filter((word) => word.startsWith('OST-PAR') || word === 'OST-CRL-013');

test('a data file alone is not decided while its board can still send the rest', () => {
  assert.deepEqual([WHOLE.status, WHOLE.onItsWay, WHOLE.complete, WHOLE.settled], ['valid', null, true, true]);
  for (const one of [ALONE, TWO]) {
    assert.deepEqual([one.status, one.errors, one.complete, one.settled], ['valid', [], false, false]);
    assert.deepEqual(ruleIds(one.warnings), ['OST-CRL-013']);
    assert.match(one.onItsWay, /^year=\S+\/data_03\d\d\.parquet$/);
  }
  // After that it is a fault at once, and no second look can change it.
  assert.deepEqual([FAULT.status, ruleIds(FAULT.errors), FAULT.onItsWay], ['invalid', ['OST-PAR-002'], null]);
});

test('a data file alone counts as no pair, and another fault beside it is no upload', () => {
  const finding = (rule, path) => ({ rule, severity: real.RULES.get(rule).severity, path, message: 'x' });
  const alone = finding('OST-CRL-013', `${LAST}.parquet`);
  const said = (findings, counts) => summaryOf({ findings, counts, listing: true }, real.RULES, './thumbnail.png');
  assert.equal(said([alone], { items: 23, data_files: 24 }).pairs, 23);
  const wayOf = (...findings) => verdictOf(said(findings, { items: 1, data_files: 2 })).onItsWay;
  assert.equal(wayOf(alone), `${LAST}.parquet`);
  assert.equal(wayOf(alone, finding('OST-ITM-001', `${BEFORE}.json`)), null);
  assert.equal(wayOf(finding('OST-CRL-008', 'collection.json')), 'collection.json');
  assert.equal(wayOf(finding('OST-CRL-008', 'README.md')), null);
});

test('the build takes the second answer when it met an upload', async () => {
  const good = await runOf([ALONE, WHOLE]);
  assert.deepEqual([good.status, good.errors, good.asked, good.store.complete], ['valid', [], 2, true]);
  assert.deepEqual([(await runOf([TWO, WHOLE])).asked, (await runOf([WHOLE])).asked, (await runOf([FAULT, WHOLE])).asked], [2, 1, 1]);
  const open = await runOf([ALONE, ALONE]);
  assert.deepEqual([open.status, open.asked, ruleIds(open.warnings)], ['valid', 2, ['OST-CRL-013']]);
});

test('a data file that stays without its File Item is an error', async () => {
  for (const answers of [[FAULT], [ALONE, FAULT]]) {
    const bad = await runOf(answers);
    assert.deepEqual([bad.status, bad.asked, ruleIds(bad.errors)], ['invalid', answers.length, ['OST-PAR-002']]);
  }
  // A store that says no time of an upload has only the end of the file, which is days ago here.
  const silent = await readAt(LOST, { uploaded: {} });
  assert.deepEqual([silent.status, ruleIds(silent.errors)], ['invalid', ['OST-PAR-002']]);
});

test('a board that catches up is no fault while its Collection waits for the other files', async () => {
  // All files were sent in the last hours.
  const [met, stopped] = await Promise.all([3, 9].map(behindSince));
  assert.deepEqual([met.status, met.errors, met.onItsWay, met.complete, met.settled], ['valid', [], 'collection.json', false, false]);
  assert.equal(stopped.status, 'invalid');
  assert.match(stopped.errors.join(), /OST-COL-003/);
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
    assert.deepEqual(ruleIds(first.warnings), ['OST-CRL-013']);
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
  assert.equal((await day(2, [FAULT])).status, 'invalid');
  assert.equal((await day(3, [ALONE], noTime)).status, 'invalid');
  assert.equal((await day(4, [ALONE])).status, 'invalid');
  assert.equal((await day(5, [ALONE, WHOLE])).status, 'valid');
});

test('a board that ended between its files stays one step behind for good, and the 30 days then end only when it still sends', async () => {
  for (const [rule, stuck] of [['OST-PAR-002', FAULT], ['OST-COL-003', await behindSince(9)]]) {
    for (const stays of [true, false]) {
      let last;
      for (const [n, answer, isLinked] of [[0, WHOLE, true], [1, stuck, true], [30, stuck, true], [31, stuck, stays], [32, stuck, stays], [400, stuck, stays]]) {
        const history = await loadHistory('https://net.example.org', { waitMs: 0, fetcher: async () => (last ? new Response(last) : new Response('', { status: 404 })) });
        last = indexText(buildIndex([{ ...await runOf([answer]), stays }], spec, new Date(LATER + n * 86_400_000).toISOString(), history));
        const [thing] = JSON.parse(last).things;
        // Its real result is there each day.
        assert.deepEqual([thing.status, thing.errors.some((line) => line.startsWith(rule))], n === 0 ? ['valid', false] : ['invalid', true], `${rule} ${n}`);
        assert.deepEqual([thing.stale, typeof thing.title === 'string'], [n > 0 && isLinked, isLinked], `${rule} ${stays} ${n}`);
      }
    }
  }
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
  const isHosted = true;
  const [whole, alone, fault] = await Promise.all([readAt([], { isHosted }), readAt(LOST, { isHosted }), readAt(LOST, { isHosted, uploaded: LATER - 76 * MINUTE })]);
  assert.deepEqual([whole.folder.result, alone.folder.result, fault.folder.result], ['good', 'open', 'faults']);
  assert.equal(alone.onItsWay, `${LAST}.parquet`);
  assert.equal(resultOf({ status: whole.status, store: whole }), 'good');
  assert.deepEqual(await hostedRun([alone, whole]), { things: [[ID, 'good']], asked: 2 });
  assert.deepEqual(await hostedRun([fault]), { things: [[ID, 'faults']], asked: 1 });
  assert.deepEqual(await hostedRun([alone, fault]), { things: [[ID, 'faults']], asked: 2 });
  assert.deepEqual(await hostedRun([alone, alone]), { things: [], asked: 2 });
  assert.deepEqual(await hostedRun([alone], { budgetMs: 30_000, againMs: 30_000 }), { things: [], asked: 1 }, 'not known is not reported');
  // The pair is there and the Collection comes next.
  const behind = verdictOf({ rules: [{ rule: 'OST-CRL-008', severity: 'warning', writer: 'board', count: 1, path: 'collection.json', message: 'x' }], pairs: 1, complete: true, settled: false });
  assert.equal(behind.onItsWay, 'collection.json');
  const open = { ...behind, folder: { ...whole.folder, result: 'open' } };
  assert.deepEqual(await hostedRun([open, whole]), { things: [[ID, 'good']], asked: 2 });
  assert.deepEqual(await hostedRun([open, open]), { things: [], asked: 2 }, 'one that stays behind is no fault');
});

test('the log says why a Thing is not decided, and nothing about a good one', () => {
  const one = { id: ID, status: 'valid', errors: [], warnings: ['OST-CRL-013 A title, 1 found, first collection.json, x'], late: false, isWaiting: false };
  assert.deepEqual(linesOf(one), [`not checked yet ${THING}`, '  OST-CRL-013 A title, 1 found, first collection.json']);
  assert.deepEqual(linesOf({ ...one, result: 'good', isWaiting: true }), [`good ${THING}, with no Collection yet`]);
  assert.deepEqual(linesOf({ ...one, result: 'faults', status: 'invalid', errors: ['x'] }), [`faults ${THING}`, '  invalid, collection.json, with no more in this log']);
  assert.deepEqual(linesOf({ ...one, late: true, warnings: [] }), [`no time ${THING}`]);
});

test('a folder with no Collection yet gets the second look too', async () => {
  const fetcher = async () => new Response('', { status: 404 });
  const folder = (files, result) => ({ ...WHOLE.folder, collection: 'missing', isMissing: true, files, result });
  const good = { ...WHOLE, folder: folder('good', 'good') };
  const alone = { ...ALONE, folder: folder('gap', 'open') };
  const fault = { ...FAULT, folder: folder('fault', 'faults') };
  assert.deepEqual(await hostedRun([alone, good], { fetcher, tries: 1 }), { things: [[ID, 'good']], asked: 2 });
  assert.deepEqual(await hostedRun([alone, fault], { fetcher, tries: 1 }), { things: [[ID, 'faults']], asked: 2 });
  assert.deepEqual(await hostedRun([alone, alone], { fetcher, tries: 1 }), { things: [], asked: 2 });
});
