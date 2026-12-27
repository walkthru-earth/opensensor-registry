// The way for guests, docs/guest.md, with stand ins for Turnstile, GitHub and a store. No network, and the key is made here.
import assert from 'node:assert/strict';
import { createPublicKey, generateKeyPairSync, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { inspect } from 'node:util';
import { parseEntry } from '../../scripts/lib/entry.mjs';
import { listOf, readLanguages } from '../../scripts/lib/languages.mjs';
import { pkcs8Of } from '../src/github.ts';
import { checkGuest, entryText, GO_ON, LEFT_OVER, MAX_OPEN } from '../src/guest.ts';
import { handle } from '../src/index.ts';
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
const branch = (thing: string, attempt = 1) => `guest/add-${thing}-${attempt}`;

// The calls of the GitHub API that the Worker makes, on real commits, trees and branches. Any other call fails the test.
const fakeGitHub = () => {
  const [commits, trees, branches] = [new Map<string, any>(), new Map<string, any>(), new Map<string, string>()];
  const pulls: any[] = [];
  const calls: { method: string; path: string; body: any }[] = [];
  // Runs before the answer to a call, as another request could.
  const hook: { before?: (method: string, path: string) => Response | void | Promise<void> } = {};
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
    assert.ok(init.signal instanceof AbortSignal);
    assert.equal(init.headers['x-github-api-version'], '2026-03-10');
    assert.ok(init.headers['user-agent']);
    const bearer = init.headers.authorization.replace('Bearer ', '');
    const early = await hook.before?.(method, path);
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
      if (at.startsWith('git/matching-refs/heads/')) return json(200, [...branches].filter(([name]) => name.startsWith(at.slice(24))).map(([name, id]) => ({ ref: `refs/heads/${name}`, object: { sha: id } })));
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
    if (method === 'POST' && at === 'pulls') {
      assert.equal(body.maintainer_can_modify, false);
      if (body.base !== 'main' || !branches.has(body.head) || pulls.some((p) => p.state === 'open' && p.head.ref === body.head && p.head.repo?.id === 42)) return json(422);
      return json(201, Object.assign(open(body.head), { title: body.title, body: body.body }));
    }
    return assert.fail(`${method} ${path} is no call the Worker may make`);
  };
  return { clock, branches, commits, pulls, calls, hook, commit, open, filesOf, answer, writes: () => calls.filter(({ method, path }) => method !== 'GET' && !path.includes('access_tokens')) };
};

const world = (t: any, { person = PERSON as any, store = () => Response.json(DOCUMENT) }: { person?: any; store?: (url: string, init: any) => any } = {}) => {
  const { env, limit } = setup();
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
    assert.ok(init.signal instanceof AbortSignal);
    assert.deepEqual([init.redirect, init.headers.authorization, init.method, init.body], ['manual', undefined, undefined, undefined]);
    return store(to.href, init);
  }) as typeof fetch;
  const send = async (body: any = good, { origin = `https://${HOST}`, method = 'POST', now = NOW, from = fetcher } = {} as any) => {
    github.clock.now = now;
    const response = await handle(new Request(`https://${HOST}/v1/guest`, {
      method, headers: { origin, 'cf-connecting-ip': '192.0.2.1' }, ...(body instanceof ReadableStream ? { duplex: 'half' } : {}), ...(method === 'POST' ? { body: typeof body === 'string' || body instanceof ReadableStream ? body : JSON.stringify(body) } : {}),
    }), env, from, () => github.clock.now);
    return [response.status, await response.json()] as [number, any];
  };
  return { env, limit, github, visited, asks, log, send, fetcher };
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
  // Turnstile gets only its own two values.
  assert.deepEqual([w.asks, w.limit.keys], [[{ secret: w.env.TURNSTILE_SECRET, response: good.token }], ['192.0.2.1']]);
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

test('without one of the settings the answer is 503 and nothing else is asked', async (t) => {
  for (const name of ['REPOSITORY', 'REPOSITORY_ID', 'GUEST_APP_CLIENT_ID', 'GUEST_APP_PRIVATE_KEY'] as const) {
    for (const value of [undefined, '']) {
      const w = world(t);
      (w.env as any)[name] = value;
      assert.deepEqual([await w.send(), w.asks.length, w.github.calls.length, w.visited.length], [[503, { error: 'closed' }], 0, 0, 0]);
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
  // The length alone is enough to stop it, before the body is read.
  const large = { method: 'POST', url: `https://${HOST}/v1/guest`, headers: new Headers({ origin: `https://${HOST}`, 'content-length': '8193' }), get body() { return assert.fail('read'); } };
  assert.equal((await handle(large as any, w.env, w.fetcher, () => NOW)).status, 400);
  for (const method of ['GET', 'DELETE', 'PUT']) assert.equal((await w.send(good, { method }))[0], 404);
  silent();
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
  for (const name of ['COLLECTION', 'EMAIL_IN_NOTES', 'UUID', 'HIDDEN', 'HIDDEN_IN_NOTES', 'SEEN'] as const) assert.ok(script.includes(`const ${name} = ${rules[name]};`), name);
});

const FAMILY = '\u{1f468}\u200d\u{1f469}\u200d\u{1f467} \u2764\ufe0f';
const PERSIAN = '\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645';
const MARKED = '\u200f\u0633\u0637\u062d A\u200e';
test('an emoji of a family, Persian and a mark of the direction go through the whole way', async (t) => {
  for (const notes of [FAMILY, PERSIAN, MARKED]) {
    const w = world(t);
    assert.equal((await w.send({ ...good, notes }))[0], 201);
    const text = w.github.filesOf(branch(THING))[file(THING)];
    assert.deepEqual(parseEntry(text), { entry: { collection: good.collection, guest: true, notes }, errors: [] });
    const page = await open({ ...VALUES, notes });
    assert.deepEqual([page.at('notes').textContent, page.at('notes').name, page.at('send').hidden], [notes, 'bdi', false]);
  }
});

test('what turns the text around it or hides in it is refused, by the Worker and by the page', async () => {
  for (const code of [0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069, 0x061c, 0x200b, 0x2060, 0xfeff, 0xad, 0x34f, 0x3164, 0xe0041, 0x7, 0x1b, 0x85, 0x2028, 0x2029, 0xd800]) {
    const notes = `a${String.fromCodePoint(code)}b`;
    const name = code.toString(16);
    assert.deepEqual(checkGuest({ ...good, notes }), { ok: false, fields: ['notes'] }, name);
    // A link cannot hold half of a pair.
    if (code === 0xd800) continue;
    const page = await open({ ...VALUES, notes });
    assert.deepEqual([page.at('send').hidden, page.at('notes').textContent], [true, 'a\ufffdb'], name);
  }
  // Notes that nobody can see.
  for (const notes of ['\u200d', '\u200e \u200f']) {
    assert.deepEqual(checkGuest({ ...good, notes }), { ok: false, fields: ['notes'] });
    assert.equal((await open({ ...VALUES, notes })).at('send').hidden, true);
  }
  // An address has none of the four.
  assert.deepEqual(checkGuest({ ...good, collection: good.collection.replace('net', 'n\u200det') }), { ok: false, fields: ['collection'] });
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
  // A branch that starts with intake/ counts too.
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

test('a redirect to an address that is not public is not followed', async (t) => {
  for (const location of ['http://data.example.org/x', 'https://169.254.169.254/latest', 'https://[::1]/', 'https://a:b@data.example.org/', 'https://nas.local/', '//localhost/']) {
    // It would get a good document there.
    const w = world(t, { store: (url) => (url === good.collection ? redirect(location) : Response.json(DOCUMENT)) });
    assert.deepEqual([await w.send(), w.visited], [[422, { error: 'store' }], [good.collection]], location);
  }
});

test('a store or a GitHub that never ends its answer is given up', { timeout: 20_000 }, async (t) => {
  const limits: number[] = [];
  const real = AbortSignal.timeout;
  t.mock.method(AbortSignal, 'timeout', (ms: number) => { limits.push(ms); return real(ms / 200); });
  // As fetch does it, the signal ends the body too.
  const endless = (_: string, { signal }: any) => new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array([32])); signal?.addEventListener('abort', () => c.error(signal.reason)); } }));
  const w = world(t, { store: endless });
  // The timer of AbortSignal does not keep Node running.
  const awake = setInterval(() => {}, 1000);
  try {
    assert.deepEqual(await w.send(), [422, { error: 'store' }]);
    const from = (async (url: any, init: any) => (String(url).startsWith('https://api.github.com') ? endless('', init) : w.fetcher(url, init))) as typeof fetch;
    assert.deepEqual(await w.send(good, { from }), [502, { error: 'github' }]);
  } finally { clearInterval(awake); }
  assert.ok(limits.every((ms) => ms === 10_000));
});

test('thousands of spaces in the notes take no time', () => {
  const start = performance.now();
  const checked = checkGuest({ ...good, notes: `a${' '.repeat(500_000)}\u00a0b` });
  assert.deepEqual(checked, { ok: false, fields: ['notes'] });
  assert.ok(checkGuest({ ...good, notes: `a${' '.repeat(500_000)}\n${'\t '.repeat(100_000)}b` }).ok);
  assert.ok(performance.now() - start < 2000);
});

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
  assert.equal(w.github.pulls.length, 0);
  // The same values go on with the branch as it is.
  assert.deepEqual(await w.send({ ...good, notes: undefined }), [201, { pull_url: urlOf(1) }]);
  assert.deepEqual([...w.github.branches.keys()], ['main', branch(THING)]);
  assert.equal(w.github.branches.get(branch(THING)), first);
});

test('a left over branch is used again only while it is young, and then left as it is for a new one', async (t) => {
  for (const [age, notes, status, last] of [
    [GO_ON - 1, undefined, 201, 1], [GO_ON, undefined, 409, 1], [LEFT_OVER - 1, undefined, 409, 1], [LEFT_OVER, undefined, 201, 2],
    [0, 'Other', 409, 1], [LEFT_OVER - 1, 'Other', 409, 1], [LEFT_OVER, 'Other', 201, 2],
  ] as [number, string | undefined, number, number][]) {
    const w = world(t);
    const main = w.github.branches.get('main')!;
    const old = w.github.commit({ [file(THING)]: entryText({ thing: THING, collection: good.collection, notes: '' }) }, [main], NOW - age);
    w.github.branches.set(branch(THING), old);
    // The branch of another Thing, and one that only looks like an attempt.
    w.github.branches.set(branch(OTHER, 9), old);
    w.github.branches.set(`${branch(THING, 9)}x`, old);
    const [found, body] = await w.send({ ...good, notes });
    assert.deepEqual([found, body.error, w.github.pulls.map((p) => p.head.ref)], [status, status === 201 ? undefined : 'busy', status === 201 ? [branch(THING, last)] : []], `${age} ${notes}`);
    assert.deepEqual([w.github.branches.get('main'), w.github.branches.get(branch(THING)), w.github.branches.has(branch(THING, 2))], [main, old, last === 2]);
    if (last === 2) assert.deepEqual(w.github.commits.get(w.github.branches.get(branch(THING, 2))!).parents, [main]);
  }
  // Ten comes after nine.
  const w = world(t);
  for (let n = 1; n <= 10; n += 1) w.github.branches.set(branch(THING, n), w.github.commit({}, [], NOW - LEFT_OVER));
  await w.send();
  assert.equal(w.github.pulls[0].head.ref, branch(THING, 11));
});

// All of request A runs before one call of request B, and that for each call of B. So the two meet at every point.
const LONGEST = 280;
for (const [what, age, a, b, later = 0] of [
  ['nothing was sent before', undefined, 'A', 'B'], ['nothing was sent before and the values are the same', undefined, 'A', 'A'],
  ['an old branch is left over', LEFT_OVER, 'A', 'B'], ['an old branch is left over and the values are the same', LEFT_OVER, 'A', 'A'],
  ['a branch of 599 seconds is left over with the values of B', LEFT_OVER - 1, 'A', 'B'], ['a young branch is left over with the values of B', GO_ON - 1, 'A', 'B'],
  ['a young branch is left over and the values are the same', GO_ON - 1, 'B', 'B'],
  // B goes on with the branch and is slow, and A comes as late as B can last.
  ['a request goes on with a branch for as long as it can', GO_ON - 1, 'A', 'B', LONGEST],
] as [string, number | undefined, string, string, number?][]) {
  test(`two requests give one pull request that shows what its own request sent, when ${what}`, async (t) => {
    let met = 0;
    for (let at = 0, more = true; more; at += 1) {
      const w = world(t);
      if (age !== undefined) w.github.branches.set(branch(THING), w.github.commit({ [file(THING)]: entryText({ thing: THING, collection: good.collection, notes: 'B' }) }, [w.github.branches.get('main')!], NOW - age));
      let calls = 0;
      let inner: [number, any] | undefined;
      let shown: string | undefined;
      const head = () => w.github.branches.get(w.github.pulls[0].head.ref);
      w.github.hook.before = async () => {
        calls += 1;
        if (calls !== at + 1) return;
        w.github.hook.before = undefined;
        inner = await w.send({ ...good, notes: a }, { now: NOW + later });
        w.github.clock.now = NOW;
        if (inner[0] === 201) shown = head();
      };
      const outer = await w.send({ ...good, notes: b });
      more = inner !== undefined;
      if (!inner) break;
      met += 1;
      const wins = [[inner, a], [outer, b]].filter(([answer]) => (answer as any)[0] === 201) as [[number, any], string][];
      const why = `before call ${at + 1} ${inspect([inner, outer])}`;
      assert.ok(w.github.pulls.length <= 1 && wins.length === w.github.pulls.length, why);
      for (const [, notes] of wins) assert.match(w.github.filesOf(w.github.pulls[0].head.ref)[file(THING)], new RegExp(`"${notes}"`), why);
      // The branch of a pull request never changes.
      if (shown) assert.equal(head(), shown, why);
      for (const [status, { error }] of [inner, outer]) assert.ok(status === 201 || ['pending', 'busy'].includes(error), why);
    }
    assert.ok(met > 8, String(met));
  });
}

test('a branch that GitHub refuses though nobody has it is a fault of GitHub and not busy', async (t) => {
  for (const before of [0, 1]) {
    const w = world(t);
    if (before) w.github.branches.set(branch(THING), w.github.commit({ [file(THING)]: 'x' }, [], NOW - LEFT_OVER));
    w.github.hook.before = (method, path) => (method === 'POST' && path.endsWith('/git/refs') ? Response.json({}, { status: 422 }) : undefined);
    assert.deepEqual([await w.send(), w.github.pulls.length], [[502, { error: 'github' }], 0]);
  }
  // An attempt with a higher number is another request too.
  const w = world(t);
  w.github.hook.before = (method, path) => {
    if (method !== 'POST' || !path.endsWith('/git/refs')) return undefined;
    w.github.branches.set(branch(THING, 2), w.github.commit({ [file(THING)]: 'x' }));
    return Response.json({}, { status: 422 });
  };
  assert.deepEqual(await w.send(), [409, { error: 'busy' }]);
});

test('an open pull request for another Thing does not block this one', async (t) => {
  const w = world(t);
  w.github.open(branch(OTHER));
  assert.deepEqual(await w.send(), [201, { pull_url: urlOf(2) }]);
  assert.equal(w.github.pulls[1].head.ref, branch(THING));
});

test('a branch another request made first is not used, and a pull request that is open again stops a new attempt', async (t) => {
  // The other request has its branch and not yet its pull request.
  const w = world(t);
  w.github.hook.before = (_, path) => { if (path.endsWith('/git/refs')) w.github.branches.set(branch(THING), w.github.commit({ [file(THING)]: 'x' })); };
  assert.deepEqual([await w.send(), w.github.pulls.length], [[409, { error: 'busy' }], 0]);
  // A maintainer opens a closed one again while the store is read.
  const v = world(t, { store: () => { v.github.pulls[0].state = 'open'; return Response.json(DOCUMENT); } });
  v.github.branches.set(branch(THING), v.github.commit({ [file(THING)]: 'x' }, [], NOW - LEFT_OVER));
  v.github.open(branch(THING)).state = 'closed';
  assert.deepEqual([await v.send(), v.github.branches.has(branch(THING, 2))], [[409, { error: 'pending', pull_url: urlOf(1) }], false]);
});

test('the limits on time of one request together are shorter than the gap in which nobody takes a branch', async (t) => {
  const limits: number[] = [];
  const real = AbortSignal.timeout;
  t.mock.method(AbortSignal, 'timeout', (ms: number) => { limits.push(ms); return real(ms); });
  // It goes on with a branch, or makes a new one.
  for (const age of [GO_ON - 1, LEFT_OVER]) {
    const w = world(t);
    limits.length = 0;
    // As many pages as it reads.
    for (let i = 0; i < 450; i += 1) w.github.open(`x-${i}`, 43);
    w.github.branches.set(branch(THING), w.github.commit({ [file(THING)]: entryText({ thing: THING, collection: good.collection, notes: '' }) }, [], NOW - age));
    assert.equal((await w.send())[0], 201);
    // The body, Turnstile, the store and each call of GitHub.
    assert.equal(limits.length, 3 + w.github.calls.length);
    const total = limits.reduce((sum, ms) => sum + ms, 0) / 1000;
    assert.ok(limits.length > 20 && total <= LONGEST && LONGEST < LEFT_OVER - GO_ON, String(total));
  }
});

test('a slow request looks at the age of a branch when it decides, not when it started', async (t) => {
  // It starts a second before a limit and is past it when it decides. The time goes by in the store or in the last call before.
  for (const [age, status, last] of [[GO_ON - 1, 409, 1], [LEFT_OVER - 1, 201, 2]]) {
    for (const where of ['store', 'pulls']) {
      const w = world(t, { store: () => { if (where === 'store') w.github.clock.now += 5; return Response.json(DOCUMENT); } });
      w.github.branches.set(branch(THING), w.github.commit({ [file(THING)]: entryText({ thing: THING, collection: good.collection, notes: '' }) }, [], NOW - age));
      let looks = 0;
      w.github.hook.before = (method, path) => {
        if (where === 'pulls' && method === 'GET' && path.endsWith('/pulls')) { looks += 1; if (looks === 2) w.github.clock.now += 5; }
      };
      assert.deepEqual([(await w.send())[0], w.github.branches.has(branch(THING, 2))], [status, last === 2], `${age} ${where}`);
    }
  }
});

test('the time in the proof for GitHub is the time of signing, after a slow start', async (t) => {
  const w = world(t);
  const from = (async (url: any, init: any) => {
    if (String(url).startsWith('https://challenges.cloudflare.com')) w.github.clock.now += 200;
    return w.fetcher(url, init);
  }) as typeof fetch;
  // The stand in for GitHub compares the time in it with its own clock.
  assert.equal((await w.send(good, { from }))[0], 201);
  assert.equal(w.github.clock.now, NOW + 200);
});

test('a body that never ends is given up', { timeout: 20_000 }, async (t) => {
  const limits: number[] = [];
  const real = AbortSignal.timeout;
  t.mock.method(AbortSignal, 'timeout', (ms: number) => { limits.push(ms); return real(ms / 200); });
  const w = world(t);
  const awake = setInterval(() => {}, 1000);
  try {
    const body = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('{')); } });
    assert.deepEqual([await w.send(body), limits, w.asks.length], [[400, { error: 'input', fields: ['body'] }], [10_000], 0]);
  } finally { clearInterval(awake); }
});

test('after a maintainer closed the pull request the Thing can be sent again, on a branch of its own', async (t) => {
  const w = world(t);
  await w.send();
  w.github.pulls[0].state = 'closed';
  const old = w.github.branches.get(branch(THING));
  assert.deepEqual(await w.send({ ...good, notes: 'New' }, { now: NOW + LEFT_OVER }), [201, { pull_url: urlOf(2) }]);
  assert.match(w.github.filesOf(branch(THING, 2))[file(THING)], /New/);
  assert.equal(w.github.branches.get(branch(THING)), old);
});

test('the Worker writes only new objects, new branches of its own and a pull request', async (t) => {
  const w = world(t);
  await w.send();
  w.github.pulls[0].state = 'closed';
  await w.send({ ...good, notes: 'New' }, { now: NOW + LEFT_OVER });
  const base = `repos/${REPOSITORY}`;
  const writes = w.github.writes();
  assert.equal(writes.length, 8);
  for (const { method, path, body } of writes) {
    assert.ok(method === 'POST' && [`${base}/git/trees`, `${base}/git/commits`, `${base}/git/refs`, `${base}/pulls`].includes(path), `${method} ${path}`);
    if (path.endsWith('/git/refs')) assert.ok(body.ref.startsWith(`refs/heads/guest/add-${THING}-`));
    if (path.endsWith('/git/trees')) assert.deepEqual(body.tree.map((e: any) => [e.path, e.mode, e.type, typeof e.content, 'sha' in e]), [[file(THING), '100644', 'blob', 'string', false]]);
  }
  assert.doesNotMatch(read('../src/github.ts') + read('../src/guest.ts'), /'(?:DELETE|PUT|PATCH)'|force/);
});

test('each failure of GitHub gives the same answer, and no key, token or text reaches an answer or a log', async (t) => {
  const steps = ['installation', 'access_tokens', 'git/ref/heads/main', `contents/${file(THING)}`, 'pulls', 'git/trees', 'git/commits', `git/matching-refs/heads/guest/add-${THING}-`, 'git/refs'];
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

test('wrangler.toml has the settings and no key', () => {
  const toml = read('../wrangler.toml');
  const value = (name: string) => new RegExp(`^${name} = "([^"]*)"$`, 'm').exec(toml)?.[1];
  assert.equal(value('REPOSITORY'), 'walkthru-earth/opensensor-registry');
  assert.match(value('REPOSITORY_ID')!, /^\d+$/);
  assert.match(value('GUEST_APP_CLIENT_ID')!, /^[\w.-]*$/);
  assert.doesNotMatch(toml, /PRIVATE KEY-|^GUEST_APP_PRIVATE_KEY/m);
});

// The page.
const languages = readLanguages();
const [en, ar] = ['en', 'ar-EG'].map((tag) => languages.find((l: any) => l.tag === tag)) as any[];
const FILES = { '/lang/index.json': JSON.stringify(listOf(languages)), '/lang/ar-EG.json': read('../public/lang/ar-EG.json') };
const hashOf = (values: Record<string, string>) => `#${Object.entries(values).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')}`;
const VALUES = { thing: THING, collection: good.collection, notes: 'On the roof' };
const open = async (values: Record<string, string>, more: object = {}) => {
  const page = openPage({ hash: hashOf(values), files: FILES, ...more });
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
  // A screen reader reads it out only from a live region that was on the page before, and .error:empty is not.
  const message = page.at('message');
  assert.deepEqual([page.sent.length, message.textContent, message.attributes['aria-live'], message.attributes.class], [0, en.guest.wrong_token, 'polite', undefined]);
  assert.doesNotMatch(read('../public/form.css'), /#message:empty/);
  page.widgets[0].callback('token');
  await press(page);
  assert.deepEqual(JSON.parse(page.sent[0].body), { ...VALUES, notes: notes.replace('\n', ' '), token: 'token' });
  assert.ok(checkGuest(JSON.parse(page.sent[0].body)).ok);
  assert.deepEqual([page.at('message').textContent, page.at('pull').href, page.at('pull').hidden, page.at('guest').hidden], [en.guest.say_sent, urlOf(3), false, true]);
  // The button is gone, so the focus goes to the link.
  assert.deepEqual([page.at('pull').focused, page.at('message').focused], [1, 0]);
  await press(page);
  assert.equal(page.sent.length, 1);
  // Nothing of the person got into an address.
  assert.ok(page.addresses.every((address) => !address.includes(THING)));
});

test('the page has no button and asks nothing for values the Worker would refuse', async () => {
  for (const [change, field] of [
    [{ thing: 'x' }, 'thing'], [{ collection: 'javascript:alert(1)//' }, 'collection'], [{ collection: `${good.collection}?a` }, 'collection'], [{ collection: addressOf(OTHER) }, 'collection'],
    ...['nas.local', '127.0.0.1', '2130706433', 'localhost', 'a..example.org', 'x.internal', 'a.1'].map((host) => [{ collection: good.collection.replace('data.example.org', host) }, 'collection']),
    [{ collection: good.collection.replace('net', '\u{1f6f0}'.repeat(900)), notes: '\u{1f6f0}'.repeat(200) }, 'collection'],
    [{ notes: 'a@example.org' }, 'notes'], [{ notes: 'x'.repeat(281) }, 'notes'], [{ notes: 'a\u202eb' }, 'notes'],
  ] as [any, string][]) {
    const page = await open({ ...VALUES, ...change });
    assert.deepEqual(checkGuest({ ...VALUES, ...change, token: 'x' }), { ok: false, fields: field === 'thing' ? ['thing', 'collection'] : [field] });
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
  assert.deepEqual([page.sent.length, page.at('message').textContent, page.widgets.at(-1).language], [0, ar.guest.wrong_token, 'ar-eg']);
});

test('Send before the answer of Turnstile says to tick the box or to wait, in both languages, and sends nothing', async () => {
  for (const [lang, words] of [['en', ['shows a box, tick it', 'wait a moment', 'send again']], ['ar', ['مربع، علم عليه', 'استنى لحظة', 'ابعت تاني']]] as [string, string[]][]) {
    const page = await open({ ...VALUES, lang });
    await press(page);
    for (const word of words) assert.ok(page.at('message').textContent.includes(word), word);
    assert.deepEqual([page.sent.length, page.at('message').attributes.lang, page.at('send').disabled], [0, undefined, false]);
    // An answer that ran out counts as none.
    page.widgets.at(-1).callback('token');
    page.widgets.at(-1)['expired-callback']();
    await press(page);
    assert.equal(page.sent.length, 0);
    page.widgets.at(-1).callback('token');
    await press(page);
    assert.equal(page.sent.length, 1);
  }
});

test('a long address with many emoji is shown in full, as it is sent', async () => {
  const collection = good.collection.replace('net', '\u{1f6f0}'.repeat(850));
  assert.ok(checkGuest({ ...good, collection }).ok && collection.length > 1700);
  const page = await open({ ...VALUES, collection }, { api: () => Response.json({ pull_url: urlOf(3) }, { status: 201 }) });
  assert.equal(page.at('collection').textContent, collection);
  page.widgets[0].callback('token');
  await press(page);
  assert.equal(JSON.parse(page.sent[0].body).collection, collection);
});

test('the page says what is public, the licence and where to ask for a removal, before and after sending', async () => {
  const html = read('../public/guest.html');
  // The removal is outside of the form, which goes away after sending.
  assert.ok(html.indexOf('</form>') < html.indexOf('guest.removal_text'));
  assert.doesNotMatch(html, /<input|<textarea/);
  for (const [lang, l] of [['en', en], ['ar', ar]] as [string, any][]) {
    const page = await open({ ...VALUES, lang }, { api: () => Response.json({ pull_url: urlOf(3) }, { status: 201 }) });
    const link = (slot: string) => page.root.all.find((e) => e.dataset.slot === slot)!;
    const says = () => {
      for (const key of ['public_text', 'public_place', 'licence', 'removal_text']) for (const piece of l.guest[key].split(/\{[a-z_]+\}/)) assert.ok(page.root.textContent.includes(piece), key);
      assert.deepEqual([link('email').textContent, link('email').all[0].attributes.href, link('licence').attributes.href], ['hi@walkthru.earth', 'mailto:hi@walkthru.earth', 'https://creativecommons.org/licenses/by/4.0/']);
    };
    says();
    page.widgets.at(-1).callback('token');
    await press(page);
    assert.equal(page.at('guest').hidden, true);
    says();
  }
});

test('every error code of the Worker has a text', () => {
  const codes = [...(read('../src/guest.ts') + read('../src/store.ts')).matchAll(/error: '([a-z]+)'|: '(store|collection)'|return '(store|collection)'/g)].map((m) => m[1] ?? m[2] ?? m[3]);
  assert.deepEqual([...new Set(codes)].filter((code) => code !== 'input').sort(), ['busy', 'challenge', 'closed', 'collection', 'full', 'github', 'listed', 'origin', 'pending', 'store']);
  for (const code of [...codes, 'slow']) if (code !== 'input') for (const l of [en, ar]) assert.ok(l.guest[`error_${code}`], code);
});

test('the page keeps the strict policy, stores nothing and never writes HTML', () => {
  const [page, script] = [read('../public/guest.html'), read('../public/guest.js')];
  assert.doesNotMatch(page, /<script(?![^>]*\ssrc=)|\son[a-z]+=|\sstyle=/i);
  assert.deepEqual([...new Set([...page.matchAll(/(?:src|href)="https:\/\/([^/"]+)/g)].map((m) => m[1]))].sort(), ['challenges.cloudflare.com', 'creativecommons.org', 'github.com']);
  assert.doesNotMatch(script, /localStorage|sessionStorage|indexedDB|cookie|innerHTML|outerHTML|insertAdjacent|document\.write|DOMParser|console\./);
  assert.match(page, /data-sitekey="0x[\w-]+"/);
  for (const id of ['thing', 'collection']) assert.match(page, new RegExp(`<code id="${id}" dir="ltr">`));
});
