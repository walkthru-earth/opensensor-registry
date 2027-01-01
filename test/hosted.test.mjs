// The run side of the daily report, docs/hosting.md#the-daily-report. Nothing here reads the network.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import YAML from 'yaml';
import { checkFolder, checkHosted } from '../scripts/check-hosted.mjs';
import { LIMITS, movesOf, nextOf, reportOf, resultOf, sendReport, thingsOf, turnsAfter, turnsOf, waitingOf } from '../scripts/lib/hosted.mjs';
import { readSettings } from '../scripts/lib/hosting.mjs';
import { PLACES } from '../scripts/lib/places.mjs';
import { ROOT, validatorCheckout } from '../scripts/lib/spec.mjs';
import { FOLDER_WORDS, STORE_LIMITS, checkStore, folderOf } from '../scripts/lib/store.mjs';
import { MAX_THINGS } from '../gateway/src/report.ts';

const scratch = mkdtempSync(join(tmpdir(), 'registry-hosted-'));
after(() => rmSync(scratch, { recursive: true, force: true }));
const idOf = (n) => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`;
const [A, B, C, D] = [1, 2, 3, 4].map(idOf);
const STORE = 'https://store.example/bucket/net';

test('the list is made of the public folders and hosted.json, and a Thing with no entry is in it', () => {
  const found = thingsOf({ folders: [`thing=${B}`, `thing=${A}`, `thing=${A}`, `thing=${D}`, 'thing=x', `thing=${A.toUpperCase()}x`, '_probe', 'admin'], hosted: { [C]: 1, [D]: 1 }, entries: [A, D] });
  // D is in hosted.json and has an entry, so the build checks it. A has an entry and may be one of the database.
  assert.deepEqual(found, { things: [A, B], empty: [C] });
});

test('those that waited longest come first, so many folders of one person only take their turn', () => {
  const things = Array.from({ length: 500 }, (_, n) => idOf(n));
  let turns = {};
  const had = Object.fromEntries(things.map((id) => [id, []]));
  for (let day = 1; day <= 8; day += 1) {
    const chosen = nextOf(things, turns, String(day), 150);
    assert.equal(chosen.length, 150);
    for (const id of chosen) had[id].push(day);
    turns = turnsAfter(things, turns, chosen, day * 86_400);
  }
  // 500 Things in parts of 150, so each has a turn at least each fourth day, also the ones with no turn on the first day.
  for (const days of Object.values(had)) assert.ok(days.length >= 2 && days[0] <= 4 && days[1] - days[0] <= 4, `${days}`);
  assert.deepEqual(nextOf([A, B, C], { [A]: 30, [B]: 10, [C]: 20 }, 'x', 2), [B, C]);
  assert.deepEqual(nextOf([A, B], { [A]: 30, constructor: 1 }, 'x', 1), [A], 'a new one comes after those that had a turn');
  // Those that waited as long come in another order each time.
  assert.ok(new Set(Array.from({ length: 30 }, (_, n) => nextOf([A, B, C], {}, String(n), 1)[0])).size > 1);
  assert.deepEqual(turnsAfter([A, B, C], { [A]: 5, [B]: 5, [D]: 5 }, [A], 100), { [A]: 100, [B]: 5, [C]: 99 }, 'a Thing with no folder is forgotten');
});

test('many new folders that use all of their time cannot keep the others from their turn', () => {
  // 100 Things that need 30 seconds, and each day 60 new ones that need all of their 90. With the new ones first nobody else would have a turn.
  const honest = Array.from({ length: 100 }, (_, n) => idOf(n));
  const all = [...honest];
  let turns = turnsAfter(honest, {}, honest, 1);
  const last = Object.fromEntries(honest.map((id) => [id, 0]));
  const counts = [];
  for (let day = 1; day <= 14; day += 1) {
    for (let n = 0; n < 60; n += 1) all.push(idOf(1000 + 60 * day + n));
    // Eight at the same time, as in checkThings. One that ends after the time of the run keeps its place.
    const free = Array(8).fill(0);
    const had = [];
    for (const id of nextOf(all, turns, String(day))) {
      const at = free.indexOf(Math.min(...free));
      free[at] += honest.includes(id) ? 30_000 : LIMITS.thingMs;
      if (free[at] <= LIMITS.budgetMs) had.push(id);
    }
    turns = turnsAfter(all, turns, had, day * 86_400);
    const mine = had.filter((id) => honest.includes(id));
    for (const id of mine) { assert.ok(day - last[id] <= 8, `${id} waited from day ${last[id]} to ${day}`); last[id] = day; }
    counts.push(mine.length);
  }
  assert.equal(counts[0], 100, 'the new ones of a day come last');
  for (const id of honest) assert.ok(last[id] >= 6, `${id} ${last[id]}`);
});

test('one run has a limit on the Things, on each of them and on its time, and it fits into its job and its report', () => {
  const { jobs } = YAML.parse(readFileSync(join(ROOT, '.github/workflows/daily.yml'), 'utf8'));
  const { things, budgetMs, thingMs, graceMs } = LIMITS;
  assert.ok(things > 0 && things <= MAX_THINGS);
  assert.ok(thingMs <= STORE_LIMITS.totalMs && thingMs < budgetMs);
  // The listing and the install need some minutes too.
  assert.ok(budgetMs + graceMs + 5 * 60_000 <= jobs.hosted['timeout-minutes'] * 60_000);
});

test('a result needs a file that was read, and a missing Collection is none', () => {
  const store = { reported: true, read: true, complete: true, missed: false };
  assert.equal(resultOf({ status: 'valid', store }), 'good');
  assert.equal(resultOf({ status: 'invalid' }), 'faults');
  for (const more of [{ reported: false }, { read: false }, { complete: false }, { missed: true }]) assert.equal(resultOf({ status: 'valid', store: { ...store, ...more } }), undefined);
  for (const status of ['unreachable', 'unread']) assert.equal(resultOf({ status, store }), undefined);
  assert.equal(resultOf({ status: 'valid' }), undefined);
  // What a validator says about the folder comes before that.
  for (const [result, wanted] of [['good', 'good'], ['faults', 'faults'], ['open', undefined]]) {
    for (const status of ['valid', 'invalid', 'unreachable']) assert.equal(resultOf({ status, store: { ...store, folder: { result } } }), wanted);
  }
});

test('a folder is good with a good file, no fault, no gap and a Collection that is right or not there yet', async () => {
  const table = {
    missing: { good: 'good', fault: 'faults', gap: 'open', none: 'open' },
    pass: { good: 'good', fault: 'faults', gap: 'open', none: 'open' },
    fail: { good: 'faults', fault: 'faults', gap: 'open', none: 'faults' },
    incomplete: { good: 'open', fault: 'faults', gap: 'open', none: 'open' },
  };
  assert.deepEqual(Object.fromEntries(FOLDER_WORDS.collection.map((collection) => [collection, Object.fromEntries(FOLDER_WORDS.files.map((files) => [files, folderOf({ collection, files }).result]))])), table);
  assert.deepEqual(['missing', 'pass'].map((collection) => folderOf({ collection, files: 'good' }).isMissing), [true, false]);
  // A word that is missing or that we do not know never makes a Thing good.
  for (const wrong of [undefined, null, true, 'x']) assert.deepEqual([folderOf({ collection: wrong, files: 'good' }).result, folderOf({ collection: 'missing', files: wrong }).result], ['open', 'open']);
  // Once the pinned validator knows a folder, its report has to have each word. Until then there is nothing to compare.
  const { RULES } = await import(join(validatorCheckout(), 'src/index.mjs'));
  const { thing } = JSON.parse(readFileSync(join(validatorCheckout(), 'schema/report.schema.json'), 'utf8')).properties;
  assert.equal(thing !== undefined, RULES.has('OST-COL-010'));
  if (thing) for (const [word, values] of Object.entries(FOLDER_WORDS)) assert.deepEqual([thing.required.includes(word), thing.properties[word].enum.toSorted()], [true, values.toSorted()]);
});

// A validator of our own that says what it was asked. Only one with the rule for a missing Collection knows the two options.
const validatorWith = (thing, { isNew = true } = {}) => {
  const at = mkdtempSync(join(scratch, 'validator-'));
  mkdirSync(join(at, 'src'));
  writeFileSync(join(at, 'package.json'), '{"type":"module"}');
  writeFileSync(join(at, 'src/index.mjs'), `export class EntryError extends Error {}
export const RULES = new Map(${isNew ? "[['OST-COL-010', { title: 'x' }]]" : '[]'});
export const validate = async (target, { thing, bucket, mode }) => {
  ${isNew ? '' : "if (thing !== undefined || bucket !== undefined) throw new EntryError('unknown option');"}
  if (${isNew} && (bucket === undefined) !== (thing === undefined)) throw new Error('one option alone');
  return { findings: [], counts: { data_files: 1, items: 1 }, listing: true, places: [{ stays: [{ grid_code: mode }] }], ...(thing ? { thing: ${JSON.stringify(thing)} } : {}) };
};`);
  return { validator: at };
};
test('the store is asked about a folder with no Collection only when the pinned validator knows it', async () => {
  const bucket = 'https://store.example/bucket';
  const target = `${STORE}/thing=${A}/collection.json`;
  const said = { collection: 'missing', files: 'good', items: {} };
  const ask = async (pins, more) => checkStore(target, pins, { limits: { totalMs: 20_000 }, ...more });
  assert.deepEqual((await ask(validatorWith(said), { bucket })).folder, { isMissing: true, files: 'good', result: 'good' });
  assert.equal((await ask(validatorWith({}), { bucket })).folder.result, 'open');
  // The daily check asks for both, since the header of a file does not say if its rows are good.
  assert.match(readFileSync(join(ROOT, 'scripts/check-hosted.mjs'), 'utf8'), /checkStore\(url, pins, \{ \.\.\.given, bucket, mode: 'deep', /);
  for (const mode of [undefined, 'deep']) assert.equal((await ask(validatorWith(said), { mode })).cell, mode ?? null);
  for (const [pins, more] of [[validatorWith(said), {}], [validatorWith(said, { isNew: false }), { bucket }]]) {
    const answer = await ask(pins, more);
    assert.deepEqual([answer.status, answer.reported, Object.hasOwn(answer, 'folder')], ['valid', true, false]);
  }
});

test('a folder with no Collection is looked at alone', async () => {
  const id = A;
  const entry = { name: `${id}.yaml`, id, entry: { collection: `${STORE}/thing=${id}/collection.json` }, errors: [] };
  const said = (collection, files) => ({ status: 'valid', errors: files === 'fault' ? ['canary'] : [], warnings: [], reported: true, read: true, complete: true, missed: false, folder: folderOf({ collection, files }) });
  const run = async (status, answers) => {
    let asked = 0;
    const look = async (url) => { assert.equal(url, entry.entry.collection); asked += 1; return answers.shift(); };
    const checked = await checkFolder(entry, {}, { look, waitMs: 1, fetcher: async () => new Response('{}', { status }) });
    return [resultOf(checked), asked, checked.errors.join()];
  };
  assert.deepEqual(await run(404, [said('missing', 'good')]), ['good', 1, '']);
  // A second look is a matter of checkThings, test/sending.test.mjs.
  assert.deepEqual(await run(404, [said('missing', 'fault')]), ['faults', 1, 'canary']);
  assert.deepEqual((await run(404, [said('missing', 'none')])).slice(0, 2), [undefined, 1]);
  // A store that is away, and the validator of today, say nothing about it. Neither does one that saw a Collection, since that was not checked here.
  for (const answer of [{ status: 'unreachable', errors: [], warnings: [], reported: true }, said('incomplete', 'good'), said('pass', 'good')]) assert.equal((await run(404, [answer]))[0], undefined);
  // A Collection that is wrong is a fault of its own, and the files are not looked at.
  assert.deepEqual((await run(200, [])).slice(0, 2), ['faults', 0]);
});

test('the check reports what it found and who had a turn, and one Thing never stops it', { timeout: 60_000 }, async () => {
  const now = Date.UTC(2027, 0, 2, 3);
  const at = now / 1000;
  const asked = [];
  // No Collection, one that is no Collection, and a store that gives no answer.
  const answers = { [A]: () => new Response('', { status: 404 }), [B]: () => Response.json({ type: 'Collection' }), [C]: () => { throw new Error('away'); } };
  const fetcher = async (url) => { const id = /thing=([^/]+)/.exec(url)[1]; asked.push(url); return answers[id](); };
  const input = { store: STORE, folders: [A, B, C].map((id) => `thing=${id}`), hosted: { [D]: 1 }, entries: [], now, options: { waitMs: 1, fetcher, look: async () => ({ status: 'unreachable', errors: [], warnings: [], reported: true }) } };
  const all = await checkHosted({ ...input, turns: { [A]: 5, [D]: 7 } });
  assert.deepEqual(all.report, { at, things: [[B, 'faults']] });
  assert.deepEqual(all.turns, { [A]: at, [B]: at, [C]: at }, 'a Thing with no folder is forgotten');
  assert.deepEqual([all.empty, all.left, all.results.map(({ status }) => status)], [[D], 0, ['unreachable', 'invalid', 'unreachable']]);
  // With a limit the others keep their place in the line.
  asked.length = 0;
  const some = await checkHosted({ ...input, turns: { [A]: 5, [B]: 6, [C]: 7 }, limits: { ...LIMITS, things: 1 } });
  assert.deepEqual([some.turns, some.left], [{ [A]: at, [B]: 6, [C]: 7 }, 2]);
  assert.ok(asked.length > 0 && asked.every((url) => url.startsWith(`${STORE}/thing=${A}/`)), `${asked}`);
  // Those that waited longest start first, and a new one comes last. Eight start at the same time.
  asked.length = 0;
  const many = Array.from({ length: 12 }, (_, n) => idOf(20 + n));
  await checkHosted({ ...input, folders: many.map((id) => `thing=${id}`), hosted: {}, turns: Object.fromEntries(many.slice(1).map((id, n) => [id, 50 - n])), options: { ...input.options, fetcher: async (url) => { asked.push(/thing=([^/]+)/.exec(url)[1]); return new Response('', { status: 404 }); } } });
  const order = [...new Set(asked)];
  assert.deepEqual([order.slice(0, 8), order.at(-1)], [many.slice(4).reverse(), many[0]]);
  // With no time at all nobody loses the place.
  const none = await checkHosted({ ...input, turns: { [A]: 5 }, limits: { ...LIMITS, budgetMs: 0 } });
  assert.deepEqual([none.turns, none.report.things, none.results.every(({ late }) => late)], [{ [A]: 5, [B]: at - 1, [C]: at - 1 }, [], true]);
});

test('a Thing that moves and is not in hosted.json is named, whatever else its check said', async () => {
  const collections = { [A]: 'moving', [B]: 'fixed', [C]: 'moving', [D]: 'moving' };
  const fetcher = async (url) => { const id = /thing=([^/]+)/.exec(url)[1]; return id === D ? new Response('', { status: 404 }) : Response.json({ type: 'Collection', 'opensensor:mobility': collections[id] }); };
  const hosted = { [C]: 1 };
  const { results } = await checkHosted({ store: STORE, folders: [A, B, C, D].map((id) => `thing=${id}`), hosted, entries: [], now: Date.UTC(2027, 0, 2, 3), options: { waitMs: 1, fetcher, look: async () => ({ status: 'unreachable', errors: [], warnings: [], reported: true }) } });
  assert.deepEqual([results.filter(({ moves }) => moves).map(({ id }) => id).sort(), movesOf(results, hosted)], [[A, C].sort(), [A]]);
  assert.deepEqual(movesOf([{ id: A, moves: true, late: true }], {}), []);
});

test('the log names a Thing that stands at its first allowance and is not good', { timeout: 20_000 }, async () => {
  const settings = readSettings();
  const [files, mib] = [Number(settings.NEW_FILES), Number(settings.NEW_MIB)];
  const some = (count, size = 5000) => Array(count).fill(size);
  const sizes = { 1: some(files - 1), 2: some(files), 3: some(files + 500), 4: some(files), 5: some(100), 6: some(300, (mib * 1024 * 1024) / 300), 7: some(files), 8: some(files + 1), 9: some(files * 0.9 - 1, 1) };
  const asked = [];
  const sizesOf = async (folder, most) => {
    const n = Number(/^thing=0*(\d+)-/.exec(folder)[1]);
    asked.push([n, most]);
    if (!sizes[n]) throw new Error('away');
    return sizes[n];
  };
  const one = (n, more) => ({ id: idOf(n), status: 'valid', late: false, ...more });
  const results = [one(1, { files: 'none' }), one(2, { result: 'good' }), one(3, { files: 'fault', result: 'faults' }), one(4, { files: 'none' }), one(5, { files: 'fault', result: 'faults' }), one(6, { files: 'gap' }), one(7, { late: true }), one(8, { status: 'invalid', result: 'faults' }), one(9, { files: 'none' }), one(10, { files: 'gap' })];
  const { waiting, unknown } = await waitingOf(results, { [idOf(4)]: 1 }, { sizesOf, settings });
  assert.deepEqual(waiting, [{ id: idOf(1), count: files - 1, word: 'none' }, { id: idOf(6), count: 300, word: 'gap' }, { id: idOf(8), count: files + 1, word: 'invalid' }]);
  assert.deepEqual([unknown, asked.map(([n]) => n).sort((a, b) => a - b)], [[idOf(10)], [1, 3, 5, 6, 8, 9, 10]], 'not the good one, the one of hosted.json and the one that had no time');
  assert.ok(asked.every(([, most]) => most < files + 100));
  // A store that never answers ends with the time.
  const never = await waitingOf(results, {}, { sizesOf: () => new Promise(() => {}), settings, ms: 30 });
  assert.deepEqual([never.waiting, never.unknown.length], [[], 8]);
});

test('a file of another job or of an earlier run counts as hostile', () => {
  assert.deepEqual(turnsOf(JSON.stringify({ turns: { [A]: 5, x: 1, [B]: '5', [C]: -1, [D]: 1.5 } })), { [A]: 5 });
  for (const text of ['', 'x', 'null', '{}', '{"turns":null}', '[]']) assert.deepEqual(turnsOf(text), {});
  assert.deepEqual(reportOf(JSON.stringify({ at: 5, things: [[A, 'good']], turns: { [A]: 5 } })), { at: 5, things: [[A, 'good']] }, 'the turns stay here');
  for (const value of [{}, { at: 5 }, { at: '5', things: [] }, { at: 5, things: [[A]] }, { at: 5, things: [[A, 'ended']] }, { at: 5, things: [['x', 'good']] }, { at: 5, things: Array(MAX_THINGS + 1).fill([A, 'good']) }]) assert.throws(() => reportOf(JSON.stringify(value)));
});

const HOST = 'upload.example.org';
const sending = async (answers, body = '{}') => {
  const calls = [];
  const waits = [];
  let n = 0;
  const env = { ACTIONS_ID_TOKEN_REQUEST_URL: 'https://github.example/token?x=1', ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'canary-request' };
  const fetcher = async (url, init) => {
    calls.push([url, init]);
    if (url.startsWith('https://github.example/')) { n += 1; return Response.json({ value: `canary-token-${n}` }); }
    const answer = answers.shift();
    if (answer === undefined) throw new TypeError('canary-token fetch failed');
    return new Response(body, { status: answer });
  };
  const report = { at: 5, things: [[A, 'good']] };
  const end = await sendReport(report, HOST, { env, fetcher, wait: async (ms) => { waits.push(ms); } }).catch((e) => e);
  return { end, calls, waits: waits.filter(Boolean) };
};
test('the report goes to the gateway only, with a token made for it, and each new try has a new one', async () => {
  const { end, calls } = await sending([200]);
  assert.equal(end, 'taken');
  assert.equal(calls[0][0], `https://github.example/token?x=1&audience=${encodeURIComponent(`https://${HOST}`)}`);
  assert.equal(calls[1][0], `https://${HOST}/v1/report`);
  assert.deepEqual([calls[1][1].method, calls[1][1].redirect, calls[1][1].headers.authorization, calls[1][1].body], ['POST', 'error', 'Bearer canary-token-1', JSON.stringify({ at: 5, things: [[A, 'good']] })]);
  assert.ok(!JSON.stringify(calls[1]).includes('canary-request'));
  const again = await sending([503, undefined, 200]);
  assert.deepEqual([again.end, again.waits], ['taken', [20_000, 60_000]]);
  assert.deepEqual(again.calls.filter(([url]) => url.startsWith(`https://${HOST}/`)).map(([, { headers }]) => headers.authorization), [1, 2, 3].map((n) => `Bearer canary-token-${n}`));
  assert.deepEqual([(await sending([405])).end, (await sending([409])).end, (await sending([undefined, 409])).end], ['unknown', 'old', 'old']);
  for (const [answers, calls2] of [[[401], 2], [[400], 2], [[503, 503, 503], 6], [[], 6]]) {
    const failed = await sending(answers);
    assert.match(failed.end.message, /did not take the report/);
    assert.doesNotMatch(failed.end.message, /canary/);
    assert.equal(failed.calls.length, calls2);
  }
  // One word of the answer counts, and only of a good one. Anything else says nothing.
  assert.equal((await sending([200], '{"paused":true}')).end, 'paused');
  for (const body of ['', 'x', 'null', '[]', '{"paused":"true"}', '{"paused":1}', `{"paused":true${' '.repeat(2000)}}`]) assert.equal((await sending([200], body)).end, 'taken', body.slice(0, 20));
  assert.equal((await sending([409], '{"paused":true}')).end, 'old');
  await assert.rejects(sendReport({ at: 5, things: [] }, HOST, { env: {}, fetcher: () => assert.fail() }), /no job that may ask GitHub/);
});

test('the jobs of the report keep to themselves, and the one that proves who it is runs one script with no package', () => {
  const [daily, dev] = ['daily', 'dev'].map((name) => YAML.parse(readFileSync(join(ROOT, `.github/workflows/${name}.yml`), 'utf8')).jobs);
  for (const jobs of [daily, dev]) {
    assert.deepEqual([jobs.hosted.environment, jobs.report.environment, jobs.hosted.needs, jobs.report.needs], [undefined, undefined, undefined, 'hosted']);
    assert.deepEqual(jobs.report.permissions, { contents: 'read', 'id-token': 'write' });
    assert.equal(jobs.hosted.permissions['id-token'], undefined);
    // The page and the Catalogs wait for neither.
    for (const [name, { needs }] of Object.entries(jobs)) if (name !== 'report') assert.ok(![needs].flat().some((one) => ['hosted', 'report'].includes(one)), name);
    // A file of the check is never in the checkout.
    for (const { uses, with: input } of [...jobs.hosted.steps, ...jobs.report.steps]) if (uses?.startsWith('actions/download-artifact@')) assert.match(input.path, /^\$\{\{ runner\.temp \}\}\//);
    for (const { run = '' } of [...jobs.hosted.steps, ...jobs.report.steps]) assert.doesNotMatch(run, /\$\{\{/);
  }
  assert.deepEqual(daily.hosted.permissions, { contents: 'read', actions: 'read' });
  assert.deepEqual(dev.hosted.permissions, { contents: 'read' });
  assert.match(daily.hosted.if, /github\.ref == 'refs\/heads\/main' && github\.event_name != 'push'$/);
  assert.ok(dev.hosted.if.endsWith(`inputs.folder == '${PLACES.development.gateway.folder}'`));
  // A fork can have a branch main and a file of that name too.
  const [find] = daily.hosted.steps;
  assert.match(find.run, /head_branch == \\"main\\" and \.workflow_run\.head_repository_id == \$\{REPOSITORY_ID\}/);
  assert.equal(readSettings().REPORT_FROM, 'daily.yml@refs/heads/main');
  // With no node_modules, as in the job.
  const bare = join(scratch, 'bare');
  for (const path of ['scripts', 'gateway/src', 'gateway/hosted.json', 'gateway/hosted-dev.json', 'gateway/moving.json', 'gateway/moving-dev.json', 'gateway/wrangler.toml', 'places.json', 'spec.json', 'package.json']) cpSync(join(ROOT, path), join(bare, path), { recursive: true });
  const file = join(scratch, 'hosted-check.json');
  const env = { PATH: process.env.PATH };
  const start = (...args) => { const { status, stderr } = spawnSync(process.execPath, [join(bare, 'scripts/report-hosted.mjs'), ...args], { encoding: 'utf8', env }); return [status, stderr]; };
  writeFileSync(file, JSON.stringify({ at: 5, things: [] }));
  for (const side of [[], ['--dev']]) assert.deepEqual(start(file, ...side), [1, 'this is no job that may ask GitHub for a token\n']);
  writeFileSync(file, '{}');
  assert.deepEqual(start(file), [1, 'the file of the check is not a report\n']);
  assert.equal(start()[0], 2);
  assert.equal(start(file, '--production')[0], 2);
});
