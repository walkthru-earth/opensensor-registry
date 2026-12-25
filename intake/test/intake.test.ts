// The Worker with a real SQLite database and stand ins for Turnstile and GitHub. No network.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import Ajv from 'ajv/dist/2020.js';
import { inspect } from 'node:util';
import { check, COLLECTION, CONSENT, EMAIL_IN_NOTES, LIMITS } from '../src/check.ts';
import { KEEP, MAX_WAITING } from '../src/config.ts';
import { handle, type Env } from '../src/index.ts';
import { HOST, jwk, net, PASS, REF, SECRET, setup, sign } from './support.ts';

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
const send = async (env: Env, request: Request, fetcher = net().fetcher, now = NOW) => {
  const response = await handle(request, env, fetcher, now);
  return [response.status, await response.json()] as [number, any];
};
// What the daily job does with one row, with the version it read.
const report = async (env: Env, db: any, state: string, pull?: number, version?: string) => {
  const row = db.prepare('SELECT version FROM registration WHERE thing = ?').get(THING);
  return (await send(env, job(await sign(NOW), { thing: THING, version: version ?? row.version, state, pull })))[1];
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
  // A change of this text needs a new version, so that a row says what the person agreed to.
  assert.ok(page.includes('We keep your contact private. Only the registry maintainers can read it. We use it to reach you about this Thing. You can ask us to remove it at any time.'));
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
});

test('a deploy stops while a placeholder is left', () => {
  const { status, stderr } = spawnSync(process.execPath, [fileURLToPath(new URL('../ready.mjs', import.meta.url))], { encoding: 'utf8' });
  const left = /\[\[|replace-me/.test(read('../public/index.html') + read('../wrangler.toml'));
  assert.equal(status, left ? 1 : 0);
  if (left) assert.match(stderr, /still has/);
});

test('a bad request never reaches Turnstile or the database', async () => {
  const { env, count } = setup();
  const { calls, fetcher } = net();
  for (const origin of ['https://evil.example', 'null', null, `http://${HOST}`]) {
    assert.deepEqual(await send(env, post(good, origin), fetcher), [403, { error: 'origin' }]);
  }
  assert.deepEqual(await send(env, post('{'), fetcher), [400, { error: 'input', fields: ['body'] }]);
  assert.deepEqual(await send(env, post(`${JSON.stringify(good)}${' '.repeat(9000)}`), fetcher), [400, { error: 'input', fields: ['body'] }]);
  assert.deepEqual([calls.length, count()], [0, 0]);
});

test('a failed challenge, or one for another host or action, stores nothing', async () => {
  const { env, count } = setup();
  for (const answer of [{ success: false }, { ...PASS, success: 'true' }, { ...PASS, hostname: 'evil.example' }, { ...PASS, action: 'login' }, {}]) {
    assert.deepEqual(await send(env, post(good), net(answer).fetcher), [403, { error: 'challenge' }]);
  }
  assert.equal(count(), 0);
});

test('a repeat is safe, a change needs the same receipt and another receipt gets nothing', async () => {
  const { db, env, count } = setup();
  const { calls, fetcher } = net();
  const waiting = { thing: THING, state: 'waiting', pull_url: null };
  assert.deepEqual(await send(env, post(good), fetcher), [202, waiting]);
  // The token is used up, as after a lost answer.
  assert.deepEqual(await send(env, post(good), net({ success: false }).fetcher), [200, waiting]);
  assert.deepEqual(await send(env, post({ ...good, receipt: OTHER }), fetcher), [409, { error: 'registered' }]);
  assert.deepEqual(await send(env, post({ ...good, receipt: OTHER }), net({ success: false }).fetcher), [403, { error: 'challenge' }]);
  assert.equal((await send(env, post({ ...good, contact: 'new@example.org' }), fetcher))[0], 202);
  assert.equal((db.prepare('SELECT contact FROM registration').get() as any).contact, 'new@example.org');
  assert.ok(calls.every(({ url }) => url.startsWith('https://challenges.cloudflare.com/')), 'the submitted URL is never fetched');
  await report(env, db, 'review', 7);
  assert.deepEqual(await send(env, post(good), fetcher), [409, { error: 'in_review' }]);
  assert.equal((await send(env, post({ ...good, contact: 'new@example.org' }), fetcher))[0], 200);
  assert.equal(count(), 1);
});

const schema = new Ajv({ allowUnionTypes: true }).compile(JSON.parse(read('../registration.schema.json')));
const HASH = createHash('sha256').update(RECEIPT).digest('hex');
const hashed = ({ receipt: _, ...rest } = good, receipt_hash: unknown = HASH) => ({ ...rest, receipt_hash });

test('the schema of a registration accepts what the Worker accepts', () => {
  for (const body of [good, { ...good, notes: 'On the roof' }, { ...good, notes: null }, hashed()]) {
    assert.deepEqual([check(body).ok, schema(body)], [true, true]);
  }
  assert.deepEqual(JSON.parse(read('../registration.schema.json')).properties.collection.pattern, JSON.parse(read('../../schema/entry.schema.json')).properties.collection.pattern);
});

test('a client that keeps its receipt sends the hash, and the receipt alone opens the row', async () => {
  const { db, env } = setup();
  assert.equal((await send(env, post(hashed())))[0], 202);
  assert.equal((db.prepare('SELECT receipt FROM registration').get() as any).receipt, HASH);
  assert.equal((await send(env, own('GET', RECEIPT)))[1].state, 'waiting');
  for (const method of ['GET', 'DELETE']) assert.equal((await send(env, own(method, HASH)))[0], 404, 'the hash opens nothing');
  assert.equal((await send(env, post(good)))[0], 200, 'the text and its hash are the same receipt');
  assert.equal((await send(env, post(hashed(good, 'a'.repeat(64)))))[0], 409);
  assert.equal((await send(env, own('DELETE', RECEIPT)))[1].state, 'removed');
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

test('the retention in the docs is the one of the Worker', () => {
  const docs = read('../../docs/intake.md');
  for (const [state, seconds] of Object.entries(KEEP)) {
    const kept = new RegExp(`^\\| \`${state}\` \\|[^|]*\\| ([^|]*) \\|`, 'm').exec(docs)?.[1] ?? '';
    assert.equal(/^\d+ days$/.test(kept) ? Number.parseInt(kept, 10) * 86400 : null, seconds, state);
  }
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
});

test('only the hash of the receipt is stored', async () => {
  const { db, env } = setup();
  await send(env, post(good));
  const row = JSON.stringify(db.prepare('SELECT * FROM registration').get());
  assert.ok(!row.includes(RECEIPT) && !row.includes(TOKEN));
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
    db.prepare("INSERT INTO registration VALUES (?, 'u', 'c', NULL, 'v', 'r', 'waiting', NULL, 'v', ?)").run(`${String(i).padStart(8, '0')}-0000-4000-8000-000000000000`, NOW);
  }
};
test('the queue has a limit, and a waiting row can still be corrected when it is full', async () => {
  const { db, env, count } = setup();
  fill(db, MAX_WAITING - 1);
  assert.equal((await send(env, post(good)))[0], 202);
  assert.deepEqual(await send(env, post({ ...good, thing: OTHER_THING, collection: addressOf(OTHER_THING) })), [503, { error: 'full' }]);
  assert.equal((await send(env, post({ ...good, notes: 'corrected' })))[0], 202);
  assert.equal(count(), MAX_WAITING);
});
const OTHER_THING = THING.replace('3f', '4f');

test('waiting and refused rows go after 14 days, rows in review and listed rows stay', async () => {
  const { db, env, count } = setup();
  fill(db, 4);
  db.exec("UPDATE registration SET state = 'refused' WHERE thing LIKE '00000001%'");
  db.exec("UPDATE registration SET state = 'review' WHERE thing LIKE '00000002%'");
  db.exec("UPDATE registration SET state = 'listed' WHERE thing LIKE '00000003%'");
  const later = NOW + KEEP.waiting;
  assert.equal((await send(env, job(await sign(later)), net().fetcher, later))[1].registrations.length, 4);
  assert.equal((await send(env, job(await sign(later)), net().fetcher, later + 1))[1].registrations.length, 2);
  assert.equal((await send(env, post(good), net().fetcher, later + 1))[0], 202);
  assert.equal(count(), 3);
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
test('the job route fails closed when the keys or the settings are missing', async () => {
  const { env } = setup();
  const jwt = await sign(NOW);
  assert.equal((await send(env, job(jwt)))[0], 200);
  assert.equal((await send(env, job(jwt), net(PASS, []).fetcher))[0], 401);
  assert.equal((await send(env, job(jwt), (async () => Response.json({ keys: [jwk] }, { status: 500 })) as typeof fetch))[0], 401);
  assert.equal((await send(env, new Request(`https://${HOST}/v1/job`)))[0], 401);
  for (const name of ['REPOSITORY_ID', 'WORKFLOW_REF', 'ENVIRONMENT', 'HOSTNAME']) {
    assert.equal((await send({ ...env, [name]: undefined } as any, job(await sign(NOW, { environment: undefined, repository_id: undefined, workflow_ref: undefined }))))[0], 401);
  }
});

test('the job reads all rows in pages, and never a contact or a receipt', async () => {
  const { db, env } = setup();
  fill(db, 250);
  await send(env, post({ ...good, notes: 'On the roof' }));
  db.exec("UPDATE registration SET state = 'listed' WHERE receipt = 'r'");
  assert.equal((await send(env, post({ ...good, notes: 'On the roof' })))[0], 202);
  const first = (await send(env, job(await sign(NOW))))[1].registrations;
  const second = (await send(env, job(await sign(NOW), undefined, `?after=${first.at(-1).thing}`)))[1].registrations;
  assert.deepEqual([first.length, second.length], [200, 51]);
  assert.deepEqual(Object.keys(second.at(-1)).sort(), ['changed', 'collection', 'notes', 'pull', 'state', 'thing', 'version']);
  assert.equal(second.at(-1).thing, THING);
});

test('a report counts only for the version and the state the job read', async () => {
  const { db, env } = setup();
  await send(env, post(good));
  const { version } = db.prepare('SELECT version FROM registration').get() as any;
  await send(env, post({ ...good, notes: 'changed' }));
  assert.deepEqual(await report(env, db, 'review', 7, version), { applied: false });
  assert.deepEqual(await report(env, db, 'listed', 7), { applied: false }, 'a waiting row cannot be listed');
  assert.deepEqual(await report(env, db, 'review', 7), { applied: true });
  for (const body of [{ thing: THING, version, state: 'waiting' }, { thing: THING, version, state: 'toString' }, { thing: 'x', version, state: 'review' },
    { thing: THING, version, state: 'review', pull: '7' }, { thing: THING, state: 'review' }, []]) {
    assert.deepEqual(await send(env, job(await sign(NOW), body)), [400, { error: 'input' }]);
  }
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
  await report(env, db, 'listed', 7);
  const { version } = db.prepare('SELECT version FROM registration').get() as any;
  assert.deepEqual(await send(env, own('DELETE', RECEIPT)), [202, { thing: THING, state: 'removing', pull_url: null }]);
  assert.equal((db.prepare('SELECT contact FROM registration').get() as any).contact, null);
  assert.deepEqual(await report(env, db, 'removed', undefined, version), { applied: false }, 'a late report does not undo a removal');
  await report(env, db, 'removing', 9);
  assert.match((await send(env, own('DELETE', RECEIPT)))[1].pull_url, /\/9$/);
  await report(env, db, 'removed');
  assert.equal(count(), 0);
  assert.equal((await send(env, own('GET', RECEIPT)))[0], 404);
});

test('a waiting Thing is removed at once', async () => {
  const { env, count } = setup();
  await send(env, post(good));
  assert.deepEqual(await send(env, own('DELETE', RECEIPT)), [200, { thing: THING, state: 'removed', pull_url: null }]);
  assert.equal(count(), 0);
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
    const response = await handle(request, e, f, NOW);
    statuses.push(response.status);
    seen.push(await response.text(), inspect([...response.headers]));
  }
  assert.deepEqual(statuses, [202, 409, 400, 403, 503, 503, 401, 200, 503, 404, 200, 200]);
  for (const canary of [SECRET, TOKEN, EMAIL, RECEIPT]) assert.ok(!seen.join('\n').includes(canary), `${canary} leaked`);
  assert.equal(seen.filter((s) => s.includes('intake failed')).length, 3);
});
