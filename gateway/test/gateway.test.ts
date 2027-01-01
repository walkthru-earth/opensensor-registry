// The Worker with a board and a source.coop of the tests. Nothing here reads the network outside of this computer.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { connect } from 'node:net';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { after, afterEach, test } from 'node:test';
import { DROPPED_BYTES, encoded, kindOf } from '../src/files.ts';
import worker, { handle } from '../src/index.ts';
import { checkOf, masterOf, secretOf, versionOf } from '../src/keys.ts';
import { OUTSIDE } from '../src/outside.ts';
import { authorizationOf } from '../src/sigv4.ts';
import { HOST_FILE } from '../../scripts/store-upload.mjs';
import { checkout, loadScripts, loadSpec } from '../../scripts/lib/spec.mjs';
import {
  COLLECTION, CREATE, FOLDER, HOST, ITEM, MASTER, NOW, OTHER, OVERWRITE, PARQUET, SOURCE_KEY, THING, VERSION, amzDate, boardPut, collection, item, parquet, sign,
  startSource, type Change,
} from './support.ts';

// Written out here, so that another pause in src/source.ts breaks a test.
const PAUSE_MS = 10_000;
const DAY_MS = 24 * 60 * 60_000;

const all: Awaited<ReturnType<typeof startSource>>[] = [];
const start = async () => { const source = await startSource(); all.push(source); return source; };
after(() => Promise.all(all.map(({ close }) => close())));

// What the Worker writes to its log, for the test on secrets.
const log: string[] = [];
const { error } = console;
console.error = (...args) => { log.push(args.join(' ')); };
after(() => { console.error = error; });

const codeOf = async (answer: Response) => [answer.status, /<Code>([^<]*)<\/Code>/.exec(await answer.text())?.[1]];
// A data file of this many bytes.
const padded = (bytes: number) => parquet('fixed', undefined, ' '.repeat(bytes - parquet('fixed', undefined, '').length));
const refused = async (source: Awaited<ReturnType<typeof startSource>>, name: string, change: Change, status: number, code: string) => {
  assert.deepEqual(await codeOf(await source.send(name, change)), [status, code], JSON.stringify([name, change]).slice(0, 300));
};
// What a board that knows it passes over, with the words for a person.
const passed = async (source: Awaited<ReturnType<typeof start>>, name: string, change: Change, words: RegExp) => {
  const answer = await source.send(name, change);
  const text = await answer.text();
  assert.deepEqual([answer.status, /<Code>(.+)<\/Code>/.exec(text)?.[1]], [400, 'ObjectNotAccepted'], name);
  assert.match(text, words);
};
const [MOVES, TOO_FAR, DAMAGED, TOO_LARGE] = [/<Message>This place has no yes for files of this Thing/, /<Message>The date is too far ahead/, /<Message>The data file is damaged/, /<Message>The file is too large/];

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
    `${PARQUET}.tmp`, PARQUET.replace('.parquet', '.csv'), `x/${PARQUET}`, `${PARQUET}\n`, CREATE.replace('/create/', '/delete/'), CREATE.replace('-1.', '-0.'), CREATE.replace('-1.', '.'), CREATE.replace('_probe', 'probe'), '',
    // The dot is a dot, and only two guides have a name.
    `${folder}collectionXjson`, `${folder}READMEXmd`, `${folder}AGENTSXmd`, `${folder}X.md`, `${folder}.md`, PARQUET.replace('.parquet', 'Xparquet'), ITEM.replace('.json', 'Xjson'),
    CREATE.replace('.json', 'Xjson'), OVERWRITE.replace('.json', 'Xjson'), CREATE.replace('-1.', '-12345678901.')];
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
  // The text a key is made from never changes, since each board has its key already. Made with node:crypto from the same text.
  assert.equal(old, 'JxzwEorfNdkSTvbF2L7l6frsKs3mleEm1MCR4MxuHyo');
  for (const [thing, version] of [[THING.toUpperCase(), 1], [`${THING}\n`, 1], [THING.slice(1), 1], [`x${THING}`, 1], [THING.replaceAll('-', ''), 1], ['', 1], [THING, 0], [THING, -1], [THING, 1.5], [THING, Number.NaN], [THING, 2 ** 53]] as [string, number][]) {
    await assert.rejects(secretOf(MASTER, thing, version), /no key/);
  }
  const long = 'abcdefghijklmnopqrstuvwxyz0123456789'.repeat(8);
  for (const bad of [undefined, '', long.slice(0, 42), long.slice(0, 257), `${long.slice(0, 50)} ${long.slice(0, 50)}`, 'a'.repeat(43), `${long.slice(0, 50)}\u00e9`]) assert.throws(() => masterOf(bad), /master secret/);
  assert.throws(() => masterOf(long.slice(0, 15).repeat(3)), /master secret/);
  for (const good of [long.slice(0, 16).repeat(3), long.slice(0, 43), long.slice(0, 256), ` ${long.slice(0, 43)}\n`]) assert.equal(masterOf(good), good.trim());
});

test('a request that is not signed right is refused before anything else happens', async () => {
  const source = await start();
  const good = (await boardPut(CREATE)).headers.get('authorization') ?? '';
  for (const authorization of [undefined, '', 'Bearer x', `x${good}`, `x ${good}`, good.replace('host;', 'Host;'), good.replace('host;', 'ho_st;'), good.replace('AWS4-HMAC-SHA256', 'AWS4-HMAC-SHA1'), good.replace('/s3/', '/sts/'), good.replace(/Signature=.*/, 'Signature='), `${good}0`]) {
    await refused(source, CREATE, { late: { authorization } }, 403, 'AccessDenied');
  }
  await refused(source, CREATE, { late: { authorization: good.replace(/.$/, (c) => (c === '0' ? '1' : '0')) } }, 403, 'SignatureDoesNotMatch');
  await refused(source, CREATE, { secret: 'x'.repeat(43) }, 403, 'SignatureDoesNotMatch');
  await refused(source, CREATE, { region: 'eu-central-1' }, 400, 'AuthorizationHeaderMalformed');
  // Changed after the signature, or never part of it.
  await refused(source, CREATE, { url: `https://${HOST}${FOLDER}${encoded(OVERWRITE)}` }, 403, 'SignatureDoesNotMatch');
  await refused(source, CREATE, { late: { 'content-md5': 'AAAAAAAAAAAAAAAAAAAAAA==' } }, 403, 'SignatureDoesNotMatch');
  // Signed right, but the headers are not in order or one is there twice.
  const names = ['content-md5', 'content-type', 'host', 'if-none-match', 'x-amz-content-sha256', 'x-amz-date'];
  assert.equal((await source.send(CREATE, { names })).status, 200);
  source.got.length = 0;
  source.limit.keys.length = 0;
  await refused(source, CREATE, { names: [...names].reverse() }, 403, 'SignatureDoesNotMatch');
  await refused(source, CREATE, { names: [...names, 'x-amz-date'] }, 403, 'SignatureDoesNotMatch');
  await refused(source, CREATE, { late: { 'if-none-match': undefined } }, 403, 'SignatureDoesNotMatch');
  await refused(source, OVERWRITE, { late: { 'if-none-match': '*' } }, 403, 'SignatureDoesNotMatch');
  await refused(source, CREATE, { headers: { host: undefined } }, 403, 'SignatureDoesNotMatch');
  await refused(source, CREATE, { headers: { host: 'other.example.org' } }, 403, 'SignatureDoesNotMatch');
  assert.deepEqual([source.got.length, source.limit.keys.length], [0, 0]);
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
  const limits: [string, number][] = [[PARQUET, 256 * 1024], [ITEM, 40 * 1024], [COLLECTION, 96 * 1024], [`thing=${THING}/README.md`, 24 * 1024], [`thing=${THING}/AGENTS.md`, 24 * 1024], [CREATE, 256], [OVERWRITE, 256]];
  for (const [name, bytes] of limits) {
    const change = { body: Buffer.alloc(bytes + 1, 0x20) };
    // A data file or its Item never gets smaller, so a board goes on without it.
    if ([PARQUET, ITEM].includes(name)) await passed(source, name, change, TOO_LARGE);
    else await refused(source, name, change, 413, 'EntityTooLarge');
  }
  assert.equal(source.got.length, 0);
  assert.equal((await source.send(`thing=${THING}/README.md`, { body: Buffer.alloc(24 * 1024, 0x20) })).status, 200);
  assert.equal((await source.send(PARQUET, { body: padded(256 * 1024) })).status, 200);
});

test('the largest file that a board can write goes in', async () => {
  const source = await start();
  // From the firmware at b750dc4e. The most columns of a board are 50, and any board may have 128. A File Item of a fixed Thing has one cell.
  const [columns, most] = [50, 128];
  // 720 rows in 8 groups, one row each second with nothing compressed. A value has 4 bytes, but 8 in 3 columns and 25 in one. The rest is
  // the text around each column of a group, the schema and the two texts of the footer, with room to spare.
  const largest = 720 * ((columns - 4) * 4 + 3 * 8 + 25) + 8 * columns * 180 + 16 * 1024;
  // The board has 960 bytes for each column of a Collection, in steps of 8 columns.
  const sizes: [string, number][] = [[PARQUET, largest], [ITEM, most * 256 + 4096 + 11 * 68 + 6], [COLLECTION, 16 * 1024 + 960 * 56], [`thing=${THING}/README.md`, 24 * 1024]];
  for (const [name, bytes] of sizes) {
    const text = name === PARQUET ? padded(bytes).toString('latin1') : name === ITEM ? JSON.stringify(item()) : name === COLLECTION ? JSON.stringify(collection(source.env.UPSTREAM)) : '';
    assert.equal((await source.send(name, { body: Buffer.from(text.padEnd(bytes), 'latin1') })).status, 200, `${name} ${bytes}`);
  }
});

test('a Collection must be of this Thing, with the license, in one place and at the public address', async () => {
  const source = await start();
  const platform = source.env.UPSTREAM;
  const wrong = (more: object, code: string) => refused(source, COLLECTION, { body: JSON.stringify(collection(platform, more)) }, 400, code);
  for (const license of ['CC-BY-SA-4.0', 'proprietary', 'cc-by-4.0', undefined, ['CC-BY-4.0']]) await wrong({ license }, 'LicenseNotAllowed');
  for (const more of [{ id: OTHER }, { type: 'Catalog' }, { 'opensensor:mobility': 'other' }, { updated: undefined }, { updated: 'soon' }, { updated: 1 }]) await wrong(more, 'InvalidCollection');
  await wrong({ 'opensensor:mobility': 'moving' }, 'MovingThing');
  for (const body of ['', '{', '[]', 'null', '"x"', Buffer.from([0x7b, 0xff, 0x7d]),
    // One byte that is no UTF-8 in a text, and a byte order mark in front.
    Buffer.from(JSON.stringify(collection(platform, { note: '\xff' })), 'latin1'), `\ufeff${JSON.stringify(collection(platform))}`].filter((b) => b.length > 0)) await refused(source, COLLECTION, { body }, 400, 'InvalidCollection');
  const store = { type: 'custom-s3', platform, bucket: 'walkthru-earth' };
  for (const schemes of [undefined, null, {}, { upload: null }, { upload: { ...store, platform: `https://${HOST}` } }, { upload: { ...store, bucket: 'other' } }, { upload: store, more: { ...store, platform: 'https://x.example' } }]) {
    await wrong({ 'storage:schemes': schemes }, 'PublicEndpointWrong');
  }
  await wrong({ 'partition:glob': `s3://walkthru-earth/opensensor-space/dev/thing=${OTHER}/year=*/month=*/day=*/*.parquet` }, 'PublicEndpointWrong');
  assert.equal(source.got.length, 0);
});

test('no file of a Thing that moves goes in without a yes', async () => {
  const source = await start();
  await passed(source, PARQUET, { body: parquet('moving') }, MOVES);
  // The same value in other spellings of JSON, and in a long text.
  for (const json of ['{ "thing" : { "mobility" : "moving", "id" : "ID" } }', '{"thing":{"id":"ID","\\u006dobility":"\\u006doving"}}', `{"note":"${'x'.repeat(5000)}","thing":{"id":"ID","mobility":"moving"}}`, '{"thing":{"id":"ID","mobility":"fixed","mobility":"moving"}}']) {
    await passed(source, PARQUET, { body: parquet('', json.replace('"ID"', `"${THING}"`)) }, MOVES);
  }
  // Its data file would be refused, so this one belongs to a file that was taken. That is never passed over.
  await refused(source, ITEM, { body: JSON.stringify(item({ properties: { 'opensensor:mobility': 'moving' } })) }, 400, 'MovingThing');
  for (const body of ['{}', '[]', 'x', JSON.stringify(item({ collection: OTHER })), JSON.stringify(item({ properties: null })), JSON.stringify(item({ properties: {} }))]) await refused(source, ITEM, { body }, 400, 'InvalidItem');
  assert.equal(source.got.length, 0);
  // Only that value counts, wherever else the word stands.
  for (const [at, body] of [parquet('fixed', undefined, 'opensensor{"thing":{"mobility":"moving"}}'), parquet('fixed","note":"moving'), parquet('', `{"mobility":"moving","thing":{"mobility":"fixed","id":"${THING}"}}`)].entries()) {
    assert.equal((await source.send(PARQUET.replace('2300', `2300_1${at}`), { body })).status, 200, String(at));
  }
});

test('a data file that does not say if the Thing moves stays out, and the board goes on', async () => {
  const source = await start();
  const good = parquet();
  const changed = (at: number, ...bytes: number[]) => { const copy = Buffer.from(good); copy.set(bytes, at < 0 ? copy.length + at : at); return copy; };
  const broken = [Buffer.from('x'), Buffer.from('PAR1'), Buffer.alloc(40, 0xff), good.subarray(0, -1), good.subarray(1), good.subarray(0, good.length / 2),
    // Another mark in front or at the end, and a length of the footer that is 0, short, longer than the file or as long as a number can be.
    changed(0, 0x51), changed(-1, 0x45), changed(-8, 0, 0, 0, 0), changed(-8, 9, 0, 0, 0), changed(-8, good.length - 11, 0, 0, 0), changed(-8, 0xff, 0xff, 0xff, 0xff),
    // The key is missing, or its value is damaged, cut, longer than the footer or without the word.
    Buffer.from(good.toString('latin1').replace('opensensor', 'opensensoR'), 'latin1'), Buffer.from(good.toString('latin1').replace('{"thing"', '{"thing\x00'), 'latin1'),
    ...['', '{', 'null', '7', '[]', '{}', '{"thing":null}', '{"thing":{}}', '{"thing":{"mobility":null}}', '{"thing":{"mobility":"Fixed"}}', '{"thing":{"mobility":["fixed"]}}', '{"mobility":"fixed"}',
      // The same with the right id, and a file of another Thing, of no Thing or with the id in another spelling.
      ...['null', '"Fixed"', '["fixed"]', '""'].map((word) => `{"thing":{"id":"${THING}","mobility":${word}}}`), `{"id":"${THING}","thing":{"mobility":"fixed"}}`,
      ...['fixed', 'moving'].flatMap((word) => [`"${OTHER}"`, `"${THING.toUpperCase()}"`, `["${THING}"]`, 'null'].map((id) => `{"thing":{"id":${id},"mobility":"${word}"}}`))].map((json) => parquet('', json))];
  const long = parquet().toString('latin1');
  broken.push(Buffer.from(long.replace(/opensensor\x18./s, 'opensensor\x18\xff'), 'latin1'), Buffer.from(long.replace(/opensensor\x18.{6}/s, `opensensor\x18${'\xff'.repeat(6)}`), 'latin1'));
  // Also for a Thing with a yes, since nobody could tell what such a file is.
  for (const moving of [{}, { [THING]: '2026-01-01T00:00:00Z' }]) {
    source.outside.moving = moving;
    for (const body of broken) await passed(source, PARQUET, { body }, DAMAGED);
  }
  // Only when these are the bytes that the board signed. A damaged transfer is tried again.
  await refused(source, PARQUET, { body: good, sent: Buffer.from(good.toString('latin1').replace('PAR1', 'PAR2'), 'latin1') }, 400, 'XAmzContentSHA256Mismatch');
  assert.equal(source.got.length, 0);
});

test('the data files that the spec and the boards wrote say what they are', async () => {
  const source = await start();
  const golden = join(checkout(), 'fixtures/golden');
  const states = [];
  for (const [at, board] of readdirSync(golden).sort().entries()) {
    const [name] = readdirSync(join(golden, board)).filter((file) => file.endsWith('.parquet'));
    const body = readFileSync(join(golden, board, name));
    // Each one goes to the folder of its own Thing, as from its board. In the folder of another Thing it is refused.
    const { collection: id } = JSON.parse(readFileSync(join(golden, board, name.replace('.parquet', '.json')), 'utf8'));
    source.outside.hosted = { [THING]: VERSION, [id]: VERSION };
    const file = PARQUET.replace('2300', `2300_1${at}`);
    await passed(source, file, { body }, DAMAGED);
    const [status, code] = await codeOf(await source.send(file.replace(THING, id), { body, key: id }));
    states.push([board, status, code]);
    source.outside.moving = { [id]: '2026-01-01T00:00:00Z' };
    if (status !== 200) assert.equal((await source.send(file.replace(THING, id), { body, key: id })).status, 200, board);
    source.outside.moving = {};
  }
  assert.deepEqual(states, [['elecrow-crowpanel-epaper-42', 200, undefined], ['m5stack-cores3', 200, undefined], ['waveshare-esp32-s3-sim7670g', 400, 'ObjectNotAccepted']]);
});

test('a yes lets the files in from its time on, for this Thing alone', async () => {
  const source = await start();
  const moves = JSON.stringify(item({ properties: { 'opensensor:mobility': 'moving' } }));
  const both = [[PARQUET, parquet('moving')], [ITEM, moves]] as const;
  const file = { body: parquet('moving') };
  const says = (more: object) => source.send(COLLECTION, { body: JSON.stringify(collection(source.env.UPSTREAM, { 'opensensor:mobility': 'moving', ...more })) });
  // The files have the window of 23:00. No yes, one from the next window on, and the one of another Thing.
  for (const moving of [{}, { [THING]: '2026-10-26T23:15:00Z' }, { [THING]: '2027-01-01T00:00:00Z' }, { [OTHER]: '2026-01-01T00:00:00Z' }, Object.create({ [THING]: '2026-01-01T00:00:00Z' })]) {
    source.outside.moving = moving;
    await passed(source, PARQUET, file, MOVES);
    await refused(source, ITEM, { body: moves }, 400, 'MovingThing');
  }
  assert.deepEqual(await codeOf(await says({})), [400, 'MovingThing']);
  // A line that cannot be read is our fault, so the board waits and loses no file. A fixed file is not held up by it.
  for (const time of ['', 'soon', '2026-01-01', '2026-13-01T00:00:00Z', '2026-10-26T22:59:00Z', '2026-10-26T22:45:01Z', 1, null]) {
    source.outside.moving = { [THING]: time as string };
    for (const [name, body] of both) await refused(source, name, { body }, 503, 'ServiceUnavailable');
    assert.deepEqual(await codeOf(await says({})), [503, 'ServiceUnavailable']);
  }
  // So is a list that is none, which must not count as no yes.
  for (const list of [undefined, null, [], [THING], '', 'x', 7, true]) {
    source.outside.moving = list as unknown as typeof source.outside.moving;
    for (const [name, body] of both) await refused(source, name, { body }, 503, 'ServiceUnavailable');
  }
  assert.equal(source.got.length, 0);
  source.outside.moving = { [THING]: '2026-10-26T23:00:00Z' };
  for (const [name, body] of both) assert.equal((await source.send(name, { body })).status, 200, name);
  // A second file of the same window, and the last file before the yes.
  assert.equal((await source.send(PARQUET.replace('2300', '2300_02'), { body: parquet('moving') })).status, 200);
  await passed(source, PARQUET.replace('2300', '2245_02'), { body: parquet('moving') }, MOVES);
  assert.equal((await says({})).status, 200);
  // The board can say moving while its last file is still a fixed one from before the yes.
  assert.equal((await says({ updated: '2026-10-20T00:00:00Z' })).status, 200);
  // All other rules hold for it too.
  for (const [more, code] of [[{ license: 'CC-BY-SA-4.0' }, 'LicenseNotAllowed'], [{ 'storage:schemes': {} }, 'PublicEndpointWrong'], [{ updated: 'soon' }, 'InvalidCollection']] as const) {
    assert.deepEqual(await codeOf(await says(more)), [400, code]);
  }
  await refused(source, ITEM, { body: moves.replace(THING, OTHER) }, 400, 'InvalidItem');
  // A fixed file is never asked for a yes, also when the list is broken.
  source.outside.moving = { [THING]: 'soon' };
  assert.equal((await source.send(PARQUET.replace('2300', '1000'), { body: parquet() })).status, 200);
  // The yes ends with its line.
  source.outside.moving = {};
  await passed(source, PARQUET.replace('2300', '2330'), { body: parquet('moving') }, MOVES);
});

test('with a yes all files of the Thing wait until 24 hours after the end of their day', async () => {
  const source = await start();
  source.env.MOVING_WAIT = 'on';
  // The session lasts until the next day, to which the clock goes below.
  source.state.minutes = 24 * 60;
  source.outside.moving = { [THING]: '2026-10-25T12:00:00Z' };
  const at = (name: string, day: number, time: string) => name.replace('day=26', `day=${day}`).replace('2300', time);
  const files = [PARQUET, ITEM] as const;
  const bodyOf = (name: string, mobility = 'fixed') => (name.endsWith('.parquet') ? parquet(mobility) : JSON.stringify(item({ properties: { 'opensensor:mobility': mobility } })));
  const answerTo = async (name: string, body: string | Uint8Array, more = {}) => {
    const answer = await source.send(name, { body, ...more });
    return [answer.status, answer.status === 200 ? '' : await answer.text()];
  };
  const early = (until: string) => [429, `<?xml version="1.0" encoding="UTF-8"?>\n<Error><Code>ObjectTooEarly</Code><NotBefore>${until}</NotBefore><Message>This file may come later</Message></Error>`];
  const says = (updated: string) => JSON.stringify(collection(source.env.UPSTREAM, { updated }));

  // It is 2026-10-27, 09:05. The same moment for each file of a day, fixed or moving, the first and the last one.
  for (const name of files) for (const mobility of ['fixed', 'moving']) for (const [day, time, until] of [[26, '0000', '2026-10-28'], [26, '2345', '2026-10-28'], [27, '0900', '2026-10-29'], [28, '0000', '2026-10-30']] as const) {
    assert.deepEqual(await answerTo(at(name, day, time), bodyOf(name, mobility)), early(`${until}T00:00:00Z`), `${name} ${mobility} ${day} ${time}`);
  }
  // Also one with a fault, since nothing of it was looked at, and one that is too large. Nothing is written for any of them.
  assert.deepEqual(await answerTo(PARQUET, 'damaged'), early('2026-10-28T00:00:00Z'));
  assert.deepEqual(await answerTo(PARQUET, Buffer.alloc(300 * 1024)), early('2026-10-28T00:00:00Z'));
  for (const updated of ['2026-10-26T23:14:50.123Z', '2026-10-26T00:00:00Z']) assert.deepEqual(await answerTo(COLLECTION, says(updated)), early('2026-10-28T00:00:00Z'));
  assert.equal(source.got.length, 0);

  // The day before is over for long enough, from the time of the yes on and before it. What is from before the yes never waits.
  for (const name of files) for (const [day, time] of [[25, '2345'], [25, '1200'], [25, '1145']] as const) assert.equal((await answerTo(at(name, day, time), bodyOf(name)))[0], 200, `${name} ${day} ${time}`);
  for (const updated of ['2026-10-25T23:59:59.999Z', '2026-10-25T11:59:50Z']) assert.equal((await answerTo(COLLECTION, says(updated)))[0], 200, updated);
  // The guides and the test of the place say nothing about a day.
  for (const name of [COLLECTION.replace('collection.json', 'README.md'), COLLECTION.replace('collection.json', 'AGENTS.md'), CREATE, OVERWRITE]) assert.equal((await answerTo(name, 'x'))[0], 200, name);
  // To the millisecond, by the clock of the gateway.
  source.clock.now = Date.UTC(2026, 9, 28) - 1;
  const date = { date: amzDate(source.clock.now) };
  assert.deepEqual(await answerTo(PARQUET, parquet('moving'), date), early('2026-10-28T00:00:00Z'));
  source.clock.now += 1;
  for (const name of files) assert.equal((await answerTo(name, bodyOf(name, 'moving'), date))[0], 200, name);
  assert.equal((await answerTo(COLLECTION, says('2026-10-26T23:14:50Z'), date))[0], 200);
});

test('the wait changes no other answer, and holds only for a Thing with a yes and where it is on', async () => {
  const source = await start();
  const file = { body: parquet('moving') };
  const codesOf = async (name: string, change: object) => (await codeOf(await source.send(name, change))).join(' ');
  // Off, as production until its line is there. The time of the yes is the only rule.
  source.outside.moving = { [THING]: '2026-10-26T23:00:00Z' };
  assert.equal((await source.send(PARQUET, file)).status, 200);
  source.env.MOVING_WAIT = 'on';
  // The first window of the yes waits, and the one before it does not.
  assert.equal(await codesOf(PARQUET.replace('2300', '2300_02'), file), '429 ObjectTooEarly');
  // A file from before the yes is refused for good at once, and a day that is too far ahead too. It must not hold up the rest.
  await passed(source, PARQUET.replace('2300', '2245'), file, MOVES);
  await passed(source, PARQUET.replace('day=26', 'day=29'), file, /The date is too far ahead/);
  // A fault of the key or of the header is said first.
  assert.equal(await codesOf(PARQUET, { ...file, secret: 'x'.repeat(43) }), '403 SignatureDoesNotMatch');
  assert.equal(await codesOf(PARQUET, { ...file, headers: { 'if-none-match': undefined } }), '400 InvalidRequest');
  // A Collection with a fault of its own hears that.
  assert.equal(await codesOf(COLLECTION, { body: JSON.stringify(collection(source.env.UPSTREAM, { license: 'x' })) }), '400 LicenseNotAllowed');
  // A Thing with no yes never waits.
  source.outside.moving = { [OTHER]: '2026-01-01T00:00:00Z' };
  assert.equal((await source.send(PARQUET.replace('2300', '2315'), { body: parquet() })).status, 200);
  assert.equal((await source.send(COLLECTION, { body: JSON.stringify(collection(source.env.UPSTREAM)) })).status, 200);
  // A line, a list or a setting that is wrong is our fault. Nobody knows then if the file has to wait, so it does.
  const before = source.got.length;
  for (const moving of [{ [THING]: 'soon' }, [], null]) {
    source.outside.moving = moving as unknown as typeof source.outside.moving;
    assert.equal(await codesOf(PARQUET.replace('2300', '2330'), { body: parquet() }), '503 ServiceUnavailable');
  }
  source.outside.moving = {};
  for (const wrong of ['', 'off', 'ON', 'true', true]) {
    source.env.MOVING_WAIT = wrong as string;
    assert.equal(await codesOf(PARQUET.replace('2300', '2330'), { body: parquet() }), '503 ServiceUnavailable');
  }
  assert.equal(source.got.length, before);
});

test('the largest File Item of a moving Thing goes in', async () => {
  const source = await start();
  source.outside.moving = { [THING]: '2026-01-01T00:00:00Z' };
  // The File Item of the one board that has a receiver, from the spec, with all its statistics. In place of its few cells it gets 90 that do
  // not touch, one for each row of 15 minutes. A hexagon has 7 points of 2 numbers, and a number has up to 17 digits, as the board writes
  // the shortest text that reads back as the same number.
  const golden = join(checkout(), 'fixtures/golden/waveshare-esp32-s3-sim7670g');
  const real = JSON.parse(readFileSync(join(golden, readdirSync(golden).filter((name) => /^data_\d+\.json$/.test(name))[0]), 'utf8'));
  const ring = Array.from({ length: 7 }, () => [-123.12345678901233, -45.123456789012344]);
  assert.deepEqual(ring[0].map((number) => String(number).replace(/\D/g, '').length), [17, 17]);
  const geometry = { type: 'MultiPolygon', coordinates: Array.from({ length: 90 }, () => [ring]) };
  const body = JSON.stringify({ ...real, collection: THING, geometry });
  assert.equal(real.properties['opensensor:mobility'], 'moving');
  assert.equal((await source.send(ITEM, { body })).status, 200, String(body.length));
  // The numbers in docs/hosting.md.
  assert.deepEqual([JSON.stringify(geometry).length, body.length].map((bytes) => Math.round(bytes / 1000)), [27, 33]);
});

// A server on this computer in front of the Worker. Like the runtime of Cloudflare it closes the connection when the answer is there and the
// body is still on its way. That one waits for 64 KiB or a second more, and this one for nothing.
const serve = async (source: Awaited<ReturnType<typeof start>>) => {
  const server = createServer(async (incoming, response) => {
    const headers = Object.fromEntries(Object.entries(incoming.headers).map(([name, value]) => [name, String(value)]));
    const request = new Request(`https://${HOST}${incoming.url}`, { method: incoming.method, headers, body: Readable.toWeb(incoming), duplex: 'half' } as unknown as RequestInit);
    const answer = await handle(request, source.env, source.outside);
    const text = await answer.text();
    if (!incoming.complete) return incoming.socket.resetAndDestroy();
    response.writeHead(answer.status, { connection: 'close' }).end(text);
  });
  await new Promise<void>((ready) => { server.listen(0, '127.0.0.1', ready); });
  after(() => { server.close(); server.closeAllConnections(); });
  return (server.address() as { port: number }).port;
};
// A client that does what HttpsTransport of the firmware does. It sends the whole file in parts and only then reads. The answer, or what
// went wrong before it.
const sendAll = async (port: number, name: string, body: Uint8Array) => {
  const request = await boardPut(name, { body });
  const lines = [`PUT ${new URL(request.url).pathname} HTTP/1.1`, `host: ${HOST}`, ...[...request.headers].filter(([key]) => key !== 'host').map(([key, value]) => `${key}: ${value}`)];
  const socket = connect(port, '127.0.0.1');
  socket.pause();
  let failed = false;
  socket.on('error', () => { failed = true; });
  const write = (data: string | Uint8Array) => new Promise<void>((done) => { socket.write(data, () => done()); });
  await write(`${lines.join('\r\n')}\r\n\r\n`);
  for (let at = 0; at < body.length && !failed; at += 4096) {
    await write(body.subarray(at, at + 4096));
    // As over a radio, so that an early answer has the time to close the connection.
    await new Promise((done) => { setImmediate(done); });
  }
  if (failed) return 'the send failed';
  const parts: Buffer[] = [];
  await new Promise<void>((done) => { socket.on('data', (part: Buffer) => parts.push(part)).on('close', () => done()).resume(); });
  const text = Buffer.concat(parts).toString();
  return failed || !text ? 'the send failed' : `${text.slice(9, 12)} ${/<Code>([^<]*)</.exec(text)?.[1]}`;
};

test('a board that sends all before it reads gets each refusal of a file', async () => {
  const source = await start();
  const port = await serve(source);
  const [far, blank] = [(name: string) => name.replace('year=2026', 'year=2029'), (bytes: number) => Buffer.alloc(bytes, 0x20)];
  // By the date, the size, the footer, and the two that stop the board. Its person needs the code too.
  const cases: [string, Uint8Array, string][] = [
    [far(PARQUET), parquet(), '400 ObjectNotAccepted'], [far(PARQUET), padded(256 * 1024), '400 ObjectNotAccepted'],
    [PARQUET, padded(256 * 1024 + 1), '400 ObjectNotAccepted'], [PARQUET, padded(DROPPED_BYTES), '400 ObjectNotAccepted'], [ITEM, blank(435_024), '400 ObjectNotAccepted'],
    [PARQUET, parquet('moving', undefined, ' '.repeat(200_000)), '400 ObjectNotAccepted'], [PARQUET, blank(256 * 1024), '400 ObjectNotAccepted'],
    [far(ITEM), blank(40 * 1024), '400 DateInFuture'], [ITEM, Buffer.from(JSON.stringify(item({ properties: { 'opensensor:mobility': 'moving' } })).padEnd(40 * 1024)), '400 MovingThing'],
    [COLLECTION, blank(300_000), '413 EntityTooLarge'],
  ];
  assert.deepEqual(await Promise.all(cases.map(([name, body]) => sendAll(port, name, body))), cases.map(([, , answer]) => answer));
  assert.equal(source.got.length, 0);
  // A file that no board writes. The answer comes at once, and this client never sees it.
  assert.equal(await sendAll(port, PARQUET, blank(4 * DROPPED_BYTES)), 'the send failed');
});

test('a refused file is read up to a limit, and nothing of one that says it is longer', async () => {
  const source = await start();
  const count = async (length: string | undefined, name = PARQUET.replace('year=2026', 'year=2029')) => {
    const signed = await boardPut(name, { late: { 'content-length': length } });
    let bytes = 0;
    // It never ends by itself.
    const body = new ReadableStream({ pull: (to) => { bytes += 64 * 1024; to.enqueue(new Uint8Array(64 * 1024)); } }, { highWaterMark: 0 });
    const answer = await handle(new Request(signed, { method: 'PUT', body, duplex: 'half' } as unknown as RequestInit), source.env, source.outside);
    return [bytes, ...await codeOf(answer)];
  };
  assert.deepEqual(await count(String(DROPPED_BYTES)), [DROPPED_BYTES + 64 * 1024, 400, 'ObjectNotAccepted']);
  assert.deepEqual(await count(undefined), [DROPPED_BYTES + 64 * 1024, 400, 'ObjectNotAccepted']);
  assert.deepEqual(await count(String(DROPPED_BYTES + 1)), [0, 400, 'ObjectNotAccepted']);
  assert.deepEqual(await count(String(DROPPED_BYTES + 1), PARQUET), [0, 400, 'ObjectNotAccepted']);
  // One that comes too early is read in the same way, since its board has to hear that it waits.
  source.env.MOVING_WAIT = 'on';
  source.outside.moving = { [THING]: '2026-01-01T00:00:00Z' };
  assert.deepEqual(await count(String(DROPPED_BYTES), PARQUET), [DROPPED_BYTES + 64 * 1024, 429, 'ObjectTooEarly']);
  assert.deepEqual(await count(String(DROPPED_BYTES + 1), PARQUET), [0, 429, 'ObjectTooEarly']);
  // A stranger is not read at all.
  const stranger = await boardPut(PARQUET, { secret: 'x' });
  assert.deepEqual(await codeOf(await handle(stranger, source.env, source.outside)), [403, 'SignatureDoesNotMatch']);
  assert.equal(stranger.bodyUsed, false);
  // The largest that the firmware can write with all 128 columns, 8 groups of 90 rows and nothing compressed, as in the test of the sizes.
  assert.ok(720 * (124 * 4 + 3 * 8 + 25) + 8 * 128 * 180 + 16 * 1024 < DROPPED_BYTES);
});

test('a file that is hours ahead goes in, and only one of a day too far is refused for good', async () => {
  const source = await start();
  source.state.minutes = 100 * 24 * 60;
  const day = (now: number, days: number) => {
    const [year, month, date] = new Date(now + days * 24 * 60 * 60_000).toISOString().slice(0, 10).split('-');
    return PARQUET.replace(/year=.*\//, `year=${year}/month=${month}/day=${date}/`);
  };
  // Around midnight, and at the end of a year, with a clock of the board that is 14 minutes off to both sides.
  for (const midnight of [Date.UTC(2026, 9, 28), Date.UTC(2027, 0, 1)]) for (const minutes of [-15, -1, 0, 1, 15]) for (const off of [-14, 0, 14]) {
    const now = midnight + minutes * 60_000;
    source.clock.now = now;
    const board = now + off * 60_000;
    const date = amzDate(board);
    const window = new Date(board - (board % (15 * 60_000))).toISOString();
    const [, year, month, d, hour, minute] = /^(\d+)-(\d+)-(\d+)T(\d+):(\d+)/.exec(window) ?? [];
    const name = `thing=${THING}/year=${year}/month=${month}/day=${d}/data_${hour}${minute}.parquet`;
    assert.ok([200, 412].includes((await source.send(name, { date, body: parquet() })).status), `${name} at ${date}`);
    // The whole next day of UTC goes in.
    assert.ok([200, 412].includes((await source.send(day(now, 1).replace('2300', '2345'), { date, body: parquet() })).status));
    await passed(source, day(now, 2).replace('2300', '0000'), { date, body: parquet() }, TOO_FAR);
  }
});

test('only a data file is ever passed over', async () => {
  const source = await start();
  const ahead = (name: string) => name.replace('year=2026', 'year=2031');
  await passed(source, ahead(PARQUET), {}, TOO_FAR);
  await refused(source, ahead(ITEM), {}, 400, 'DateInFuture');
  for (const name of [PARQUET, ITEM]) {
    // Who sends it and how comes first, so a wrong key or a damaged body is never taken for a bad file.
    await refused(source, ahead(name), { secret: 'x'.repeat(43) }, 403, 'SignatureDoesNotMatch');
    await refused(source, name, { body: parquet('moving'), headers: { 'x-amz-content-sha256': 'a'.repeat(64) } }, 400, 'XAmzContentSHA256Mismatch');
    await refused(source, name, { body: '' }, 400, 'InvalidRequest');
  }
  await refused(source, ITEM, { body: '{}' }, 400, 'InvalidItem');
  const platform = source.env.UPSTREAM;
  for (const [more, code] of [[{ 'opensensor:mobility': 'moving' }, 'MovingThing'], [{ updated: '2031-01-01T00:00:00Z' }, 'DateInFuture'], [{ license: 'x' }, 'LicenseNotAllowed'], [{ 'storage:schemes': {} }, 'PublicEndpointWrong'], [{ id: OTHER }, 'InvalidCollection']] as const) {
    await refused(source, COLLECTION, { body: JSON.stringify(collection(platform, more)) }, 400, code);
  }
  for (const name of [`thing=${THING}/README.md`, CREATE, OVERWRITE]) assert.notEqual((await codeOf(await source.send(name, { body: 'x'.repeat(30_000) })))[1], 'ObjectNotAccepted');
  assert.equal(source.got.length, 0);
});

test('too many files at once are told to wait, by the Thing that signed', async () => {
  const source = await start();
  source.limit.success = false;
  await refused(source, CREATE, {}, 429, 'SlowDown');
  await refused(source, CREATE, { secret: 'x'.repeat(43) }, 403, 'SignatureDoesNotMatch');
  assert.deepEqual([source.limit.keys, source.got.length], [[THING], 0]);
});

const planned = (status: number, body = '<Error><Code>AccessDenied</Code><Message>canary-of-source</Message></Error>', headers = {}) => () => ({ status, body, headers });

test('a fault of source.coop is 503, and never an answer that stops a board', async () => {
  const source = await start();
  assert.equal((await source.send(OVERWRITE)).status, 200);
  for (const status of [301, 307, 400, 401, 403, 404, 409, 411, 500, 501, 502, 503]) {
    // A refused session gets one more try, so both answers are the planned one.
    source.state.fail = [planned(status, undefined, { location: 'http://127.0.0.1:9/' }), planned(status)];
    source.outside.memory.notBefore = undefined;
    log.length = 0;
    await refused(source, OVERWRITE, {}, 503, 'ServiceUnavailable');
    assert.deepEqual(log, [`source.coop answered ${status}`]);
    source.state.fail = [];
  }
  source.outside.memory.notBefore = undefined;
  source.state.fail = [planned(412)];
  await refused(source, OVERWRITE, {}, 503, 'ServiceUnavailable');
  source.state.fail = [planned(429)];
  await refused(source, OVERWRITE, {}, 429, 'SlowDown');
  source.state.fail = [() => ({ status: 0, hang: true })];
  await refused(source, OVERWRITE, {}, 503, 'ServiceUnavailable');
  assert.equal((await source.send(OVERWRITE)).status, 200);
  const away = { ...source.env, UPSTREAM: 'http://127.0.0.1:9' };
  away.SETTINGS_CHECK = await checkOf(MASTER, away);
  assert.equal((await handle(await boardPut(OVERWRITE), away, { ...source.outside, memory: {} })).status, 503);
});

test('a setting that is missing or wrong is 503 for each request, also for one that is not signed', async () => {
  const source = await start();
  const wrong: Record<string, unknown> = {
    HOSTNAME: 'other.example.org', UPSTREAM: 'https://other.example.org', BUCKET: 'other-bucket', PREFIX: 'opensensor-space/prod', REGION: 'eu-central-1',
    SETTINGS_CHECK: '0123456789abcdef', MASTER_SECRET: `${MASTER}x`,
  };
  for (const name of ['MASTER_SECRET', 'SOURCE_KEY', 'UPSTREAM', 'BUCKET', 'PREFIX', 'REGION', 'ROLE_ARN', 'HOSTNAME', 'SETTINGS_CHECK', 'LIMITER']) {
    for (const value of [undefined, ...(name === 'LIMITER' ? [] : ['']), ...(wrong[name] ? [wrong[name]] : [])]) {
      for (const change of [{}, { secret: 'x'.repeat(43) }, { late: { authorization: undefined } }, { method: 'GET' }]) {
        log.length = 0;
        const answer = await handle(await boardPut(OVERWRITE, change), { ...source.env, [name]: value as never }, source.outside);
        assert.deepEqual(await codeOf(answer), [503, 'ServiceUnavailable'], `${name} ${value}`);
        assert.deepEqual(log, ['a setting is missing or wrong']);
      }
    }
  }
  // Both at once, so that nothing fits and nothing is there to compare.
  assert.deepEqual(await codeOf(await handle(await boardPut(OVERWRITE, { method: 'GET' }), { ...source.env, MASTER_SECRET: '', SETTINGS_CHECK: '' }, source.outside)), [503, 'ServiceUnavailable']);
  // The text of the check value never changes, or each board would get 503. Made with node:crypto from the same text.
  assert.equal(await checkOf(MASTER, { HOSTNAME: HOST, UPSTREAM: 'https://data.source.coop', BUCKET: 'walkthru-earth', PREFIX: 'opensensor-space/dev', REGION: 'us-west-2' }), '93ba398b81c5af29');
  // Another name in front of the same Worker is a wrong setting too. A line break at the end of the master secret is not.
  const url = `https://other.example.org${FOLDER}${encoded(CREATE)}`;
  await refused(source, CREATE, { url }, 503, 'ServiceUnavailable');
  assert.equal(source.got.length, 0);
  assert.equal((await handle(await boardPut(OVERWRITE), { ...source.env, MASTER_SECRET: `${MASTER}\n`, SOURCE_KEY: `${SOURCE_KEY}\n` }, source.outside)).status, 200);
});

test('a key of source.coop that no longer works is 503, and nothing is kept of it', async () => {
  const source = await start();
  const bad = [
    { status: 400, body: '<ErrorResponse><Error><Code>InvalidIdentityToken</Code></Error></ErrorResponse>' }, { status: 403, body: '' }, { status: 500, body: 'x' }, { status: 200, body: '' },
    { status: 200, body: '<Credentials><AccessKeyId>a</AccessKeyId></Credentials>' },
    { status: 200, body: '<AccessKeyId>a</AccessKeyId><SecretAccessKey>b</SecretAccessKey><SessionToken>c</SessionToken><Expiration>never</Expiration>' },
    { status: 200, body: `<AccessKeyId>a</AccessKeyId><SecretAccessKey>b</SecretAccessKey><SessionToken>c</SessionToken><Expiration>${new Date(NOW + 60_000).toISOString()}</Expiration>` },
  ];
  const until = new Date(NOW + 60 * 60_000).toISOString();
  // A good text with another status, and values that would not be plain text.
  bad.push({ status: 500, body: source.credentials('a', 'b', until) }, { status: 201, body: source.credentials('a', 'b', until) }, { status: 200, body: source.credentials('a', 'b&amp;c', until) },
    { status: 200, body: source.credentials('a<b', 'c', until) }, { status: 200, body: source.credentials('a b', 'c', until) }, { status: 200, body: source.credentials('a', 'c'.repeat(4097), until) });
  for (const answer of bad) {
    source.state.sts = [answer];
    source.outside.memory.notBefore = undefined;
    await refused(source, OVERWRITE, {}, 503, 'ServiceUnavailable');
    assert.equal(source.outside.memory.session, undefined);
  }
  assert.equal(source.uploads().length, 0);
  source.outside.memory.notBefore = undefined;
  assert.equal((await source.send(OVERWRITE)).status, 200);
  const { body, headers } = source.got.findLast(({ path }) => path === '/.sts') ?? assert.fail();
  assert.equal(headers['content-type'], 'application/x-www-form-urlencoded');
  assert.deepEqual(Object.fromEntries(new URLSearchParams(body.toString())), {
    Action: 'AssumeRoleWithWebIdentity', Version: '2011-06-15', DurationSeconds: '3600', RoleArn: source.env.ROLE_ARN, RoleSessionName: 'opensensor-gateway', WebIdentityToken: SOURCE_KEY,
  });
});

test('no redirect of source.coop is followed, so its key and a file go to no other host', async () => {
  const source = await start();
  let visits = 0;
  const other = createServer((_, response) => { visits += 1; response.end(source.credentials('a', 'b', new Date(NOW + 60 * 60_000).toISOString())); });
  await new Promise<void>((ready) => { other.listen(0, '127.0.0.1', ready); });
  const location = `http://127.0.0.1:${(other.address() as { port: number }).port}/`;
  for (const status of [301, 302, 303, 307, 308]) {
    source.state.sts = [{ status, body: '', headers: { location } }];
    source.outside.memory.notBefore = undefined;
    await refused(source, OVERWRITE, {}, 503, 'ServiceUnavailable');
  }
  source.outside.memory.notBefore = undefined;
  assert.equal((await source.send(OVERWRITE)).status, 200);
  for (const status of [301, 302, 303, 307, 308]) {
    source.state.fail = [planned(status, '', { location })];
    await refused(source, OVERWRITE, {}, 503, 'ServiceUnavailable');
  }
  assert.equal(visits, 0);
  other.closeAllConnections();
  await new Promise((done) => { other.close(done); });
});

test('one time limit of 25 seconds covers the sign in and the upload', async (t) => {
  const source = await start();
  const asked: number[] = [];
  let late = new AbortController();
  t.mock.method(AbortSignal, 'timeout', (ms: number) => { asked.push(ms); return late.signal; });
  assert.equal((await source.send(OVERWRITE)).status, 200);
  assert.deepEqual(asked, [25_000]);
  // Each call ends with that signal. A fetch that never answers stands for a store that hangs.
  for (const memory of [{}, source.outside.memory]) {
    let started = () => {};
    const waiting = new Promise<void>((done) => { started = done; });
    late = new AbortController();
    const fetcher = ((_: string, init: RequestInit) => new Promise((_done, fail) => { init.signal?.addEventListener('abort', () => fail(new Error('late'))); started(); })) as typeof fetch;
    const answer = handle(await boardPut(OVERWRITE), source.env, { ...source.outside, fetcher, memory });
    await waiting;
    late.abort();
    assert.equal((await answer).status, 503);
  }
});

test('a fault of one file never costs the others their session', async () => {
  const source = await start();
  await source.send(OVERWRITE);
  for (const status of [400, 404, 409, 411, 412, 429, 500, 503]) {
    for (let n = 0; n < 5; n += 1) {
      source.state.fail = [planned(status)];
      await source.send(OVERWRITE);
    }
  }
  // A Content-MD5 of the board, right or wrong, is not handed on.
  assert.equal((await source.send(OVERWRITE, { headers: { 'content-md5': 'AAAAAAAAAAAAAAAAAAAAAA==' } })).status, 200);
  assert.ok(source.handed.every(({ headers }) => !headers.has('content-md5')));
  assert.deepEqual([source.state.sessions, source.uploads().length], [1, 42]);
});

test('a refused session is given up, and the next sign in waits', async () => {
  const source = await start();
  const { memory } = source.outside;
  for (const status of [401, 403]) {
    memory.notBefore = undefined;
    await source.send(OVERWRITE);
    const before = source.state.sessions;
    source.state.fail = [planned(status), planned(status)];
    await refused(source, OVERWRITE, {}, 503, 'ServiceUnavailable');
    assert.deepEqual([source.state.sessions - before, memory.session], [1, undefined]);
    // Nobody signs in for ten seconds, whatever comes.
    const calls = source.got.length;
    for (let n = 0; n < 5; n += 1) await refused(source, OVERWRITE, {}, 503, 'ServiceUnavailable');
    source.clock.now += PAUSE_MS - 1;
    await refused(source, OVERWRITE, {}, 503, 'ServiceUnavailable');
    assert.equal(source.got.length, calls);
    source.clock.now += 1;
    assert.equal((await source.send(OVERWRITE)).status, 200);
  }
  // A sign in that fails waits the same way.
  memory.session = undefined;
  source.state.sts = [{ status: 403, body: '' }];
  const calls = source.got.length;
  for (let n = 0; n < 5; n += 1) await refused(source, OVERWRITE, {}, 503, 'ServiceUnavailable');
  assert.equal(source.got.length, calls + 1);
  // The same when the session was refused first. Nothing of it stays.
  source.clock.now += PAUSE_MS;
  await source.send(OVERWRITE);
  source.state.fail = [planned(403)];
  source.state.sts = [{ status: 403, body: '' }];
  await refused(source, OVERWRITE, {}, 503, 'ServiceUnavailable');
  assert.equal(memory.session, undefined);
  // A refused session that another request has replaced already needs no sign in at all.
  source.clock.now += PAUSE_MS;
  await source.send(OVERWRITE);
  const good = memory.session;
  const sessions = source.state.sessions;
  memory.session = { id: 'old', secret: 'old', token: 'old', until: NOW + 60 * 60_000 };
  source.state.fail = [() => { memory.session = good; return { status: 403 }; }];
  assert.equal((await source.send(OVERWRITE)).status, 200);
  assert.deepEqual([source.state.sessions, memory.session], [sessions, good]);
  // A refused session never throws a newer good one away.
  memory.session = undefined;
  source.state.fail = [() => { memory.session = good; return { status: 403 }; }];
  await refused(source, OVERWRITE, {}, 503, 'ServiceUnavailable');
  assert.equal(memory.session, good);
});

const error400 = (code: string, more = '') => `<?xml version="1.0" encoding="UTF-8"?>\n<Error><Code>${code}</Code><Message>canary-of-source</Message>${more}</Error>`;

test('a 400 with the code ExpiredToken is an ended session, with one sign in and one more try', async () => {
  const source = await start();
  const { memory } = source.outside;
  await source.send(OVERWRITE);
  source.state.fail = [planned(400, error400('ExpiredToken'))];
  assert.equal((await source.send(PARQUET, { body: parquet() })).status, 200);
  assert.deepEqual([source.state.sessions, source.uploads().length, source.files.size], [2, 3, 2]);
  // The next one so soon after that finds the pause, and then all goes on.
  source.state.fail = [planned(400, error400('ExpiredToken'))];
  await refused(source, OVERWRITE, {}, 503, 'ServiceUnavailable');
  assert.deepEqual([source.state.sessions, source.uploads().length], [2, 4]);
  source.clock.now += PAUSE_MS;
  assert.equal((await source.send(OVERWRITE)).status, 200);
  // With the same answer after the new sign in it is still no fault of the board, so 503 and never 400.
  source.clock.now += PAUSE_MS;
  const [sessions, uploads] = [source.state.sessions, source.uploads().length];
  source.state.fail = [planned(400, error400('ExpiredToken')), planned(400, error400('ExpiredToken'))];
  log.length = 0;
  await refused(source, OVERWRITE, {}, 503, 'ServiceUnavailable');
  assert.deepEqual([source.state.sessions - sessions, source.uploads().length - uploads, memory.session], [1, 2, undefined]);
  assert.deepEqual(log, ['source.coop answered 400']);
  const calls = source.got.length;
  source.clock.now += PAUSE_MS - 1;
  await refused(source, OVERWRITE, {}, 503, 'ServiceUnavailable');
  assert.equal(source.got.length, calls);
  source.clock.now += 1;
  assert.equal((await source.send(OVERWRITE)).status, 200);
});

test('any other 400 keeps the session, whatever its body says', async () => {
  const source = await start();
  await source.send(OVERWRITE);
  const { session } = source.outside.memory;
  const bodies = [
    '', 'x', 'ExpiredToken', '{"Code":"ExpiredToken"}', '<Code>ExpiredToken', '<code>ExpiredToken</code>',
    ...['InvalidDigest', 'BadDigest', 'InvalidToken', 'ExpiredTokenException', 'expiredtoken', ' ExpiredToken ', '', 'NotExpiredToken'].map((code) => error400(code)),
    error400('InvalidRequest', '<Detail>ExpiredToken</Detail><Code>ExpiredToken</Code>'),
    `${' '.repeat(4096)}${error400('ExpiredToken')}`, `<Error>${'x'.repeat(2 ** 20)}<Code>ExpiredToken</Code></Error>`, `<Error>${' '.repeat(4096 - 20)}<Code>ExpiredToken</Code></Error>`,
  ];
  for (const body of bodies) {
    source.state.fail = [planned(400, body)];
    await refused(source, OVERWRITE, {}, 503, 'ServiceUnavailable');
    assert.equal(source.outside.memory.session, session, body.slice(0, 80));
  }
  // The same code with another status is not that answer either.
  for (const status of [404, 409, 500]) {
    source.state.fail = [planned(status, error400('ExpiredToken'))];
    await refused(source, OVERWRITE, {}, 503, 'ServiceUnavailable');
  }
  assert.deepEqual([source.state.sessions, source.outside.memory.session], [1, session]);
  assert.equal((await source.send(OVERWRITE)).status, 200);
});

test('only the start of a 400 is read, and one that breaks off or hangs keeps the session', async (t) => {
  const source = await start();
  await source.send(OVERWRITE);
  const { memory } = source.outside;
  const { session } = memory;
  // One 400 with this body, and the real answers after it.
  const send = async (stream: ReadableStream<Uint8Array>) => {
    let first = true;
    const fetcher = (async (url: string, init: RequestInit) => {
      if (!first) return source.outside.fetcher(url, init);
      first = false;
      return new Response(stream, { status: 400 });
    }) as typeof fetch;
    return (await handle(await boardPut(OVERWRITE, { date: amzDate(source.clock.now) }), source.env, { ...source.outside, fetcher })).status;
  };
  const bytes = (text: string) => new TextEncoder().encode(text);
  // A body without an end, in parts of 1 KiB. It is given up after the fourth part, and the stream may ask for one more ahead.
  let [parts, ended] = [0, false];
  assert.equal(await send(new ReadableStream({ pull: (c) => { parts += 1; c.enqueue(bytes('x'.repeat(1024))); }, cancel: () => { ended = true; } })), 503);
  assert.ok(parts <= 5 && ended, `${parts} parts`);
  assert.equal(memory.session, session);
  // It breaks off, before the code and right after it.
  for (const text of ['<Error>', error400('ExpiredToken')]) {
    let sent = false;
    assert.equal(await send(new ReadableStream({ pull: (c) => { if (sent) c.error(new Error('canary-of-source')); else c.enqueue(bytes(text)); sent = true; } })), 503);
    assert.equal(memory.session, session);
  }
  // It hangs, and the one time limit ends it.
  const late = new AbortController();
  const mocked = t.mock.method(AbortSignal, 'timeout', () => late.signal);
  const hanging = new ReadableStream<Uint8Array>({ start: (c) => { late.signal.addEventListener('abort', () => c.error(new Error('late'))); } });
  setTimeout(() => late.abort(), 50);
  assert.equal(await send(hanging), 503);
  mocked.mock.restore();
  assert.deepEqual([source.state.sessions, memory.session], [1, session]);
  // The code in many small parts and with more after the limit is found.
  const long = `${error400('ExpiredToken')}${'x'.repeat(9000)}`;
  let at = 0;
  assert.equal(await send(new ReadableStream({ pull: (c) => { if (at >= long.length) c.close(); else c.enqueue(bytes(long.slice(at, at + 7))); at += 7; } })), 200);
  assert.equal(source.state.sessions, 2);
});

test('30 uploads at once with an ended session make one sign in', async () => {
  const source = await start();
  await source.send(OVERWRITE);
  source.state.valid.clear();
  // The sign in ends only when all 30 were refused, almost ten seconds later. So each of them has to decide by itself.
  const { fetcher } = source.outside;
  let refusals = 0;
  let allRefused = () => {};
  const waiting = new Promise<void>((done) => { allRefused = done; });
  source.outside.fetcher = (async (url: string, init: RequestInit) => {
    if (url.endsWith('/.sts')) {
      source.clock.now += PAUSE_MS - 1;
      await waiting;
      return fetcher(url, init);
    }
    const answer = await fetcher(url, init);
    if (answer.status === 403) refusals += 1;
    if (refusals === 30) setTimeout(allRefused, 20);
    return answer;
  }) as typeof fetch;
  const answers = await Promise.all(Array.from({ length: 30 }, () => source.send(OVERWRITE)));
  assert.equal(source.state.sessions, 2);
  assert.deepEqual([200, 503].map((status) => answers.filter((answer) => answer.status === status).length), [1, 29]);
  assert.equal((await source.send(OVERWRITE)).status, 200);
  assert.equal(source.state.sessions, 2);
});

test('a new session that is refused at once is not asked for again with the next file', async () => {
  const source = await start();
  source.state.fail = [planned(403)];
  await refused(source, OVERWRITE, {}, 503, 'ServiceUnavailable');
  await refused(source, OVERWRITE, {}, 503, 'ServiceUnavailable');
  assert.deepEqual([source.state.sessions, source.uploads().length], [1, 1]);
  source.clock.now += PAUSE_MS;
  assert.equal((await source.send(OVERWRITE)).status, 200);
});

test('the Worker that is deployed keeps its session for the next file', async () => {
  const source = await start();
  source.state.minutes = (Date.now() - NOW) / 60_000 + 60;
  OUTSIDE.hosted[THING] = VERSION;
  try {
    for (let n = 0; n < 2; n += 1) assert.equal((await worker.fetch(await boardPut(OVERWRITE, { date: amzDate(Date.now()) }), source.env)).status, 200);
  } finally {
    delete OUTSIDE.hosted[THING];
    delete OUTSIDE.memory.session;
  }
  assert.deepEqual([source.state.sessions, source.uploads().length], [1, 2]);
});

test('no file is more than one day ahead, and no Collection more than the end of such a file', async () => {
  const source = await start();
  // NOW is the 27th at 09:05.
  const at = (day: string) => PARQUET.replace('month=10/day=26', day);
  assert.equal((await source.send(at('month=10/day=28'), { body: parquet() })).status, 200);
  for (const day of ['month=10/day=29', 'month=11/day=01']) {
    await passed(source, at(day), { body: parquet() }, TOO_FAR);
    await refused(source, at(day).replace('parquet', 'json'), { body: JSON.stringify(item()) }, 400, 'DateInFuture');
  }
  await passed(source, PARQUET.replace('2026', '2099'), { body: parquet() }, TOO_FAR);
  const body = (ms: number) => JSON.stringify(collection(source.env.UPSTREAM, { updated: new Date(NOW + ms).toISOString() }));
  assert.equal((await source.send(COLLECTION, { body: body(2 * DAY_MS) })).status, 200);
  await refused(source, COLLECTION, { body: body(2 * DAY_MS + 1) }, 400, 'DateInFuture');
  // The first and the last moment of a day. A board whose last file goes in gets its Collection in too, whose time is the end of that file.
  source.state.minutes = 3 * 24 * 60;
  for (const now of [Date.UTC(2026, 9, 27), Date.UTC(2026, 9, 28) - 1]) {
    source.clock.now = now;
    source.outside.memory.session = undefined;
    const date = amzDate(now);
    const last = at('month=10/day=28').replace('2300', '2345');
    assert.ok([200, 412].includes((await source.send(last, { body: parquet(), date })).status));
    assert.ok([200, 412].includes((await source.send(last.replace('parquet', 'json'), { body: JSON.stringify(item()), date })).status));
    assert.equal((await source.send(COLLECTION, { body: JSON.stringify(collection(source.env.UPSTREAM, { updated: '2026-10-29T00:00:00Z' })), date })).status, 200);
    await passed(source, at('month=10/day=29'), { body: parquet(), date }, TOO_FAR);
  }
});

test('the Worker that is deployed uses the real list, the real clock and the real fetch', async () => {
  const read = (name: string) => JSON.parse(readFileSync(new URL(`../${name}.json`, import.meta.url), 'utf8'));
  assert.deepEqual({ ...OUTSIDE, memory: undefined }, { fetcher: fetch, clock: Date.now, hosted: read('hosted'), moving: read('moving'), random: Math.random, memory: undefined, github: {} });
  const source = await start();
  // A Thing of the tests is not in the list, and nothing goes out for it.
  assert.deepEqual(await codeOf(await worker.fetch(await boardPut(OVERWRITE, { date: amzDate(Date.now()) }), source.env)), [403, 'InvalidAccessKeyId']);
  assert.equal(source.got.length, 0);
});

test('the parts of the Authorization text have limits', async () => {
  const source = await start();
  const secret = 'x'.repeat(43);
  for (const [key, code] of [['ab', 'AccessDenied'], ['abc', 'InvalidAccessKeyId'], ['a'.repeat(128), 'InvalidAccessKeyId'], ['a'.repeat(129), 'AccessDenied'], ['a b', 'AccessDenied'], ['a,b', 'AccessDenied']]) await refused(source, CREATE, { key, secret }, 403, code);
  const names = (length: number) => ['a'.repeat(length)];
  await refused(source, CREATE, { key: 'abc', secret, names: names(512) }, 403, 'InvalidAccessKeyId');
  await refused(source, CREATE, { key: 'abc', secret, names: names(513) }, 403, 'AccessDenied');
  await refused(source, CREATE, { key: 'abc', secret, names: names(0) }, 403, 'AccessDenied');
});

test('no answer is kept in a cache, and none can be read as a page', async () => {
  const source = await start();
  const answers = [await source.send(CREATE), await source.send(CREATE), await source.send(CREATE, { late: { authorization: undefined } }), await source.send(CREATE, { method: 'GET' })];
  assert.deepEqual(answers.map(({ status }) => status), [200, 412, 403, 405]);
  for (const { headers } of answers) assert.equal(headers.get('cache-control'), 'no-store');
  for (const { headers } of answers.slice(1)) assert.deepEqual([headers.get('x-content-type-options'), headers.get('content-type')], ['nosniff', 'application/xml']);
});

test('an error text with a key in it reaches neither the answer nor the log', async () => {
  const source = await start();
  await source.send(CREATE);
  log.length = 0;
  const fetcher = (async (url: string, init: RequestInit) => { throw new Error(`canary ${url} ${SOURCE_KEY} ${MASTER} ${JSON.stringify(init.headers)}`); }) as typeof fetch;
  for (const memory of [{}, source.outside.memory]) {
    const answer = await handle(await boardPut(OVERWRITE), source.env, { ...source.outside, fetcher, memory });
    assert.equal(await answer.text(), '<?xml version="1.0" encoding="UTF-8"?>\n<Error><Code>ServiceUnavailable</Code><Message>Try again later</Message></Error>');
    assert.ok(!JSON.stringify([...answer.headers]).includes('canary'));
  }
  assert.deepEqual(log, ['gateway failed', 'gateway failed']);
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
  source.outside.memory.notBefore = undefined;
  source.state.fail = [planned(400, error400('ExpiredToken')), planned(400, error400('ExpiredToken'))];
  await keep(await source.send(CREATE));
  source.outside.memory.notBefore = undefined;
  source.state.sts = [{ status: 400, body: 'canary-of-source' }];
  source.outside.memory.session = undefined;
  await keep(await source.send(CREATE));
  source.outside.memory.notBefore = undefined;
  source.state.sts = [{ status: 200, body: 'canary-of-source' }];
  await keep(await source.send(CREATE));
  await keep(await source.send(CREATE, { sent: 'canary-of-body' }));
  assert.ok(answers.length >= 10 && log.length > 0);
  assert.ok(log.every((line) => /^(gateway failed|a setting is missing or wrong|source\.coop answered \d{3})$/.test(line)));
  const seen = `${answers.join('\n')}\n${log.join('\n')}`;
  for (const secret of ['canary', key, SOURCE_KEY, MASTER, THING, 'STSPRXY']) assert.ok(!seen.includes(secret), secret);
  // The key of source.coop goes only into the body of the sign in, and the key of the board nowhere.
  assert.ok(source.got.every(({ path, headers }) => !JSON.stringify([path, headers]).includes(SOURCE_KEY)));
  assert.ok(source.got.every(({ path, headers, body }) => !`${path}${JSON.stringify(headers)}${body}`.includes(key)));
});

test('the Worker can only write one file, runs no package and is apart from the one with the key of GitHub', () => {
  const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
  const code = readdirSync(new URL('../src/', import.meta.url)).filter((name) => !/^dev/.test(name)).map((name) => name.replace('.ts', '')).map((name) => read(`src/${name}.ts`)).join('\n');
  assert.deepEqual([...new Set([...code.matchAll(/method: '([A-Z]+)'/g)].map((m) => m[1]))].sort(), ['POST', 'PUT']);
  // The sign in, the file, and the public keys of GitHub, which a report alone asks for.
  assert.equal(code.match(/await fetcher\(/g)?.length, 3);
  assert.equal(read('src/github.ts').match(/await fetcher\(KEYS, /g)?.length, 1);
  assert.ok([...code.matchAll(/from '([^']+)'/g)].every(([, from]) => from.startsWith('./') || ['../hosted.json', '../moving.json'].includes(from)));
  assert.equal(JSON.parse(read('package.json')).dependencies, undefined);
  const settings = read('wrangler.toml');
  assert.doesNotMatch(settings, /GITHUB|GUEST|^MASTER_SECRET|^SOURCE_KEY/m);
  assert.match(settings, /\[observability\]\nenabled = false/);
});
