// The intake jobs of daily.yml against the real Worker code, a stand in for the GitHub API and the examples of
// stac-opensensor. No network.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { inspect } from 'node:util';
import YAML from 'yaml';
import { CONSENT } from '../intake/src/check.ts';
import { handle } from '../intake/src/index.ts';
import { HOST, PASS, jwk, setup, sign } from '../intake/test/support.ts';
import { main } from '../scripts/intake.mjs';
import { parseEntry } from '../scripts/lib/entry.mjs';
import { MAX_PULLS, entryIsOf, readResults, workerClient } from '../scripts/lib/intake.mjs';
import { checkQueue, entryText } from '../scripts/lib/intake-check.mjs';
import { ROOT, loadSpec } from '../scripts/lib/spec.mjs';

const FIXED = '3f2b9c1e-6a7d-4e58-9b1c-2d4f6a8e0c13';
const REPOSITORY = 'walkthru-earth/opensensor-registry';
const EMAIL = 'person.canary@example.org';
const GH_TOKEN = 'installation-token-canary';
const REQUEST_TOKEN = 'request-token-canary';
const RECEIPT = `osr_${'receipt_canary'.padEnd(43, 'A')}`;
const spec = await loadSpec();
const example = readFileSync(join(spec.folder, 'examples', `thing=${FIXED}`, 'collection.json'), 'utf8');
const idOf = (n) => `${String(n).padStart(8, '0')}-6a7d-4e58-9b1c-2d4f6a8e0c13`;
const urlOf = (thing) => `https://store.example/net/thing=${thing}/collection.json`;
const fileOf = (thing) => `things/${thing}.yaml`;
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

// One world with the Worker, GitHub, the token issuer and a store. stores maps a Thing to its document or a Response.
const world = (t) => {
  const { db, env } = setup();
  const github = fakeGitHub();
  const stores = {};
  const log = [];
  for (const name of ['log', 'info', 'warn', 'error']) t.mock.method(console, name, (...a) => { log.push(a.map((x) => (typeof x === 'string' ? x : inspect(x))).join(' ')); });
  const w = { db, env, github, stores, log, during: undefined };
  const inside = async (url) => Response.json(String(url).includes('siteverify') ? PASS : { keys: [jwk] });
  w.fetcher = async (url, init) => {
    const { host, searchParams } = new URL(url);
    if (host === 'api.github.test') {
      const response = await github.fetcher(url, init);
      if (init.method === 'POST' && url.endsWith('/pulls')) await w.during?.();
      return response;
    }
    if (host === 'token.test') {
      assert.equal(init.headers.authorization, `Bearer ${REQUEST_TOKEN}`);
      return Response.json({ value: await sign(Math.floor(Date.now() / 1000), { aud: searchParams.get('audience') }) });
    }
    if (host === HOST) return w.reportsFail && init.method === 'POST' ? new Response('no', { status: 503 }) : handle(new Request(url, init), env, inside);
    const doc = stores[/thing=([0-9a-f-]+)/.exec(url)[1]];
    return doc === undefined ? new Response('no', { status: 503 }) : new Response(typeof doc === 'string' ? doc : JSON.stringify(doc));
  };
  // What a person sends comes after each pull request until now. The test is faster than one second.
  const past = () => { for (const p of github.pulls) p.created_at = '2026-01-01T00:00:00Z'; };
  w.register = async (thing, extra = {}) => {
    past();
    const body = { thing, collection: urlOf(thing), contact: EMAIL, consent: CONSENT, receipt: RECEIPT, token: 'x', ...extra };
    const response = await handle(new Request(`https://${HOST}/v1/registrations`, { method: 'POST', headers: { origin: `https://${HOST}` }, body: JSON.stringify(body) }), env, inside);
    return response.status;
  };
  w.good = (thing) => { stores[thing] = example.replaceAll(FIXED, thing); };
  w.own = async (method, thing) => {
    if (method === 'DELETE') past();
    return (await handle(new Request(`https://${HOST}/v1/registrations/${thing}`, { method, headers: { authorization: `Bearer ${RECEIPT}` } }), env, inside)).json();
  };
  w.folder = mkdtempSync(join(scratch, 'run-'));
  w.queue = join(w.folder, 'queue.json');
  w.result = join(w.folder, 'result.json');
  const variables = {
    INTAKE_URL: `https://${HOST}`, GH_TOKEN, GITHUB_API_URL: 'https://api.github.test', GITHUB_REPOSITORY: REPOSITORY,
    ACTIONS_ID_TOKEN_REQUEST_URL: 'https://token.test/?v=1', ACTIONS_ID_TOKEN_REQUEST_TOKEN: REQUEST_TOKEN,
  };
  const outside = { fetcher: w.fetcher, options: { fetcher: w.fetcher, waitMs: 0 } };
  w.read = () => main(['read', w.queue], { ...variables, GH_TOKEN: undefined }, outside);
  // The job of the check has no variable at all, and may only ask the stores.
  w.check = () => main(['check', w.queue, w.result], {}, { fetcher: async () => assert.fail('the check signs in nowhere'), options: outside.options });
  w.end = () => main(['publish', w.result], variables, outside);
  w.run = async () => { await w.read(); await w.check(); return w.end(); };
  w.age = (thing, seconds) => db.prepare('UPDATE registration SET changed = changed - ? WHERE thing = ?').run(seconds, thing);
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
  assert.ok(sent.includes('note-canary') && plan.includes('note-canary'), 'the notes are public and are in the file');
  for (const canary of [EMAIL, RECEIPT, GH_TOKEN, REQUEST_TOKEN]) assert.ok(!`${plan}${sent}${w.log.join('\n')}`.includes(canary), canary);
  const shown = JSON.stringify([w.log, w.github.pulls, w.github.calls.map(({ path, body }) => [path, body?.message])]);
  for (const canary of ['note-canary', 'title-canary', 'store.example']) assert.ok(!shown.includes(canary), canary);
});

test('a Thing that fails the check is refused, and one whose store is silent waits', async (t) => {
  const w = world(t);
  await w.register(idOf(1));
  w.stores[idOf(1)] = example;
  await w.register(idOf(2));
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
    w.age(idOf(n), n * 1000);
  }
  w.github.main.set(fileOf(idOf(1)), entryText({ collection: urlOf(idOf(1)) }));
  w.db.prepare("UPDATE registration SET state = 'removing', contact = NULL WHERE thing = ?").run(idOf(1));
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

test('an entry with a public contact is never removed by the job, and its row goes', async (t) => {
  const w = world(t);
  await w.register(FIXED);
  w.github.main.set(fileOf(FIXED), `collection: ${urlOf(FIXED)}\ncontact: octocat\n`);
  for (const state of ['removing', 'listed']) {
    w.db.prepare('UPDATE registration SET state = ?').run(state);
    await w.run();
    assert.deepEqual([w.state(FIXED), w.github.pulls.length, w.github.main.size], [undefined, 0, 1]);
    await w.register(FIXED);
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
  assert.equal(w.github.open().length, 0);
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
});

test('text of a row cannot add a key to the entry', () => {
  for (const text of ['x\ncontact: evil', '"\ncontact: evil', '!!js/function x', '&a b', '- a', '{a: b}', '# x', '\u0085contact: evil', 'yes', '1e3', '']) {
    const entry = YAML.parse(entryText({ collection: text || 'x', notes: text }));
    assert.deepEqual(entry, { collection: text || 'x', contact_private: true, ...(text ? { notes: text } : {}) });
    // The publish job reads the file without the library, and must agree with it or refuse it.
    if (!text.includes('\n')) assert.ok(entryIsOf(entryText({ collection: text || 'x', notes: text }), { collection: text || 'x', notes: text }), text);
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
  const row = { collection: urlOf(FIXED), notes: 'On the roof' };
  const good = entryText(row);
  assert.ok(entryIsOf(good, row));
  for (const text of [`${good}contact: "octocat"\n`, `x: 1\n${good}`, good.replace('roof', 'wall'), good.replace('store.example', 'evil.example'), good.replace(/notes.*\n/, ''), good.replace('true', 'false'), good.slice(0, -1), '']) assert.ok(!entryIsOf(text, row), text);
  assert.ok(!entryIsOf(good, { ...row, notes: null }));
  const one = { thing: FIXED, version: 'v', status: 'valid', text: good };
  assert.equal(readResults({ results: [one] }).size, 1);
  for (const results of [undefined, {}, [null], [one, one], [{ ...one, thing: '../x' }], [{ ...one, status: 'listed' }], [{ ...one, version: 1 }], [{ ...one, text: null }]]) assert.throws(() => readResults({ results }));

  const w = world(t);
  w.good(FIXED);
  await w.register(FIXED);
  await w.read();
  await w.check();
  const { results } = JSON.parse(readFileSync(w.result, 'utf8'));
  // Another text, a Thing nobody sent and an old version open nothing.
  writeFileSync(w.result, JSON.stringify({ results: [{ ...results[0], text: results[0].text.replace('store', 'evil') }, { ...results[0], thing: idOf(9) }] }));
  assert.equal(await w.end(), 1);
  writeFileSync(w.result, JSON.stringify({ results: [{ ...results[0], version: 'old' }] }));
  assert.equal(await w.end(), 0);
  assert.deepEqual([w.github.pulls.length, w.state(FIXED)], [0, 'waiting']);
  await assert.rejects(checkQueue({ queue: [{ thing: '../x' }] }), /wrong id/);
});

test('only waiting rows are handed over, and only their public values', async (t) => {
  const w = world(t);
  for (const n of [1, 2]) await w.register(idOf(n), { notes: 'On the roof' });
  w.db.prepare("UPDATE registration SET state = 'listed' WHERE thing = ?").run(idOf(1));
  await w.read();
  const [row, ...others] = JSON.parse(readFileSync(w.queue, 'utf8'));
  assert.deepEqual([row.thing, Object.keys(row), others], [idOf(2), ['thing', 'version', 'collection', 'notes'], []]);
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
  const { text } = JSON.parse(readFileSync(w.result, 'utf8')).results[0];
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
  w.db.prepare("UPDATE registration SET state = 'removing', contact = NULL WHERE thing = ?").run(idOf(1));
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

test('a pull request left open is closed when the Thing no longer passes', async (t) => {
  const w = world(t);
  w.good(FIXED);
  await w.register(FIXED);
  w.reportsFail = true;
  await w.run();
  w.reportsFail = false;
  w.stores[FIXED] = { type: 'Collection' };
  await w.run();
  assert.deepEqual([w.state(FIXED), w.github.open().length], ['refused', 0]);
});

test('the check Entries lets the bot add and remove, and nobody else', async (t) => {
  const w = world(t);
  await w.register(FIXED);
  await w.read();
  await w.check();
  const file = JSON.parse(readFileSync(w.result, 'utf8')).results[0].text;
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
  cpSync(join(ROOT, 'spec.json'), join(at, 'spec.json'));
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
  for (const name of all) {
    const { steps, needs = [], permissions, environment } = jobs[name];
    // No expression inside a shell line, and the token of GitHub only in the last step.
    for (const step of steps) assert.ok(!step.run?.includes('${{'));
    if (name !== 'intake-read') assert.ok([needs].flat().includes('intake-read'), 'it is skipped after a push too');
    if (name === 'intake-check') {
      assert.deepEqual([permissions, environment, JSON.stringify(jobs[name]).includes('GH_TOKEN')], [{ contents: 'read' }, undefined, false]);
      continue;
    }
    assert.deepEqual([environment, permissions['id-token']], ['intake', 'write']);
    assert.doesNotMatch(JSON.stringify(steps), /npm |intake\.mjs check/);
  }
  assert.deepEqual(jobs['intake-publish'].permissions, { contents: 'read', 'id-token': 'write' });
  // The key of the App, if there is one, is an input of one step and stands nowhere else in the repository workflows.
  const app = jobs['intake-publish'].steps.at(-2);
  assert.match(app.uses, /^actions\/create-github-app-token@[0-9a-f]{40}$/);
  assert.equal(app.with['private-key'], '${{ secrets.INTAKE_APP_PRIVATE_KEY }}');
  const workflows = ['daily', 'test', 'validate'].map((name) => readFileSync(new URL(`../.github/workflows/${name}.yml`, import.meta.url), 'utf8')).join('');
  assert.equal(workflows.split('secrets').length, 2);
  assert.deepEqual(jobs['intake-publish'].steps.filter((s) => s.env?.GH_TOKEN), [jobs['intake-publish'].steps.at(-1)]);
  assert.match(jobs['intake-publish'].if, /!cancelled\(\) && needs\.intake-read\.result == 'success'/);
});
