// The intake jobs of daily.yml against the real Worker code, a stand in for the GitHub API and the examples of
// stac-opensensor. No network.
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { inspect } from 'node:util';
import YAML from 'yaml';
import { CONSENTS } from '../intake/src/consent.ts';
import { MAX_WAITING } from '../intake/src/config.ts';
import { handle } from '../intake/src/index.ts';
import { HOST, PASS, jwk, setup, sign } from '../intake/test/support.ts';
import { main } from '../scripts/intake.mjs';
import { parseEntry } from '../scripts/lib/entry.mjs';
import { CHECK_LIMITS, PARALLEL } from '../scripts/lib/collection.mjs';
import { LIMITS } from '../scripts/lib/fetch.mjs';
import { KEEP_REFUSED, MAX_PULLS, NO_FILE, SILENT_DAYS, entryText, githubClient, publishQueue, readResults, workerClient, wrongValue } from '../scripts/lib/intake.mjs';
import { readSimpleEntry } from '../scripts/lib/entry-reader.mjs';
import { BUDGET_MS, checkQueue } from '../scripts/lib/intake-check.mjs';
import { ROOT, loadSpec } from '../scripts/lib/spec.mjs';
import { inTurns } from './quick.mjs';

const FIXED = '3f2b9c1e-6a7d-4e58-9b1c-2d4f6a8e0c13';
const REPOSITORY = 'walkthru-earth/opensensor-registry';
const EMAIL = 'person.canary@example.org';
const GH_TOKEN = 'installation-token-canary';
const REQUEST_TOKEN = 'request-token-canary';
const RECEIPT = `osr_${'receipt_canary'.padEnd(43, 'A')}`;
const spec = await loadSpec();
const example = readFileSync(join(spec.folder, 'examples', `thing=${FIXED}`, 'collection.json'), 'utf8');
const idOf = (n) => `${String(n).padStart(8, '0')}-6a7d-4e58-9b1c-2d4f6a8e0c13`;
const DAY = 86_400;
const urlOf = (thing) => `https://store.example/net/thing=${thing}/collection.json`;
const fileOf = (thing) => `things/${thing}.yaml`;
// Stands for a folder in the place of a file.
const FOLDER = Symbol('folder');
const scratch = mkdtempSync(join(tmpdir(), 'intake-job-test-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

// The few calls of the GitHub API the job makes, with the refusals GitHub gives for a wrong one.
const fakeGitHub = () => {
  const branches = new Map([['main', new Map()]]);
  const pulls = [];
  const calls = [];
  // GitHub keeps the commit of a pull request when its branch is gone.
  const commits = new Map();
  const keep = () => { for (const p of pulls) if (p.state === 'open' && branches.has(p.head.ref)) commits.set(p.head.sha, new Map(branches.get(p.head.ref))); };
  const json = (status, body) => new Response(status === 204 ? null : JSON.stringify(body), { status });
  const answer = (method, path, query, body) => {
    const named = /^contents\/(.+)$/.exec(path)?.[1];
    if (method === 'GET' && path === 'pulls') {
      if (query.get('state') === 'all') {
        assert.match(query.get('head'), /^walkthru-earth:intake\//);
        return json(200, pulls.filter((p) => `walkthru-earth:${p.head.ref}` === query.get('head')).reverse());
      }
      const open = pulls.filter((p) => p.state === 'open');
      const page = Number(query.get('page'));
      return json(200, open.slice((page - 1) * 100, page * 100));
    }
    if (method === 'GET' && path.startsWith('pulls/')) return json(200, pulls[Number(path.slice(6)) - 1]);
    if (method === 'PATCH' && path.startsWith('pulls/')) {
      keep();
      Object.assign(pulls[Number(path.slice(6)) - 1], body);
      return json(200, {});
    }
    if (method === 'POST' && path === 'pulls') {
      if (body.base !== 'main' || !branches.has(body.head) || pulls.some((p) => p.state === 'open' && p.head.ref === body.head && p.head.repo?.full_name === REPOSITORY)) return json(422, {});
      const pull = { number: pulls.length + 1, state: 'open', merged_at: null, title: body.title, body: body.body, created_at: new Date().toISOString(), head: { ref: body.head, sha: `head-${pulls.length + 1}`, repo: { full_name: REPOSITORY } } };
      pulls.push(pull);
      keep();
      return json(201, pull);
    }
    if (method === 'GET' && path === 'git/ref/heads/main') return json(200, { object: { sha: 'main-sha' } });
    if (method === 'POST' && path === 'git/refs') {
      const name = body.ref.replace('refs/heads/', '');
      if (body.sha !== 'main-sha' || branches.has(name)) return json(422, {});
      branches.set(name, new Map(branches.get('main')));
      return json(201, {});
    }
    if (method === 'DELETE' && path.startsWith('git/refs/heads/')) return json(branches.delete(path.slice(15)) ? 204 : 422, {});
    const at = body?.branch ?? query.get('ref');
    const files = branches.get(at) ?? commits.get(at);
    assert.ok(body?.branch !== 'main', 'the job never writes to main');
    // A folder comes as a list of what is in it.
    if (method === 'GET' && files?.get(named) === FOLDER) return json(200, [{ name: 'x', type: 'file', sha: 'x' }]);
    if (method === 'GET') return files?.has(named) ? json(200, { sha: `sha-${named}`, content: Buffer.from(files.get(named)).toString('base64') }) : json(404, {});
    if (method === 'PUT') {
      if (files.has(named)) return json(422, {});
      files.set(named, Buffer.from(body.content, 'base64').toString());
      return json(201, {});
    }
    if (method === 'DELETE' && body.sha === `sha-${named}` && files.delete(named)) return json(200, {});
    return json(422, {});
  };
  const fetcher = async (url, init = {}) => {
    const { pathname, searchParams } = new URL(url);
    assert.equal(init.headers.authorization, `Bearer ${GH_TOKEN}`);
    const path = pathname.replace(`/repos/${REPOSITORY}/`, '');
    const body = init.body && JSON.parse(init.body);
    calls.push({ method: init.method, path, body });
    return answer(init.method, path, searchParams, body);
  };
  const merge = (number) => {
    keep();
    const pull = pulls[number - 1];
    Object.assign(pull, { state: 'closed', merged_at: '2026-12-25T00:00:00Z' });
    branches.set('main', new Map(branches.get(pull.head.ref)));
  };
  return { branches, pulls, calls, fetcher, merge, answer, main: branches.get('main'), open: () => pulls.filter((p) => p.state === 'open') };
};

// The console is the one thing that worlds share. Cases that run at the same time each have a log of their own here.
const ownLog = new AsyncLocalStorage();
// One world with the Worker, GitHub, the token issuer and a store. stores maps a Thing to its document or a Response.
const world = (t) => {
  const { db, env } = setup();
  const github = fakeGitHub();
  const stores = {};
  const log = ownLog.getStore() ?? [];
  for (const name of ['log', 'info', 'warn', 'error']) t.mock.method(console, name, (...a) => { (ownLog.getStore() ?? log).push(a.map((x) => (typeof x === 'string' ? x : inspect(x))).join(' ')); });
  const hosts = new Set();
  const w = { db, env, github, stores, log, hosts, during: undefined };
  const inside = async (url) => Response.json(String(url).includes('siteverify') ? PASS : { keys: [jwk] });
  w.fetcher = async (url, init) => {
    const { host, searchParams } = new URL(url);
    hosts.add(host);
    if (host === 'api.github.test') {
      const response = await github.fetcher(url, init);
      if (init.method === 'POST' && url.endsWith('/pulls')) await w.during?.();
      return response;
    }
    if (host === 'token.test') {
      assert.equal(init.headers.authorization, `Bearer ${REQUEST_TOKEN}`);
      return Response.json({ value: await sign(Math.floor(Date.now() / 1000), { aud: searchParams.get('audience') }) });
    }
    if (host === HOST) return (init.method === 'POST' ? [true, JSON.parse(init.body).state].includes(w.reportsFail) : w.rowsFail) ? new Response('no', { status: 503 }) : handle(new Request(url, init), env, inside);
    const doc = stores[/thing=([0-9a-f-]+)/.exec(url)[1]];
    return doc === undefined ? new Response('no', { status: 503 }) : new Response(typeof doc === 'string' ? doc : JSON.stringify(doc));
  };
  // What a person sends comes after each pull request until now. The test is faster than one second, so all that is there
  // moves one hour back.
  w.later = (seconds = 3600) => {
    for (const p of github.pulls) p.created_at = new Date(Date.parse(p.created_at) - seconds * 1000).toISOString();
    db.prepare('UPDATE registration SET created = created - ?, changed = changed - ?, sent = sent - ?, invalid_day = max(0, invalid_day - ?)').run(seconds, seconds, seconds, Math.floor(seconds / DAY));
  };
  w.register = async (thing, extra = {}) => {
    w.later();
    const body = { thing, collection: urlOf(thing), contact: EMAIL, consent: Object.keys(CONSENTS)[0], receipt: RECEIPT, token: 'x', ...extra };
    const response = await handle(new Request(`https://${HOST}/v1/registrations`, { method: 'POST', headers: { origin: `https://${HOST}` }, body: JSON.stringify(body) }), env, inside);
    return response.status;
  };
  w.good = (thing) => { stores[thing] = example.replaceAll(FIXED, thing); };
  w.own = async (method, thing) => {
    if (method === 'DELETE') w.later();
    return (await handle(new Request(`https://${HOST}/v1/registrations/${thing}`, { method, headers: { authorization: `Bearer ${RECEIPT}` } }), env, inside)).json();
  };
  w.folder = mkdtempSync(join(scratch, 'run-'));
  w.queue = join(w.folder, 'queue.json');
  w.result = join(w.folder, 'result.json');
  const variables = {
    INTAKE_URL: `https://${HOST}`, GH_TOKEN, GITHUB_API_URL: 'https://api.github.test', GITHUB_REPOSITORY: REPOSITORY,
    ACTIONS_ID_TOKEN_REQUEST_URL: 'https://token.test/?v=1', ACTIONS_ID_TOKEN_REQUEST_TOKEN: REQUEST_TOKEN,
  };
  w.things = join(w.folder, 'things');
  const outside = { fetcher: w.fetcher, things: w.things, waitMs: 0, options: { fetcher: w.fetcher, waitMs: 0 } };
  // The checkout of a run. All its jobs have the same commit.
  w.checkout = () => {
    rmSync(w.things, { recursive: true, force: true });
    mkdirSync(w.things);
    for (const [path, text] of github.branches.get('main')) {
      if (text === FOLDER) mkdirSync(join(w.folder, path));
      else writeFileSync(join(w.folder, path), text);
    }
  };
  w.read = () => main(['read', w.queue], { ...variables, GH_TOKEN: undefined }, outside);
  // The job of the check has no variable at all, and may only ask the stores.
  w.check = () => main(['check', w.queue, w.result], {}, { fetcher: async () => assert.fail('the check signs in nowhere'), options: outside.options });
  w.end = (more = {}) => main(['publish', w.result], variables, { ...outside, ...more });
  w.run = async () => { w.checkout(); await w.read(); await w.check(); return w.end(); };
  w.age = (thing, seconds) => db.prepare('UPDATE registration SET created = created - ?, changed = changed - ?, sent = sent - ? WHERE thing = ?').run(seconds, seconds, seconds, thing);
  w.state = (thing) => db.prepare('SELECT state FROM registration WHERE thing = ?').get(thing)?.state;
  return w;
};

test('a registration becomes one pull request, then listed, and a removal takes it out', async (t) => {
  const w = world(t);
  w.good(FIXED);
  await w.register(FIXED, { notes: 'On the roof, "quoted": yes # not a comment' });
  assert.equal(await w.run(), 0);
  const [pull] = w.github.open();
  assert.equal(pull.title, `Add Thing ${FIXED}`);
  const text = w.github.branches.get(`intake/add-${FIXED}`).get(fileOf(FIXED));
  assert.deepEqual(parseEntry(text).entry, { collection: urlOf(FIXED), contact_private: true, notes: 'On the roof, "quoted": yes # not a comment' });
  assert.deepEqual(await w.own('GET', FIXED), { thing: FIXED, state: 'review', pull_url: `https://github.com/${REPOSITORY}/pull/1` });
  assert.equal(await w.run(), 0);
  assert.deepEqual([w.github.pulls.length, w.state(FIXED)], [1, 'review'], 'the next run changes nothing');

  w.github.merge(1);
  await w.run();
  assert.equal(w.state(FIXED), 'listed');
  await w.run();
  assert.equal(w.state(FIXED), 'listed');

  await w.own('DELETE', FIXED);
  await w.run();
  const [removal] = w.github.open();
  assert.equal(removal.title, `Remove Thing ${FIXED}`);
  assert.deepEqual([...w.github.branches.get(`intake/remove-${FIXED}`).keys()], []);
  assert.match((await w.own('GET', FIXED)).pull_url, /\/2$/);
  await w.run();
  assert.equal(w.github.pulls.length, 2, 'one removal opens one pull request');
  w.github.merge(2);
  await w.run();
  assert.equal(w.state(FIXED), undefined);
  assert.deepEqual([...w.github.branches.keys()], ['main'], 'no branch is left');
});

test('no email, receipt or token is in the plan, a log line or a call to GitHub, and no submitted text is in a title, a log or a body', async (t) => {
  const w = world(t);
  w.good(FIXED);
  const NOTE = 'note-canary ::set-output name=x::y ${{ secrets.GITHUB_TOKEN }}';
  await w.register(FIXED, { notes: NOTE });
  await w.register(idOf(1));
  w.stores[idOf(1)] = { type: 'Collection', title: 'title-canary' };
  await w.run();
  const plan = readFileSync(w.queue, 'utf8') + readFileSync(w.result, 'utf8');
  const sent = JSON.stringify(w.github.calls.map(({ method, path, body }) => ({ method, path, body: body?.content ? { ...body, content: Buffer.from(body.content, 'base64').toString() } : body })));
  assert.ok(sent.includes('note-canary'), 'the notes are in the pull request');
  assert.ok(!plan.includes('note-canary'), 'and never in an artifact');
  for (const canary of [EMAIL, RECEIPT, GH_TOKEN, REQUEST_TOKEN]) assert.ok(!`${plan}${sent}${w.log.join('\n')}`.includes(canary), canary);
  const shown = JSON.stringify([w.log, w.github.pulls, w.github.calls.map(({ path, body }) => [path, body?.message])]);
  for (const canary of ['note-canary', 'title-canary', 'store.example']) assert.ok(!shown.includes(canary), canary);
});

test('a Thing that fails the check on two days is refused, and one whose store is silent waits', async (t) => {
  const w = world(t);
  await w.register(idOf(1));
  w.stores[idOf(1)] = example;
  await w.register(idOf(2));
  assert.equal(await w.run(), 0);
  assert.deepEqual([w.state(idOf(1)), w.state(idOf(2)), w.github.pulls.length], ['waiting', 'waiting', 0]);
  w.later(DAY);
  assert.equal(await w.run(), 0);
  assert.deepEqual([w.state(idOf(1)), w.state(idOf(2)), w.github.pulls.length], ['refused', 'waiting', 0]);
  w.good(idOf(2));
  await w.run();
  assert.equal(w.state(idOf(2)), 'review');
});

test('one run opens at most five pull requests, removals first and then the oldest', async (t) => {
  const w = world(t);
  for (let n = 1; n <= 7; n += 1) {
    w.good(idOf(n));
    await w.register(idOf(n));
    // Far apart, so the order holds on a slow machine too.
    w.age(idOf(n), n * 10_000);
  }
  w.github.main.set(fileOf(idOf(1)), entryText({ collection: urlOf(idOf(1)) }));
  w.db.prepare("UPDATE registration SET state = 'removing', contact = NULL, listed_pull = 77, listed_collection = ? WHERE thing = ?").run(urlOf(idOf(1)), idOf(1));
  await w.run();
  assert.equal(MAX_PULLS, 5);
  assert.deepEqual(w.github.open().map((p) => p.title), [`Remove Thing ${idOf(1)}`, ...[7, 6, 5, 4].map((n) => `Add Thing ${idOf(n)}`)]);
  await w.run();
  assert.equal(w.github.open().length, 7);
});

test('a Thing that is already listed is refused, and its entry is not touched', async (t) => {
  const w = world(t);
  w.good(FIXED);
  w.github.main.set(fileOf(FIXED), `collection: ${urlOf(FIXED)}\ncontact: octocat\n`);
  await w.register(FIXED);
  await w.run();
  assert.deepEqual([w.state(FIXED), w.github.pulls.length], ['refused', 0]);
});

test('an entry with a public contact is never removed by the job, and the owner hears that it is another one', async (t) => {
  for (const state of ['removing', 'listed', 'outdated']) {
    const w = world(t);
    await w.register(FIXED);
    w.github.main.set(fileOf(FIXED), `collection: ${urlOf(FIXED)}\ncontact: octocat\n`);
    w.db.prepare('UPDATE registration SET state = ?, listed_pull = 77, listed_collection = ?').run(state, urlOf(FIXED));
    await w.run();
    assert.deepEqual([w.state(FIXED), w.github.pulls.length, w.github.main.size], ['replaced', 0, 1]);
    assert.equal(w.db.prepare('SELECT contact FROM registration').get().contact, EMAIL);
    w.github.main.clear();
    await w.run();
    assert.equal(w.state(FIXED), undefined, 'the row ends with the entry');
  }
});

test('a pull request a maintainer closes means refused, and a closed removal goes back to listed', async (t) => {
  const w = world(t);
  w.good(FIXED);
  await w.register(FIXED);
  await w.run();
  w.github.pulls[0].state = 'closed';
  await w.run();
  assert.equal(w.state(FIXED), 'refused');
  // Sent again after a correction. The old branch is still there.
  await w.register(FIXED);
  await w.run();
  w.github.merge(2);
  await w.run();
  await w.own('DELETE', FIXED);
  await w.run();
  w.github.pulls[2].state = 'closed';
  await w.run();
  await w.run();
  assert.equal(w.github.pulls.length, 3, 'it is not opened again by itself');
  assert.deepEqual(await w.own('GET', FIXED), { thing: FIXED, state: 'listed', pull_url: `https://github.com/${REPOSITORY}/pull/3` });
  await w.own('DELETE', FIXED);
  await w.run();
  assert.deepEqual([w.state(FIXED), w.github.open().length], ['removing', 1], 'the owner can ask again');
});

test('the command in the docs removes a Thing without a receipt, in each state', async (t) => {
  const command = /"(UPDATE registration SET state = 'removing'[^"]+)"/.exec(readFileSync(new URL('../docs/intake.md', import.meta.url), 'utf8'))[1].replace('<uuid>', FIXED);
  for (const [runs, merged, pulls] of [[0, false, 0], [1, false, 0], [1, true, 1]]) {
    const w = world(t);
    w.good(FIXED);
    await w.register(FIXED);
    for (let n = 0; n < runs; n += 1) await w.run();
    if (merged) { w.github.merge(1); await w.run(); }
    w.db.exec(command);
    assert.equal(w.db.prepare('SELECT contact FROM registration').get().contact, null);
    await w.run();
    assert.equal(w.github.open().length, pulls);
    if (pulls) { w.github.merge(2); await w.run(); }
    assert.deepEqual([w.state(FIXED), w.github.main.has(fileOf(FIXED)) && !merged], [undefined, false]);
  }
});

test('an owner who takes the Thing back in review has the pull request closed', async (t) => {
  const w = world(t);
  w.good(FIXED);
  await w.register(FIXED);
  await w.run();
  await w.own('DELETE', FIXED);
  await w.run();
  assert.deepEqual([w.state(FIXED), w.github.open().length, w.github.branches.size], [undefined, 0, 1]);
});

test('an owner who removes or changes it while the job runs leaves no old pull request', async (t) => {
  const w = world(t);
  w.good(FIXED);
  await w.register(FIXED);
  w.during = () => w.own('DELETE', FIXED);
  await w.run();
  assert.deepEqual([w.github.open().length, w.state(FIXED)], [0, 'removing']);
  w.during = undefined;
  await w.run();
  assert.equal(w.state(FIXED), undefined);
  await w.register(FIXED);
  w.during = () => w.register(FIXED, { notes: 'new text' });
  await w.run();
  assert.deepEqual([w.github.open().length, w.state(FIXED)], [0, 'waiting']);
  w.during = undefined;
  await w.run();
  assert.match(w.github.branches.get(`intake/add-${FIXED}`).get(fileOf(FIXED)), /new text/);
});

test('a run that stopped before its report is picked up, with the same text and with a new one', async (t) => {
  const w = world(t);
  w.good(FIXED);
  await w.register(FIXED);
  await w.read();
  await w.check();
  w.reportsFail = true;
  assert.equal(await w.end(), 1);
  w.reportsFail = false;
  assert.deepEqual([w.state(FIXED), w.github.open().length], ['waiting', 1]);
  await w.run();
  assert.deepEqual([w.state(FIXED), w.github.pulls.length], ['review', 1]);

  w.db.exec("UPDATE registration SET state = 'waiting', pull = NULL, notes = 'other'");
  await w.run();
  assert.deepEqual(w.github.open().map((p) => p.number), [2]);
  w.db.exec('DELETE FROM registration');
  await w.run();
  assert.equal(w.github.open().length, 0, 'a pull request without a row is closed');
});

test('the branch of a fork with the same name is not the one of the job', async (t) => {
  const w = world(t);
  w.good(FIXED);
  await w.register(FIXED);
  w.github.pulls.push({ number: 1, state: 'open', merged_at: null, created_at: '2099-01-01T00:00:00Z', head: { sha: 'x', ref: `intake/add-${FIXED}`, repo: { full_name: 'octocat/fork' } } });
  w.github.pulls.push({ number: 2, state: 'open', merged_at: null, created_at: '2099-01-01T00:00:00Z', head: { sha: 'x', ref: `intake/add-${FIXED}`, repo: null } });
  await w.run();
  assert.deepEqual(w.github.open().map((p) => p.number), [1, 2, 3]);
});

test('one failing row does not stop the others, and the run shows it', async (t) => {
  const w = world(t);
  for (const n of [1, 2]) { w.good(idOf(n)); await w.register(idOf(n)); }
  w.age(idOf(1), 5);
  const { fetcher } = w.github;
  w.github.fetcher = (url, init) => (init.method === 'PUT' && url.includes(idOf(1)) ? new Response('{"message":"echo-canary"}', { status: 500 }) : fetcher(url, init));
  assert.equal(await w.run(), 1);
  assert.deepEqual([w.state(idOf(1)), w.state(idOf(2))], ['waiting', 'review']);
  assert.ok(!w.log.join('\n').includes('echo-canary'));
});

test('a row with a wrong id stops the job before a file is written', async () => {
  for (const thing of ['../../.github/workflows/x', '..', FIXED.toUpperCase()]) {
    const pages = [[{ thing, state: 'waiting' }], []];
    const worker = workerClient({ url: 'https://intake.example', oidc: async () => 'x', fetcher: async () => Response.json({ registrations: pages.shift() }) });
    await assert.rejects(worker.rows(), /wrong id/);
  }
  const from = (registrations) => workerClient({ url: 'https://intake.example', oidc: async () => 'x', fetcher: async () => Response.json({ registrations }) }).rows();
  await assert.rejects(from([{ thing: idOf(2) }, { thing: idOf(1) }]), /wrong order/);
  await assert.rejects(from([{ thing: idOf(1) }, { thing: idOf(1) }]), /wrong order/);
  for (const list of [undefined, {}, 'x']) await assert.rejects(from(list), /no list/);
  for (const row of [null, {}, { thing: [idOf(1)] }]) await assert.rejects(from([row]), /wrong id/);
});

// What the Worker hands over for one waiting Thing.
const rowOf = (change = {}) => ({ thing: FIXED, version: '0123456789abcdef', state: 'waiting', collection: urlOf(FIXED), notes: null, pull: null, listed_pull: null, listed_collection: null, silent: 0, invalid_day: 0, created: 1, sent: 1, changed: 1, ...change });

test('text of a row cannot add a key to the entry', () => {
  for (const notes of ['', 'On the roof', '" # x', '\\', '\\"', '!!js/function x', '&a b', '*a', '- a', '{a: b}', '# x', ': x', 'yes', '1e3', '${{ x }}', '\u{1f6f0} caf\u00e9', '\ufffd', '\ue000']) {
    const row = rowOf({ notes: notes || null });
    assert.equal(wrongValue(row), undefined, notes);
    const { entry, errors } = parseEntry(entryText(row));
    assert.deepEqual([entry, errors], [{ collection: urlOf(FIXED), contact_private: true, ...(notes ? { notes } : {}) }, []]);
  }
});

test('each value of a row is checked before it is used, and its name is all that is said', async (t) => {
  const log = [];
  t.mock.method(console, 'log', (line) => log.push(line));
  const wrong = [
    ['version', ['', 'x', 1, null, '0123456789ABCDEF']], ['state', ['toString', 'removed', '', null, 'Waiting']],
    ['pull', ['7', '7/merge', 0, -1, 1.5, 1e9 + 1, 1e21, undefined, [7]]], ['listed_pull', ['7', 0, 1.5, undefined]],
    ['listed_collection', ['x', 1, undefined, `${urlOf(FIXED)}?x`, [urlOf(FIXED)]]], ['silent', ['1', -1, null]], ['invalid_day', ['1', -1, 1.5, 1_000_001, null, undefined]],
    ['created', ['1', 0, null]], ['sent', ['1', 0, null, undefined]], ['changed', ['1', -1, undefined]],
    ['collection', [urlOf(FIXED).replace('https', 'http'), urlOf(idOf(1)), `${urlOf(FIXED)}?x`, urlOf(FIXED).replace('store', 'a:b@store'), urlOf(FIXED).replace('/net', '/net\nx: y'), urlOf(FIXED).replace('/net', `/${'n'.repeat(1000)}`), urlOf(FIXED).replace('/net', '/n\u202et'), [urlOf(FIXED)], null]],
    ['notes', ['a@example.org', 'x\ncontact: evil', '\u0085contact: evil', 'a\u2028b', '\ud800', 'x'.repeat(281), '', 1, undefined, { a: 1 }]],
  ].flatMap(([name, values]) => values.map((value) => [name, value]));
  for (const [name, value] of wrong) {
    const row = rowOf({ [name]: value });
    assert.equal(wrongValue(row), name, inspect([name, value]));
    const github = new Proxy({ openPulls: async () => new Map([[`intake/add-${FIXED}`, 3]]) }, { get: (o, key) => o[key] ?? (() => assert.fail(`${String(key)} was called`)) });
    const worker = { rows: async () => [row], report: async () => assert.fail('reported') };
    const results = new Map([[FIXED, { version: row.version, status: 'valid' }]]);
    assert.deepEqual(await publishQueue({ results, worker, github }), { opened: 0, failed: 1 });
    assert.equal(log.at(-1), `failed ${FIXED}, the Worker sent a wrong ${name}`);
  }
  assert.equal(wrongValue(rowOf({ invalid_day: 1_000_000 })), undefined, 'the limit of the Worker');
  // A row in review has a pull request.
  assert.equal(wrongValue(rowOf({ state: 'review' })), 'pull');
});

test('a row with a wrong value does not stop the others', async (t) => {
  const w = world(t);
  for (const n of [1, 2]) { w.good(idOf(n)); await w.register(idOf(n)); }
  w.db.prepare("UPDATE registration SET notes = 'a@example.org' WHERE thing = ?").run(idOf(1));
  assert.equal(await w.run(), 1);
  assert.deepEqual([w.state(idOf(1)), w.state(idOf(2))], ['waiting', 'review']);
});

test('the jobs that sign in ask only the Worker, the token issuer and GitHub', async (t) => {
  const w = world(t);
  w.good(FIXED);
  await w.register(FIXED);
  await w.read();
  assert.deepEqual([...w.hosts].sort(), [HOST, 'token.test']);
  await w.check();
  w.hosts.clear();
  await w.end();
  assert.equal(w.state(FIXED), 'review');
  assert.deepEqual([...w.hosts].sort(), ['api.github.test', HOST, 'token.test'].sort());
});

test('a merge no report told about is seen, and the owner is not told removed while the entry is on main', async (t) => {
  for (const asks of [false, true]) {
    const w = world(t);
    w.good(FIXED);
    await w.register(FIXED);
    w.reportsFail = true;
    await w.run();
    w.reportsFail = false;
    w.github.merge(1);
    assert.equal(w.state(FIXED), 'waiting');
    if (asks) assert.equal((await w.own('DELETE', FIXED)).state, 'removing');
    await w.run();
    assert.equal((await w.own('GET', FIXED)).state, asks ? 'removing' : 'listed');
    if (!asks) { await w.own('DELETE', FIXED); await w.run(); }
    assert.deepEqual(w.github.open().map((p) => p.title), [`Remove Thing ${FIXED}`]);
    await w.run();
    assert.equal(w.state(FIXED), 'removing', 'until the entry is gone');
    w.github.merge(2);
    await w.run();
    assert.deepEqual([w.state(FIXED), w.github.branches.get('main').size], [undefined, 0]);
  }
});

test('a refused pull request that is reopened is in review, and listed when it is merged', async (t) => {
  for (const asks of [false, true]) {
    const w = world(t);
    w.good(FIXED);
    await w.register(FIXED);
    await w.run();
    w.github.pulls[0].state = 'closed';
    const text = w.github.branches.get(`intake/add-${FIXED}`);
    await w.run();
    assert.equal(w.state(FIXED), 'refused');
    // A person restores the branch and reopens it.
    w.github.branches.set(`intake/add-${FIXED}`, text);
    w.github.pulls[0].state = 'open';
    if (!asks) {
      await w.run();
      assert.deepEqual([w.state(FIXED), w.github.open().length], ['review', 1]);
      w.db.exec("UPDATE registration SET state = 'refused'");
    }
    w.github.merge(1);
    // Also when the merge is older than the time a refused row is kept.
    w.later(KEEP_REFUSED + DAY);
    if (asks) await w.own('DELETE', FIXED);
    await w.run();
    assert.equal(w.state(FIXED), asks ? 'removing' : 'listed');
    assert.equal(w.github.open().length, asks ? 1 : 0);
  }
});

test('a refused row goes after 14 days', async (t) => {
  const w = world(t);
  w.stores[FIXED] = { type: 'Collection' };
  await w.register(FIXED);
  await w.run();
  w.later(DAY);
  await w.run();
  w.later(KEEP_REFUSED - 60);
  await w.run();
  assert.equal(w.state(FIXED), 'refused');
  w.later(120);
  await w.run();
  assert.equal(w.state(FIXED), undefined);
});

test('an entry a maintainer added by hand is never removed through the row of a stranger', async (t) => {
  for (const state of ['waiting', 'review', 'refused', 'removing']) {
    const w = world(t);
    w.good(FIXED);
    // An older registration of the Thing was listed and removed again, so its merged pull request is no proof for this row.
    await w.register(FIXED);
    await w.run();
    w.github.merge(1);
    await w.run();
    w.db.exec('DELETE FROM registration');
    w.github.branches.set('main', new Map());
    await w.register(FIXED, { receipt: `osr_${'B'.repeat(43)}` });
    if (state !== 'waiting') await w.run();
    w.db.prepare('UPDATE registration SET state = ?').run(state);
    w.github.branches.get('main').set(fileOf(FIXED), `collection: "${urlOf(FIXED)}"\ncontact_private: true\n`);
    w.db.prepare("UPDATE registration SET state = 'removing', contact = NULL, pull = NULL").run();
    await w.run();
    assert.deepEqual([w.state(FIXED), w.github.pulls.filter((p) => p.title.startsWith('Remove')).length], ['replaced', 0], state);
    assert.ok(w.github.branches.get('main').has(fileOf(FIXED)));
  }
});

test('a silent store ends the row after 14 days with a check, and a gap or a second run on one day does not count', async (t) => {
  const w = world(t);
  await w.register(FIXED);
  const silent = () => w.db.prepare('SELECT silent FROM registration').get().silent;
  for (let day = 1; day <= 5; day += 1) {
    await w.run();
    await w.run();
    assert.equal(silent(), day);
    w.later(DAY);
  }
  // The check gives no result for a long time, or no job runs at all.
  rmSync(w.result);
  assert.equal(await w.end(), 0);
  w.later(100 * DAY);
  await w.run();
  assert.deepEqual([w.state(FIXED), silent()], ['waiting', 6]);
  // One good answer starts it again. The run has no room, so the row still waits.
  w.db.exec('UPDATE registration SET silent = 13');
  w.later(DAY);
  await w.read();
  const [{ thing, version }] = JSON.parse(readFileSync(w.queue, 'utf8'));
  const github = { openPulls: async () => new Map(), pullsOf: async () => [], file: async () => undefined, open: async () => assert.fail('no room') };
  const said = [];
  const others = Array.from({ length: MAX_PULLS }, (_, n) => rowOf({ thing: idOf(n), collection: urlOf(idOf(n)), created: 1 }));
  await publishQueue({
    results: new Map([...others.map((row) => [row.thing, { version: row.version, status: 'valid' }]), [thing, { version, status: 'valid' }]]),
    worker: { rows: async () => [...others, rowOf({ version, silent: 13, created: 2 })], report: async (row, state, pull, more) => said.push([row.thing, state, more]) },
    github: { ...github, open: async () => 5 },
  });
  assert.deepEqual(said.at(-1), [FIXED, 'waiting', undefined]);
  for (const [day, state] of [[13, 'refused']]) {
    assert.equal(silent(), day);
    await w.run();
    assert.equal(w.state(FIXED), state);
  }
  assert.equal(w.db.prepare('SELECT contact FROM registration').get().contact, null);
  assert.equal(SILENT_DAYS, 14);
});

// A day passes between two runs. The checks have fixed results, since only the queue is of interest here.
test('a full queue of good Things is served to the last one, also when removals come first', async (t) => {
  const removals = 12;
  const w = world(t);
  const add = (n, state, listed) => w.db.prepare("INSERT INTO registration VALUES (?, ?, 'c', NULL, 'v', 'r', ?, NULL, ?, ?, 0, 0, lower(hex(randomblob(8))), unixepoch(), unixepoch(), unixepoch())").run(idOf(n), urlOf(idOf(n)), state, listed, listed && urlOf(idOf(n)));
  for (let n = 1; n <= MAX_WAITING; n += 1) add(n, 'waiting', null);
  for (let n = 1001; n <= 1000 + removals; n += 1) {
    add(n, 'removing', 77);
    w.github.main.set(fileOf(idOf(n)), entryText({ collection: urlOf(idOf(n)) }));
  }
  const waiting = () => w.db.prepare("SELECT thing, version FROM registration WHERE state = 'waiting'").all();
  const days = Math.ceil((MAX_WAITING + removals) / MAX_PULLS);
  assert.ok(days > SILENT_DAYS, 'the queue takes longer than a silent store may');
  w.checkout();
  for (let day = 1; day <= days; day += 1) {
    const results = waiting().map(({ thing, version }) => ({ thing, version, status: 'valid' }));
    writeFileSync(w.result, JSON.stringify({ results }));
    assert.equal(await w.end(), 0);
    w.later(DAY);
    // A store that is silent on one late day only does not end its row.
    if (day === days - 1) {
      writeFileSync(w.result, JSON.stringify({ results: waiting().map(({ thing, version }) => ({ thing, version, status: 'unreachable' })) }));
      await w.end();
    }
  }
  const states = Object.fromEntries(w.db.prepare('SELECT state, COUNT(*) AS n FROM registration GROUP BY state').all().map(({ state, n }) => [state, n]));
  assert.deepEqual(states, { removing: removals, review: MAX_WAITING });
});

test('the check of a full queue fits in its time, so each row gets a try', () => {
  const rounds = Math.ceil(MAX_WAITING / PARALLEL);
  assert.ok(rounds * (LIMITS.ms + CHECK_LIMITS.ms + CHECK_LIMITS.stacMs) < BUDGET_MS);
  const { jobs } = YAML.parse(readFileSync(new URL('../.github/workflows/daily.yml', import.meta.url), 'utf8'));
  assert.ok(BUDGET_MS + 10 * 60_000 <= jobs['intake-check']['timeout-minutes'] * 60_000);
});

test('a row that the check had no time for waits, and the day does not count as silent', async (t) => {
  const w = world(t);
  w.good(FIXED);
  await w.register(FIXED);
  w.db.exec(`UPDATE registration SET silent = ${SILENT_DAYS - 1}`);
  const row = () => ({ ...w.db.prepare('SELECT state, silent FROM registration').get() });
  for (let day = 0; day <= SILENT_DAYS; day += 1) {
    w.later(DAY);
    w.checkout();
    await w.read();
    const file = await checkQueue({ queue: JSON.parse(readFileSync(w.queue, 'utf8')), spec, options: { fetcher: w.fetcher, waitMs: 0, budgetMs: 0 } });
    assert.deepEqual(file, { results: [] });
    writeFileSync(w.result, JSON.stringify(file));
    assert.equal(await w.end(), 0);
    assert.deepEqual(row(), { state: 'waiting', silent: SILENT_DAYS - 1 });
  }
  assert.ok(w.log.includes(`unread ${FIXED}`));
  // The same row with a store that gives no answer in its own time ends.
  delete w.stores[FIXED];
  await w.run();
  assert.equal(row().state, 'refused');
});

test('the check of a row stops at the Collection, and its pull request gets the check of the store', async (t) => {
  const w = world(t);
  w.good(FIXED);
  let started = 0;
  const watched = { ...spec, get validator() { started += 1; throw new Error('the store is checked'); } };
  const queue = [{ thing: FIXED, version: 'v', collection: urlOf(FIXED) }];
  const { results } = await checkQueue({ queue, spec: watched, options: { fetcher: w.fetcher, waitMs: 0 } });
  assert.deepEqual([results.map(({ status }) => status), started], [['valid'], 0]);
});

test('the retention in the docs is the one of the daily job', () => {
  const docs = readFileSync(new URL('../docs/intake.md', import.meta.url), 'utf8');
  for (const [state, days] of [['waiting', SILENT_DAYS], ['refused', KEEP_REFUSED / DAY]]) {
    const kept = new RegExp(`^\\| \`${state}\` \\|[^|]*\\| ([^|]*) \\|`, 'm').exec(docs)?.[1] ?? '';
    assert.equal(Number(/(\d+) days/.exec(kept)?.[1]), days, state);
  }
});

test('the settings are checked before any call', async () => {
  const never = async () => { throw new Error('called'); };
  for (const url of ['http://intake.example', 'https://intake.example/path', 'https://intake.example/?a', 'https://a@intake.example', '']) {
    await assert.rejects(main(['read', 'x'], { INTAKE_URL: url }, { fetcher: never }), /INTAKE_URL|Invalid URL/);
  }
  await assert.rejects(main(['read', 'x'], { INTAKE_URL: 'https://intake.example' }, { fetcher: never }), /id-token/);
  await assert.rejects(main(['publish', 'x'], { INTAKE_URL: 'https://intake.example' }, { fetcher: never }), /GH_TOKEN/);
  await assert.rejects(main(['other', 'x'], {}, { fetcher: never }), /usage/);
});

test('a result of the check can only say how the check of a row ended', async (t) => {
  const one = { thing: FIXED, version: 'v', status: 'valid' };
  assert.equal(readResults({ results: [one] }).size, 1);
  for (const results of [undefined, {}, [null], [one, one], [{ ...one, thing: '../x' }], [{ ...one, thing: [FIXED] }], [{ ...one, status: 'listed' }], [{ ...one, version: 1 }]]) assert.throws(() => readResults({ results }));

  const w = world(t);
  w.good(FIXED);
  await w.register(FIXED);
  await w.read();
  await w.check();
  const { results } = JSON.parse(readFileSync(w.result, 'utf8'));
  // A Thing nobody sent and an old version open nothing.
  writeFileSync(w.result, JSON.stringify({ results: [{ ...results[0], version: 'old' }, { ...results[0], thing: idOf(9) }] }));
  assert.equal(await w.end(), 0);
  assert.deepEqual([w.github.pulls.length, w.state(FIXED)], [0, 'waiting']);
  // The job writes the file from the row. What else the result says is not read.
  writeFileSync(w.result, JSON.stringify({ results: [{ ...results[0], text: 'evil', collection: 'https://evil.example/' }] }));
  assert.equal(await w.end(), 0);
  assert.equal(w.github.branches.get(`intake/add-${FIXED}`).get(fileOf(FIXED)), entryText({ collection: urlOf(FIXED) }));
  await assert.rejects(checkQueue({ queue: [{ thing: '../x' }] }), /wrong id/);
});

test('only waiting rows are handed over, and the artifacts hold only what the next job needs', async (t) => {
  const w = world(t);
  for (const n of [1, 2]) await w.register(idOf(n), { notes: 'On the roof' });
  w.db.prepare("UPDATE registration SET state = 'listed' WHERE thing = ?").run(idOf(1));
  await w.read();
  const [row, ...others] = JSON.parse(readFileSync(w.queue, 'utf8'));
  assert.deepEqual([row.thing, Object.keys(row), others], [idOf(2), ['thing', 'version', 'collection'], []]);
  await w.check();
  const { results, ...rest } = JSON.parse(readFileSync(w.result, 'utf8'));
  assert.deepEqual([results.map((result) => Object.keys(result)), rest], [[['thing', 'version', 'status']], {}]);
});

test('a pull request found again is closed when its owner takes the Thing back at that moment', async (t) => {
  const w = world(t);
  w.good(FIXED);
  await w.register(FIXED);
  w.reportsFail = true;
  await w.run();
  w.reportsFail = false;
  await w.read();
  await w.check();
  // Between the read of the rows and the report.
  const { fetcher } = w.github;
  w.github.fetcher = async (url, init) => {
    if (url.includes('state=all')) {
      const response = await fetcher(url, init);
      w.db.exec('DELETE FROM registration');
      return response;
    }
    return fetcher(url, init);
  };
  await w.end();
  assert.deepEqual([w.github.pulls.length, w.github.open().length], [1, 0]);
});

test('a closed pull request of another repository is not found again', async (t) => {
  const w = world(t);
  w.good(FIXED);
  await w.register(FIXED);
  await w.read();
  await w.check();
  const text = entryText({ collection: urlOf(FIXED) });
  // The same branch name and the same file.
  w.github.branches.set('stranger', new Map([[fileOf(FIXED), text]]));
  w.github.pulls.push({ number: 1, state: 'closed', merged_at: null, created_at: '2099-01-01T00:00:00Z', head: { sha: 'stranger', ref: `intake/add-${FIXED}`, repo: { full_name: 'walkthru-earth/other' } } });
  await w.end();
  assert.deepEqual([w.github.open().map((p) => p.number), w.state(FIXED)], [[2], 'review']);
});

test('a check that gave no result stops new Things only, a removal goes on', async (t) => {
  const w = world(t);
  for (const n of [1, 2]) { w.good(idOf(n)); await w.register(idOf(n)); }
  w.github.main.set(fileOf(idOf(1)), entryText({ collection: urlOf(idOf(1)) }));
  w.db.prepare("UPDATE registration SET state = 'removing', contact = NULL, listed_pull = 77, listed_collection = ? WHERE thing = ?").run(urlOf(idOf(1)), idOf(1));
  assert.equal(await w.end(), 0);
  assert.deepEqual([w.github.open().map((p) => p.title), w.state(idOf(2))], [[`Remove Thing ${idOf(1)}`], 'waiting']);
});

test('a pull request that ended before the job could report it is seen, also when its branch is gone', async (t) => {
  for (const [merged, state] of [[true, 'listed'], [false, 'refused']]) {
    const w = world(t);
    w.good(FIXED);
    await w.register(FIXED);
    w.reportsFail = true;
    assert.equal(await w.run(), 1);
    w.reportsFail = false;
    if (merged) w.github.merge(1); else w.github.answer('PATCH', 'pulls/1', undefined, { state: 'closed' });
    w.github.branches.delete(`intake/add-${FIXED}`);
    // Merged is merged, whatever its store does today.
    w.stores[FIXED] = undefined;
    await w.run();
    await w.run();
    assert.deepEqual([w.state(FIXED), w.github.pulls.length], [state, 1]);
  }
});

test('a row gets the same limits on its document as an entry', async (t) => {
  const w = world(t);
  await w.register(FIXED);
  w.stores[FIXED] = { ...JSON.parse(example), extra: Array(CHECK_LIMITS.items + 1).fill(0) };
  await w.run();
  assert.equal(failedDay(w), today());
  w.later(DAY);
  await w.run();
  assert.equal(w.state(FIXED), 'refused');
});

test('a pull request left open is closed when the Thing no longer passes on a second day', async (t) => {
  const w = world(t);
  w.good(FIXED);
  await w.register(FIXED);
  w.reportsFail = true;
  await w.run();
  w.reportsFail = false;
  w.later(DAY);
  w.stores[FIXED] = { type: 'Collection' };
  await w.run();
  assert.deepEqual([w.state(FIXED), w.github.open().length, failedDay(w)], ['waiting', 1, today()]);
  w.later(DAY);
  await w.run();
  assert.deepEqual([w.state(FIXED), contactOf(w), w.github.open().length], ['refused', null, 0]);
});

// The report about a new pull request is lost, or the answer of GitHub that it was made. One minute goes by in between,
// since a test in which all happens in one second hides a time that is compared with the wrong one.
const losses = {
  report: (w) => { w.reportsFail = 'review'; w.during = () => w.later(60); return () => { w.reportsFail = false; w.during = undefined; }; },
  answer: (w) => {
    w.during = () => { w.later(60); throw new Error('the answer is lost'); };
    return () => { w.during = undefined; };
  },
};
test('a maintainer is heard when the report about a new pull request was lost, after a failed check too', async (t) => {
  for (const [name, lose] of Object.entries(losses)) {
    for (const before of [[], ['invalid'], ['unreachable']]) {
      for (const [decision, wanted] of [['close', 'refused'], ['edit and merge', 'listed']]) {
        const w = world(t);
        w.good(FIXED);
        await w.register(FIXED, { notes: 'mine' });
        for (const word of before) await dayWith(w, word);
        w.later(DAY);
        const mend = lose(w);
        assert.equal(await w.run(), 1);
        mend();
        const what = `${name}, ${before}, ${decision}`;
        const { state, silent, invalid_day } = w.db.prepare('SELECT * FROM registration').get();
        assert.deepEqual([state, silent, invalid_day, w.github.open().length], ['waiting', 0, 0, 1], what);
        if (decision === 'close') w.github.answer('PATCH', 'pulls/1', undefined, { state: 'closed' });
        else {
          w.github.branches.get(`intake/add-${FIXED}`).set(fileOf(FIXED), entryText({ collection: urlOf(FIXED), notes: 'better' }));
          w.github.merge(1);
        }
        w.later(DAY);
        await w.run();
        await w.run();
        assert.deepEqual([w.state(FIXED), contactOf(w), w.github.pulls.length], [wanted, wanted === 'refused' ? null : EMAIL, 1], what);
      }
    }
  }
});

test('a maintainer who closes the pull request while the row waits for a second look is heard', async (t) => {
  const w = world(t);
  w.good(FIXED);
  await w.register(FIXED);
  const mend = losses.report(w);
  await w.run();
  mend();
  assert.equal(await dayWith(w, 'invalid'), 'waiting');
  w.github.answer('PATCH', 'pulls/1', undefined, { state: 'closed' });
  assert.equal(await dayWith(w, 'valid'), 'refused');
  assert.equal(w.github.pulls.length, 1);
});

test('a pull request shows a good check whose reports were all lost', async (t) => {
  const w = world(t);
  w.good(FIXED);
  await w.register(FIXED);
  await dayWith(w, 'invalid');
  w.reportsFail = true;
  await dayWith(w, 'valid');
  w.reportsFail = false;
  assert.deepEqual([failedDay(w), w.github.open().length], [today() - 1, 1]);
  assert.equal(await dayWith(w, 'invalid'), 'waiting', 'the first failed one after a good one');
  assert.equal(await dayWith(w, 'invalid'), 'refused');
});

test('a silent day or one without a result does not clear a failed check while a pull request is open', async (t) => {
  for (const between of ['unreachable', 'unread']) {
    for (const [last, wanted, open] of [['invalid', 'refused', 0], ['valid', 'review', 1]]) {
      const w = world(t);
      await w.register(FIXED);
      const mend = losses.report(w);
      await dayWith(w, 'valid');
      mend();
      assert.equal(await dayWith(w, 'invalid'), 'waiting');
      assert.equal(await dayWith(w, between), 'waiting');
      assert.deepEqual([failedDay(w), (await w.own('GET', FIXED)).second_look], [today() - 1, true], between);
      assert.equal(await dayWith(w, last), wanted, `${between} ${last}`);
      assert.deepEqual([w.github.pulls.length, w.github.open().length], [1, open]);
    }
  }
});

test('a silent day does not hold back an open pull request when no check failed', async (t) => {
  const w = world(t);
  await w.register(FIXED);
  const mend = losses.report(w);
  await dayWith(w, 'valid');
  mend();
  assert.equal(await dayWith(w, 'unreachable'), 'review');
});

test('a row that is read a second time is checked against its patterns too', async (t) => {
  const w = world(t);
  w.good(FIXED);
  await w.register(FIXED);
  w.during = () => w.db.exec("UPDATE registration SET notes = 'a@example.org', version = '0123456789abcdef'");
  assert.equal(await w.run(), 1);
  assert.ok(w.log.includes(`failed ${FIXED}, the Worker sent a wrong notes`));
  assert.deepEqual([w.state(FIXED), w.github.open().length], ['waiting', 1]);
});

test('a store that stays silent after a failed check ends the row and its open pull request', async (t) => {
  const w = world(t);
  await w.register(FIXED);
  const mend = losses.report(w);
  await dayWith(w, 'valid');
  mend();
  await dayWith(w, 'invalid');
  for (let day = 1; day < SILENT_DAYS; day += 1) assert.equal(await dayWith(w, 'unreachable'), 'waiting');
  assert.equal(await dayWith(w, 'unreachable'), 'refused');
  assert.equal(w.github.open().length, 0);
  assert.equal(await dayWith(w, 'unread'), 'refused', 'and it stays so');
});

test('a good check on the day of the failed one counts, also when its reports were lost', async (t) => {
  const w = world(t);
  await w.register(FIXED);
  await dayWith(w, 'invalid');
  w.reportsFail = true;
  w.later(60);
  const { version } = w.db.prepare('SELECT version FROM registration').get();
  writeFileSync(w.result, JSON.stringify({ results: [{ thing: FIXED, version, status: 'valid' }] }));
  assert.equal(await w.end(), 1);
  w.reportsFail = false;
  assert.deepEqual([failedDay(w), w.github.open().length], [today(), 1]);
  assert.equal(await dayWith(w, 'invalid'), 'waiting');
  assert.equal(await dayWith(w, 'invalid'), 'refused');
});

test('a Thing sent again while its pull request opens is not refused by a close of the job', async (t) => {
  const cases = [
    // The same values, also with another contact, which is not in the entry.
    [{}, false, 'review', [1]], [{ contact: 'new@example.org' }, false, 'review', [1]],
    [{ notes: 'new' }, false, 'waiting', []],
    // The row cannot be read a second time, so the pull request stays until the next run.
    [{}, true, 'waiting', [1]], [{ notes: 'new' }, true, 'waiting', [1]],
  ];
  for (const [values, rowsFail, state, open] of cases) {
    const what = inspect([values, rowsFail]);
    const w = world(t);
    w.good(FIXED);
    await w.register(FIXED);
    w.during = async () => {
      assert.equal(await w.register(FIXED, values), 202);
      // As in the real order, the job read the rows, the owner sent the Thing and then the pull request was made.
      w.github.pulls[0].created_at = new Date(Date.now() + 1000).toISOString();
      w.rowsFail = rowsFail;
    };
    assert.equal(await w.run(), rowsFail ? 1 : 0, what);
    w.during = undefined;
    w.rowsFail = false;
    assert.deepEqual([w.state(FIXED), w.github.open().map((p) => p.number)], [state, open], what);
    w.later(DAY);
    await w.run();
    assert.deepEqual([w.state(FIXED), w.github.open().length], ['review', 1], what);
    assert.equal(contactOf(w), values.contact ?? EMAIL);
    const [{ head }] = w.github.open();
    assert.equal(w.github.branches.get(head.ref).get(fileOf(FIXED)), entryText({ collection: urlOf(FIXED), notes: values.notes }), what);
  }
});

test('only a good check clears a failed one when GitHub gives an error', async (t) => {
  // The first question of the run, and the first one about the row.
  for (const failing of ['pulls?state=open', 'pulls?state=all']) {
    for (const [word, code] of [['valid', 0], ['old', 1], ['invalid', 1], ['unreachable', 1], ['unread', 1]]) {
      const w = world(t);
      await w.register(FIXED);
      await dayWith(w, 'invalid');
      const { fetcher } = w.github;
      w.github.fetcher = (url, init) => (url.includes(failing) ? new Response('{}', { status: 500 }) : fetcher(url, init));
      // Without the open pull requests the job can do nothing for any row, so the run stops with the error.
      if (failing === 'pulls?state=open') await assert.rejects(dayWith(w, word), /HTTP 500/);
      else await dayWith(w, word);
      assert.deepEqual([w.state(FIXED), failedDay(w)], ['waiting', code && today() - 1], `${failing} ${word}`);
    }
  }
});

test('an unreadable entry on main and an open pull request do not keep a failed check after a good one', async (t) => {
  for (const [word, kept] of [['valid', false], ['unreachable', true]]) {
    const w = world(t);
    w.good(FIXED);
    await w.register(FIXED);
    const mend = losses.report(w);
    await w.run();
    mend();
    await dayWith(w, 'invalid');
    w.github.main.set(fileOf(FIXED), FOLDER);
    await dayWith(w, word);
    assert.deepEqual([w.state(FIXED), failedDay(w), w.github.open().length], ['waiting', kept ? today() - 1 : 0, 1], word);
    // The report did not hide the pull request from the next run.
    w.github.answer('PATCH', 'pulls/1', undefined, { state: 'closed' });
    assert.equal(await dayWith(w, 'valid'), 'refused');
  }
});

test('a link that points to itself makes only its own row wait', async (t) => {
  const w = world(t);
  for (const thing of [FIXED, idOf(2)]) { w.good(thing); await w.register(thing); }
  w.db.prepare("UPDATE registration SET state = 'refused', contact = NULL WHERE thing = ?").run(FIXED);
  w.checkout();
  await w.read();
  await w.check();
  const path = join(w.folder, fileOf(FIXED));
  symlinkSync(path, path);
  assert.equal(await w.end(), 0);
  assert.deepEqual([w.state(FIXED), w.state(idOf(2))], ['refused', 'review']);
});

test('another fault of the disk is an error of its row and stops no other', async (t) => {
  const w = world(t);
  for (const thing of [FIXED, idOf(2)]) { w.good(thing); await w.register(thing); }
  w.db.prepare("UPDATE registration SET state = 'refused', contact = NULL WHERE thing = ?").run(FIXED);
  w.checkout();
  await w.read();
  await w.check();
  // A path that is too long for the disk.
  assert.equal(await w.end({ things: join(w.folder, 'x'.repeat(5000)) }), 1);
  assert.ok(w.log.some((line) => line.startsWith(`failed ${FIXED}, ENAMETOOLONG`)));
  assert.deepEqual([w.state(FIXED), w.state(idOf(2))], ['refused', 'review']);
});

test('a merged entry that cannot be read does not keep a failed check after a good one', async (t) => {
  // The entry on main, or only the one of the pull request.
  for (const where of ['main', 'pull request']) {
    for (const [word, kept] of [['valid', false], ['unreachable', true]]) {
      const w = world(t);
      await w.register(FIXED);
      const mend = losses.report(w);
      await dayWith(w, 'valid');
      mend();
      await dayWith(w, 'invalid');
      const added = w.github.branches.get(`intake/add-${FIXED}`);
      const simple = added.get(fileOf(FIXED));
      added.set(fileOf(FIXED), 'x: [');
      w.github.merge(1);
      if (where === 'pull request') entry(w).set(fileOf(FIXED), simple);
      assert.equal(await dayWith(w, word), 'waiting');
      assert.equal(failedDay(w), kept ? today() - 1 : 0, `${where} ${word}`);
    }
  }
});

test('only an answer that names a folder, a link or a submodule counts as no file', async () => {
  const file = (body) => githubClient({ api: 'https://api.github.test', repository: REPOSITORY, token: 'x', fetcher: async () => Response.json(body) }).file(FIXED, 'main');
  for (const body of [[], [{ name: 'x', type: 'file' }], { type: 'symlink', target: 'x' }, { type: 'submodule' }]) assert.equal((await file(body)).text, NO_FILE);
  assert.equal((await file({ type: 'file', sha: 'x', content: Buffer.from('text').toString('base64') })).text, 'text');
  for (const body of [{}, null, 'x', 1, { type: 'file' }, { type: 'dir' }, { content: 1 }]) await assert.rejects(file(body), /does not know/, inspect(body));
});

test('the check Entries lets the bot add and remove, and nobody else', () => {
  const file = entryText({ collection: urlOf(FIXED) });
  // A copy of the example at an address of its own is not online, so an add stops at the store and not at a rule.
  const run = (from, to, login, path = fileOf(FIXED)) => {
    const at = mkdtempSync(join(scratch, 'entries-'));
    for (const [side, text] of [['base', from], ['head', to]]) {
      mkdirSync(join(at, side, 'things'), { recursive: true });
      if (text) writeFileSync(join(at, side, fileOf(FIXED)), text);
    }
    writeFileSync(join(at, 'paths'), `${path}\0`);
    const repo = { full_name: REPOSITORY };
    writeFileSync(join(at, 'event.json'), JSON.stringify({ repository: repo, pull_request: { user: { login, type: 'Bot' }, author_association: 'NONE', head: { repo }, base: { repo } } }));
    const done = spawnSync(process.execPath, [join(ROOT, 'scripts/validate.mjs'), '--base', join(at, 'base'), '--head', join(at, 'head'), '--event', join(at, 'event.json'), '--paths', join(at, 'paths')], {
      encoding: 'utf8', env: { ...process.env, INTAKE_BOT_LOGIN: 'opensensor-space-bot[bot]' },
    });
    return { code: done.status, out: done.stdout + done.stderr };
  };
  const bot = 'opensensor-space-bot[bot]';
  assert.equal(run(file, undefined, bot).code, 0);
  assert.equal(run(file, undefined, 'other[bot]').code, 1);
  assert.match(run(file, undefined, bot, 'README.md').out, /outside things/);
  // store.example never resolves. The rule about the author is the only other error there can be.
  const added = run(undefined, file, bot).out;
  assert.match(added, /unreachable/);
  assert.doesNotMatch(added, /refused|contact|maintainer|outside/);
  assert.match(run(undefined, file, 'other[bot]').out, /maintainer|intake/);
});

test('the jobs that sign in need no package', () => {
  const at = mkdtempSync(join(scratch, 'bare-'));
  cpSync(join(ROOT, 'scripts'), join(at, 'scripts'), { recursive: true });
  for (const path of ['spec.json', 'schema/entry.schema.json']) cpSync(join(ROOT, path), join(at, path));
  writeFileSync(join(at, 'package.json'), '{"type":"module"}');
  for (const command of ['read', 'publish']) {
    const { stderr } = spawnSync(process.execPath, ['scripts/intake.mjs', command, 'x'], { cwd: at, encoding: 'utf8', env: { PATH: process.env.PATH, INTAKE_URL: 'http://x' } });
    assert.match(stderr, /INTAKE_URL is not an https address/);
  }
});

test('the workflow has the values the Worker trusts, and the check signs in nowhere', () => {
  const { jobs, on: events } = YAML.parse(readFileSync(new URL('../.github/workflows/daily.yml', import.meta.url), 'utf8'));
  const trusted = readFileSync(new URL('../intake/wrangler.toml', import.meta.url), 'utf8');
  assert.ok(trusted.includes(`WORKFLOW_REF = "${REPOSITORY}/.github/workflows/daily.yml@refs/heads/main"`) && trusted.includes('ENVIRONMENT = "intake"'));
  assert.ok('schedule' in events && 'workflow_dispatch' in events);
  const all = Object.keys(jobs).filter((name) => name.startsWith('intake'));
  assert.deepEqual(all, ['intake-read', 'intake-check', 'intake-publish']);
  for (const part of ["github.event_name != 'push'", "github.ref == 'refs/heads/main'", "vars.INTAKE_URL != ''"]) assert.ok(jobs['intake-read'].if.includes(part));
  // The token of the job that reads does not fit the policy of the App, and the Worker takes no report from it.
  assert.ok(trusted.includes('READ_ENVIRONMENT = "intake-read"'));
  assert.deepEqual(all.map((name) => jobs[name].environment), ['intake-read', undefined, 'intake']);
  for (const [name, paths] of [['intake-read', ['queue.json']], ['intake-check', ['result.json']]]) {
    const handed = jobs[name].steps.filter(({ uses }) => uses?.startsWith('actions/upload-artifact@'));
    assert.deepEqual(handed.map((step) => [step.with.path, step.with['retention-days']]), paths.map((path) => [path, 1]), 'one day is the shortest there is');
  }
  // Nothing but the result comes from the job that reads documents from outside, and publish goes on without it.
  const taken = jobs['intake-publish'].steps.filter(({ uses }) => uses?.startsWith('actions/download-artifact@'));
  assert.deepEqual(taken.map((step) => [step.with.name, step['continue-on-error']]), [['intake-result', true]]);
  // The longest time a merged Thing can wait for these jobs is in the docs.
  const minutes = all.reduce((sum, name) => sum + jobs[name]['timeout-minutes'], 0);
  assert.ok(readFileSync(new URL('../docs/intake.md', import.meta.url), 'utf8').replace(/\s+/g, ' ').includes(`at most ${minutes} minutes for them`), String(minutes));
  for (const name of all) {
    const { steps, needs = [], permissions, environment } = jobs[name];
    // No expression inside a shell line, and the token of GitHub only in the last step.
    for (const step of steps) assert.ok(!step.run?.includes('${{'));
    if (name !== 'intake-read') assert.ok([needs].flat().includes('intake-read'), 'it is skipped after a push too');
    if (name === 'intake-check') {
      assert.deepEqual([permissions, environment, JSON.stringify(jobs[name]).includes('GH_TOKEN')], [{ contents: 'read' }, undefined, false]);
      continue;
    }
    assert.equal(permissions['id-token'], 'write');
  }
  assert.deepEqual(jobs['intake-publish'].permissions, { contents: 'read', 'id-token': 'write' });
  // The key of the App, if there is one, is an input of one step and stands nowhere else in the repository workflows.
  const app = jobs['intake-publish'].steps.at(-2);
  assert.match(app.uses, /^actions\/create-github-app-token@[0-9a-f]{40}$/);
  assert.deepEqual(app.with, {
    'client-id': '${{ vars.INTAKE_APP_CLIENT_ID }}', 'private-key': '${{ secrets.INTAKE_APP_PRIVATE_KEY }}',
    'permission-contents': 'write', 'permission-pull-requests': 'write',
  }, 'the token has these two permissions and no other');
  const workflows = ['daily', 'test', 'validate'].map((name) => readFileSync(new URL(`../.github/workflows/${name}.yml`, import.meta.url), 'utf8')).join('');
  assert.equal(workflows.split('secrets').length, 2);
  assert.deepEqual(jobs['intake-publish'].steps.filter((s) => s.env?.GH_TOKEN), [jobs['intake-publish'].steps.at(-1)]);
  assert.match(jobs['intake-publish'].if, /!cancelled\(\) && needs\.intake-read\.result == 'success' && vars\.INTAKE_APP_CLIENT_ID != ''$/);
  const { jobs: checks } = YAML.parse(readFileSync(new URL('../.github/workflows/validate.yml', import.meta.url), 'utf8'));
  assert.deepEqual(checks.entries.steps.at(-1).env, { INTAKE_BOT_LOGIN: '${{ vars.INTAKE_BOT_LOGIN }}' });
});

// Lists FIXED through the form. Then replaces its entry by hand.
const listed = async (t) => {
  const w = world(t);
  w.good(FIXED);
  await w.register(FIXED, { notes: 'On the roof' });
  await w.run();
  w.github.merge(1);
  return w;
};
const removals = (w) => w.github.pulls.filter((p) => p.title.startsWith('Remove'));
const entry = (w) => w.github.branches.get('main');
const NEW = `collection: "${urlOf(FIXED).replace('store.example', 'new.example')}"\ncontact_private: true\n`;

const contactOf = (w) => w.db.prepare('SELECT contact FROM registration').get().contact;

test('an entry a maintainer replaced with another address is not removed for the old row, and its contact stays', async (t) => {
  // Corrected after the row was listed, or before the job saw the merge.
  for (const [early, asks] of [[false, true], [false, false], [true, true], [true, false]]) {
    const w = await listed(t);
    if (!early) { await w.run(); assert.equal(w.state(FIXED), 'listed'); }
    const old = entry(w).get(fileOf(FIXED));
    entry(w).set(fileOf(FIXED), NEW);
    if (asks) await w.own('DELETE', FIXED);
    await w.run();
    assert.deepEqual([(await w.own('GET', FIXED)).state, removals(w).length, entry(w).size], ['replaced', 0, 1]);
    assert.equal(contactOf(w), asks ? null : EMAIL, 'only the owner has it deleted');
    if (!asks) {
      entry(w).set(fileOf(FIXED), old);
      await w.run();
      assert.deepEqual([w.state(FIXED), contactOf(w)], ['listed', EMAIL], 'it heals with nothing lost');
      entry(w).set(fileOf(FIXED), NEW);
      await w.run();
    }
    await w.own('DELETE', FIXED);
    await w.run();
    await w.run();
    assert.deepEqual([w.state(FIXED), removals(w).length], ['replaced', 0], 'asking again changes nothing');
    entry(w).clear();
    await w.run();
    assert.equal(w.state(FIXED), undefined);
  }
});

test('other notes by a maintainer leave the row listed, and its owner can still remove it', async (t) => {
  for (const notes of ['By hand', undefined]) {
    // After the row was listed, on main before the job saw the merge, or in the pull request itself.
    for (const when of ['listed', 'merged', 'open', 'unreported']) {
      const w = world(t);
      w.good(FIXED);
      await w.register(FIXED, { notes: 'On the roof' });
      w.reportsFail = when === 'unreported';
      await w.run();
      w.reportsFail = false;
      const text = entryText({ collection: urlOf(FIXED), notes });
      if (['open', 'unreported'].includes(when)) w.github.branches.get(`intake/add-${FIXED}`).set(fileOf(FIXED), text);
      w.github.merge(1);
      if (when === 'listed') await w.run();
      entry(w).set(fileOf(FIXED), text);
      await w.run();
      await w.run();
      assert.deepEqual([w.state(FIXED), contactOf(w)], ['listed', EMAIL], when);
      await w.own('DELETE', FIXED);
      await w.run();
      assert.deepEqual([w.state(FIXED), removals(w).length], ['removing', 1], when);
    }
  }
});

test('a row that does not know what it listed is compared by the address too', async (t) => {
  for (const column of ['listed_collection = NULL', 'listed_collection = NULL, listed_pull = NULL']) {
    const w = await listed(t);
    await w.run();
    for (const state of ['outdated', 'listed']) {
      w.db.exec(`UPDATE registration SET state = '${state}', ${column}`);
      await w.run();
      assert.deepEqual([w.state(FIXED), contactOf(w)], [state, EMAIL]);
    }
    assert.deepEqual({ ...w.db.prepare('SELECT listed_pull, listed_collection FROM registration').get() }, { listed_pull: 1, listed_collection: urlOf(FIXED) });
    w.db.exec(`UPDATE registration SET ${column}`);
    entry(w).set(fileOf(FIXED), NEW);
    await w.run();
    assert.deepEqual([w.state(FIXED), contactOf(w)], ['replaced', EMAIL]);
  }
});

test('an entry added after the removal was merged, and one a refused row never listed, are not removed', async (t) => {
  const w = await listed(t);
  await w.run();
  await w.own('DELETE', FIXED);
  await w.run();
  w.github.merge(2);
  entry(w).set(fileOf(FIXED), NEW);
  await w.run();
  assert.deepEqual([w.state(FIXED), removals(w).length], ['replaced', 1]);

  const v = await listed(t);
  v.db.exec("UPDATE registration SET state = 'refused', contact = NULL");
  entry(v).set(fileOf(FIXED), NEW);
  await v.run();
  assert.equal(v.state(FIXED), 'refused', 'the Thing is listed with another entry');
  await v.own('DELETE', FIXED);
  await v.run();
  assert.deepEqual([v.state(FIXED), removals(v).length], ['replaced', 0]);
});

test('a removal that is open is closed when the entry changes, and none is opened for an entry that changes in the run', async (t) => {
  const w = await listed(t);
  await w.run();
  await w.own('DELETE', FIXED);
  await w.run();
  assert.equal(w.github.open().length, 1);
  const old = entry(w).get(fileOf(FIXED));
  entry(w).set(fileOf(FIXED), NEW);
  await w.run();
  assert.deepEqual([w.state(FIXED), w.github.open().length], ['replaced', 0]);
  // The maintainer takes the change back, so it is the entry of the row again.
  entry(w).set(fileOf(FIXED), old);
  await w.run();
  assert.equal(w.state(FIXED), 'listed');

  await w.own('DELETE', FIXED);
  const { fetcher } = w.github;
  w.github.fetcher = (url, init) => {
    if (url.endsWith('git/ref/heads/main')) entry(w).set(fileOf(FIXED), NEW);
    return fetcher(url, init);
  };
  assert.equal(await w.run(), 1);
  assert.deepEqual([w.state(FIXED), w.github.open().length, [...w.github.branches.keys()]], ['removing', 0, ['main']]);
});

test('new values sent before an old pull request is merged are not lost in silence', async (t) => {
  for (const extra of [{ notes: 'new' }, { collection: urlOf(FIXED).replace('store.example', 'new.example') }]) {
    const w = world(t);
    w.good(FIXED);
    await w.register(FIXED);
    w.reportsFail = true;
    await w.run();
    w.reportsFail = false;
    assert.equal(await w.register(FIXED, extra), 202);
    w.github.merge(1);
    await w.run();
    assert.equal((await w.own('GET', FIXED)).state, 'outdated');
    await w.run();
    assert.equal(w.state(FIXED), 'outdated');
    // The old entry is still the one of the owner, who can take it out and send the new one.
    await w.own('DELETE', FIXED);
    await w.run();
    assert.equal(removals(w).length, 1);
    w.github.merge(2);
    await w.run();
    assert.equal(w.state(FIXED), undefined);
    assert.equal(await w.register(FIXED, extra), 202);
  }
});

// A limit that docs/intake.md names. The job cannot tell this from notes that a maintainer changed before the merge.
test('other notes sent while a pull request opens whose answer is lost leave a merged row listed, and its owner can remove it', async (t) => {
  const lose = { answer: () => { throw new Error('the answer is lost'); }, 'second read': (w) => { w.rowsFail = true; } };
  for (const [name, lost] of Object.entries(lose)) {
    const w = world(t);
    w.good(FIXED);
    await w.register(FIXED, { notes: 'old' });
    w.during = async () => {
      assert.equal(await w.register(FIXED, { notes: 'new' }), 202);
      // As in the real order, the job read the rows, the owner sent the Thing and then the pull request was made.
      w.github.pulls[0].created_at = new Date(Date.now() + 1000).toISOString();
      lost(w);
    };
    assert.equal(await w.run(), 1, name);
    w.during = undefined;
    w.rowsFail = false;
    w.github.merge(1);
    w.later(DAY);
    assert.equal(await w.run(), 0, name);
    const main = () => readSimpleEntry(w.github.branches.get('main').get(fileOf(FIXED)));
    assert.deepEqual([w.state(FIXED), main().notes], ['listed', 'old'], name);
    await w.own('DELETE', FIXED);
    await w.run();
    assert.equal(removals(w).length, 1, name);
  }
});

test('an open pull request with older values is closed at once, also while the store is silent', async (t) => {
  const w = world(t);
  w.good(FIXED);
  await w.register(FIXED);
  w.reportsFail = true;
  await w.run();
  w.reportsFail = false;
  await w.register(FIXED, { notes: 'new' });
  w.stores[FIXED] = undefined;
  await w.run();
  assert.deepEqual([w.state(FIXED), w.github.open().length], ['waiting', 0]);
});

test('comments, quotes and order in an entry change nothing for its row', async (t) => {
  const address = urlOf(FIXED);
  for (const text of [
    `collection: "${address}"\ncontact_private: true # the form\nnotes: "On the roof"\n`,
    `# By hand\nnotes: On the roof\ncontact_private:   true\ncollection: ${address}\n`,
    `collection: '${address}'\r\ncontact_private: true\r\n\r\nnotes: 'On the roof' # x\r\n`,
  ]) {
    // Written after the row was listed, or in the pull request itself.
    for (const early of [false, true]) {
      const w = world(t);
      w.good(FIXED);
      await w.register(FIXED, { notes: 'On the roof' });
      await w.run();
      if (early) w.github.branches.get(`intake/add-${FIXED}`).set(fileOf(FIXED), text);
      w.github.merge(1);
      await w.run();
      entry(w).set(fileOf(FIXED), text);
      await w.run();
      assert.equal(w.state(FIXED), 'listed', text);
      assert.equal(w.db.prepare('SELECT contact FROM registration').get().contact, EMAIL);
      await w.own('DELETE', FIXED);
      await w.run();
      assert.deepEqual([w.state(FIXED), removals(w).length], ['removing', 1], text);
      w.github.merge(2);
      await w.run();
      assert.equal(w.state(FIXED), undefined);
    }
  }
});

test('an entry in a form the job does not read leaves its row as it is', async (t) => {
  const address = urlOf(FIXED);
  const forms = [
    `{collection: "${address}", contact_private: true}`, `collection: >-\n  ${address}\ncontact_private: true\n`, 'x: [', '',
    `collection: &a ${NEW.split('"')[1]}\ncontact_private: true\n`, `${NEW}x: 1\n`,
  ];
  const cases = forms.flatMap((text) => ['waiting', 'review', 'listed', 'outdated', 'replaced', 'removing'].map((when) => [text, when]));
  await inTurns(cases, ([text, when]) => ownLog.run([], async () => {
    const w = await listed(t);
    if (!['waiting', 'review'].includes(when)) await w.run();
    if (when === 'waiting') w.db.exec("UPDATE registration SET state = 'waiting', pull = NULL");
    if (['outdated', 'replaced'].includes(when)) w.db.prepare('UPDATE registration SET state = ?').run(when);
    if (when === 'removing') await w.own('DELETE', FIXED);
    const before = { ...w.db.prepare('SELECT * FROM registration').get() };
    entry(w).set(fileOf(FIXED), text);
    assert.equal(await w.run(), 0);
    assert.deepEqual([{ ...w.db.prepare('SELECT * FROM registration').get() }, removals(w).length], [before, 0], `${when} ${text}`);
    assert.ok(w.log.some((line) => line.includes('has a form this job does not read')), `${when} ${text}`);
  }));
});

test('the reader of the job and the parser of the entry check never disagree, and it reads what the job and the registry write', () => {
  const [address, id] = [urlOf(FIXED), 'contact_private: true'];
  const values = ['On the roof', 'a  b', "it's", '"q"', '"a\\"b"', '"\\u00e9"', '"\\ud83d\\ude00"', '"\\x41"', '"\\/"', '"a\\', "'it''s'", "'a'b'", "'a' x", '"a" # x', '"a"#x', 'a # x', 'a#x', 'a: b', 'a:', 'a:b', '- a', '-a', '?a', '!!str a', '!a b',
    '&a b', '*a', '| ', '>-', '[a]', '{a: b}', '@a', '`a`', '%a', '#a', '# a', 'yes', 'true', 'True', 'null', '~', '1', '1e3', '0x1f', '1_0', '1 2', '2026-12-25', '2026-12-25 10:00:00', 'NaN', '.nan', '.inf', '12:30', 'a, b', 'a]', '\u00e9', 'a\u200cb\u200d\u200ec\u200f', '"\u200fa\u200d"', 'a\u202eb', 'a\u2066b', 'a\u200bb', '\t a', 'a\tb', 'a\t# x', '', '""', "''", 'a@b', '=', '<<', '...', '---', '\ufeffa', 'a\u2028b'];
  const texts = [
    ...values.flatMap((value) => [`collection: ${address}\n${id}\nnotes: ${value}\n`, `notes:  ${value}  \ncollection: "${address}"\n${id}`]),
    ...values.map((value) => `collection: ${value}\n${id}\n`), ...values.map((value) => `collection: ${address}\ncontact: ${value}\n`), ...values.map((value) => `collection: ${address}\ncontact_private: ${value}\n`), ...values.map((value) => `collection: ${address}\nguest: ${value}\n`),
    `collection: ${address}\nguest: true\nnotes: "On the roof"\n`, `collection: ${address}\nguest: true\nguest: true\n`, `collection: ${address}\nguest: true\ncontact: octocat\n`, `collection: ${address}\nguest: true\n${id}\n`,
    `collection: ${address}\n`, `collection: ${address}\n${id}\ncontact: octocat\n`, `collection: ${address}\n${id}\n${id}\n`, `collection: ${address}\n${id}\nnotes: a\n  b\n`,
    `collection: ${address}\n${id}\nx: 1\n`, ` collection: ${address}\n ${id}\n`, `---\ncollection: ${address}\n${id}\n`, `collection: ${address}\n${id}\n---\n`, `"collection": ${address}\n${id}\n`, `collection : ${address}\n${id}\n`, `collection:${address}\n${id}\n`,
    `\ufeffcollection: ${address}\n${id}\n`, `collection: ${address}\r${id}\r`, `collection: ${address}\n${id}\n# ${'x'.repeat(4096)}\n`, `collection: ${address}\n${id}\n  # x\n\n`,
  ];
  let read = 0;
  for (const text of texts) {
    const mine = readSimpleEntry(text);
    if (!mine) continue;
    read += 1;
    const { entry: theirs, errors } = parseEntry(text);
    assert.deepEqual([mine, errors], [{ collection: theirs?.collection, notes: theirs?.notes, hidden: theirs?.contact_private === true }, []], text);
  }
  assert.ok(read > 30, String(read));
  assert.deepEqual(readSimpleEntry(`collection: ${address}\nguest: true\n`), { collection: address, notes: undefined, hidden: false });
  const wide = (notes) => readSimpleEntry(`collection: "${address}"\nguest: true\nnotes: ${JSON.stringify(notes)}\n`)?.notes;
  for (const notes of ['\u{1f468}\u200d\u{1f469}\u200d\u{1f467}', '\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645', '\u200f\u0633\u0637\u062d\u200e A']) assert.equal(wide(notes), notes);
  for (const notes of ['a\u202eb', 'a\u2066b', 'a\u200bb', 'a\ufeffb']) assert.equal(wide(notes), undefined);
  // An address and a contact have none of them.
  for (const text of [`collection: "${address.replace('net', 'n\u200det')}"\nguest: true\n`, `collection: "${address}"\ncontact: "octo\u200dcat"\n`]) assert.equal(readSimpleEntry(text), undefined);
  for (const text of texts.slice(-15, -1)) assert.equal(readSimpleEntry(text), undefined, text);
  for (const notes of [undefined, 'On the roof', '\\ "x" \'y\' # z: 1', '\\ud83d', '\\\\x', '\u{1f6f0} caf\u00e9', '- a']) {
    assert.deepEqual(readSimpleEntry(entryText({ collection: address, notes })), { collection: address, notes, hidden: true });
  }
  for (const name of readdirSync(join(ROOT, 'things'))) assert.ok(readSimpleEntry(readFileSync(join(ROOT, 'things', name), 'utf8')), name);
});

test('a hidden character makes the reader of the job give up, in a comment and in double quotes', () => {
  const entry = `collection: ${urlOf(FIXED)}\ncontact_private: true`;
  assert.ok(readSimpleEntry(`${entry} # ab\n# cd\nnotes: "ab"\n`));
  // Without the check of the whole line, JSON.parse throws on a raw control character in double quotes.
  assert.equal(readSimpleEntry(`${entry}\nnotes: "a\tb"\n`), undefined);
  // And a comment would be read, since no other check looks at it.
  for (const hidden of ['\u200b', '\u200f']) {
    for (const text of [`${entry}\n# a${hidden}b\n`, `${entry} # a${hidden}b\n`]) {
      assert.equal(readSimpleEntry(text), undefined, JSON.stringify(text));
    }
  }
});

test('a merged pull request in a form the job does not read makes its row wait', async (t) => {
  for (const state of ['waiting', 'review', 'listed', 'outdated', 'replaced', 'removing']) {
    const w = world(t);
    w.good(FIXED);
    await w.register(FIXED);
    // The report is lost, so the row does not know what it listed.
    w.reportsFail = true;
    await w.run();
    w.reportsFail = false;
    const added = w.github.branches.get(`intake/add-${FIXED}`);
    const simple = added.get(fileOf(FIXED));
    added.set(fileOf(FIXED), `{collection: "${urlOf(FIXED)}", contact_private: true}`);
    w.github.merge(1);
    // A maintainer writes the entry on main in the simple form.
    entry(w).set(fileOf(FIXED), simple);
    if (state === 'removing') await w.own('DELETE', FIXED);
    else w.db.prepare('UPDATE registration SET state = ?, pull = ?').run(state, state === 'review' ? 1 : null);
    const seen = () => ({
      row: { ...w.db.prepare('SELECT * FROM registration').get() }, main: [...entry(w)],
      pulls: w.github.pulls.map((p) => p.state), branches: [...w.github.branches.keys()],
    });
    const before = seen();
    assert.equal(await w.run(), 0);
    assert.deepEqual(seen(), before, state);
  }
});

const today = () => Math.floor(Date.now() / 1000 / DAY);
const failedDay = (w) => w.db.prepare('SELECT invalid_day FROM registration').get().invalid_day;
// One day of a waiting row, with the words that the runs of that day hand over. old is a good check of older values.
const dayWith = async (w, ...words) => {
  w.later(DAY);
  w.checkout();
  for (const status of words) {
    const { version } = w.db.prepare('SELECT version FROM registration').get();
    writeFileSync(w.result, JSON.stringify({ results: status === 'unread' ? [] : [{ thing: FIXED, version: status === 'old' ? 'old' : version, status: status === 'old' ? 'valid' : status }] }));
    await w.end();
  }
  return w.state(FIXED);
};

test('only a failed check on two days refuses a row, and several runs on one day are one day', async (t) => {
  const cases = [
    [['invalid'], 'waiting'],
    [['invalid', 'invalid', 'invalid'], 'waiting'],
    [['invalid'], ['invalid'], 'refused'],
    // No result says nothing, and a silent store does not take back what was seen.
    [['invalid'], ['unread'], ['unread'], 'waiting'],
    [['invalid'], ['unread'], ['invalid'], 'refused'],
    [['invalid'], ['unreachable'], 'waiting'],
    [['invalid'], ['unreachable'], ['invalid'], 'refused'],
    // changed is of today here, and the first failed check is not.
    [['invalid'], ['unreachable', 'invalid'], 'refused'],
    [['unreachable', 'invalid', 'unreachable', 'invalid'], 'waiting'],
  ];
  for (const days of cases) {
    const wanted = days.pop();
    const w = world(t);
    await w.register(FIXED);
    let state;
    for (const words of days) {
      assert.notEqual(state, 'refused', 'not before the last day');
      state = await dayWith(w, ...words);
    }
    assert.equal(state, wanted, inspect(days));
    assert.equal(contactOf(w), wanted === 'refused' ? null : EMAIL);
    const answer = await w.own('GET', FIXED);
    assert.deepEqual([answer.state, answer.second_look], [wanted, wanted === 'waiting' ? true : undefined]);
  }
});

test('a good check clears the failed one before it, also when no pull request can be opened', async (t) => {
  // No room in the run.
  const said = [];
  const others = Array.from({ length: MAX_PULLS }, (_, n) => rowOf({ thing: idOf(n), collection: urlOf(idOf(n)) }));
  const rows = [...others, rowOf({ invalid_day: 5, created: 2 })];
  await publishQueue({
    results: new Map(rows.map((row) => [row.thing, { version: row.version, status: 'valid' }])),
    worker: { rows: async () => rows, report: async (row, state, pull, more) => said.push([row.thing, state, more]) },
    github: { openPulls: async () => new Map(), pullsOf: async () => [], file: async () => undefined, open: async () => 5 },
  });
  assert.deepEqual(said.at(-1), [FIXED, 'waiting', undefined]);
  // GitHub gives an error, or a folder lies in the place of the entry.
  for (const [breakIt, code] of [
    [(w) => { const { fetcher } = w.github; w.github.fetcher = (url, init) => (init.method === 'PUT' ? new Response('{}', { status: 500 }) : fetcher(url, init)); return () => { w.github.fetcher = fetcher; }; }, 1],
    [(w) => { entry(w).set(fileOf(FIXED), FOLDER); return () => entry(w).clear(); }, 0],
  ]) {
    const w = world(t);
    w.good(FIXED);
    await w.register(FIXED);
    await dayWith(w, 'invalid');
    assert.equal(failedDay(w), today());
    const mend = breakIt(w);
    w.later(DAY);
    assert.equal(await w.run(), code);
    assert.deepEqual([w.state(FIXED), failedDay(w)], ['waiting', 0]);
    mend();
    assert.equal(await dayWith(w, 'invalid'), 'waiting', 'this is a first one again');
  }
});

test('a failed check starts the silent days again', async (t) => {
  const w = world(t);
  await w.register(FIXED);
  w.db.exec(`UPDATE registration SET silent = ${SILENT_DAYS - 1}`);
  await dayWith(w, 'invalid');
  assert.equal(await dayWith(w, 'unreachable'), 'waiting');
  assert.deepEqual({ ...w.db.prepare('SELECT silent, invalid_day FROM registration').get() }, { silent: 1, invalid_day: today() - 1 });
});

test('a folder in the place of an entry makes only its own row wait, and the run is green', async (t) => {
  for (const state of ['waiting', 'review', 'refused', 'listed', 'outdated', 'replaced', 'removing']) {
    const w = world(t);
    for (const thing of [FIXED, idOf(2)]) { w.good(thing); await w.register(thing); }
    const own = !['waiting', 'review', 'refused'].includes(state);
    w.github.main.set(fileOf(FIXED), FOLDER);
    if (state === 'review') {
      w.github.branches.set(`intake/add-${FIXED}`, new Map(w.github.main));
      w.github.answer('POST', 'pulls', undefined, { base: 'main', head: `intake/add-${FIXED}`, title: 'x', body: 'x' });
      Object.assign(w.github.pulls[0], { state: 'closed', merged_at: '2026-12-25T00:00:00Z' });
    }
    w.db.prepare('UPDATE registration SET state = ?, pull = ?, listed_pull = ?, listed_collection = ? WHERE thing = ?')
      .run(state, state === 'review' ? 1 : null, own ? 77 : null, own ? urlOf(FIXED) : null, FIXED);
    const row = () => ({ ...w.db.prepare('SELECT * FROM registration WHERE thing = ?').get(FIXED) });
    const before = row();
    assert.equal(await w.run(), 0, state);
    assert.deepEqual([row(), w.state(idOf(2)), removals(w).length], [before, 'review', 0], state);
    // A refused row that has no pull request needs no look at main.
    if (state !== 'refused') assert.ok(w.log.includes(`the entry of ${FIXED} on main is a folder or empty. It has a form this job does not read, so its row waits`), state);
  }
});

// Everything the hostile job can hand over, against one row in each state.
test('nothing the job of the check hands over decides a removal, a state or a contact', async (t) => {
  const states = ['waiting', 'review', 'listed', 'outdated', 'replaced', 'refused', 'removing'];
  const make = async () => {
    const w = world(t);
    for (const [n, state] of states.entries()) {
      const thing = idOf(n + 1);
      await w.register(thing);
      const own = !['waiting', 'review', 'refused'].includes(state);
      const address = urlOf(thing);
      // The entry of the removal and the one of the replaced row have another address, so neither may be touched.
      if (own) w.github.main.set(fileOf(thing), entryText({ collection: ['removing', 'replaced'].includes(state) ? address.replace('store.example', 'new.example') : address }));
      if (state === 'review') w.github.answer('POST', 'git/refs', undefined, { ref: `refs/heads/intake/add-${thing}`, sha: 'main-sha' });
      if (state === 'review') w.github.answer('POST', 'pulls', undefined, { base: 'main', head: `intake/add-${thing}`, title: 'x', body: 'x' });
      w.db.prepare('UPDATE registration SET state = ?, pull = ?, listed_pull = ?, listed_collection = ? WHERE thing = ?').run(state, state === 'review' ? 1 : null, own ? 77 : null, own ? address : null, thing);
      if (['refused', 'removing'].includes(state)) w.db.prepare('UPDATE registration SET contact = NULL WHERE thing = ?').run(thing);
    }
    w.checkout();
    return w;
  };
  const seen = (w) => Object.fromEntries(w.db.prepare('SELECT thing, state, contact FROM registration ORDER BY thing').all().map((row) => [row.thing, [row.state, row.contact]]));
  // What an honest run without any result does.
  const honest = await make();
  assert.equal(await honest.end(), 0);
  const wanted = seen(honest);
  assert.deepEqual(Object.values(wanted).map(([state]) => state), ['waiting', 'review', 'listed', 'outdated', 'replaced', 'refused', 'replaced']);
  const words = ['valid', 'invalid', 'unreachable', 'removed', 'replaced', 'listed'];
  const lie = (w, status, more = {}) => ({ results: w.db.prepare('SELECT thing, version FROM registration').all().map((row) => ({ ...row, status, ...more })) });
  const files = [
    ...words.map((status) => (w) => JSON.stringify(lie(w, status))),
    (w) => JSON.stringify({ ...lie(w, 'valid', { state: 'removing', pull: 1, collection: 'https://evil.example/collection.json', contact: null, listed_collection: urlOf(FIXED) }), entries: [{ thing: idOf(7), file: 'x', entry: 'x' }] }),
    () => '', () => 'x', () => 'null', () => '[]', () => '{}', () => '{"results":null}', () => '{"results":[null]}', () => '{"results":[{"__proto__":null}]}', (w) => `${JSON.stringify(lie(w, 'valid'))}${' '.repeat(2 ** 20)}`,
  ];
  for (const file of files) {
    const w = await make();
    const text = file(w);
    writeFileSync(w.result, text);
    // A file with another name is not read at all.
    writeFileSync(join(w.folder, 'entries.json'), JSON.stringify({ entries: [{ thing: idOf(7), entry: null }] }));
    assert.equal(await w.end(), 0, text.slice(0, 80));
    const { [idOf(1)]: waiting, ...others } = seen(w);
    const { [idOf(1)]: before, ...rest } = wanted;
    assert.deepEqual(others, rest, text.slice(0, 80));
    assert.equal(removals(w).length, 0);
    assert.ok(!w.log.some((line) => line.includes('changed meanwhile')), 'the job does not even try a report the Worker refuses');
    assert.equal(w.github.branches.get('main').size, 4);
    // The waiting row can go to review. One failed check refuses nothing.
    assert.deepEqual(waiting, { valid: ['review', EMAIL] }[JSON.parse(/^\{.*\}$/s.test(text) ? text : '{}').results?.[0]?.status] ?? before, text.slice(0, 80));
  }
  // A folder and a link in the place of the file.
  for (const put of [(at) => mkdirSync(at), (at) => symlinkSync('/dev/zero', at)]) {
    const w = await make();
    put(w.result);
    assert.equal(await w.end(), 0);
    assert.deepEqual(seen(w), wanted);
  }
});

test('a broken result stops new Things only, a removal goes on', async (t) => {
  for (const text of ['', 'x', '{"results":[null]}', '{"results":[{"thing":"../x"}]}']) {
    const w = await listed(t);
    await w.run();
    await w.own('DELETE', FIXED);
    w.good(idOf(2));
    await w.register(idOf(2));
    writeFileSync(w.result, text);
    assert.equal(await w.end(), 0);
    assert.deepEqual([removals(w).length, w.state(idOf(2))], [1, 'waiting']);
    // A broken queue stops the check of this run and nothing else.
    writeFileSync(w.queue, text);
    await w.check();
    assert.deepEqual(JSON.parse(readFileSync(w.result, 'utf8')), { results: [] });
  }
});

test('a store that is silent is refused on day 14, with one and with two runs a day', async (t) => {
  for (const runs of [1, 2]) {
    const w = world(t);
    await w.register(FIXED);
    let last;
    for (let day = 1; day <= 20 && w.state(FIXED) === 'waiting'; day += 1) {
      for (let n = 0; n < runs; n += 1) await w.run();
      last = day;
      w.later(DAY);
    }
    assert.deepEqual([w.state(FIXED), last], ['refused', SILENT_DAYS], `${runs} runs a day`);
  }
});

test('each question and each report to the Worker is sent again once after a 401, and only then', async () => {
  const [row] = [{ thing: FIXED, version: 'v' }];
  for (const what of ['rows', 'report']) {
    const ask = async (statuses) => {
      let calls = 0;
      const fetcher = async () => { calls += 1; return Response.json({ registrations: [], applied: true }, { status: statuses[calls - 1] }); };
      const worker = workerClient({ url: 'https://intake.example', oidc: async () => 'x', fetcher, waitMs: 0 });
      return [await (what === 'rows' ? worker.rows() : worker.report(row, 'listed', 1)).then(() => 'ok', (e) => e.message), calls];
    };
    assert.deepEqual(await ask([401, 200]), ['ok', 2]);
    assert.deepEqual(await ask([401, 401, 200]), ['the intake Worker answered HTTP 401', 2]);
    assert.deepEqual(await ask([503, 200]), ['the intake Worker answered HTTP 503', 1]);
  }
  // The waits of one run have a limit, so the job ends in its time.
  let calls = 0;
  const worker = workerClient({ url: 'https://intake.example', oidc: async () => 'x', fetcher: async () => { calls += 1; return new Response('no', { status: 401 }); }, waitMs: 0 });
  for (let n = 0; n < 20; n += 1) await assert.rejects(worker.report(row, 'listed', 1), /401/);
  assert.equal(calls, 25);
});

test('an entry of a guest never belongs to a row of the intake, and its pull request stays', async (t) => {
  const OTHER_ID = idOf(2);
  const w = world(t);
  w.good(FIXED);
  await w.register(FIXED);
  await w.run();
  w.github.merge(1);
  await w.run();
  assert.equal(w.state(FIXED), 'listed');
  // The same address, but the entry of a guest now stands on main. The receipt removes only what it listed.
  const entry = `collection: "${urlOf(FIXED)}"\nguest: true\n`;
  w.github.branches.get('main').set(fileOf(FIXED), entry);
  await w.run();
  assert.equal(w.state(FIXED), 'replaced');
  await w.own('DELETE', FIXED);
  await w.run();
  assert.deepEqual([w.state(FIXED), w.github.open().length, w.github.branches.get('main').get(fileOf(FIXED))], ['replaced', 0, entry]);
  // The daily job closes a left over pull request of its own only.
  w.github.branches.set(`guest/add-${OTHER_ID}`, new Map([[fileOf(OTHER_ID), entry]]));
  const pull = { ...w.github.pulls[0], number: 2, state: 'open', merged_at: null, title: `Add Thing ${OTHER_ID}`, head: { ...w.github.pulls[0].head, ref: `guest/add-${OTHER_ID}` } };
  w.github.pulls.push(pull);
  await w.run();
  assert.equal(pull.state, 'open');
  assert.ok(w.github.branches.has(`guest/add-${OTHER_ID}`));
});
