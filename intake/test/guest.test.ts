// The way for guests, docs/guest.md, with stand ins for Turnstile, GitHub and a store. No network, and the key is made here.
import assert from 'node:assert/strict';
import { createPublicKey, generateKeyPairSync, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { inspect } from 'node:util';
import { parseEntry } from '../../scripts/lib/entry.mjs';
import { formList, readLanguages } from '../../scripts/lib/languages.mjs';
import { pkcs8Of } from '../src/github.ts';
import { checkGuest, entryText, LEFT_OVER, MAX_OPEN } from '../src/guest.ts';
import { handle, type Env } from '../src/index.ts';
import * as rules from '../src/rules.ts';
import { isPublic } from '../src/store.ts';
import { openPage, settle } from './page.ts';
import { HOST, setup } from './support.ts';

const NOW = 1_800_000_000;
const THING = '3f2b9c1e-6a7d-4e58-9b1c-2d4f6a8e0c13';
const OTHER = '4f2b9c1e-6a7d-4e58-9b1c-2d4f6a8e0c13';
const REPOSITORY = 'o/r';
const addressOf = (thing: string) => `https://data.example.org/net/thing=${thing}/collection.json`;
const good = { thing: THING, collection: addressOf(THING), token: 'visitor-token-canary' };
const PERSON = { success: true, hostname: HOST, action: 'guest' };
const STORE_TEXT = 'text-of-the-store-canary';
const DOCUMENT = { type: 'Collection', stac_version: '1.1.0', id: THING, title: STORE_TEXT };
const TOKEN = 'installation-token-canary';
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const PKCS1 = privateKey.export({ type: 'pkcs1', format: 'pem' }) as string;
const PKCS8 = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const file = (thing: string) => `things/${thing}.yaml`;
const branch = (thing: string) => `guest/add-${thing}`;

// The calls of the GitHub API that the Worker makes, on real commits, trees and branches. Any other call fails the test.
const fakeGitHub = () => {
  const [commits, trees, branches] = [new Map<string, any>(), new Map<string, any>(), new Map<string, string>()];
  const pulls: any[] = [];
  const calls: { method: string; path: string; body: any }[] = [];
  // Runs before the answer to a call, as another request could.
  const hook: { before?: (method: string, path: string) => Response | void } = {};
  const clock = { now: NOW };
  let count = 0;
  const sha = () => { count += 1; return String(count).padStart(40, '0'); };
  const commit = (files: Record<string, string>, parents: string[] = [], made = NOW) => {
    const [tree, id] = [sha(), sha()];
    trees.set(tree, files);
    commits.set(id, { sha: id, tree: { sha: tree }, parents, message: '', committer: { date: new Date(made * 1000).toISOString() } });
    return id;
  };
  branches.set('main', commit({ 'README.md': 'x', [file(OTHER)]: 'x' }));
  const filesOf = (ref: string) => trees.get(commits.get(branches.get(ref) ?? ref).tree.sha);
  const json = (status: number, body: unknown = { message: STORE_TEXT }) => Response.json(body, { status });
  const open = (name: string, id = 42) => { const pull = { number: pulls.length + 1, state: 'open', head: { ref: name, sha: branches.get(name) ?? sha(), repo: { id } } }; pulls.push(pull); return pull; };
  const isJwt = (bearer: string) => {
    const [head, claims, signature] = bearer.split('.');
    const { iss, iat, exp } = JSON.parse(Buffer.from(claims, 'base64url').toString());
    assert.deepEqual([JSON.parse(Buffer.from(head, 'base64url').toString()), iss, iat], [{ alg: 'RS256', typ: 'JWT' }, 'Iv-client', clock.now - 60]);
    assert.ok(exp > clock.now && exp <= clock.now + 600);
    return verify('RSA-SHA256', Buffer.from(`${head}.${claims}`), createPublicKey(publicKey.export({ type: 'spki', format: 'pem' })), Buffer.from(signature, 'base64url'));
  };
  const answer = async (url: URL, init: any) => {
    const { method } = init;
    const body = init.body && JSON.parse(init.body);
    const path = url.pathname.slice(1);
    calls.push({ method, path, body });
    assert.equal(init.redirect, 'manual');
    assert.equal(init.headers['x-github-api-version'], '2026-03-10');
    assert.ok(init.headers['user-agent']);
    const bearer = init.headers.authorization.replace('Bearer ', '');
    const early = hook.before?.(method, path);
    if (early) return early;
    if (path === `repos/${REPOSITORY}/installation`) return isJwt(bearer) ? json(200, { id: 7 }) : json(401);
    if (path === 'app/installations/7/access_tokens') {
      assert.deepEqual([method, body], ['POST', { repository_ids: [42], permissions: { contents: 'write', pull_requests: 'write' } }]);
      return isJwt(bearer) ? json(201, { token: TOKEN }) : json(401);
    }
    assert.equal(bearer, TOKEN);
    const at = path.replace(`repos/${REPOSITORY}/`, '');
    if (method === 'GET') {
      if (at.startsWith('git/ref/heads/')) { const id = branches.get(at.slice(14)); return id ? json(200, { object: { sha: id } }) : json(404); }
      if (at.startsWith('git/commits/')) return json(200, commits.get(at.slice(12)));
      if (at.startsWith('contents/')) {
        const text = filesOf(url.searchParams.get('ref')!)[at.slice(9)];
        // GitHub breaks the text into lines.
        return text === undefined ? json(404) : json(200, { content: Buffer.from(text).toString('base64').replace(/.{60}/g, '$&\n') });
      }
      assert.equal(at, 'pulls');
      const page = Number(url.searchParams.get('page'));
      return json(200, pulls.filter((p) => p.state === 'open').slice((page - 1) * 100, page * 100));
    }
    if (method === 'POST' && at === 'git/trees') {
      const id = sha();
      assert.ok(trees.has(body.base_tree));
      trees.set(id, { ...trees.get(body.base_tree), ...Object.fromEntries(body.tree.map((t: any) => [t.path, t.content])) });
      return json(201, { sha: id });
    }
    if (method === 'POST' && at === 'git/commits') {
      const id = sha();
      commits.set(id, { sha: id, tree: { sha: body.tree }, parents: body.parents, message: body.message, committer: { date: new Date(clock.now * 1000).toISOString() } });
      return json(201, { sha: id });
    }
    if (method === 'POST' && at === 'git/refs') {
      const name = body.ref.replace('refs/heads/', '');
      if (branches.has(name)) return json(422);
      branches.set(name, body.sha);
      return json(201, {});
    }
    if (method === 'PATCH' && at.startsWith('git/refs/heads/')) {
      branches.set(at.slice(15), body.sha);
      return json(200, {});
    }
    if (method === 'POST' && at === 'pulls') {
      if (body.base !== 'main' || !branches.has(body.head) || pulls.some((p) => p.state === 'open' && p.head.ref === body.head && p.head.repo?.id === 42)) return json(422);
      return json(201, Object.assign(open(body.head), { title: body.title, body: body.body }));
    }
    return assert.fail(`${method} ${path} is no call the Worker may make`);
  };
  return { clock, branches, commits, pulls, calls, hook, commit, open, filesOf, answer, writes: () => calls.filter(({ method, path }) => method !== 'GET' && !path.includes('access_tokens')) };
};

const world = (t: any, { person = PERSON as any, store = () => Response.json(DOCUMENT) }: { person?: any; store?: (url: string, init: any) => any } = {}) => {
  const { env, asked, limit } = setup();
  Object.assign(env, { REPOSITORY, GUEST_APP_CLIENT_ID: 'Iv-client', GUEST_APP_PRIVATE_KEY: PKCS1 });
  const github = fakeGitHub();
  const visited: string[] = [];
  const asks: any[] = [];
  const log: string[] = [];
  for (const name of ['log', 'info', 'warn', 'error'] as const) t.mock.method(console, name, (...a: any[]) => { log.push(inspect(a)); });
  const fetcher = (async (url: any, init: any) => {
    const to = new URL(String(url));
    if (to.host === 'api.github.com') return github.answer(to, init);
    if (to.host === 'challenges.cloudflare.com') { asks.push(JSON.parse(init.body)); return Response.json(person); }
    visited.push(to.href);
    assert.deepEqual([init.redirect, init.headers.authorization, init.method, init.body], ['manual', undefined, undefined, undefined]);
    return store(to.href, init);
  }) as typeof fetch;
  const send = async (body: any = good, { origin = `https://${HOST}`, method = 'POST', now = NOW, from = fetcher } = {} as any) => {
    github.clock.now = now;
    const response = await handle(new Request(`https://${HOST}/v1/guest`, {
      method, headers: { origin, 'cf-connecting-ip': '192.0.2.1' }, ...(method === 'POST' ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
    }), env, from, now);
    return [response.status, await response.json()] as [number, any];
  };
  return { env: env as Env, asked, limit, github, visited, asks, log, send, fetcher };
};
const urlOf = (number: number) => `https://github.com/${REPOSITORY}/pull/${number}`;

test('a guest gets one pull request with one new file, and its texts hold only the UUID', async (t) => {
  const w = world(t);
  const notes = 'On the roof, "quoted": yes # not a comment @someone';
  assert.deepEqual(await w.send({ ...good, notes }), [201, { pull_url: urlOf(1) }]);
  const [pull] = w.github.pulls;
  const commit = w.github.commits.get(w.github.branches.get(branch(THING))!);
  const { [file(THING)]: entry, ...rest } = w.github.filesOf(branch(THING));
  assert.deepEqual(rest, w.github.filesOf('main'));
  assert.deepEqual(parseEntry(entry), { entry: { collection: good.collection, guest: true, notes }, errors: [] });
  assert.deepEqual([commit.parents, commit.message, pull.title, pull.head.ref], [[w.github.branches.get('main')], `Add Thing ${THING}`, `Add Thing ${THING}`, branch(THING)]);
  // The same texts for each guest, but for the UUID.
  for (const text of [pull.title, pull.body, commit.message]) assert.doesNotMatch(text, /example\.org|roof|someone/);
  assert.equal(pull.body.split(THING).length, 2);
  assert.deepEqual(w.visited, [good.collection]);
  // No database, and Turnstile gets only its own two values.
  assert.deepEqual([w.asked.length, w.asks, w.limit.keys], [0, [{ secret: w.env.TURNSTILE_SECRET, response: good.token }], ['192.0.2.1']]);
});

test('both forms of a key sign in, and another text does not', async (t) => {
  assert.deepEqual(Buffer.from(pkcs8Of(PKCS1)), Buffer.from(pkcs8Of(PKCS8)));
  assert.deepEqual(Buffer.from(pkcs8Of(PKCS1)), privateKey.export({ type: 'pkcs8', format: 'der' }));
  // Other sizes have other lengths in the head.
  for (const modulusLength of [1024, 4096]) {
    const key = generateKeyPairSync('rsa', { modulusLength }).privateKey;
    assert.deepEqual(Buffer.from(pkcs8Of(key.export({ type: 'pkcs1', format: 'pem' }) as string)), key.export({ type: 'pkcs8', format: 'der' }));
  }
  for (const key of [PKCS8, PKCS1.replaceAll('\n', '\r\n'), `\n${PKCS1.trim()}`]) {
    const w = world(t);
    w.env.GUEST_APP_PRIVATE_KEY = key;
    assert.equal((await w.send())[0], 201);
  }
  for (const key of ['x', PKCS1.replace('BEGIN RSA', 'BEGIN'), PKCS1.slice(0, 200), PKCS1.replace(/MII/, 'AAA')]) {
    const w = world(t);
    w.env.GUEST_APP_PRIVATE_KEY = key;
    assert.deepEqual([await w.send(), w.github.calls.length], [[502, { error: 'github' }], 0]);
  }
});

test('without one of the settings the answer is 503 and nothing else is asked, and the old way still works', async (t) => {
  for (const name of ['REPOSITORY', 'REPOSITORY_ID', 'GUEST_APP_CLIENT_ID', 'GUEST_APP_PRIVATE_KEY'] as const) {
    for (const value of [undefined, '']) {
      const w = world(t);
      (w.env as any)[name] = value;
      assert.deepEqual([await w.send(), w.asks.length, w.github.calls.length, w.visited.length], [[503, { error: 'closed' }], 0, 0, 0]);
      const old = await handle(new Request(`https://${HOST}/v1/registrations/${THING}`), w.env, w.fetcher, NOW);
      assert.equal(old.status, 404);
    }
  }
});

test('the limit, the origin, the shape and Turnstile come before GitHub and the store, in that order', async (t) => {
  const w = world(t);
  const silent = () => assert.deepEqual([w.asks.length, w.github.calls.length, w.visited.length], [0, 0, 0]);
  w.limit.success = false;
  assert.deepEqual(await w.send(good, { origin: 'https://evil.example' }), [429, { error: 'slow' }]);
  w.limit.success = true;
  for (const origin of ['https://evil.example', 'null', '', `http://${HOST}`]) assert.deepEqual(await w.send('{', { origin }), [403, { error: 'origin' }]);
  assert.deepEqual(await w.send('{'), [400, { error: 'input', fields: ['body'] }]);
  assert.deepEqual(await w.send(`${JSON.stringify(good)}${' '.repeat(9000)}`), [400, { error: 'input', fields: ['body'] }]);
  for (const method of ['GET', 'DELETE', 'PUT']) assert.equal((await w.send(good, { method }))[0], 404);
  silent();
  // A token of the old form does not count here, and one of this page not there.
  for (const person of [{ success: false }, { ...PERSON, success: 'true' }, { ...PERSON, hostname: 'evil.example' }, { ...PERSON, action: 'register' }, {}]) {
    const v = world(t, { person });
    assert.deepEqual([await v.send(), v.github.calls.length, v.visited.length], [[403, { error: 'challenge' }], 0, 0]);
  }
});

for (const [what, change, field] of [
  ['a thing that is a path', { thing: '../../.github/workflows/x', collection: 'https://a.example.org/thing=../../.github/workflows/x/collection.json' }, 'thing'],
  ['an http address', { collection: good.collection.replace('https', 'http') }, 'collection'],
  ['a signed address', { collection: `${good.collection}?X-Amz-Signature=1` }, 'collection'],
  ['an address with a user', { collection: good.collection.replace('data.', 'a:b@data.') }, 'collection'],
  ['the address of another Thing', { collection: addressOf(OTHER) }, 'collection'],
  ['an address with a line break', { collection: good.collection.replace('/net', '/net\nguest: no') }, 'collection'],
  ['an address that turns its direction', { collection: good.collection.replace('/net', '/\u202enet') }, 'collection'],
  ['a long address', { collection: good.collection.replace('net', 'x'.repeat(950)) }, 'collection'],
  ['an IPv4 address', { collection: good.collection.replace('data.example.org', '127.0.0.1') }, 'collection'],
  ['an IPv4 address as a number', { collection: good.collection.replace('data.example.org', '2130706433') }, 'collection'],
  ['a name without a dot', { collection: good.collection.replace('data.example.org', 'localhost') }, 'collection'],
  ['a name of a home network', { collection: good.collection.replace('data.example.org', 'nas.local') }, 'collection'],
  ['an entry of too many bytes', { collection: good.collection.replace('net', '\u{1f6f0}'.repeat(900)), notes: '\u{1f6f0}'.repeat(200) }, 'collection'],
  ['an email in the notes', { notes: 'write a@example.org' }, 'notes'],
  ['long notes', { notes: 'x'.repeat(281) }, 'notes'],
  ['a hidden character in the notes', { notes: 'a\u202eb' }, 'notes'],
  ['another line character in the notes', { notes: 'a\u2028b' }, 'notes'],
  ['notes that are an object', { notes: { toString: 'x' } }, 'notes'],
  ['no token', { token: '' }, 'token'],
  ['a long token', { token: 'x'.repeat(2049) }, 'token'],
  ['a contact', { contact: 'a@example.org' }, 'body'],
  ['a key of every object', { constructor: 1 }, 'body'],
] as [string, any, string][]) {
  test(`a guest cannot send ${what}, and the answer names the field only`, () => assert.deepEqual(checkGuest({ ...good, ...change }), { ok: false, fields: [field] }));
}

test('the rules are those of the entry schema', () => {
  const { properties } = JSON.parse(read('../../schema/entry.schema.json'));
  assert.equal(rules.COLLECTION.source, new RegExp(properties.collection.pattern).source);
  assert.equal(rules.EMAIL_IN_NOTES.source, properties.notes.not.pattern);
  assert.deepEqual([rules.PUBLIC_LIMITS.collection, rules.PUBLIC_LIMITS.notes], [properties.collection.maxLength, properties.notes.maxLength]);
  // The page says the same before a person sends.
  const script = read('../public/guest.js');
  for (const name of ['COLLECTION', 'EMAIL_IN_NOTES', 'UUID', 'HIDDEN'] as const) assert.ok(script.includes(`const ${name} = ${rules[name]};`), name);
});

test('no note can add a field or a line, and the check of the registry reads back what was sent', () => {
  for (const notes of ['', 'On the roof', 'x\ncontact: octocat', 'a\r\n\r\n  b\tc', '"', '\\', '\\n', '" # x', "'", '- a', '{a: b}', '&a *a !!js', '---', '# x', 'null', 'true', '2026-12-27', '\u{1f6f0} caf\u00e9 \u0633\u0637\u062d', ': ', '%YAML 1.2']) {
    const checked = checkGuest({ ...good, thing: ` ${THING.toUpperCase()} `, notes });
    assert.ok(checked.ok, notes);
    const text = entryText(checked.entry);
    const line = notes.trim().replace(/\s*[\r\n\t]+\s*/g, ' ');
    assert.deepEqual(parseEntry(text), { entry: { collection: good.collection, guest: true, ...(line ? { notes: line } : {}) }, errors: [] }, notes);
    assert.equal(text.split('\n').length, line ? 4 : 3);
  }
  assert.ok(checkGuest({ ...good, notes: null }).ok);
  assert.ok(checkGuest({ ...good, notes: '\u{1f6f0}'.repeat(280) }).ok, 'counted in characters, as the schema does');
});

test('a Thing on main, one with an open pull request and a full queue open nothing and read no store', async (t) => {
  const listed = world(t);
  assert.deepEqual(await listed.send({ ...good, thing: OTHER, collection: addressOf(OTHER) }), [409, { error: 'listed' }]);
  const pending = world(t);
  pending.github.open(branch(THING));
  assert.deepEqual(await pending.send(), [409, { error: 'pending', pull_url: urlOf(1) }]);
  // One of the old way counts too.
  const old = world(t);
  old.github.open(`intake/add-${THING}`);
  assert.deepEqual(await old.send(), [409, { error: 'pending', pull_url: urlOf(1) }]);
  const full = world(t);
  for (let i = 0; i < MAX_OPEN; i += 1) full.github.open(`${i % 2 ? 'intake' : 'guest'}/add-${i}`);
  assert.deepEqual(await full.send(), [503, { error: 'full' }]);
  // Too many pages to read count as full.
  const flood = world(t);
  for (let i = 0; i < 500; i += 1) flood.github.open(`x-${i}`, 43);
  assert.deepEqual(await flood.send(), [503, { error: 'full' }]);
  for (const w of [listed, pending, old, full, flood]) assert.deepEqual([w.visited.length, w.github.writes().length], [0, 0]);
});

test('a pull request of a fork or of a person takes no place, whatever its branch is called', async (t) => {
  const w = world(t);
  for (let i = 0; i < 150; i += 1) w.github.open(branch(THING), 43);
  w.github.open('fix-docs');
  Object.assign(w.github.open('gone').head, { repo: null });
  for (let i = 1; i < MAX_OPEN; i += 1) w.github.open(`guest/add-${i}`);
  assert.equal((await w.send())[0], 201);
});

const redirect = (location: string, status = 302) => new Response(null, { status, headers: { location } });
for (const [what, store, error] of [
  ['a store that says no', () => new Response(STORE_TEXT, { status: 404 }), 'store'],
  ['a store that fails', () => { throw new Error(STORE_TEXT); }, 'store'],
  ['a redirect to http', () => redirect('http://data.example.org/x'), 'store'],
  ['a redirect to a machine', () => redirect('https://169.254.169.254/latest'), 'store'],
  ['a redirect to IPv6', () => redirect('https://[::1]/'), 'store'],
  ['a redirect with a user', () => redirect('https://a:b@data.example.org/'), 'store'],
  ['a redirect to nowhere', () => new Response(null, { status: 302 }), 'store'],
  ['redirects without end', () => redirect('https://data.example.org/again'), 'store'],
  ['a document that is too large', () => new Response('x'.repeat(1024 * 1024 + 1)), 'store'],
  ['a page that is no JSON', () => new Response(`<html>${STORE_TEXT}`), 'collection'],
  ['null', () => new Response('null'), 'collection'],
  ['another Thing', () => Response.json({ ...DOCUMENT, id: OTHER }), 'collection'],
  ['another case of the id', () => Response.json({ ...DOCUMENT, id: THING.toUpperCase() }), 'collection'],
  ['a Catalog', () => Response.json({ ...DOCUMENT, type: 'Catalog' }), 'collection'],
  ['another version of STAC', () => Response.json({ ...DOCUMENT, stac_version: '1.0.0' }), 'collection'],
] as [string, () => Response, string][]) {
  test(`${what} opens nothing, and the answer has no text of it`, async (t) => {
    const w = world(t, { store });
    assert.deepEqual(await w.send(), [422, { error }]);
    assert.equal(w.github.writes().length, 0);
    assert.ok(w.visited.length <= 4);
    assert.ok(!w.log.join().includes(STORE_TEXT));
  });
}

test('a good redirect is followed, and a store without an end is stopped by size and by time', async (t) => {
  const moved = world(t, { store: (url) => (url.includes('/net/') ? redirect('https://cdn.example.org/c.json', 307) : Response.json(DOCUMENT)) });
  assert.equal((await moved.send())[0], 201);
  assert.deepEqual(moved.visited, [good.collection, 'https://cdn.example.org/c.json']);
  let sent = 0;
  let ended = false;
  const endless = new ReadableStream({ pull(c) { sent += 1; c.enqueue(new Uint8Array(65536)); }, cancel() { ended = true; } });
  const large = world(t, { store: () => new Response(endless) });
  assert.deepEqual(await large.send(), [422, { error: 'store' }]);
  assert.ok(ended && sent < 30, String(sent));
  // The time limit covers the whole read, with all redirects.
  const signals: AbortSignal[] = [];
  const limits: number[] = [];
  const real = AbortSignal.timeout;
  t.mock.method(AbortSignal, 'timeout', (ms: number) => { limits.push(ms); return real(ms); });
  const slow = world(t, { store: (url, { signal }) => { signals.push(signal); return url.includes('/net/') ? redirect('https://cdn.example.org/c.json') : Response.json(DOCUMENT); } });
  await slow.send();
  assert.equal(signals[0], signals[1]);
  assert.ok(limits.every((ms) => ms === 10_000));
});

test('only a public name on https is looked at', () => {
  for (const url of ['https://data.example.org/x', 'https://data.example.org:8443/x', 'https://DATA.example.org./x', 'https://a.xn--p1ai/']) assert.equal(isPublic(url), true, url);
  for (const url of ['http://a.example.org', 'ftp://a.example.org', 'https://a@b.example.org', 'https://127.1/', 'https://0x7f.0.0.1/', 'https://[::1]/', 'https://localhost/', 'https://localhost./', 'https://a.localhost/',
    'https://nas.local/', 'https://x.internal/', 'https://1.0.0.127.in-addr.arpa/', 'https://intranet/', '//a.example.org', 'x', '']) assert.equal(isPublic(url), false, url);
});

test('a request that stopped before its pull request is finished by the next one', async (t) => {
  const w = world(t);
  w.github.hook.before = (method, path) => (method === 'POST' && path.endsWith('/pulls') ? Response.json({}, { status: 500 }) : undefined);
  assert.deepEqual(await w.send(), [502, { error: 'github' }]);
  const first = w.github.branches.get(branch(THING));
  assert.ok(first);
  w.github.hook.before = undefined;
  // Other values must wait, since the first request could still run.
  assert.deepEqual(await w.send({ ...good, notes: 'Other' }), [409, { error: 'busy' }]);
  assert.deepEqual([w.github.branches.get(branch(THING)), w.github.pulls.length], [first, 0]);
  // The same values go on with the branch as it is.
  assert.deepEqual(await w.send({ ...good, notes: undefined }), [201, { pull_url: urlOf(1) }]);
  assert.equal(w.github.branches.get(branch(THING)), first);
});

test('a branch that is left over gets the new values on top of main, and no other branch moves', async (t) => {
  const w = world(t);
  const main = w.github.branches.get('main')!;
  w.github.branches.set(branch(THING), w.github.commit({ 'old.txt': 'x', [file(THING)]: 'x' }, [main], NOW - LEFT_OVER));
  w.github.branches.set(branch(OTHER), 'untouched');
  assert.equal((await w.send())[0], 201);
  const id = w.github.branches.get(branch(THING))!;
  assert.deepEqual([w.github.commits.get(id).parents, w.github.pulls[0].head.sha, w.github.filesOf(id)['old.txt']], [[main], id, undefined]);
  assert.deepEqual([w.github.branches.get('main'), w.github.branches.get(branch(OTHER))], [main, 'untouched']);
  // A branch with no entry in it, and one second younger, is not taken.
  const v = world(t);
  v.github.branches.set(branch(THING), v.github.commit({}, [], NOW - LEFT_OVER + 1));
  assert.deepEqual(await v.send(), [409, { error: 'busy' }]);
});

test('two requests at once give one pull request, and each answer names it', async (t) => {
  for (const notes of [undefined, 'Other']) {
    const w = world(t);
    const answers = await Promise.all([w.send(), w.send({ ...good, notes })]);
    assert.equal(w.github.pulls.length, 1);
    assert.equal(answers.filter(([status]) => status === 201).length, 1, inspect(answers));
    const [, other] = answers.sort(([a], [b]) => a - b);
    assert.ok([409].includes(other[0]) && ['pending', 'busy'].includes(other[1].error), inspect(other));
    if (other[1].error === 'pending') assert.equal(other[1].pull_url, urlOf(1));
  }
  // Another request moved the branch just before the pull request. It has checked values, but not these.
  const w = world(t);
  w.github.hook.before = (method, path) => {
    if (method === 'POST' && path.endsWith('/pulls')) w.github.branches.set(branch(THING), w.github.commit({ [file(THING)]: 'x' }));
  };
  assert.deepEqual(await w.send(), [409, { error: 'pending', pull_url: urlOf(1) }]);
});

test('after a maintainer closed the pull request the Thing can be sent again', async (t) => {
  const w = world(t);
  await w.send();
  w.github.pulls[0].state = 'closed';
  assert.deepEqual(await w.send({ ...good, notes: 'New' }, { now: NOW + LEFT_OVER }), [201, { pull_url: urlOf(2) }]);
  assert.match(w.github.filesOf(branch(THING))[file(THING)], /New/);
});

test('the Worker writes only new objects, its own branch and a pull request, whatever happens', async (t) => {
  const w = world(t);
  await w.send();
  w.github.pulls[0].state = 'closed';
  await w.send({ ...good, notes: 'New' }, { now: NOW + LEFT_OVER });
  const writes = w.github.writes();
  const base = `repos/${REPOSITORY}`;
  for (const { method, path, body } of writes) {
    const known = method === 'POST' ? [`${base}/git/trees`, `${base}/git/commits`, `${base}/git/refs`, `${base}/pulls`] : [`${base}/git/refs/heads/${branch(THING)}`];
    assert.ok(known.includes(path), `${method} ${path}`);
    if (path.endsWith('/git/refs')) assert.equal(body.ref, `refs/heads/${branch(THING)}`);
    if (path.endsWith('/git/trees')) assert.deepEqual(body.tree.map((e: any) => [e.path, e.mode, e.type, typeof e.content, 'sha' in e]), [[file(THING), '100644', 'blob', 'string', false]]);
  }
  assert.equal(writes.filter(({ method }) => method === 'PATCH').length, 1);
  assert.doesNotMatch(read('../src/github.ts') + read('../src/guest.ts'), /'(?:DELETE|PUT)'/);
});

test('each failure of GitHub gives the same answer, and no key, token or text reaches an answer or a log', async (t) => {
  const steps = ['installation', 'access_tokens', 'git/ref/heads/main', `contents/${file(THING)}`, 'pulls', 'git/trees', 'git/commits', 'git/refs'];
  for (const step of steps) {
    for (const answer of [() => Response.json({ message: TOKEN }, { status: 403 }), () => Response.json({}), () => redirect('https://evil.example/'), () => new Response(TOKEN), () => { throw new Error(`${TOKEN} ${PKCS1}`); }]) {
      const w = world(t);
      w.github.hook.before = (_, path) => (path.endsWith(step) ? answer() : undefined);
      const [status, body] = await w.send();
      // An empty answer to the question whether the file is there counts as a file, and one to a new branch as done.
      if (status === 201) assert.equal(step, 'git/refs');
      else assert.ok(status === 502 ? body.error === 'github' : step.startsWith('contents/') && body.error === 'listed', `${step} ${status} ${body.error}`);
      const seen = JSON.stringify(body) + w.log.join();
      for (const secret of [TOKEN, 'PRIVATE KEY', good.token, w.env.TURNSTILE_SECRET, STORE_TEXT, 'example.org']) assert.ok(!seen.includes(secret), step);
    }
  }
});

test('wrangler.toml has the settings, no key, and one repository in both places', () => {
  const toml = read('../wrangler.toml');
  const value = (name: string) => new RegExp(`^${name} = "([^"]*)"$`, 'm').exec(toml)?.[1];
  assert.equal(value('REPOSITORY'), value('WORKFLOW_REF')!.split('/.github/')[0]);
  assert.match(value('GUEST_APP_CLIENT_ID')!, /^[\w.-]*$/);
  assert.doesNotMatch(toml, /PRIVATE KEY-|^GUEST_APP_PRIVATE_KEY/m);
});

// The page.
const languages = readLanguages();
const [en, ar] = ['en', 'ar-EG'].map((tag) => languages.find((l: any) => l.tag === tag)) as any[];
const FILES = { '/lang/index.json': JSON.stringify(formList(languages)), '/lang/ar-EG.json': read('../public/lang/ar-EG.json') };
const hashOf = (values: Record<string, string>) => `#${Object.entries(values).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')}`;
const VALUES = { thing: THING, collection: good.collection, notes: 'On the roof' };
const open = async (values: Record<string, string>, more: object = {}) => {
  const page = openPage({ page: 'guest', hash: hashOf(values), files: FILES, ...more });
  await settle();
  return page;
};
const press = async (page: any) => { page.at('guest').on.submit({ preventDefault: () => {} }); await settle(); };

test('the page shows the values as text and sends exactly them, once per token', async () => {
  const notes = '<img src=x onerror=alert(1)>\n& "more" + 100%';
  const page = await open({ ...VALUES, notes }, { api: () => Response.json({ pull_url: urlOf(3) }, { status: 201 }) });
  assert.deepEqual(['thing', 'collection', 'notes'].map((id) => page.at(id).textContent), [THING, good.collection, notes.replace('\n', ' ')]);
  assert.equal(page.at('notes').all.length, 0);
  assert.deepEqual([page.at('no-notes').hidden, page.at('look').href, page.at('send').hidden], [true, good.collection, false]);
  assert.deepEqual(page.widgets.map((w: any) => w.action), ['guest']);
  await press(page);
  assert.deepEqual([page.sent.length, page.at('token-error').textContent], [0, en.guest.wrong_token]);
  page.widgets[0].callback('token');
  await press(page);
  assert.deepEqual(JSON.parse(page.sent[0].body), { ...VALUES, notes: notes.replace('\n', ' '), token: 'token' });
  assert.ok(checkGuest(JSON.parse(page.sent[0].body)).ok);
  assert.deepEqual([page.at('message').textContent, page.at('pull').href, page.at('pull').hidden, page.at('guest').hidden], [en.guest.say_sent, urlOf(3), false, true]);
  await press(page);
  assert.equal(page.sent.length, 1);
  // Nothing of the person got into an address.
  assert.ok(page.addresses.every((address) => !address.includes(THING)));
});

test('the page has no button and asks nothing for values the Worker would refuse', async () => {
  for (const [change, field] of [
    [{ thing: 'x' }, 'thing'], [{ collection: 'javascript:alert(1)//' }, 'collection'], [{ collection: `${good.collection}?a` }, 'collection'], [{ collection: addressOf(OTHER) }, 'collection'],
    [{ notes: 'a@example.org' }, 'notes'], [{ notes: 'x'.repeat(281) }, 'notes'], [{ notes: 'a\u202eb' }, 'notes'],
  ] as [any, string][]) {
    const page = await open({ ...VALUES, ...change });
    assert.deepEqual([page.at('send').hidden, page.widgets.length, page.at('message').textContent], [true, 0, en.guest.say_bad_link], field);
    assert.notEqual(page.at(`${field}-error`).textContent, '');
    assert.doesNotMatch(page.at(field).textContent, /\u202e/);
    if (field === 'collection') assert.deepEqual([page.at('look').hidden, page.at('look').href], [true, undefined]);
    await press(page);
    assert.equal(page.sent.length, 0);
  }
  const empty = await open({});
  assert.deepEqual([empty.at('guest').hidden, empty.at('message').textContent, empty.widgets.length], [true, en.guest.say_empty, 0]);
  // New values behind # in the same tab load the page again.
  empty.events.hashchange();
  assert.equal(empty.reloads.length, 1);
});

test('the page is in the language of the link, with each answer in both languages', async () => {
  const errors = Object.keys(en.guest).filter((key) => key.startsWith('error_') && key !== 'error_no_answer').map((key) => key.slice(6));
  for (const [lang, l, dir] of [['en', en, 'ltr'], ['ar-EG', ar, 'rtl'], ['ar', ar, 'rtl']] as [string, any, string][]) {
    const page = await open({ ...VALUES, notes: '', lang }, { languages: ['fr'] });
    assert.deepEqual([page.html.attributes.lang, page.html.attributes.dir ?? 'ltr', page.title(), page.at('no-notes').hidden], [l.tag, dir, l.guest.page_title, false]);
    for (const element of page.root.all.filter((e) => e.dataset.text)) {
      const [group, key] = element.dataset.text.split('.');
      for (const piece of l[group][key].split(/\{[a-z_]+\}/)) assert.ok(element.textContent.includes(piece), key);
      assert.equal(element.attributes.lang, undefined, key);
    }
    for (const error of [...errors, 'toString']) {
      const answers = await open({ ...VALUES, lang }, { api: () => Response.json({ error, pull_url: error === 'pending' ? urlOf(3) : 'javascript:alert(1)' }, { status: 409 }) });
      answers.widgets.at(-1).callback('token');
      await press(answers);
      const text = l.guest[`error_${error === 'toString' ? 'other' : error}`];
      for (const piece of text.split(/\{[a-z_]+\}/)) assert.ok(answers.at('message').textContent.includes(piece), error);
      assert.deepEqual([answers.at('pull').hidden, answers.at('pull').href], error === 'pending' ? [false, urlOf(3)] : [true, undefined]);
    }
  }
  // A change keeps the message and takes a new token.
  const page = await open(VALUES);
  page.widgets[0].callback('token');
  page.choose('ar-EG');
  await settle();
  await press(page);
  assert.deepEqual([page.sent.length, page.at('token-error').textContent, page.widgets.at(-1).language], [0, ar.guest.wrong_token, 'ar-eg']);
});

test('every error code of the Worker has a text', () => {
  const codes = [...(read('../src/guest.ts') + read('../src/store.ts')).matchAll(/error: '([a-z]+)'|: '(store|collection)'|return '(store|collection)'/g)].map((m) => m[1] ?? m[2] ?? m[3]);
  assert.deepEqual([...new Set(codes)].filter((code) => code !== 'input').sort(), ['busy', 'challenge', 'closed', 'collection', 'full', 'github', 'listed', 'origin', 'pending', 'store']);
  for (const code of [...codes, 'slow']) if (code !== 'input') for (const l of [en, ar]) assert.ok(l.guest[`error_${code}`], code);
});

test('the page keeps the strict policy, stores nothing and never writes HTML', () => {
  const [page, script] = [read('../public/guest.html'), read('../public/guest.js')];
  assert.doesNotMatch(page, /<script(?![^>]*\ssrc=)|\son[a-z]+=|\sstyle=/i);
  assert.deepEqual([...new Set([...page.matchAll(/(?:src|href)="https:\/\/([^/"]+)/g)].map((m) => m[1]))].sort(), ['challenges.cloudflare.com', 'github.com']);
  assert.doesNotMatch(script, /localStorage|sessionStorage|indexedDB|cookie|innerHTML|outerHTML|insertAdjacent|document\.write|DOMParser|console\./);
  const key = (text: string) => /data-sitekey="([^"]+)"/.exec(text)![1];
  assert.equal(key(page), key(read('../public/index.html')));
  for (const id of ['thing', 'collection']) assert.match(page, new RegExp(`<code id="${id}" dir="ltr">`));
});
