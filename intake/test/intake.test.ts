// The Worker with a real SQLite database and stand ins for Turnstile and GitHub. No network.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import Ajv from 'ajv/dist/2020.js';
import { inspect } from 'node:util';
import { check, COLLECTION, EMAIL_IN_NOTES, LIMITS } from '../src/check.ts';
import { CONSENTS } from '../src/consent.ts';
import { MAX_WAITING } from '../src/config.ts';
import { handle, type Env } from '../src/index.ts';
import { openPage, settle } from './page.ts';
import { HOST, jwk, net, noKeys, PASS, REF, SECRET, setup, sign } from './support.ts';

const CONSENT = '2026-12-25';
const ARABIC = '2026-12-25-ar-EG';
const NOW = 1_800_000_000;
const TOKEN = 'visitor-token-canary';
const EMAIL = 'person.canary@example.org';
const THING = '3f2b9c1e-6a7d-4e58-9b1c-2d4f6a8e0c13';
const RECEIPT = `osr_${'receipt_canary'.padEnd(43, 'A')}`;
const OTHER = `osr_${'B'.repeat(43)}`;
const addressOf = (thing: string) => `https://data.example.org/net/thing=${thing}/collection.json`;
const good = { receipt: RECEIPT, thing: THING, collection: addressOf(THING), contact: EMAIL, consent: CONSENT, token: TOKEN };
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

const post = (body: any, origin: string | null = `https://${HOST}`) => new Request(`https://${HOST}/v1/registrations`, {
  method: 'POST', headers: origin === null ? {} : { origin }, body: typeof body === 'string' ? body : JSON.stringify(body) });
const own = (method: string, receipt: string, thing = THING) =>
  new Request(`https://${HOST}/v1/registrations/${thing}`, { method, headers: { authorization: `Bearer ${receipt}` } });
const job = (jwt: string, body?: any, query = '') => new Request(`https://${HOST}/v1/job${query}`, {
  method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${jwt}` }, body: body && JSON.stringify(body) });
const send = async (env: Env, request: Request, fetcher = net().fetcher, now = NOW, keys = noKeys()) => {
  const response = await handle(request, env, fetcher, now, keys);
  return [response.status, await response.json()] as [number, any];
};
// What the daily job does with one row, with the version it read.
const report = async (env: Env, db: any, state: string, pull?: number, version?: string, listed_pull?: number) => {
  const row = db.prepare('SELECT version FROM registration WHERE thing = ?').get(THING);
  return (await send(env, job(await sign(NOW), { thing: THING, version: version ?? row.version, state, pull, listed_pull })))[1];
};

test('a good registration passes', () => {
  assert.equal(check({ ...good, notes: 'On the roof' }).ok, true);
  assert.equal(check({ ...good, thing: THING.toUpperCase() }).ok, true);
});

for (const [what, field, change] of [
  ['a thing that is a path', 'thing', { thing: '../../.github/workflows/x', collection: 'https://a.example.org/thing=../../.github/workflows/x/collection.json' }],
  ['an http URL', 'collection', { collection: good.collection.replace('https', 'http') }],
  ['a signed URL', 'collection', { collection: `${good.collection}?X-Amz-Signature=1` }],
  ['a URL with a user', 'collection', { collection: good.collection.replace('data.', 'a:b@data.') }],
  ['the address of another Thing', 'collection', { collection: addressOf(THING.replace('3f', '4f')) }],
  ['a URL with a line break', 'collection', { collection: good.collection.replace('/net', '/net\nx: y') }],
  ['a second YAML key in contact', 'contact', { contact: 'a@example.org\ncollection: x' }],
  ['a next line character in contact', 'contact', { contact: 'a@example.org\u0085x: y' }],
  ['a display name', 'contact', { contact: 'A <a@example.org>' }],
  ['two addresses', 'contact', { contact: 'a@example.org,b@example.org' }],
  ['an email in notes', 'notes', { notes: 'write a@example.org' }],
  ['a workflow command in notes', 'notes', { notes: 'x\n::error::y' }],
  ['a right to left mark in notes', 'notes', { notes: 'a\u202eb' }],
  ['long notes', 'notes', { notes: 'x'.repeat(281) }],
  ['notes that are an object', 'notes', { notes: { toString: 'x' } }],
  ['a GitHub username, which belongs in a pull request', 'contact', { contact: 'octocat' }],
  ['a short receipt', 'receipt', { receipt: '123' }],
  ['no consent', 'consent', { consent: true }],
  ['an old consent text', 'consent', { consent: '2025-01' }],
  ['a consent text nobody approved', 'consent', { consent: '2026-12-25-fr' }],
  ['a key of every object as consent', 'consent', { consent: 'constructor' }],
  ['a list as consent', 'consent', { consent: [CONSENT] }],
  ['no token', 'token', { token: '' }],
  ['a long token', 'token', { token: 'x'.repeat(2049) }],
  ['an extra field', 'body', { state: 'listed' }],
] as [string, string, object][]) {
  test(`${what} is refused by name only`, () => assert.deepEqual(check({ ...good, ...change }), { ok: false, fields: [field] }));
}

test('the rules are those of the entry schema, and the page has the same consent version', () => {
  const { properties } = JSON.parse(read('../../schema/entry.schema.json'));
  assert.equal(COLLECTION.source, new RegExp(properties.collection.pattern).source);
  assert.equal(EMAIL_IN_NOTES.source, properties.notes.not.pattern);
  assert.deepEqual([LIMITS.collection, LIMITS.notes], [properties.collection.maxLength, properties.notes.maxLength]);
  const page = read('../public/index.html');
  assert.equal(/id="consent"[^>]*data-version="([^"]+)"/.exec(page)?.[1], CONSENT);
  assert.ok(Object.hasOwn(CONSENTS, CONSENT));
  // A change of this text needs a new version, so that a row says what the person agreed to.
  assert.ok(page.includes('We keep your contact private. Only the registry maintainers, and Cloudflare that stores it for us, can read it. We use it to reach you about this Thing. You can ask us to remove it at any time.'));
  // The docs say the same about who can read it.
  assert.ok(read('../../docs/intake.md').replace(/\s+/g, ' ').includes('Only the registry maintainers, and Cloudflare that stores it for us, can read the contact'));
  assert.match(page, /The data of a registered Thing is published under <a [^>]*>CC BY 4\.0<\/a>/);
  assert.match(page, /up to 7 days/);
  assert.doesNotMatch(page + read('../public/form.js'), /account|sign up|at once/i);
  assert.doesNotMatch(/<input[^>]*id="consent"[^>]*>/.exec(page)![0], /checked/);
});

test('the page runs no script of its own in the HTML and allows no host but Turnstile', () => {
  const page = read('../public/index.html');
  assert.doesNotMatch(page, /<script(?![^>]*\ssrc=)|\son[a-z]+=|\sstyle=/i);
  const hosts = new Set([...`${page}${read('../public/_headers')}`.matchAll(/(?:src|href)="https:\/\/([^/"]+)|(?:script|frame)-src[^;]*https:\/\/([^\s;]+)/g)].map((m) => m[1] ?? m[2]));
  assert.deepEqual([...hosts].sort(), ['challenges.cloudflare.com', 'creativecommons.org', 'github.com']);
  assert.match(read('../public/_headers'), /default-src 'none'/);
  assert.doesNotMatch(read('../public/_headers'), /unsafe/);
  assert.match(read('../public/_headers'), /Content-Security-Policy: [^\n]*; frame-ancestors 'none'/);
});

test('a deploy stops while a placeholder is left', () => {
  const { status, stderr } = spawnSync(process.execPath, [fileURLToPath(new URL('../ready.mjs', import.meta.url))], { encoding: 'utf8' });
  // A table of TOML starts with [[ too, so only the capital letters of a placeholder count.
  const left = /\[\[[A-Z ]+\]\]|replace-me/.test(read('../public/index.html') + read('../wrangler.toml'));
  assert.equal(status, left ? 1 : 0);
  if (left) assert.match(stderr, /still has/);
});

test('the look of the form is a copy of brand/, and a deploy stops without it', () => {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const scratch = mkdtempSync(join(tmpdir(), 'intake-look-'));
  try {
    for (const path of ['brand', 'scripts/lib', 'intake/public', 'intake/ready.mjs', 'intake/src', 'intake/wrangler.toml']) cpSync(join(root, path), join(scratch, path), { recursive: true });
    const at = (path: string) => join(scratch, 'intake/public', path);
    const errors = () => spawnSync(process.execPath, [join(scratch, 'intake/ready.mjs')], { encoding: 'utf8' });
    assert.deepEqual([errors().status, errors().stderr], [0, '']);
    // It wrote the list of languages the form may use.
    assert.deepEqual(JSON.parse(readFileSync(at('lang/index.json'), 'utf8')), [{ tag: 'en', name: 'English', dir: 'ltr' }, { tag: 'ar-EG', name: 'العربية', dir: 'rtl' }]);
    rmSync(at('lang/index.json'));
    // A language with a text that is missing is no reason to stop, and the deploy names the text.
    writeFileSync(at('lang/tlh.json'), JSON.stringify({ tag: 'tlh', name: 'Klingon', dir: 'ltr' }));
    assert.equal(errors().status, 0);
    assert.match(errors().stdout, /^tlh\.json form\.send is missing$/m);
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
    assert.deepEqual(stderr.trim().split('\n').sort().map((line) => line.replace(/JSON, .*/, 'JSON')), ['public/a\\u{a}::error::b is not a file of the form', 'public/brand/logo.webp is not the file in brand/', 'public/brand/notes.txt is not a file of the form',
      'public/brand/quicksand.woff2 is missing', 'public/favicon.ico is missing', 'public/lang/notes.txt is not a file of the form', 'public/lang/tlh.json is not JSON']);
    assert.equal(existsSync(at('lang/index.json')), false);
  } finally {
    rmSync(scratch, { recursive: true });
  }
});

test('the page takes its look from its own host, and its policy lets it', () => {
  const page = read('../public/index.html');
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

test('ids, addresses and receipts run left to right in the form, and notes follow their own text', () => {
  const page = read('../public/index.html');
  const tag = (id: string) => new RegExp(`<[a-z]+ id="${id}"[^>]*>`).exec(page)![0];
  for (const id of ['thing', 'collection', 'contact', 'own-thing', 'own-receipt', 'receipt']) assert.match(tag(id), / dir="ltr"/, id);
  assert.match(tag('notes'), / dir="auto"/);
  const codes = page.match(/<code[^>]*>/g)!;
  assert.ok(codes.length > 0);
  for (const code of codes) assert.match(code, /^<code dir="ltr"/);
});

test('the Worker keeps no log', () => {
  assert.match(read('../wrangler.toml'), /^\[observability\]\nenabled = false$/m);
  assert.doesNotMatch(read('../wrangler.toml'), /enabled = true|logpush|tail_consumers/);
});

test('only an https address in the link of an app becomes a link in the form', () => {
  const open = (address: string) => openPage({ hash: `#collection=${encodeURIComponent(address)}` }).at('look');
  assert.deepEqual([open(good.collection).hidden, open(good.collection).href], [false, good.collection]);
  for (const address of ['javascript:alert(1)', 'http://data.example.org/collection.json', 'data:text/html,x', '//data.example.org/', ' ', 'https://']) {
    assert.deepEqual([open(address).hidden, open(address).href], [true, undefined], address);
  }
});

test('a bad request never reaches Turnstile or the database', async () => {
  const { env, count, asked } = setup();
  const { calls, fetcher } = net();
  for (const origin of ['https://evil.example', 'null', null, `http://${HOST}`]) {
    assert.deepEqual(await send(env, post(good, origin), fetcher), [403, { error: 'origin' }]);
  }
  assert.deepEqual(await send(env, post('{'), fetcher), [400, { error: 'input', fields: ['body'] }]);
  assert.deepEqual(await send(env, post(`${JSON.stringify(good)}${' '.repeat(9000)}`), fetcher), [400, { error: 'input', fields: ['body'] }]);
  // The length alone is enough to stop it, before the body is read.
  const large = { method: 'POST', url: `https://${HOST}/v1/registrations`, headers: new Headers({ origin: `https://${HOST}`, 'content-length': '8193' }), get body() { return assert.fail('read'); } };
  assert.equal((await send(env, large as any, fetcher))[0], 400);
  for (const method of ['GET', 'DELETE']) {
    for (const receipt of ['x', HASH, `${RECEIPT}A`, RECEIPT.slice(4)]) assert.deepEqual(await send(env, own(method, receipt), fetcher), [404, { error: 'not found' }]);
    assert.equal((await send(env, new Request(`https://${HOST}/v1/registrations/${THING}`, { method }), fetcher))[0], 404);
    assert.equal((await send(env, own(method, RECEIPT, 'x'), fetcher))[0], 404);
  }
  assert.equal((await send(env, job('x.y.z'), fetcher))[0], 401);
  assert.deepEqual([calls.length, count(), asked.length], [0, 0, 0]);
});

test('a wrong receipt costs one read and no write, and no read has the contact', async () => {
  const { env, asked } = setup();
  await send(env, post(good));
  for (const method of ['GET', 'DELETE']) {
    asked.length = 0;
    assert.equal((await send(env, own(method, OTHER)))[0], 404);
    assert.deepEqual(asked, ['SELECT receipt, state, pull, invalid_day FROM registration WHERE thing = ?']);
  }
  await send(env, post(good));
  await send(env, own('GET', RECEIPT));
  await send(env, job(await sign(NOW)));
  await send(env, own('DELETE', RECEIPT));
  for (const sql of asked.filter((s) => s.startsWith('SELECT'))) assert.doesNotMatch(sql, /contact|\*/);
});

test('a failed challenge, or one for another host or action, reads and stores nothing', async () => {
  const { env, count, asked } = setup();
  for (const answer of [{ success: false }, { ...PASS, success: 'true' }, { ...PASS, hostname: 'evil.example' }, { ...PASS, action: 'login' }, {}]) {
    assert.deepEqual(await send(env, post(good), net(answer).fetcher), [403, { error: 'challenge' }]);
  }
  assert.deepEqual([count(), asked.length], [0, 0]);
});

test('a repeat is safe, a change needs the same receipt and another receipt gets nothing', async () => {
  const { db, env, count } = setup();
  const { calls, fetcher } = net();
  const waiting = { thing: THING, state: 'waiting', pull_url: null };
  assert.deepEqual(await send(env, post(good), fetcher), [202, waiting]);
  assert.deepEqual(await send(env, post(good), fetcher), [202, waiting]);
  assert.deepEqual(await send(env, post({ ...good, receipt: OTHER }), fetcher), [409, { error: 'registered' }]);
  assert.deepEqual(await send(env, post({ ...good, contact: 'new@example.org' }), fetcher), [202, waiting]);
  assert.equal((db.prepare('SELECT contact FROM registration').get() as any).contact, 'new@example.org');
  assert.ok(calls.every(({ url }) => url.startsWith('https://challenges.cloudflare.com/')), 'the submitted URL is never fetched');
  assert.equal(count(), 1);
});

test('no answer depends on whether a sent contact is the stored one', async () => {
  const states: [string, any, [number, any]][] = [
    ['waiting', undefined, [202, { thing: THING, state: 'waiting', pull_url: null }]],
    ['refused', undefined, [202, { thing: THING, state: 'waiting', pull_url: null }]],
    ['review', 7, [409, { error: 'in_review' }]],
    ['listed', 7, [409, { error: 'in_review' }]],
    ...['outdated', 'replaced', 'removing'].map((state): [string, any, [number, any]] => [state, 7, [409, { error: 'in_review' }]]),
  ];
  for (const [state, pull, wanted] of states) {
    for (const body of [good, hashed()]) {
      for (const contact of [EMAIL, 'guess@example.org']) {
        const { db, env, asked } = setup();
        await send(env, post(good));
        db.prepare('UPDATE registration SET state = ?, pull = ?').run(state, pull ?? null);
        const before = JSON.stringify(db.prepare('SELECT * FROM registration').get());
        asked.length = 0;
        // Without a passed challenge nothing is even read.
        assert.deepEqual(await send(env, post({ ...body, contact }), net({ success: false }).fetcher), [403, { error: 'challenge' }]);
        assert.deepEqual([asked.length, JSON.stringify(db.prepare('SELECT * FROM registration').get())], [0, before]);
        assert.deepEqual(await send(env, post({ ...body, contact })), wanted, `${state} ${contact}`);
      }
    }
  }
});

test('two requests at once cannot take the row of another receipt', async () => {
  // The row appears, or changes its owner, between the read and the write.
  for (const [request, before] of [[post(good), 0], [own('DELETE', RECEIPT), 1]] as [Request, number][]) {
    const { db, env, hook } = setup();
    if (before) await send(env, post(good));
    hook.afterRead = () => {
      hook.afterRead = undefined;
      db.exec('DELETE FROM registration');
      db.prepare("INSERT INTO registration VALUES (?, 'u', 'other@example.org', NULL, 'v', 'other', 'waiting', NULL, NULL, NULL, 0, 0, 'v', ?, ?, ?)").run(THING, NOW, NOW, NOW);
    };
    assert.ok((await send(env, request))[0] >= 400);
    const { receipt, contact, state } = db.prepare('SELECT * FROM registration').get() as any;
    assert.deepEqual([receipt, contact, state], ['other', 'other@example.org', 'waiting']);
  }
});

const schema = new Ajv({ allowUnionTypes: true }).compile(JSON.parse(read('../registration.schema.json')));
const HASH = createHash('sha256').update(RECEIPT).digest('hex');
const hashed = ({ receipt: _, ...rest } = good, receipt_hash: unknown = HASH) => ({ ...rest, receipt_hash });

test('the schema of a registration accepts what the Worker accepts', () => {
  for (const body of [good, { ...good, consent: ARABIC }, { ...good, notes: 'On the roof' }, { ...good, notes: null }, hashed()]) {
    assert.deepEqual([check(body).ok, schema(body)], [true, true]);
  }
  assert.deepEqual(JSON.parse(read('../registration.schema.json')).properties.consent.enum, Object.keys(CONSENTS));
  assert.deepEqual(JSON.parse(read('../registration.schema.json')).properties.collection.pattern, JSON.parse(read('../../schema/entry.schema.json')).properties.collection.pattern);
});

test('a client that keeps its receipt sends the hash, and the receipt alone opens the row', async () => {
  const { db, env } = setup();
  assert.equal((await send(env, post(hashed())))[0], 202);
  assert.equal((db.prepare('SELECT receipt FROM registration').get() as any).receipt, HASH);
  assert.equal((await send(env, own('GET', RECEIPT)))[1].state, 'waiting');
  for (const method of ['GET', 'DELETE']) assert.equal((await send(env, own(method, HASH)))[0], 404, 'the hash opens nothing');
  assert.equal((await send(env, post(good)))[0], 202, 'the text and its hash are the same receipt');
  assert.equal((await send(env, post(hashed(good, 'a'.repeat(64)))))[0], 409);
  assert.equal((await send(env, own('DELETE', RECEIPT)))[1].state, 'removing');
});

const b64hash = createHash('sha256').update(RECEIPT).digest('base64url');
for (const [what, body, fields] of [
  ['a hex hash in receipt', { ...good, receipt: HASH }, ['receipt']],
  ['an upper case hex hash in receipt', { ...good, receipt: HASH.toUpperCase() }, ['receipt']],
  ['a base64url hash in receipt', { ...good, receipt: b64hash }, ['receipt']],
  ['a base64 hash with padding in receipt', { ...good, receipt: `${b64hash}=` }, ['receipt']],
  ['a receipt without its prefix', { ...good, receipt: RECEIPT.slice(4) }, ['receipt']],
  ['a prefix in upper case', { ...good, receipt: RECEIPT.replace('osr', 'OSR') }, ['receipt']],
  ['a prefix before a hex hash', { ...good, receipt: `osr_${HASH}` }, ['receipt']],
  ['a receipt that is one short', { ...good, receipt: RECEIPT.slice(0, -1) }, ['receipt']],
  ['a receipt that is one long', { ...good, receipt: `${RECEIPT}A` }, ['receipt']],
  ['a receipt with a wrong character', { ...good, receipt: RECEIPT.replace('canary', 'can+ry') }, ['receipt']],
  ['a receipt with a line break', { ...good, receipt: `${RECEIPT}\n` }, ['receipt']],
  ['a receipt that is a list', { ...good, receipt: [RECEIPT] }, ['receipt']],
  ['a receipt in receipt_hash', hashed(good, RECEIPT), ['receipt_hash']],
  ['a base64url hash in receipt_hash', hashed(good, b64hash), ['receipt_hash']],
  ['an upper case hash', hashed(good, HASH.toUpperCase()), ['receipt_hash']],
  ['a short hash', hashed(good, HASH.slice(1)), ['receipt_hash']],
  ['a hash with a space', hashed(good, `${HASH} `), ['receipt_hash']],
  ['a hash with a prefix', hashed(good, `sha256:${HASH}`), ['receipt_hash']],
  ['a hash that is null', hashed(good, null), ['receipt_hash']],
  ['both', { ...good, receipt_hash: HASH }, ['receipt', 'receipt_hash']],
  ['none', { ...good, receipt: undefined }, ['receipt']],
] as [string, any, string[]][]) {
  test(`a registration with ${what} is refused`, () => {
    assert.deepEqual(check(body), { ok: false, fields });
    assert.equal(schema(body), false);
  });
}

test('the example hash in the docs is right', () => {
  assert.ok(read('../../docs/intake.md').includes(createHash('sha256').update(`osr_${'A'.repeat(43)}`).digest('hex')));
});

test('a refused Thing has no contact, one that is waiting, in review or listed has', async () => {
  const { db, env } = setup();
  const contact = () => (db.prepare('SELECT contact FROM registration').get() as any).contact;
  await send(env, post(good));
  await report(env, db, 'refused');
  assert.equal(contact(), null);
  await send(env, post(good));
  await report(env, db, 'review', 7);
  assert.equal(contact(), EMAIL);
  await report(env, db, 'listed', 7);
  assert.equal(contact(), EMAIL);
  // Each of these can turn back into listed.
  for (const state of ['replaced', 'outdated', 'replaced', 'listed']) {
    assert.deepEqual(await report(env, db, state), { applied: true });
    assert.equal(contact(), EMAIL, state);
  }
});

test('only the hash of the receipt is stored', async () => {
  const { db, env } = setup();
  await send(env, post(good));
  const row = JSON.stringify(db.prepare('SELECT * FROM registration').get());
  assert.ok(!row.includes(RECEIPT) && !row.includes(TOKEN));
});

test('the version that was sent is the one that is stored, and an unknown one reaches nothing', async () => {
  const { db, env, asked } = setup();
  const stored = () => (db.prepare('SELECT consent FROM registration').get() as any)?.consent;
  assert.deepEqual(await send(env, post({ ...good, consent: '2026-12-25-fr' })), [400, { error: 'input', fields: ['consent'] }]);
  assert.deepEqual(asked, []);
  // A repeat stores the text the person read last.
  for (const consent of [ARABIC, CONSENT, ARABIC]) {
    assert.equal((await send(env, post({ ...good, consent })))[0], 202);
    assert.equal(stored(), consent);
  }
});

test('a refused Thing can be sent again', async () => {
  const { db, env } = setup();
  await send(env, post(good));
  await report(env, db, 'refused');
  assert.equal((await send(env, own('GET', RECEIPT)))[1].state, 'refused');
  assert.equal((await send(env, post(good), net({ success: false }).fetcher))[0], 403);
  assert.deepEqual((await send(env, post(good)))[1], { thing: THING, state: 'waiting', pull_url: null });
});

const fill = (db: any, n: number) => {
  for (let i = 0; i < n; i += 1) {
    db.prepare("INSERT INTO registration VALUES (?, 'u', 'c', NULL, 'v', 'r', 'waiting', NULL, NULL, NULL, 0, 0, 'v', ?, ?, ?)").run(`${String(i).padStart(8, '0')}-0000-4000-8000-000000000000`, NOW, NOW, NOW);
  }
};
test('the queue has a limit, and a waiting row can still be corrected when it is full', async () => {
  const { db, env, count } = setup();
  fill(db, MAX_WAITING - 1);
  assert.equal((await send(env, post(good)))[0], 202);
  assert.deepEqual(await send(env, post({ ...good, thing: OTHER_THING, collection: addressOf(OTHER_THING) })), [503, { error: 'full' }]);
  assert.equal((await send(env, post({ ...good, notes: 'corrected' })))[0], 202);
  assert.equal(count(), MAX_WAITING);
  // One that is taken back keeps its place until the daily job ends it, so nobody can make the table grow that way.
  assert.equal((await send(env, own('DELETE', RECEIPT)))[1].state, 'removing');
  assert.equal((await send(env, post({ ...good, thing: OTHER_THING, collection: addressOf(OTHER_THING) })))[0], 503);
  db.exec("UPDATE registration SET listed_pull = 7 WHERE state = 'removing'");
  assert.equal((await send(env, post({ ...good, thing: OTHER_THING, collection: addressOf(OTHER_THING) })))[0], 202);
});
const OTHER_THING = THING.replace('3f', '4f');

test('the Worker ends no row by its age, since only the daily job knows what is on main', async () => {
  const { db, env, count } = setup();
  fill(db, 4);
  const later = NOW + 1000 * 86_400;
  assert.equal((await send(env, job(await sign(later)), net().fetcher, later))[1].registrations.length, 4);
  assert.equal((await send(env, post(good), net().fetcher, later))[0], 202);
  assert.equal(count(), 5);
});

const bad: [string, () => Promise<string>][] = [
  ['with the signature of another token', async () => {
    const [head, , signature] = (await sign(NOW, { exp: NOW + 1 })).split('.');
    return [head, (await sign(NOW)).split('.')[1], signature].join('.');
  }],
  ['that is no token', async () => 'x.y.z'],
  ['that is a receipt', async () => RECEIPT],
  ['with alg none', () => sign(NOW, {}, { alg: 'none' })],
  ['with a key GitHub does not have', () => sign(NOW, {}, { kid: 'k2' })],
  ['of another repository', () => sign(NOW, { repository_id: '43' })],
  ['with no repository id', () => sign(NOW, { repository_id: undefined })],
  ['for another audience', () => sign(NOW, { aud: 'https://github.com/login/oauth' })],
  ['for more than one audience', () => sign(NOW, { aud: [`https://${HOST}`] })],
  ['of a pull request', () => sign(NOW, { event_name: 'pull_request' })],
  ['of a push', () => sign(NOW, { event_name: 'push' })],
  ['of another ref', () => sign(NOW, { ref: 'refs/heads/intake' })],
  ['of another workflow file', () => sign(NOW, { workflow_ref: REF.replace('daily', 'validate') })],
  ['of the same file on another branch', () => sign(NOW, { workflow_ref: REF.replace('main', 'x') })],
  ['of another environment', () => sign(NOW, { environment: 'github-pages' })],
  ['with no environment', () => sign(NOW, { environment: undefined })],
  ['that is expired', () => sign(NOW, { exp: NOW })],
  ['that is not valid yet', () => sign(NOW, { nbf: NOW + 120 })],
  ['of another issuer', () => sign(NOW, { iss: 'https://evil.example' })],
];
for (const [what, make] of bad) {
  test(`the job route refuses a token ${what}`, async () => {
    const { db, env } = setup();
    await send(env, post(good));
    const { version } = db.prepare('SELECT version FROM registration').get() as any;
    const jwt = await make();
    assert.deepEqual(await send(env, job(jwt)), [401, { error: 'not allowed' }]);
    assert.deepEqual(await send(env, job(jwt, { thing: THING, version, state: 'refused' })), [401, { error: 'not allowed' }]);
    assert.equal((db.prepare('SELECT state FROM registration').get() as any).state, 'waiting');
  });
}
test('the token of the job that reads gets the rows and can report nothing', async () => {
  const { db, env } = setup();
  await send(env, post(good));
  const { version } = db.prepare('SELECT version FROM registration').get() as any;
  const jwt = await sign(NOW, { environment: 'intake-read' });
  assert.equal((await send(env, job(jwt)))[1].registrations.length, 1);
  assert.deepEqual(await send(env, job(jwt, { thing: THING, version, state: 'refused' })), [401, { error: 'not allowed' }]);
  assert.equal((db.prepare('SELECT state FROM registration').get() as any).state, 'waiting');
});

test('the keys of GitHub are kept for a short time, and an unknown key id asks again', async () => {
  const { env } = setup();
  const { calls, fetcher } = net();
  const keys = noKeys();
  const ask = async (now: number, header = {}, from = fetcher) => (await send(env, job(await sign(now, {}, header)), from, now, keys))[0];
  assert.deepEqual([await ask(NOW), await ask(NOW + 599), calls.length], [200, 200, 1]);
  assert.deepEqual([await ask(NOW + 600), calls.length], [200, 2]);
  // A new key is found at once, but unknown key ids cannot make the Worker ask GitHub all the time.
  assert.deepEqual([await ask(NOW + 610, { kid: 'k2' }), calls.length], [401, 2]);
  const rotated = net(PASS, [{ ...jwk, kid: 'k2' }]);
  assert.deepEqual([await ask(NOW + 630, { kid: 'k2' }, rotated.fetcher), rotated.calls.length], [200, 1]);
  assert.equal(await ask(NOW + 640, { kid: 'k1' }, rotated.fetcher), 401);
});

test('an answer without a usable key is not kept, and failed questions keep the limit too', async () => {
  const { env } = setup();
  const good = JSON.stringify({ keys: [jwk] });
  for (const body of ['{}', '{"keys":null}', '{"keys":{}}', '{"keys":[]}', '{"keys":[null,{"kid":"k1","kty":"EC"},{"kid":"k1","kty":"RSA"}]}', '[]', 'null', 'x', undefined]) {
    const keys = noKeys();
    let calls = 0;
    let answer = body;
    const fetcher = (async () => {
      calls += 1;
      return new Response(answer ?? good, { status: answer === undefined ? 503 : 200 });
    }) as typeof fetch;
    const ask = async (now: number) => (await send(env, job(await sign(now)), fetcher, now, keys))[0];
    assert.deepEqual([await ask(NOW), await ask(NOW + 1), await ask(NOW + 29), calls], [401, 401, 401, 1], body);
    assert.deepEqual([keys.list, keys.at], [[], 0]);
    // GitHub answers well again, and the same running copy of the Worker goes on.
    answer = good;
    assert.deepEqual([await ask(NOW + 30), calls], [200, 2], body);
    // Good keys survive an odd answer, but not their time.
    answer = '{}';
    assert.deepEqual([await ask(NOW + 100), calls], [200, 2]);
    assert.deepEqual([await ask(NOW + 30 + 600), await ask(NOW + 30 + 601), calls], [401, 401, 3]);
  }
});

test('a request that comes while GitHub is asked for the keys waits for that answer', async () => {
  const { env } = setup();
  for (const [status, wanted] of [[200, 200], [503, 401]]) {
    const keys = noKeys();
    let calls = 0;
    let answer = () => {};
    const open = new Promise<void>((done) => { answer = done; });
    const fetcher = (async () => { calls += 1; await open; return Response.json({ keys: [jwk] }, { status }); }) as typeof fetch;
    const asked = [NOW, NOW, NOW + 1].map(async (now) => (await send(env, job(await sign(now)), fetcher, now, keys))[0]);
    await new Promise((done) => { setTimeout(done, 50); });
    answer();
    assert.deepEqual([await Promise.all(asked), calls], [[wanted, wanted, wanted], 1]);
    assert.equal(keys.asking, undefined);
  }
});

test('a request does not wait for ever for a question that never ends', async (t) => {
  const { env } = setup();
  const keys = { ...noKeys(), tried: NOW, asking: new Promise<void>(() => {}) };
  const request = job(await sign(NOW));
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const answer = send(env, request, net().fetcher, NOW, keys);
  for (let n = 0; n < 20; n += 1) await new Promise((done) => { setImmediate(done); });
  t.mock.timers.tick(10_000);
  assert.equal((await answer)[0], 401);
});

test('the keys come only from GitHub itself, never through a redirect', async () => {
  const { env } = setup();
  const { calls, fetcher } = net();
  assert.equal((await send(env, job(await sign(NOW)), fetcher))[0], 200);
  assert.deepEqual(calls.map(({ url, redirect }) => [url, redirect]), [['https://token.actions.githubusercontent.com/.well-known/jwks', 'manual']]);
  const moved = (async () => Response.json({ keys: [jwk] }, { status: 302, headers: { location: 'https://evil.example/' } })) as typeof fetch;
  assert.equal((await send(env, job(await sign(NOW)), moved))[0], 401);
});

test('the job route fails closed when the keys or the settings are missing', async () => {
  const { env } = setup();
  const jwt = await sign(NOW);
  assert.equal((await send(env, job(jwt)))[0], 200);
  assert.equal((await send(env, job(jwt), net(PASS, []).fetcher))[0], 401);
  assert.equal((await send(env, job(jwt), (async () => Response.json({ keys: [jwk] }, { status: 500 })) as typeof fetch))[0], 401);
  assert.equal((await send(env, new Request(`https://${HOST}/v1/job`)))[0], 401);
  // A setting that is missing must not match a claim that is missing.
  for (const [name, claim] of [['REPOSITORY_ID', { repository_id: undefined }], ['WORKFLOW_REF', { workflow_ref: undefined }], ['ENVIRONMENT', { environment: undefined }],
    ['READ_ENVIRONMENT', { environment: undefined }], ['HOSTNAME', { aud: 'https://undefined' }]] as [string, object][]) {
    assert.equal((await send({ ...env, [name]: undefined } as any, job(await sign(NOW, claim))))[0], 401, name);
  }
});

test('the job reads all rows in pages, and never a contact or a receipt', async () => {
  const { db, env, asked } = setup();
  fill(db, 250);
  await send(env, post({ ...good, notes: 'On the roof' }));
  db.exec("UPDATE registration SET state = 'listed' WHERE receipt = 'r'");
  assert.equal((await send(env, post({ ...good, notes: 'On the roof' })))[0], 202);
  const first = (await send(env, job(await sign(NOW))))[1].registrations;
  const second = (await send(env, job(await sign(NOW), undefined, `?after=${first.at(-1).thing}`)))[1].registrations;
  assert.deepEqual([first.length, second.length], [200, 51]);
  assert.deepEqual(Object.keys(second.at(-1)).sort(), ['changed', 'collection', 'created', 'invalid_day', 'listed_collection', 'listed_pull', 'notes', 'pull', 'sent', 'silent', 'state', 'thing', 'version']);
  assert.equal(second.at(-1).thing, THING);
  // The next page starts after the last row of this one, so a page without an order could leave rows out.
  assert.match(asked.at(-1)!, /WHERE thing > \? ORDER BY thing LIMIT 200$/);
  assert.equal((await send(env, job(await sign(NOW), undefined, '?after=x')))[0], 400);
});

test('a report counts only for the version and the state the job read', async () => {
  const { db, env } = setup();
  await send(env, post(good));
  const { version } = db.prepare('SELECT version FROM registration').get() as any;
  await send(env, post({ ...good, notes: 'changed' }));
  assert.deepEqual(await report(env, db, 'review', 7, version), { applied: false });
  assert.deepEqual(await report(env, db, 'removing', 7), { applied: false }, 'only the owner starts a removal');
  assert.deepEqual(await report(env, db, 'removed'), { applied: false }, 'a waiting row is never deleted');
  assert.deepEqual(await report(env, db, 'waiting'), { applied: true }, 'the store answered and there was no room');
  assert.deepEqual(await report(env, db, 'review', 7), { applied: true });
  for (const body of [{ thing: THING, version, state: 'other' }, { thing: THING, version, state: 'toString' }, { thing: 'x', version, state: 'review' },
    { thing: THING, version, state: 'review', pull: '7' }, { thing: THING, version, state: 'review', pull: 1e9 + 1 }, { thing: THING, version, state: 'listed', listed_pull: '7' }, { thing: THING, version, state: 'listed', listed_collection: 'x' }, { thing: THING, version, state: 'listed', listed_collection: `${good.collection}?x` }, { thing: THING, version, state: 'listed', listed_collection: [good.collection] }, { thing: THING, version, state: 'waiting', silent: '1' }, ...['1', -1, 1.5, null, 1_000_001].map((invalid_day) => ({ thing: THING, version, state: 'waiting', invalid_day })), { thing: THING, state: 'review' }, []]) {
    assert.deepEqual(await send(env, job(await sign(NOW), body)), [400, { error: 'input' }]);
  }
});

test('the days a store is silent are kept with the row, and a good answer or a new registration clears them', async () => {
  const { db, env } = setup();
  await send(env, post(good));
  const say = async (body: object) => {
    const { version } = db.prepare('SELECT version FROM registration').get() as any;
    await send(env, job(await sign(NOW), { thing: THING, version, state: 'waiting', ...body }));
    return (db.prepare('SELECT silent FROM registration').get() as any).silent;
  };
  assert.deepEqual([await say({ silent: 3 }), await say({}), await say({ silent: 5 })], [3, 0, 5]);
  await send(env, post(good));
  assert.equal((db.prepare('SELECT silent FROM registration').get() as any).silent, 0);
});

test('only the owner moves the time the row was sent, and a day up to the limit is taken', async () => {
  const { db, env } = setup();
  const times = () => ({ ...db.prepare('SELECT created, sent, changed, invalid_day FROM registration').get() as any });
  await send(env, post(good));
  const { version } = db.prepare('SELECT version FROM registration').get() as any;
  await send(env, job(await sign(NOW + 60), { thing: THING, version, state: 'waiting', invalid_day: 1_000_000 }), undefined, NOW + 60);
  assert.deepEqual(times(), { created: NOW, sent: NOW, changed: NOW + 60, invalid_day: 1_000_000 });
  await send(env, post(good), undefined, NOW + 120);
  assert.deepEqual(times(), { created: NOW, sent: NOW + 120, changed: NOW + 120, invalid_day: 0 });
});

test('the owner sees that a failed check gets a second look, until a good check, a new registration or a removal', async () => {
  const { db, env } = setup();
  const waiting = { thing: THING, state: 'waiting', pull_url: null };
  const say = async (state: string, body: object = {}) => {
    const { version } = db.prepare('SELECT version FROM registration').get() as any;
    assert.deepEqual(await send(env, job(await sign(NOW), { thing: THING, version, state, ...body })), [200, { applied: true }]);
  };
  const seen = async () => (await send(env, own('GET', RECEIPT)))[1];
  await send(env, post(good));
  assert.deepEqual(await seen(), waiting);
  await say('waiting', { invalid_day: 20_000 });
  assert.deepEqual(await seen(), { ...waiting, second_look: true });
  await say('waiting');
  assert.deepEqual(await seen(), waiting, 'a good check');
  await say('waiting', { invalid_day: 20_000 });
  assert.deepEqual(await send(env, post(good)), [202, waiting], 'a new registration');
  assert.deepEqual(await seen(), waiting);
  await say('waiting', { invalid_day: 20_000 });
  assert.deepEqual((await send(env, own('DELETE', RECEIPT)))[1], { ...waiting, state: 'removing' });
});

test('the page says when a Thing waits for a second look, and when there were too many requests', async () => {
  const told = async (answer: object, status = 200) => {
    const { at } = openPage({ api: () => Response.json(answer, { status }) });
    at('own-thing').value = THING;
    at('own-receipt').value = RECEIPT;
    at('manage').on.submit({ preventDefault: () => {} });
    await settle();
    return at('message').textContent;
  };
  assert.match(await told({ state: 'waiting', second_look: true }), /failed\. It is checked again on another day/);
  assert.match(await told({ state: 'waiting' }), /^Received\. The daily job/);
  assert.match(await told({ error: 'slow' }, 429), /^Too many requests from your network\. Wait a minute/);
});

test('the owner follows the state and removes the Thing with the receipt', async () => {
  const { db, env, count } = setup();
  await send(env, post(good));
  assert.deepEqual(await report(env, db, 'review', 7), { applied: true });
  const pull_url = 'https://github.com/walkthru-earth/opensensor-registry/pull/7';
  assert.deepEqual(await send(env, own('GET', RECEIPT)), [200, { thing: THING, state: 'review', pull_url }]);
  assert.equal((await send(env, own('GET', RECEIPT, THING.toUpperCase())))[0], 200);
  for (const method of ['GET', 'DELETE']) {
    assert.deepEqual(await send(env, own(method, OTHER)), [404, { error: 'not found' }]);
    assert.deepEqual(await send(env, own(method, RECEIPT, OTHER_THING)), [404, { error: 'not found' }]);
  }
  await report(env, db, 'listed', 7, undefined, 7);
  const { version } = db.prepare('SELECT version FROM registration').get() as any;
  assert.deepEqual(await send(env, own('DELETE', RECEIPT)), [202, { thing: THING, state: 'removing', pull_url: null }]);
  assert.equal((db.prepare('SELECT contact FROM registration').get() as any).contact, null);
  assert.deepEqual(await report(env, db, 'removed', undefined, version), { applied: false }, 'a late report does not undo a removal');
  await report(env, db, 'removing', 9);
  assert.deepEqual({ ...db.prepare('SELECT pull, listed_pull FROM registration').get() as any }, { pull: 9, listed_pull: 7 });
  assert.match((await send(env, own('DELETE', RECEIPT)))[1].pull_url, /\/9$/);
  await report(env, db, 'removed');
  assert.equal(count(), 0);
  assert.equal((await send(env, own('GET', RECEIPT)))[0], 404);
});

test('a Thing that is taken back never shows as removed before the daily job looked at main', async () => {
  for (const state of ['waiting', 'refused', 'review', 'listed', 'outdated', 'replaced']) {
    const { db, env } = setup();
    await send(env, post(good));
    db.prepare('UPDATE registration SET state = ?').run(state);
    assert.deepEqual(await send(env, own('DELETE', RECEIPT)), [202, { thing: THING, state: 'removing', pull_url: null }]);
    assert.equal((db.prepare('SELECT contact FROM registration').get() as any).contact, null, 'the contact goes at once');
    assert.equal((await send(env, own('GET', RECEIPT)))[1].state, 'removing');
    await report(env, db, 'removed');
    assert.equal((await send(env, own('GET', RECEIPT)))[0], 404);
  }
});

test('no secret, token, receipt or email reaches a response, the job or a log, also when a service fails', async (t) => {
  const seen: string[] = [];
  for (const name of ['log', 'info', 'warn', 'error', 'debug'] as const) t.mock.method(console, name, (...a: unknown[]) => { seen.push(inspect(a)); });
  const { env } = setup();
  const leaky = (async (_: any, init: any) => { throw new Error(`failed with ${init?.body}`); }) as typeof fetch;
  const brokenDb = { ...env, DB: { prepare: () => { throw new Error(`${SECRET} ${EMAIL}`); } } } as Env;
  const statuses: number[] = [];
  for (const [request, e, f] of [
    [post(good), env, net().fetcher], [post({ ...good, receipt: OTHER }), env, net().fetcher], [post({ ...good, thing: EMAIL }), env, net().fetcher],
    [post({ ...good, notes: 'x' }), env, net({ success: false, echo: SECRET }).fetcher], [post({ ...good, notes: 'x' }), env, leaky], [post(good), brokenDb, net().fetcher],
    [job('x.y.z'), env, net().fetcher], [job(await sign(NOW)), env, net().fetcher], [job(await sign(NOW)), brokenDb, net().fetcher],
    [new Request(`https://${HOST}/v1/x`), env, net().fetcher], [own('GET', RECEIPT), env, net().fetcher], [own('DELETE', RECEIPT), env, net().fetcher],
  ] as [Request, Env, typeof fetch][]) {
    const response = await handle(request, e, f, NOW, noKeys());
    statuses.push(response.status);
    seen.push(await response.text(), inspect([...response.headers]));
  }
  assert.deepEqual(statuses, [202, 409, 400, 403, 503, 503, 401, 200, 503, 404, 200, 202]);
  for (const canary of [SECRET, TOKEN, EMAIL, RECEIPT]) assert.ok(!seen.join('\n').includes(canary), `${canary} leaked`);
  assert.equal(seen.filter((s) => s.includes('intake failed')).length, 3);
});

test('too many requests from one address stop before Turnstile and the database', async () => {
  const { env, asked, limit } = setup();
  const { calls, fetcher } = net();
  limit.success = false;
  for (const request of [post(good), own('GET', RECEIPT), own('DELETE', RECEIPT)]) {
    request.headers.set('cf-connecting-ip', '192.0.2.7');
    assert.deepEqual(await send(env, request, fetcher), [429, { error: 'slow' }]);
  }
  assert.deepEqual(limit.keys, ['192.0.2.7', '192.0.2.7', '192.0.2.7']);
  assert.deepEqual([asked, calls], [[], []]);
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
    const { env, asked, limit } = setup();
    limit.success = false;
    const request = own('GET', RECEIPT);
    if (address !== null) request.headers.set('cf-connecting-ip', address);
    assert.deepEqual(await send(env, request), [429, { error: 'slow' }], String(address));
    assert.deepEqual([limit.keys, asked], [[key], []], String(address));
  }
});

test('an address of more than 45 characters gets the shared key before any pattern runs', async (t) => {
  const { env, limit } = setup();
  const pattern = t.mock.method(RegExp.prototype, 'test');
  for (const address of ['1'.repeat(45), `${'1:'.repeat(22)}11`]) {
    const request = own('GET', RECEIPT);
    request.headers.set('cf-connecting-ip', address);
    await send(env, request);
    assert.equal(pattern.mock.calls.some((call) => call.arguments[0] === address), address.length <= 45, `${address.length} characters`);
  }
  assert.deepEqual(limit.keys, ['none', 'none']);
});

test('the IP address goes to the rate limit only', async (t) => {
  const seen: string[] = [];
  for (const name of ['log', 'info', 'warn', 'error', 'debug'] as const) t.mock.method(console, name, (...a: unknown[]) => { seen.push(inspect(a)); });
  const { db, env, limit } = setup();
  const { calls, fetcher } = net();
  const from = (request: Request) => { request.headers.set('cf-connecting-ip', '192.0.2.7'); return request; };
  const broken = { ...env, DB: { prepare: () => { throw new Error('x'); } } } as Env;
  for (const [request, e] of [[post(good), env], [own('GET', RECEIPT), env], [own('GET', RECEIPT), broken]] as [Request, Env][]) seen.push(inspect(await send(e, from(request), fetcher)));
  seen.push(inspect(calls, { depth: null }), JSON.stringify(db.prepare('SELECT * FROM registration').all()));
  assert.deepEqual(limit.keys, Array(3).fill('192.0.2.7'));
  assert.ok(seen.join().includes('intake failed') && seen.join().includes(THING));
  assert.ok(!seen.join().includes('192.0.2'));
});

test('wrangler.toml has the binding that the Worker asks, with the limit that the docs name', () => {
  const [, block] = /^\[\[ratelimits\]\]\n((?:[^\n[]+\n)+)/m.exec(read('../wrangler.toml'))!;
  assert.match(block, /^name = "LIMITER"$/m);
  const [, limit, period] = /^simple = \{ limit = (\d+), period = (\d+) \}$/m.exec(block)!;
  assert.ok(read('../../docs/intake.md').replace(/\s+/g, ' ').includes(`the binding \`LIMITER\` in \`wrangler.toml\`, ${limit} requests in ${period} seconds for each client`));
});

test('the rate limit leaves out the daily job', async () => {
  const { env, limit } = setup();
  limit.success = false;
  assert.equal((await send(env, job(await sign(NOW))))[0], 200);
  assert.deepEqual(limit.keys, []);
});

test('without the rate limit the form does not run', async () => {
  const { env, asked } = setup();
  assert.equal((await send({ ...env, LIMITER: undefined } as any, post(good)))[0], 503);
  assert.deepEqual(asked, []);
});
