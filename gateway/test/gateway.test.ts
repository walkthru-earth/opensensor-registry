// The Worker with a board and a source.coop of the tests. Nothing here reads the network outside of this computer.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, afterEach, test } from 'node:test';
import { encoded, kindOf } from '../src/files.ts';
import { handle } from '../src/index.ts';
import { masterOf, secretOf, versionOf } from '../src/keys.ts';
import { authorizationOf } from '../src/sigv4.ts';
import { HOST_FILE } from '../../scripts/store-upload.mjs';
import { loadScripts, loadSpec } from '../../scripts/lib/spec.mjs';
import {
  COLLECTION, CREATE, FOLDER, HOST, ITEM, MASTER, NOW, OTHER, OVERWRITE, PARQUET, SOURCE_KEY, THING, VERSION, amzDate, boardPut, collection, item, parquet, sign,
  startSource, type Change,
} from './support.ts';

const all: Awaited<ReturnType<typeof startSource>>[] = [];
const start = async () => { const source = await startSource(); all.push(source); return source; };
after(() => Promise.all(all.map(({ close }) => close())));

// What the Worker writes to its log, for the test on secrets.
const log: string[] = [];
const { error } = console;
console.error = (...args) => { log.push(args.join(' ')); };
after(() => { console.error = error; });

const codeOf = async (answer: Response) => [answer.status, /<Code>([^<]*)<\/Code>/.exec(await answer.text())?.[1]];
const refused = async (source: Awaited<ReturnType<typeof startSource>>, name: string, change: Change, status: number, code: string) => {
  assert.deepEqual(await codeOf(await source.send(name, change)), [status, code], JSON.stringify([name, change]).slice(0, 300));
};

// Pinned in tools/test_upload.cpp of opensensor-space-firmware at dc4aa399, test_requests and test_engine_static_keys. The
// second one is the first PUT of the engine to a generic store with path style, a Parquet of 2500 bytes.
const EMPTY = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
const PINNED = [
  {
    path: '/opensensor-test/air/thing%3Dx/a.parquet', host: 's3.eu-central-1.amazonaws.com', region: 'eu-central-1', date: '20150830T123600Z',
    payload: EMPTY, md5: '1B2M2Y8AsgTpgAmY7PhCfg==', signature: '4d6626e86992d98d906dfa42b2d37da4ae70f9bb3f93b99d880322802ff0902d',
  },
  {
    path: `/opensensor/dev/opensensor-space-firmware/cores3/thing%3D${THING}/year%3D2026/month%3D10/day%3D26/data_2300.parquet`,
    host: '192.168.1.20:9000', region: 'us-east-1', date: '20261027T090507Z', payload: '', md5: '',
    signature: '8a19e95bdcbc7b2454353d5ed7efa1e359f86613cde5a0a32562601c4ec9cfc8',
  },
];

test('both signers make the signatures that the firmware pins', async () => {
  const { createHash } = await import('node:crypto');
  const body = 'a'.repeat(2500);
  for (const { path, host, region, date, signature, ...rest } of PINNED) {
    const payload = rest.payload || createHash('sha256').update(body).digest('hex');
    const headers = {
      'cache-control': 'max-age=31536000, immutable', 'content-md5': rest.md5 || createHash('md5').update(body).digest('base64'),
      'content-type': 'application/vnd.apache.parquet', host, 'if-none-match': '*', 'x-amz-content-sha256': payload, 'x-amz-date': date,
    };
    const [id, secret] = ['AKIAIOSFODNN7EXAMPLE', 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY'];
    const expected = `AWS4-HMAC-SHA256 Credential=${id}/${date.slice(0, 8)}/${region}/s3/aws4_request, SignedHeaders=${Object.keys(headers).join(';')}, Signature=${signature}`;
    assert.equal(sign({ path, headers, id, secret, region, date, payload }), expected);
    assert.equal(await authorizationOf({ path, payload, region, date, headers: Object.entries(headers) }, id, secret), expected);
  }
});

test('a whole round of a board goes through, a test upload, the files and the Collection', async () => {
  const source = await start();
  const round: [string, Buffer | string, number][] = [
    [CREATE, '{"probe":1}', 200], [CREATE, '{"probe":1}', 412], [OVERWRITE, '{"probe":1}', 200], [OVERWRITE, '{"probe":2}', 200],
    [PARQUET, parquet(), 200], [ITEM, JSON.stringify(item()), 200], [`thing=${THING}/README.md`, '# Thing\n', 200], [`thing=${THING}/AGENTS.md`, '# Agents\n', 200],
    [COLLECTION, JSON.stringify(collection(source.env.UPSTREAM)), 200], [COLLECTION, JSON.stringify(collection(source.env.UPSTREAM, { title: 'New' })), 200],
  ];
  for (const [name, body, status] of round) {
    const answer = await source.send(name, { body });
    assert.equal(answer.status, status, name);
    assert.match(answer.headers.get('etag') ?? '', /^"[0-9a-f]{32}"$/);
  }
  assert.deepEqual([...source.files.keys()].sort(), [...new Set(round.map(([name]) => `${FOLDER}${name}`))].sort());
  assert.deepEqual(source.files.get(`${FOLDER}${PARQUET}`), parquet());
  assert.match(String(source.files.get(`${FOLDER}${COLLECTION}`)), /"New"/);
  // One session for all of them, and each PUT has the type, the cache rule and the condition of its kind.
  assert.equal(source.state.sessions, 1);
  const sent = (name: string) => source.handed.find(({ url }) => url === `${source.env.UPSTREAM}${FOLDER}${encoded(name)}`)?.headers;
  assert.deepEqual([PARQUET, ITEM, COLLECTION, `thing=${THING}/README.md`, OVERWRITE].map((name) => ['content-type', 'cache-control', 'if-none-match'].map((h) => sent(name)?.get(h) ?? undefined)), [
    ['application/vnd.apache.parquet', undefined, '*'], ['application/geo+json', undefined, '*'], ['application/json', 'no-cache', undefined],
    ['text/markdown; charset=utf-8', 'no-cache', undefined], ['application/json', undefined, undefined]]);
  assert.ok(source.limit.keys.every((key) => key === THING));
});

test('a file that is there stays as it is', async () => {
  const source = await start();
  assert.equal((await source.send(PARQUET, { body: parquet() })).status, 200);
  const other = Buffer.concat([Buffer.from('PAR1other'), parquet()]);
  const again = await source.send(PARQUET, { body: other });
  assert.equal(again.headers.get('etag')?.length, 34);
  assert.deepEqual(await codeOf(again), [412, 'PreconditionFailed']);
  assert.deepEqual(source.files.get(`${FOLDER}${PARQUET}`), parquet());
});

test('a key opens only the folders of its own Thing', async () => {
  const source = await start();
  source.outside.hosted[OTHER] = VERSION;
  for (const name of [PARQUET, ITEM, COLLECTION, CREATE, OVERWRITE]) {
    await refused(source, name.replace(THING, OTHER), {}, 403, 'AccessDenied');
    // The other Thing with the key of this one, and this one with the id of the other.
    await refused(source, name, { key: OTHER, secret: await secretOf(MASTER, THING, VERSION) }, 403, 'SignatureDoesNotMatch');
  }
  assert.equal(source.got.length, 0);
});

// Each path is signed as it is, by somebody who holds a good key.
test('no other spelling of a path gets through', async () => {
  const source = await start();
  const own = `thing%3D${THING}`;
  const day = '/year%3D2026/month%3D10/day%3D26/';
  const paths = [
    `${FOLDER}/${own}${day}data_2300.parquet`, `${FOLDER}${own}/${day}data_2300.parquet`, `/${FOLDER}${own}${day}data_2300.parquet`,
    `${FOLDER}${own}${day}data_2300.parquet/`, `${FOLDER}${own}${day}.%2Fdata_2300.parquet`, `${FOLDER}${own}${day}%2E%2E/day%3D26/data_2300.parquet`,
    `${FOLDER}${own}/../thing%3D${OTHER}/collection.json`, `${FOLDER}${own}/%2e%2e/thing%3D${OTHER}/collection.json`, `${FOLDER}${own}%2F..%2Fthing%3D${OTHER}%2Fcollection.json`,
    `${FOLDER}${own}/./collection.json`, `${FOLDER}${own}%2Fcollection.json`, `${FOLDER}${own}//collection.json`, `${FOLDER}${own}/collection%2Ejson`,
    `${FOLDER}${own}/collection.json%00`, `${FOLDER}${own}/collection.json%0A`, `${FOLDER}${own}/%63ollection.json`, `${FOLDER}${own}/collection.json%2F`,
    `${FOLDER}thing=${THING}/collection.json`, `${FOLDER}thing%3d${THING}/collection.json`, `${FOLDER}thing%253D${THING}/collection.json`, `${FOLDER}${own.toUpperCase()}/collection.json`,
    `${FOLDER}${own}\\collection.json`, `${FOLDER}x/../${own}/collection.json`, `/walkthru-earth/opensensor-space/${own}/collection.json`, `/walkthru-earth/other/dev/${own}/collection.json`,
    `/other/opensensor-space/dev/${own}/collection.json`, `/WALKTHRU-EARTH/opensensor-space/dev/${own}/collection.json`, `/walkthru-earth%2Fopensensor-space/dev/${own}/collection.json`, '/', '//', '/.sts',
  ];
  for (const path of paths) {
    const headers = { 'if-none-match': path.includes('data_') ? '*' : undefined };
    const answer = await source.send(COLLECTION, { path, headers, body: JSON.stringify(collection(source.env.UPSTREAM)) });
    assert.equal(answer.status, 403, path);
  }
  // Where the address is tidied on the way in, the signature no longer fits or the tidy name is refused.
  for (const path of paths) {
    const headers = { 'if-none-match': path.includes('data_') ? '*' : undefined };
    const tidy = new URL(path.replace(/^\/+/, '/').replace(/\/{2,}/g, '/'), `https://${HOST}`).pathname;
    if (tidy === path) continue;
    assert.equal((await source.send(COLLECTION, { path, url: `https://${HOST}${tidy}`, headers })).status, 403, path);
  }
  await refused(source, COLLECTION, { url: `https://${HOST}${FOLDER}${encoded(COLLECTION)}?uploads` }, 400, 'InvalidRequest');
  await refused(source, COLLECTION, { url: `https://${HOST}${FOLDER}${encoded(COLLECTION)}?` }, 400, 'InvalidRequest');
  assert.equal(source.got.length, 0);
});

test('only the names of a board are taken, and none of the catalog host', async () => {
  const good = [PARQUET, ITEM, PARQUET.replace('2300', '0015_02'), ITEM.replace('2300', '2345_99'), COLLECTION, `thing=${THING}/README.md`, `thing=${THING}/AGENTS.md`, CREATE, OVERWRITE, CREATE.replace('-1.', '-4294967295.')];
  for (const name of good) assert.ok(kindOf(THING, name), name);
  const folder = `thing=${THING}/`;
  const host = ['catalog.json', 'README.md', 'AGENTS.md'].flatMap((file) => ['', `${folder}year=2026/`, `${folder}year=2026/month=10/`].map((at) => `${at}${file}`));
  assert.ok(host.every((name) => HOST_FILE.test(name)));
  assert.ok(good.every((name) => !HOST_FILE.test(name)));
  const bad = [...host, `${folder}catalog.json`, `${folder}thumbnail.png`, `${folder}readme.md`, `${folder}year=2026/collection.json`, `${folder}year=2026/month=10/day=26/README.md`,
    ...['data_2360', 'data_2400', 'data_2301', 'data_2300_01', 'data_2300_1', 'data_2300_100', 'data_23', 'DATA_2300'].map((stem) => PARQUET.replace('data_2300', stem)),
    PARQUET.replace('year=2026', 'year=2019'), PARQUET.replace('year=2026', 'year=2100'), PARQUET.replace('month=10', 'month=13'), PARQUET.replace('month=10', 'month=1'), PARQUET.replace('day=26', 'day=32'), PARQUET.replace('day=26', 'day=00'),
    `${PARQUET}.tmp`, PARQUET.replace('.parquet', '.csv'), `x/${PARQUET}`, `${PARQUET}\n`, CREATE.replace('/create/', '/delete/'), CREATE.replace('-1.', '-0.'), CREATE.replace('-1.', '.'), CREATE.replace('_probe', 'probe'), ''];
  for (const name of bad) assert.equal(kindOf(THING, name), undefined, name);
  const source = await start();
  for (const name of host) await refused(source, name, {}, 403, 'AccessDenied');
  assert.equal(source.got.length, 0);
});

test('the names of the files are those of stac-opensensor', async () => {
  const { canonical } = await loadScripts((await loadSpec()).folder);
  const spec = new RegExp(`^${canonical.FILE_NAME}$`);
  const two = (n: number) => String(n).padStart(2, '0');
  for (let hour = 0; hour < 26; hour += 1) {
    for (let minute = 0; minute < 100; minute += 1) {
      const stem = `data_${two(hour)}${two(minute)}`;
      assert.equal(Boolean(kindOf(THING, PARQUET.replace('data_2300', stem))), spec.test(stem), stem);
    }
  }
  for (let number = 0; number < 100; number += 1) {
    const stem = `data_2300_${two(number)}`;
    assert.equal(Boolean(kindOf(THING, ITEM.replace('data_2300', stem))), spec.test(stem), stem);
  }
});

test('a key ends when its line is gone or has another version, and a key that was never given does not work', async () => {
  const source = await start();
  const old = await secretOf(MASTER, THING, VERSION);
  source.outside.hosted[THING] = VERSION + 1;
  await refused(source, CREATE, { secret: old }, 403, 'SignatureDoesNotMatch');
  assert.equal((await source.send(CREATE, { secret: await secretOf(MASTER, THING, VERSION + 1) })).status, 200);
  delete source.outside.hosted[THING];
  await refused(source, CREATE, { secret: old }, 403, 'InvalidAccessKeyId');
  for (const key of ['constructor', '__proto__', 'toString', 'AKIAIOSFODNN7EXAMPLE', THING.toUpperCase()]) await refused(source, CREATE, { key, secret: 'x'.repeat(43) }, 403, 'InvalidAccessKeyId');
  for (const version of [0, -1, 1.5, Number.NaN, '1']) assert.equal(versionOf({ [THING]: version as number }, THING), undefined);
  assert.equal(new Set([secretOf(MASTER, THING, 1), secretOf(MASTER, THING, 2), secretOf(MASTER, OTHER, 1), secretOf(`${MASTER}x`, THING, 1)].map(String)).size, 1);
  assert.equal(new Set(await Promise.all([secretOf(MASTER, THING, 1), secretOf(MASTER, THING, 2), secretOf(MASTER, OTHER, 1), secretOf(`${MASTER}x`, THING, 1)])).size, 4);
  assert.equal(await secretOf(`${MASTER}\n`, THING, VERSION), old);
  assert.match(old, /^[A-Za-z0-9_-]{43}$/);
  assert.throws(() => masterOf('short'));
});

test('a request that is not signed right is refused before anything else happens', async () => {
  const source = await start();
  const good = (await boardPut(CREATE)).headers.get('authorization') ?? '';
  for (const authorization of [undefined, '', 'Bearer x', good.replace('AWS4-HMAC-SHA256', 'AWS4-HMAC-SHA1'), good.replace('/s3/', '/sts/'), good.replace(/Signature=.*/, 'Signature='), `${good}0`]) {
    await refused(source, CREATE, { late: { authorization } }, 403, 'AccessDenied');
  }
  await refused(source, CREATE, { late: { authorization: good.replace(/.$/, (c) => (c === '0' ? '1' : '0')) } }, 403, 'SignatureDoesNotMatch');
  await refused(source, CREATE, { secret: 'x'.repeat(43) }, 403, 'SignatureDoesNotMatch');
  await refused(source, CREATE, { region: 'eu-central-1' }, 400, 'AuthorizationHeaderMalformed');
  // Changed after the signature, or never part of it.
  await refused(source, CREATE, { url: `https://${HOST}${FOLDER}${encoded(OVERWRITE)}` }, 403, 'SignatureDoesNotMatch');
  await refused(source, CREATE, { late: { 'content-md5': 'AAAAAAAAAAAAAAAAAAAAAA==' } }, 403, 'SignatureDoesNotMatch');
  await refused(source, CREATE, { late: { 'if-none-match': undefined } }, 403, 'SignatureDoesNotMatch');
  await refused(source, OVERWRITE, { late: { 'if-none-match': '*' } }, 403, 'SignatureDoesNotMatch');
  await refused(source, CREATE, { headers: { host: undefined } }, 403, 'SignatureDoesNotMatch');
  await refused(source, CREATE, { headers: { host: 'other.example.org' } }, 403, 'SignatureDoesNotMatch');
  assert.deepEqual([source.got.length, source.limit.keys.length], [0, 0]);
  await refused(source, CREATE, { url: `https://other.example.org${FOLDER}${encoded(CREATE)}` }, 404, 'NoSuchBucket');
  for (const method of ['GET', 'HEAD', 'POST', 'DELETE']) assert.equal((await source.send(CREATE, { method })).status, 405);
  assert.equal(source.got.length, 0);
});

test('a request counts for 15 minutes', async () => {
  const source = await start();
  const minutes = (n: number, s = 0) => amzDate(NOW + (n * 60 + s) * 1000);
  for (const date of [minutes(-15), minutes(15), minutes(0)]) assert.equal((await source.send(OVERWRITE, { date })).status, 200, date);
  for (const date of [minutes(-15, -1), minutes(15, 1), minutes(-60 * 24), '20261327T090507Z', '20261027T09050Z', '20261027']) await refused(source, OVERWRITE, { date }, 403, 'RequestTimeTooSkewed');
  // The day of the key must be the one of the date.
  const authorization = ((await boardPut(OVERWRITE)).headers.get('authorization') ?? '').replace('/20261027/', '/20261026/');
  await refused(source, OVERWRITE, { late: { authorization } }, 403, 'RequestTimeTooSkewed');
});

test('each finished file and the create probe need If-None-Match, and the other files go without', async () => {
  const source = await start();
  for (const name of [PARQUET, ITEM, CREATE]) for (const value of [undefined, '"x"']) await refused(source, name, { headers: { 'if-none-match': value } }, 400, 'InvalidRequest');
  for (const name of [COLLECTION, `thing=${THING}/README.md`, OVERWRITE]) await refused(source, name, { headers: { 'if-none-match': '*' } }, 400, 'InvalidRequest');
  assert.equal(source.got.length, 0);
});

test('the body must be the one that was signed, whole and not too large', async () => {
  const source = await start();
  await refused(source, CREATE, { body: '{"a":1}', sent: '{"a":2}' }, 400, 'XAmzContentSHA256Mismatch');
  await refused(source, CREATE, { headers: { 'x-amz-content-sha256': 'UNSIGNED-PAYLOAD' } }, 400, 'InvalidRequest');
  await refused(source, CREATE, { headers: { 'x-amz-content-sha256': 'STREAMING-AWS4-HMAC-SHA256-PAYLOAD' } }, 400, 'InvalidRequest');
  await refused(source, CREATE, { late: { 'content-length': undefined } }, 411, 'MissingContentLength');
  for (const length of ['5', '0x10', '-1', '1e2']) assert.notEqual((await source.send(CREATE, { body: '{"a":1}', late: { 'content-length': length } })).status, 200, length);
  await refused(source, CREATE, { body: '{"a":1}', late: { 'content-length': '6' } }, 408, 'RequestTimeout');
  await refused(source, CREATE, { body: '{"a":1}', late: { 'content-length': '8' } }, 408, 'RequestTimeout');
  await refused(source, CREATE, { body: '' }, 400, 'InvalidRequest');
  await refused(source, CREATE, { headers: { 'content-md5': 'x' } }, 400, 'InvalidDigest');
  const limits: [string, number][] = [[PARQUET, 1024 * 1024], [ITEM, 435_024], [COLLECTION, 96 * 1024], [`thing=${THING}/README.md`, 24 * 1024], [`thing=${THING}/AGENTS.md`, 24 * 1024], [CREATE, 256], [OVERWRITE, 256]];
  for (const [name, bytes] of limits) await refused(source, name, { body: Buffer.alloc(bytes + 1, 0x20) }, 413, 'EntityTooLarge');
  assert.equal(source.got.length, 0);
  assert.equal((await source.send(`thing=${THING}/README.md`, { body: Buffer.alloc(24 * 1024, 0x20) })).status, 200);
  assert.equal((await source.send(PARQUET, { body: Buffer.alloc(1024 * 1024, 0x20) })).status, 200);
});

test('a Collection must be of this Thing, with the license, in one place and at the public address', async () => {
  const source = await start();
  const platform = source.env.UPSTREAM;
  const wrong = (more: object, code: string) => refused(source, COLLECTION, { body: JSON.stringify(collection(platform, more)) }, 400, code);
  for (const license of ['CC-BY-SA-4.0', 'proprietary', 'cc-by-4.0', undefined, ['CC-BY-4.0']]) await wrong({ license }, 'LicenseNotAllowed');
  for (const more of [{ id: OTHER }, { type: 'Catalog' }, { 'opensensor:mobility': 'other' }]) await wrong(more, 'InvalidCollection');
  await wrong({ 'opensensor:mobility': 'moving' }, 'MovingThing');
  for (const body of ['', '{', '[]', 'null', '"x"', Buffer.from([0x7b, 0xff, 0x7d])].filter((b) => b.length > 0)) await refused(source, COLLECTION, { body }, 400, 'InvalidCollection');
  const store = { type: 'custom-s3', platform, bucket: 'walkthru-earth' };
  for (const schemes of [undefined, null, {}, { upload: null }, { upload: { ...store, platform: `https://${HOST}` } }, { upload: { ...store, bucket: 'other' } }, { upload: store, more: { ...store, platform: 'https://x.example' } }]) {
    await wrong({ 'storage:schemes': schemes }, 'PublicEndpointWrong');
  }
  await wrong({ 'partition:glob': `s3://walkthru-earth/opensensor-space/dev/thing=${OTHER}/year=*/month=*/day=*/*.parquet` }, 'PublicEndpointWrong');
  assert.equal(source.got.length, 0);
});

test('a Thing that moves is stopped at its first file', async () => {
  const source = await start();
  await refused(source, PARQUET, { body: parquet('moving') }, 400, 'MovingThing');
  await refused(source, ITEM, { body: JSON.stringify(item({ properties: { 'opensensor:mobility': 'moving' } })) }, 400, 'MovingThing');
  for (const body of ['{}', '[]', 'x', JSON.stringify(item({ collection: OTHER })), JSON.stringify(item({ properties: null })), JSON.stringify(item({ properties: {} }))]) await refused(source, ITEM, { body }, 400, 'InvalidItem');
  assert.equal(source.got.length, 0);
  // Only the footer counts, and a file that has none must not stop a board.
  const text = Buffer.from('"mobility":"moving"');
  for (const [at, body] of [Buffer.concat([text, parquet()]), text, Buffer.from('PAR1'), Buffer.alloc(40, 0xff)].entries()) {
    assert.equal((await source.send(PARQUET.replace('2300', `2300_1${at}`), { body })).status, 200, String(at));
  }
});

test('too many files at once are told to wait, by the Thing that signed', async () => {
  const source = await start();
  source.limit.success = false;
  await refused(source, CREATE, {}, 429, 'SlowDown');
  await refused(source, CREATE, { secret: 'x'.repeat(43) }, 403, 'SignatureDoesNotMatch');
  assert.deepEqual([source.limit.keys, source.got.length], [[THING], 0]);
});

const planned = (status: number, body = '<Error><Code>AccessDenied</Code><Message>canary-of-source</Message></Error>', headers = {}) => () => ({ status, body, headers });

test('a fault of source.coop or of a setting is 503, and never an answer that stops a board', async () => {
  const source = await start();
  assert.equal((await source.send(OVERWRITE)).status, 200);
  for (const status of [301, 307, 400, 401, 403, 404, 409, 411, 500, 501, 502, 503]) {
    // A refused session gets one more try, so both answers are the planned one.
    source.state.fail = [planned(status, undefined, { location: 'http://127.0.0.1:9/' }), planned(status)];
    await refused(source, OVERWRITE, {}, 503, 'ServiceUnavailable');
    source.state.fail = [];
  }
  source.state.fail = [planned(412)];
  await refused(source, OVERWRITE, {}, 503, 'ServiceUnavailable');
  source.state.fail = [planned(429)];
  await refused(source, OVERWRITE, {}, 429, 'SlowDown');
  source.state.fail = [() => ({ status: 0, hang: true })];
  await refused(source, OVERWRITE, {}, 503, 'ServiceUnavailable');
  assert.equal((await source.send(OVERWRITE)).status, 200);
  for (const name of ['MASTER_SECRET', 'SOURCE_KEY', 'UPSTREAM', 'BUCKET', 'PREFIX', 'REGION', 'ROLE_ARN', 'HOSTNAME', 'LIMITER']) {
    for (const change of [{}, { secret: 'x'.repeat(43) }].slice(0, name === 'LIMITER' ? 1 : 2)) {
      const answer = await handle(await boardPut(OVERWRITE, change), { ...source.env, [name]: undefined as never }, source.outside);
      assert.deepEqual(await codeOf(answer), [503, 'ServiceUnavailable'], name);
    }
  }
  assert.equal((await handle(await boardPut(OVERWRITE), { ...source.env, UPSTREAM: 'http://127.0.0.1:9' }, { ...source.outside, memory: {} })).status, 503);
});

test('a key of source.coop that no longer works is 503, and nothing is kept of it', async () => {
  const source = await start();
  const bad = [
    { status: 400, body: '<ErrorResponse><Error><Code>InvalidIdentityToken</Code></Error></ErrorResponse>' }, { status: 403, body: '' }, { status: 500, body: 'x' }, { status: 200, body: '' },
    { status: 200, body: '<Credentials><AccessKeyId>a</AccessKeyId></Credentials>' },
    { status: 200, body: '<AccessKeyId>a</AccessKeyId><SecretAccessKey>b</SecretAccessKey><SessionToken>c</SessionToken><Expiration>never</Expiration>' },
    { status: 200, body: `<AccessKeyId>a</AccessKeyId><SecretAccessKey>b</SecretAccessKey><SessionToken>c</SessionToken><Expiration>${new Date(NOW + 60_000).toISOString()}</Expiration>` },
  ];
  for (const answer of bad) {
    source.state.sts = [answer];
    await refused(source, OVERWRITE, {}, 503, 'ServiceUnavailable');
    assert.equal(source.outside.memory.session, undefined);
  }
  assert.equal(source.uploads().length, 0);
  assert.equal((await source.send(OVERWRITE)).status, 200);
});

test('a session is used until shortly before its end, and a refused one is replaced once', async () => {
  const source = await start();
  await source.send(OVERWRITE);
  source.clock.now = NOW + 54 * 60_000;
  await source.send(OVERWRITE, { date: amzDate(source.clock.now) });
  assert.equal(source.state.sessions, 1);
  source.clock.now = NOW + 56 * 60_000;
  source.state.minutes = 120;
  await source.send(OVERWRITE, { date: amzDate(source.clock.now) });
  assert.equal(source.state.sessions, 2);
  source.state.valid.clear();
  const answer = await source.send(PARQUET, { body: parquet(), date: amzDate(source.clock.now) });
  assert.deepEqual([answer.status, source.state.sessions, source.uploads().length], [200, 3, 5]);
});

test('no key, no token and no text of source.coop is in an answer or in the log', async () => {
  const source = await start();
  const key = await secretOf(MASTER, THING, VERSION);
  const answers: string[] = [];
  const keep = async (answer: Response) => { answers.push(`${answer.status} ${JSON.stringify([...answer.headers])} ${await answer.text()}`); };
  await keep(await source.send(PARQUET, { body: parquet() }));
  await keep(await source.send(PARQUET, { body: parquet() }));
  for (const status of [200, 412, 400, 403, 500]) {
    source.state.fail = [planned(status, undefined, { etag: '"canary-of-source"', 'x-more': 'canary-of-source' }), planned(status)];
    await keep(await source.send(CREATE, { body: 'canary-of-body' }));
  }
  source.state.sts = [{ status: 400, body: 'canary-of-source' }];
  source.outside.memory.session = undefined;
  await keep(await source.send(CREATE));
  await keep(await handle(await boardPut(CREATE), { ...source.env, UPSTREAM: `http://${SOURCE_KEY}` }, { ...source.outside, memory: {} }));
  await keep(await source.send(CREATE, { sent: 'canary-of-body' }));
  assert.ok(answers.length >= 9 && log.length > 0);
  const seen = `${answers.join('\n')}\n${log.join('\n')}`;
  for (const secret of ['canary', key, SOURCE_KEY, MASTER, THING, 'STSPRXY']) assert.ok(!seen.includes(secret), secret);
  // The key of source.coop goes only into the body of the sign in, and the key of the board nowhere.
  assert.ok(source.got.every(({ path, headers }) => !JSON.stringify([path, headers]).includes(SOURCE_KEY)));
  assert.ok(source.got.every(({ path, headers, body }) => !`${path}${JSON.stringify(headers)}${body}`.includes(key)));
});

test('the Worker can only write one file, runs no package and is apart from the one with the key of GitHub', () => {
  const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
  const code = ['index', 'files', 'keys', 'sigv4', 'source'].map((name) => read(`src/${name}.ts`)).join('\n');
  assert.deepEqual([...new Set([...code.matchAll(/method: '([A-Z]+)'/g)].map((m) => m[1]))].sort(), ['POST', 'PUT']);
  assert.equal(code.match(/await fetcher\(/g)?.length, 2);
  assert.ok([...code.matchAll(/from '([^']+)'/g)].every(([, from]) => from.startsWith('./') || from === '../hosted.json'));
  assert.equal(JSON.parse(read('package.json')).dependencies, undefined);
  const settings = read('wrangler.toml');
  assert.doesNotMatch(settings, /GITHUB|GUEST|^MASTER_SECRET|^SOURCE_KEY/m);
  assert.match(settings, /\[observability\]\nenabled = false/);
});
