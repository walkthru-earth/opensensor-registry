// The Worker as a whole, its paths, the rate limit, the files it serves and the check before a deploy. No network.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { inspect } from 'node:util';
import { handle, type Env } from '../src/index.ts';
import { HOST, SECRET, setup } from './support.ts';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const never = (async (url: any) => assert.fail(`${url} was asked`)) as typeof fetch;
const ask = (path: string, { method = 'GET', address = '192.0.2.7' as string | null, body = undefined as string | undefined } = {}) => new Request(`https://${HOST}${path}`, {
  method, headers: { origin: `https://${HOST}`, ...(address === null ? {} : { 'cf-connecting-ip': address }) }, body });
const send = async (env: Env, request: Request, fetcher = never) => {
  const response = await handle(request, env, fetcher);
  return [response.status, await response.json()] as [number, any];
};

test('the start of the Worker leads to the form of the registry, and each old path is 404 with nothing asked', async () => {
  const { env, limit } = setup();
  for (const method of ['GET', 'HEAD']) {
    const response = await handle(ask('/', { method }), env, never);
    assert.deepEqual([response.status, response.headers.get('location'), await response.text()], [302, 'https://registry.opensensor.space/admin/', '']);
  }
  // Another host, so it cannot lead back here.
  assert.notEqual(new URL('https://registry.opensensor.space/admin/').host, /^HOSTNAME = "([^"]+)"$/m.exec(read('../wrangler.toml'))![1]);
  // Wrangler serves a file before it asks the Worker, so no file may stand at the start.
  assert.equal(existsSync(new URL('../public/index.html', import.meta.url)), false);
  const id = '3f2b9c1e-6a7d-4e58-9b1c-2d4f6a8e0c13';
  for (const [method, path] of [['POST', '/v1/registrations'], ['GET', `/v1/registrations/${id}`], ['DELETE', `/v1/registrations/${id}`], ['GET', '/v1/job'], ['POST', '/v1/job'],
    ['GET', '/index.html'], ['GET', '/form.js'], ['POST', '/'], ['GET', '//'], ['POST', '/v1/guest/'], ['GET', '/v1/x']]) {
    assert.deepEqual(await send(env, ask(path, { method, ...(method === 'POST' ? { body: '{}' } : {}) })), [404, { error: 'not found' }], `${method} ${path}`);
  }
  assert.deepEqual(limit.keys, []);
});

test('wrangler.toml binds no database, and the Worker is one page and one endpoint', () => {
  const toml = read('../wrangler.toml');
  assert.deepEqual([...toml.matchAll(/^\[+([a-z0-9_]+)\]+$/gm)].map((m) => m[1]), ['vars', 'assets', 'ratelimits', 'observability']);
  assert.deepEqual([...toml.matchAll(/^([A-Z_]+) = /gm)].map((m) => m[1]), ['HOSTNAME', 'REPOSITORY_ID', 'REPOSITORY', 'GUEST_APP_CLIENT_ID']);
});

test('the page runs no script of its own in the HTML and allows no host but Turnstile', () => {
  const page = read('../public/guest.html');
  assert.doesNotMatch(page, /<script(?![^>]*\ssrc=)|\son[a-z]+=|\sstyle=/i);
  const hosts = new Set([...`${page}${read('../public/_headers')}`.matchAll(/(?:src|href)="https:\/\/([^/"]+)|(?:script|frame)-src[^;]*https:\/\/([^\s;]+)/g)].map((m) => m[1] ?? m[2]));
  assert.deepEqual([...hosts].sort(), ['challenges.cloudflare.com', 'creativecommons.org', 'github.com']);
  assert.match(read('../public/_headers'), /default-src 'none'/);
  assert.doesNotMatch(read('../public/_headers'), /unsafe/);
  assert.match(read('../public/_headers'), /Content-Security-Policy: [^\n]*; frame-ancestors 'none'/);
});

test('the files of the page have exactly these headers', () => {
  assert.equal(read('../public/_headers'), `/*
  Content-Security-Policy: default-src 'none'; script-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; connect-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'
  Referrer-Policy: strict-origin
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY
  Cross-Origin-Opener-Policy: same-origin
  Permissions-Policy: camera=(), geolocation=(), microphone=()
`);
});

test('an answer of the Worker is JSON that is not stored and not taken for another type', async () => {
  const { env, limit } = setup();
  const answers = [await handle(ask('/x'), env, never), await handle(ask('/v1/guest', { method: 'POST', body: '{}' }), env, never)];
  limit.success = false;
  answers.push(await handle(ask('/v1/guest', { method: 'POST', body: '{}' }), env, never));
  assert.deepEqual(answers.map(({ status }) => status), [404, 503, 429]);
  for (const { headers } of answers) {
    assert.deepEqual(['content-type', 'cache-control', 'x-content-type-options'].map((name) => headers.get(name)), ['application/json', 'no-store', 'nosniff']);
  }
});

test('each class of the page has a rule in its style', () => {
  const script = read('../public/guest.js');
  // A script can set a class in three ways. Another way must be added here first.
  const set = [...script.matchAll(/\.className\s*=\s*'([^']+)'|\.classList\.\w+\('([^']+)'|setAttribute\('class',\s*'([^']+)'/g)];
  assert.equal(set.length, [...script.matchAll(/\bclass(?:Name|List)?\b/g)].length);
  const used = new Set([...read('../public/guest.html').matchAll(/\sclass="([^"]+)"/g), ...set].flatMap((m) => (m[1] ?? m[2] ?? m[3]).split(/\s+/)));
  assert.ok(used.has('hint'));
  const selectors = read('../public/form.css').replace(/\/\*[^]*?\*\//g, '').replace(/\{[^{}]*\}/g, '{}');
  const styled = new Set([...selectors.matchAll(/\.([a-z][\w-]*)/g)].map((m) => m[1]));
  assert.deepEqual([...used].filter((name) => !styled.has(name)), []);
});

test('a deploy stops while a placeholder is left', () => {
  const { status, stderr } = spawnSync(process.execPath, [fileURLToPath(new URL('../ready.mjs', import.meta.url))], { encoding: 'utf8' });
  // A table of TOML starts with [[ too, so only the capital letters of a placeholder count.
  const left = /\[\[[A-Z ]+\]\]|replace-me/.test(read('../public/guest.html') + read('../wrangler.toml'));
  assert.equal(status, left ? 1 : 0);
  if (left) assert.match(stderr, /still has/);
});

test('the look of the page is a copy of brand/, and a deploy stops without it', () => {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const scratch = mkdtempSync(join(tmpdir(), 'worker-look-'));
  try {
    for (const path of ['brand', 'scripts/lib', 'intake/public', 'intake/ready.mjs', 'intake/wrangler.toml']) cpSync(join(root, path), join(scratch, path), { recursive: true });
    const at = (path: string) => join(scratch, 'intake/public', path);
    const errors = () => spawnSync(process.execPath, [join(scratch, 'intake/ready.mjs')], { encoding: 'utf8' });
    assert.deepEqual([errors().status, errors().stderr], [0, '']);
    // It wrote the list of languages of the page.
    assert.deepEqual(JSON.parse(readFileSync(at('lang/index.json'), 'utf8')), [{ tag: 'en', name: 'English', dir: 'ltr' }, { tag: 'ar-EG', name: 'العربية', dir: 'rtl' }]);
    // A language with a text that is missing is no reason to stop, and the deploy names the text. One new file is all it takes.
    const klingon = { tag: 'tlh', name: 'Klingon', dir: 'ltr', guest: { send: { en: 'Send', text: 'ngeH' } } };
    writeFileSync(at('lang/tlh.json'), JSON.stringify(klingon));
    assert.equal(errors().status, 0);
    assert.match(errors().stdout, /^tlh\.json guest\.title is missing$/m);
    assert.deepEqual(JSON.parse(readFileSync(at('lang/index.json'), 'utf8')).map((l: any) => l.tag), ['en', 'ar-EG', 'tlh']);
    rmSync(at('lang/index.json'));
    writeFileSync(at('lang/tlh.json'), '{');
    writeFileSync(at('a\n::error::b'), 'x');
    writeFileSync(at('lang/notes.txt'), 'x');
    writeFileSync(at('brand/logo.webp'), 'x');
    writeFileSync(at('brand/notes.txt'), 'x');
    rmSync(at('brand/quicksand.woff2'));
    rmSync(at('favicon.ico'));
    const { status, stderr } = errors();
    assert.equal(status, 1);
    assert.deepEqual(stderr.trim().split('\n').sort().map((line) => line.replace(/JSON, .*/, 'JSON')), ['public/a\\u{a}::error::b is not a file of the page', 'public/brand/logo.webp is not the file in brand/', 'public/brand/notes.txt is not a file of the page',
      'public/brand/quicksand.woff2 is missing', 'public/favicon.ico is missing', 'public/lang/notes.txt is not a file of the page', 'public/lang/tlh.json is not JSON']);
    assert.equal(existsSync(at('lang/index.json')), false);
  } finally {
    rmSync(scratch, { recursive: true });
  }
});

test('the page takes its look from its own host, and its policy lets it', () => {
  const page = read('../public/guest.html');
  const css = read('../public/form.css');
  const policy = /Content-Security-Policy: (.*)/.exec(read('../public/_headers'))![1].split('; ');
  for (const rule of ["default-src 'none'", "style-src 'self'", "font-src 'self'", "img-src 'self'", "connect-src 'self'"]) assert.ok(policy.includes(rule), rule);
  const named = [...`${page}${css}`.matchAll(/<(?:img|link)[^>]* (?:src|href)="([^"]*)"|url\(([^)]*)\)/g)].map((m) => m[1] ?? m[2]);
  assert.deepEqual(named.sort(), ['brand/apple-touch-icon.png', 'brand/cairo.woff2', 'brand/favicon.png', 'brand/logo.webp', 'brand/quicksand.woff2', 'brand/walkthru-earth.svg', 'form.css']);
  for (const path of named) assert.ok(existsSync(new URL(`../public/${path}`, import.meta.url)), path);
  assert.doesNotMatch(css, /@import|https?:|\/\//);
  assert.match(css, /^body \{ font: [^;]* Quicksand, Cairo, system-ui, sans-serif;/m);
  // Cairo has the range of docs/brand.md, so a page with no Arabic does not load it.
  const range = (text: string) => text.match(/U\+[0-9A-F-]+/g);
  assert.deepEqual(range(/font-family: Cairo;.*/.exec(css)![0]), range(/```text\n(U\+20[^`]*)```/.exec(read('../../docs/brand.md'))![1]));
});

test('the Worker keeps no log', () => {
  assert.match(read('../wrangler.toml'), /^\[observability\]\nenabled = false$/m);
  assert.doesNotMatch(read('../wrangler.toml'), /enabled = true|logpush|tail_consumers/);
});

test('one IPv4 address or one IPv6 /64 counts as one client, and all with no usable address as one', async () => {
  for (const [address, key] of [
    ['192.0.2.7', '192.0.2.7'], ['192.0.2.8', '192.0.2.8'], ['::ffff:192.0.2.7', '192.0.2.7'], ['::FFFF:C000:207', '192.0.2.7'], ['0:0:0:0:0:ffff:192.0.2.7', '192.0.2.7'],
    ['0000:0000:0000:0000:0000:ffff:192.168.100.200', '192.168.100.200'], ['2001:db8:1:2:3:ffff:c000:207', '2001:db8:1:2::/64'],
    ['2001:db8:1:2:3:4:5:6', '2001:db8:1:2::/64'], ['2001:0DB8:0001:0002::9', '2001:db8:1:2::/64'], ['2001:db8:1:3::9', '2001:db8:1:3::/64'],
    ['2001:db8::1', '2001:db8:0:0::/64'], ['2001:db8:0:0:1::', '2001:db8:0:0::/64'], ['2001:0:0:1::1', '2001:0:0:1::/64'], ['::1', '0:0:0:0::/64'], ['::', '0:0:0:0::/64'],
    [null, 'none'], ['', 'none'], ['unknown', 'none'], ['1234', 'none'], ['abcd', 'none'], ['1.2', 'none'], ['999.0.2.7', 'none'], ['192.0.2.7, 192.0.2.8', 'none'], ['192.0.2.7:443', 'none'],
    ['2001:db8:::1', 'none'], ['2001:db8:1:2:3:4:5:6:7', 'none'], ['[2001:db8::1]', 'none'], ['fe80::1%en0', 'none'], ['::1]/x[', 'none'], [':', 'none'], ['.', 'none'], ['x'.repeat(5000), 'none'],
  ] as [string | null, string][]) {
    const { env, limit } = setup();
    limit.success = false;
    assert.deepEqual(await send(env, ask('/v1/guest', { method: 'POST', address })), [429, { error: 'slow' }], String(address));
    assert.deepEqual(limit.keys, [key], String(address));
  }
});

test('an address of more than 45 characters gets the shared key before any pattern runs', async (t) => {
  const { env, limit } = setup();
  const pattern = t.mock.method(RegExp.prototype, 'test');
  for (const address of ['1'.repeat(45), `${'1:'.repeat(22)}11`]) {
    await send(env, ask('/v1/guest', { address }));
    assert.equal(pattern.mock.calls.some((call) => call.arguments[0] === address), address.length <= 45, `${address.length} characters`);
  }
  assert.deepEqual(limit.keys, ['none', 'none']);
});

test('wrangler.toml has the binding that the Worker asks, with the limit that the docs name', () => {
  const [, block] = /^\[\[ratelimits\]\]\n((?:[^\n[]+\n)+)/m.exec(read('../wrangler.toml'))!;
  assert.match(block, /^name = "LIMITER"$/m);
  const [, limit, period] = /^simple = \{ limit = (\d+), period = (\d+) \}$/m.exec(block)!;
  assert.ok(read('../../docs/guest.md').replace(/\s+/g, ' ').includes(`the binding \`LIMITER\` in \`wrangler.toml\`, ${limit} requests in ${period} seconds for each client`));
});

test('without the rate limit the way for guests does not run', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { env } = setup();
  assert.deepEqual(await send({ ...env, LIMITER: undefined } as any, ask('/v1/guest', { method: 'POST', body: '{}' })), [503, { error: 'try again later' }]);
});

test('a Turnstile that fails gives 503, and the IP address and the request reach no answer, log or service', async (t) => {
  const seen: string[] = [];
  for (const name of ['log', 'info', 'warn', 'error', 'debug'] as const) t.mock.method(console, name, (...a: unknown[]) => { seen.push(inspect(a)); });
  const { env, limit } = setup();
  Object.assign(env, { REPOSITORY: 'o/r', GUEST_APP_CLIENT_ID: 'x', GUEST_APP_PRIVATE_KEY: 'private-key-canary' });
  const thing = '3f2b9c1e-6a7d-4e58-9b1c-2d4f6a8e0c13';
  const body = JSON.stringify({ thing, collection: `https://data.example.org/thing=${thing}/collection.json`, notes: 'notes-canary', token: 'visitor-token-canary' });
  const calls: any[] = [];
  const leaky = (async (url: any, init: any) => { calls.push([String(url), init]); throw new Error(`failed with ${init.body}`); }) as typeof fetch;
  const [status, answer] = await send(env, ask('/v1/guest', { method: 'POST', body }), leaky);
  assert.deepEqual([status, answer, limit.keys], [503, { error: 'try again later' }, ['192.0.2.7']]);
  assert.deepEqual(seen, ["[ 'intake failed' ]"]);
  // Turnstile gets the secret and the token alone.
  assert.deepEqual(calls.map(([url, init]) => [url, JSON.parse(init.body)]), [['https://challenges.cloudflare.com/turnstile/v0/siteverify', { secret: SECRET, response: 'visitor-token-canary' }]]);
  assert.doesNotMatch(inspect(calls, { depth: null }), /192\.0\.2/);
});
