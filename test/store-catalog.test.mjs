// The whole command store-catalog.mjs against a small S3 server in this process. The server lists 2 names a page, holds
// If-Match and If-None-Match and records every request, so the tests see what went over the wire. The board files are the
// examples of the pinned stac-opensensor, and its own host documents are the expected bytes. Nothing leaves this computer.
// Moved here from tools/test_upload_catalog.py of opensensor-space-firmware.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { devNull, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { ROOT, checkout } from '../scripts/lib/spec.mjs';
import { PLAN_FILE, addressOf, loadSpec, openS3 } from '../scripts/store-catalog.mjs';
import { HOST_FILE } from '../scripts/store-upload.mjs';

const folder = checkout();
const SCRIPT = join(ROOT, 'scripts/store-catalog.mjs');
const HOST = ['--host', join(folder, 'fixtures/host.json')];
const PREFIX = 'product/open/';
const THING = 'thing=3f2b9c1e-6a7d-4e58-9b1c-2d4f6a8e0c13';
const MONTH = `${THING}/year=2026/month=10`;
const SECRET = 'not-a-real-secret-0123456789';
const KEY = 'sck_not-a-real-key';
const scratch = mkdtempSync(join(tmpdir(), 'registry-store-catalog-'));

// No credentials of the person who runs this, only fake ones. This file has a process of its own, and the commands get its environment.
for (const name of Object.keys(process.env)) if (name.startsWith('AWS_') || name === 'INIT_CWD') delete process.env[name];
const STATIC = { AWS_ACCESS_KEY_ID: 'test', AWS_SECRET_ACCESS_KEY: SECRET };
Object.assign(process.env, STATIC, {
  AWS_REGION: 'us-east-1', AWS_EC2_METADATA_DISABLED: 'true', AWS_CONFIG_FILE: devNull, AWS_SHARED_CREDENTIALS_FILE: devNull,
});
const NO_STATIC = { AWS_ACCESS_KEY_ID: undefined, AWS_SECRET_ACCESS_KEY: undefined };

const tree = (at) => Object.fromEntries(readdirSync(at, { recursive: true, withFileTypes: true }).filter((e) => e.isFile())
  .map((e) => join(e.parentPath, e.name)).sort().map((file) => [file.slice(at.length + 1), readFileSync(file)]));
const only = (files, keep) => Object.fromEntries(Object.entries(files).filter(([name]) => keep(name)));
const output = (at) => only(tree(at), (name) => name !== PLAN_FILE);
const EXAMPLES = tree(join(folder, 'examples'));
const HOST_DOCS = only(EXAMPLES, (name) => HOST_FILE.test(name));
const isDayFile = (name) => name.includes('/day=');
const pair = (path) => ({ [`${path}.json`]: '{}', [`${path}.parquet`]: 'x' });
const hrefs = (catalog, rel) => JSON.parse(catalog).links.filter((l) => l.rel === rel).map((l) => l.href);

// Each document of a month is written before the Catalog of its year, which links the month, and the root is the last one.
const assertInOrder = (puts) => {
  for (const name of puts.filter((n) => n.includes('/month='))) assert.ok(puts.indexOf(name) < puts.indexOf(join(dirname(dirname(name)), 'catalog.json')), name);
  assert.equal(puts.at(-1), 'catalog.json');
};

// The examples as the boards leave them, each File Item with a Parquet file.
const boardFiles = () => {
  const files = only(EXAMPLES, (name) => name.startsWith('thing=') && !HOST_FILE.test(name));
  for (const name of Object.keys(files).filter(isDayFile)) files[name.replace(/json$/, 'parquet')] = 'x';
  return files;
};

const xml = (text) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
const servers = [];
after(async () => {
  for (const server of servers) {
    server.closeAllConnections();
    await new Promise((done) => { server.close(done); });
  }
  rmSync(scratch, { recursive: true, force: true });
});

// A bucket named things with these files under PREFIX and one file outside of it.
const storeWith = async (files) => {
  const store = {
    objects: new Map([...Object.entries(files).map(([name, body]) => [PREFIX + name, body]), ['product/other/secret.txt', 'x']]),
    log: [],
    // When a file was uploaded, for the listing. No other test needs it.
    times: {},
    beforePut: () => {},
    conditional: true,
    asked: (method) => store.log.filter((r) => r.method === method).map((r) => r.key.replace(PREFIX, '')),
    get: (name) => store.objects.get(PREFIX + name),
    set: (name, body) => store.objects.set(PREFIX + name, body),
    docs: () => Object.fromEntries([...store.objects].map(([key, body]) => [key.replace(PREFIX, ''), body]).filter(([name]) => HOST_FILE.test(name)).sort()),
  };
  const etag = (key) => (store.objects.has(key) ? `"${createHash('md5').update(store.objects.get(key)).digest('hex')}"` : undefined);
  const page = (query) => {
    const prefix = query.get('prefix') ?? '';
    const entries = new Map();
    for (const key of [...store.objects.keys()].filter((k) => k.startsWith(prefix)).sort()) {
      const cut = query.get('delimiter') ? key.indexOf('/', prefix.length) + 1 : 0;
      if (cut > 0) entries.set(key.slice(0, cut), `<CommonPrefixes><Prefix>${xml(key.slice(0, cut))}</Prefix></CommonPrefixes>`);
      else entries.set(key, `<Contents><Key>${xml(key)}</Key><ETag>${xml(etag(key))}</ETag><Size>1</Size>${store.times[key.replace(PREFIX, '')] ?? ''}</Contents>`);
    }
    const names = [...entries.keys()].filter((name) => name > (query.get('continuation-token') ?? ''));
    const more = names.length > 2 ? `<IsTruncated>true</IsTruncated><NextContinuationToken>${xml(names[1])}</NextContinuationToken>` : '<IsTruncated>false</IsTruncated>';
    return `<ListBucketResult>${more}${names.slice(0, 2).map((name) => entries.get(name)).join('')}</ListBucketResult>`;
  };
  const answer = ({ method, url, headers }, body) => {
    const { pathname, searchParams } = new URL(url, 'http://x');
    const key = decodeURIComponent(pathname).replace(/^\/things\/?/, '');
    const seen = { method: method === 'GET' && !key ? 'LIST' : method, key, signed: 'authorization' in headers, headers, body };
    store.log.push(seen);
    if (seen.method === 'LIST') return [200, page(searchParams)];
    if (method === 'GET') return store.objects.has(key) ? [200, store.objects.get(key), etag(key)] : [404, '<Error><Code>NoSuchKey</Code></Error>'];
    // An STS that trades the fake key, as source.coop does.
    if (method === 'POST') {
      return [200, `<AssumeRoleWithWebIdentityResponse><AssumeRoleWithWebIdentityResult><Credentials><AccessKeyId>test</AccessKeyId><SecretAccessKey>${SECRET}</SecretAccessKey>
        <SessionToken>token</SessionToken><Expiration>2099-01-01T00:00:00Z</Expiration></Credentials></AssumeRoleWithWebIdentityResult></AssumeRoleWithWebIdentityResponse>`];
    }
    if (method !== 'PUT') return [403, '<Error><Code>AccessDenied</Code></Error>'];
    store.beforePut(key);
    if (!store.conditional) return [501, '<Error><Code>NotImplemented</Code></Error>'];
    const { 'if-match': match, 'if-none-match': none } = headers;
    const now = etag(key);
    if ((none === '*' && now) || (match && match !== now) || (!none && !match)) return [412, '<Error><Code>PreconditionFailed</Code></Error>'];
    store.objects.set(key, body);
    return [200, '', etag(key)];
  };
  const server = createServer((request, response) => {
    const parts = [];
    request.on('data', (part) => parts.push(part)).on('end', () => {
      const [status, body, tag] = answer(request, Buffer.concat(parts));
      response.writeHead(status, tag ? { etag: tag } : {}).end(body);
    });
  });
  servers.push(server);
  await new Promise((ready) => { server.listen(0, '127.0.0.1', ready); });
  store.origin = `http://127.0.0.1:${server.address().port}`;
  store.url = `${store.origin}/things/${PREFIX}`;
  return store;
};

let count = 0;
const newFolder = () => {
  count += 1;
  const at = join(scratch, String(count));
  mkdirSync(at);
  return at;
};

// Runs the command, wants this exit code and gives back all it printed. No run may ever print a secret.
const tool = async (code, args, { env = {}, node = [] } = {}) => {
  const child = spawn(process.execPath, [...node, SCRIPT, ...args], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000 });
  let text = '';
  for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', (part) => { text += part; });
  const ended = await new Promise((done) => { child.on('close', done); });
  assert.equal(ended, code, text);
  assert.ok(!text.includes(SECRET) && !text.includes(KEY), 'a secret is in the output');
  return text;
};

// Some guards are for a fault in the scripts of the spec, which no store can cause. So Node.js changes one text of one
// script while it loads it. The checkout stays as it is, and the command needs no option for this. The thread that looks
// at one Thing first gets the script unchanged, or it would leave the Thing out before the guard is reached.
const changedSpec = (name, old, next) => ['--import', `data:text/javascript,${encodeURIComponent(`
  import { registerHooks } from 'node:module';
  import { isMainThread } from 'node:worker_threads';
  if (isMainThread) registerHooks({ load: (url, context, load) => {
    const loaded = load(url, context);
    if (!url.endsWith(${JSON.stringify(`/scripts/${name}`)})) return loaded;
    const parts = String(loaded.source).split(${JSON.stringify(old)});
    if (parts.length !== 2) throw new Error('the script of the spec has another text now');
    return { ...loaded, source: parts.join(${JSON.stringify(next)}) };
  } });`)}`];
const APPLY = 'export const applyPlan = async (store, writes) => {';

test('a dry run gives the documents of the spec byte for byte, reads all pages with no key and changes nothing', async () => {
  const store = await storeWith(boardFiles());
  const before = new Map(store.objects);
  const out = join(newFolder(), 'out');
  const text = await tool(0, [store.url, ...HOST, '--out', out]);
  assert.deepEqual(output(out), HOST_DOCS);
  assert.deepEqual(store.objects, before);
  assert.deepEqual([...new Set(store.log.map((r) => r.method))].sort(), ['GET', 'LIST']);
  assert.ok(store.log.every((r) => !r.signed), 'a public read carried credentials');
  assert.ok(store.asked('LIST').length > 6, 'the listing was not paged');
  assert.deepEqual(store.asked('GET').filter(isDayFile), []);
  assert.match(text, /3 Things linked/);
  assert.match(text, /Dry run, the store was not changed/);
  const first = tree(out);
  await tool(0, [store.url, ...HOST, '--out', out]);
  assert.deepEqual(tree(out), first);
  const catalogs = Object.keys(first).filter((name) => name.endsWith('catalog.json')).map((name) => join(out, name));
  const { status, stderr } = spawnSync(process.execPath, [join(folder, 'scripts/validate.mjs'), ...catalogs], { encoding: 'utf8' });
  assert.equal(status, 0, stderr);
});

test('an upload writes each document before the one that links it, and a second one writes nothing', async () => {
  const store = await storeWith(boardFiles());
  const out = join(newFolder(), 'out');
  const text = await tool(0, [store.url, ...HOST, '--out', out, '--upload']);
  assert.deepEqual(store.docs(), HOST_DOCS);
  const puts = store.asked('PUT');
  assert.deepEqual(puts.toSorted(), Object.keys(HOST_DOCS).sort());
  assert.deepEqual(store.asked('DELETE'), []);
  assertInOrder(puts);
  assert.ok(text.lastIndexOf('will upload') < text.indexOf('uploaded '), 'the list did not come before the first write');
  for (const { key, signed, headers } of store.log.filter((r) => r.method === 'PUT')) {
    assert.ok(signed);
    assert.deepEqual([headers['content-type'], headers['cache-control'], headers['if-none-match']],
      [key.endsWith('.json') ? 'application/json' : 'text/markdown; charset=utf-8', 'no-cache', '*']);
  }
  store.log.length = 0;
  assert.match(await tool(0, [store.url, '--out', out, '--upload']), /0 files uploaded, 21 unchanged/);
  assert.deepEqual(store.asked('PUT'), []);
  assert.deepEqual(output(out), {});
  assert.deepEqual(store.asked('GET').filter((name) => name.includes('/month=')), []);
});

test('only a pair with the name of a time slot is linked', async () => {
  const store = await storeWith({
    ...boardFiles(),
    ...pair(`${MONTH}/day=24/data_1300_02`), // A second file of the slot
    [`${MONTH}/day=24/data_1400.json`]: '{}',
    [`${MONTH}/day=24/data_1500.parquet`]: 'x',
    ...pair(`${MONTH}/day=24/data_1300_1a2b3c4d_000001`), // The old form of a name
    ...pair(`${MONTH}/day=24/data_1307`),
    ...pair(`${MONTH}/day=24/data_1300_01`),
  });
  const out = join(newFolder(), 'out');
  const text = await tool(0, [store.url, ...HOST, '--out', out]);
  assert.deepEqual(hrefs(output(out)[`${MONTH}/catalog.json`], 'item'), ['./day=24/data_1300.json', './day=24/data_1300_02.json']);
  assert.match(text, /1 File Items with no Parquet file\. They are not linked, first year=2026\/month=10\/day=24\/data_1400\.json/);
  assert.match(text, /1 Parquet files with no File Item/);
  assert.match(text, /6 files with another name/);
});

test('a new year gets its Catalogs, and one more file changes only its own month', async () => {
  const files = boardFiles();
  // The year before the one of the example, since a Thing that is ahead of today is left out.
  const doc = JSON.parse(files[`${THING}/collection.json`]);
  const child = doc.links.find((l) => l.rel === 'child');
  doc.links.splice(doc.links.indexOf(child), 0, JSON.parse(JSON.stringify(child).replaceAll('2026', '2025')));
  doc.extent.temporal.interval[0][0] = '2025-12-31T23:45:00Z';
  files[`${THING}/collection.json`] = JSON.stringify(doc);
  const january = `${THING}/year=2026/month=01`;
  const store = await storeWith({ ...files, ...pair(`${THING}/year=2025/month=12/day=31/data_2345`), ...pair(`${january}/day=01/data_0000`) });
  const out = join(newFolder(), 'out');
  await tool(0, [store.url, ...HOST, '--out', out, '--upload']);
  const docs = store.docs();
  assert.deepEqual(hrefs(docs[`${THING}/year=2025/catalog.json`], 'child'), ['./month=12/catalog.json']);
  assert.deepEqual(hrefs(docs[`${THING}/year=2026/catalog.json`], 'child'), ['./month=01/catalog.json', './month=10/catalog.json']);
  assert.deepEqual(hrefs(docs[`${THING}/year=2025/month=12/catalog.json`], 'item'), ['./day=31/data_2345.json']);
  assert.deepEqual(hrefs(docs[`${january}/catalog.json`], 'item'), ['./day=01/data_0000.json']);
  assert.ok(store.asked('PUT').every((name) => !isDayFile(name)), 'a Catalog of a day was written');
  assertInOrder(store.asked('PUT'));
  for (const [name, body] of Object.entries(pair(`${january}/day=01/data_0015`))) store.set(name, body);
  store.log.length = 0;
  await tool(0, [store.url, ...HOST, '--out', out, '--upload']);
  assert.deepEqual(store.asked('PUT').sort(), [`${january}/README.md`, `${january}/catalog.json`]);
  assert.deepEqual([...new Set(store.asked('GET').filter((name) => name.includes('/month=')).map(dirname))], [january]);
});

test('a Thing with no Collection is named and not linked, and the run after its Collection came links it', async () => {
  const files = only(boardFiles(), (name) => !name.endsWith('collection.json'));
  const store = await storeWith(files);
  const args = [store.url, ...HOST, '--out', join(newFolder(), 'out')];
  const text = await tool(0, [...args, '--upload']);
  assert.deepEqual(Object.keys(store.docs()), ['AGENTS.md', 'README.md', 'catalog.json']);
  assert.deepEqual(hrefs(store.get('catalog.json'), 'child'), []);
  for (const thing of new Set(Object.keys(files).map((name) => name.split('/')[0]))) {
    assert.ok(text.includes(`${thing} has 1 File Items and no collection.json. It is not linked`), text);
    assert.ok(store.get('README.md').includes(thing.slice('thing='.length)));
  }
  store.set(`${THING}/collection.json`, EXAMPLES[`${THING}/collection.json`]);
  await tool(0, [...args, '--upload']);
  assert.deepEqual(hrefs(store.get('catalog.json'), 'child'), [`./${THING}/collection.json`]);
  // One that breaks the profile is not linked either, and the exit code says so.
  const other = 'thing=7c1e4b9a-3d52-4f86-a0b7-e9d2c5f81a46';
  store.set(`${other}/collection.json`, '{"type": "Collection"}');
  assert.ok((await tool(4, args)).includes(`warning ${other}`));
});

test('the document of a second writer is never overwritten', async () => {
  const store = await storeWith(boardFiles());
  const args = [store.url, ...HOST, '--out', join(newFolder(), 'out'), '--upload'];
  const theirs = '{"theirs": true}';
  store.beforePut = (key) => { if (key === `${PREFIX}catalog.json`) store.objects.set(key, theirs); };
  // First a root that appears between the read and the write, then one that changes there.
  assert.match(await tool(1, args), /Another writer is at work/);
  assert.equal(store.get('catalog.json'), theirs);
  store.set('catalog.json', String(HOST_DOCS['catalog.json']).replace('OpenSensor Space', 'Old title'));
  store.set(`${THING}/collection.json`, JSON.stringify({ ...JSON.parse(EXAMPLES[`${THING}/collection.json`]), title: 'New title' }));
  store.log.length = 0;
  assert.match(await tool(1, args), /Another writer is at work/);
  assert.equal(store.get('catalog.json'), theirs);
  assert.ok(store.log.findLast((r) => r.method === 'PUT').headers['if-match']);
});

test('a store that refuses a condition on a write gets no write', async () => {
  const store = await storeWith(boardFiles());
  store.conditional = false;
  assert.match(await tool(1, [store.url, ...HOST, '--out', join(newFolder(), 'out'), '--upload']), /the store refused a conditional write/);
  assert.deepEqual(store.docs(), {});
  assert.equal(store.asked('PUT').length, 1);
});

// The sign in of the guide, with this server in place of source.coop.
test('a source.coop key goes only to the STS that is set, and only its session goes to the store', async () => {
  const store = await storeWith(boardFiles());
  const at = newFolder();
  writeFileSync(join(at, 'key'), `${KEY}\n`);
  await tool(0, [store.url, ...HOST, '--out', join(at, 'out'), '--upload'], {
    env: {
      ...NO_STATIC, AWS_ENDPOINT_URL_STS: `${store.origin}/.sts`, AWS_ROLE_ARN: 'arn:aws:iam::a--b:role/FullAccess', AWS_WEB_IDENTITY_TOKEN_FILE: join(at, 'key'),
    },
  });
  assert.deepEqual(store.docs(), HOST_DOCS);
  const trades = store.log.filter((r) => r.method === 'POST');
  assert.ok(trades.length > 0 && trades.every((r) => r.key.startsWith('/.sts') && r.body.includes(`WebIdentityToken=${KEY}`)));
  assert.ok(store.log.filter((r) => r.method !== 'POST').every((r) => r.signed && r.headers['x-amz-security-token'] === 'token'));
  assert.ok(store.log.filter((r) => r.method !== 'POST').every((r) => !JSON.stringify([r.key, r.headers]).includes(KEY) && !r.body.includes(KEY)));
});

// Each place the AWS SDK takes an address from. url is the address under test and good the one of the server.
const PROFILE_KEY = `aws_access_key_id = test\naws_secret_access_key = ${SECRET}\n`;
const PROFILE_ROLE = 'role_arn = arn:aws:iam::a--b:role/FullAccess\nweb_identity_token_file = {key}\n';
const S3 = () => ['s3://things/product/open'];
const TYPED = ({ good }) => [`${good}/things/product/open`];
for (const [source, typed, env, profile] of [
  ['the typed address', ({ url }) => [`${url}/things/product/open`]],
  ['--endpoint', ({ url }) => [...S3(), '--endpoint', url]],
  ['AWS_ENDPOINT_URL', S3, (url) => ({ AWS_ENDPOINT_URL: url })],
  ['AWS_ENDPOINT_URL_S3', S3, (url) => ({ AWS_ENDPOINT_URL_S3: url })],
  ['AWS_ENDPOINT_URL_STS', TYPED, (url) => ({ AWS_ENDPOINT_URL_STS: url }), PROFILE_ROLE],
  ['endpoint_url of the profile', S3, undefined, `${PROFILE_KEY}endpoint_url = {url}\n`],
  ['s3 in the services of the profile', S3, undefined, `${PROFILE_KEY}services = mine\n[services mine]\ns3 =\n  endpoint_url = {url}\n`],
  ['sts in the services of the profile', TYPED, undefined, `${PROFILE_ROLE}services = mine\n[services mine]\nsts =\n  endpoint_url = {url}\n`],
]) {
  test(`no key goes over http to another host, with an address from ${source}`, async () => {
    const store = await storeWith(boardFiles());
    const at = newFolder();
    writeFileSync(join(at, 'key'), KEY);
    const good = store.origin;
    const run = (code, url) => {
      if (profile) writeFileSync(join(at, 'config'), `[profile test]\nregion = us-east-1\n${profile.replace('{key}', join(at, 'key')).replace('{url}', url)}`);
      return tool(code, [...typed({ url, good }), ...HOST, '--out', join(at, 'out'), '--upload'],
        { env: { ...env?.(url), ...(profile ? { ...NO_STATIC, AWS_PROFILE: 'test', AWS_CONFIG_FILE: join(at, 'config') } : {}) } });
    };
    // The good address first, which proves that the source is used. foo.localhost is a name of the same server that is
    // neither localhost nor an address.
    await run(0, good);
    assert.deepEqual(store.docs(), HOST_DOCS);
    if (profile?.startsWith(PROFILE_ROLE)) assert.ok(store.log.some((r) => r.method === 'POST' && r.body.includes(KEY)), 'the key did not go to this STS');
    store.log.length = 0;
    assert.match(await run(2, good.replace('127.0.0.1', 'foo.localhost')), /credentials go over https/);
    assert.deepEqual(store.log, []);
  });
}

test('a host that only looks like a private address or like this computer gets no key over http', async () => {
  const spec = await loadSpec(folder);
  const open = (endpoint) => openS3(spec, addressOf('s3://b/p', { endpoint, region: 'x' }));
  for (const host of ['192.0.2.7:9000', '10.0.0.1.example.org', '172.32.0.1', 'localhost.example.org']) {
    await assert.rejects(open(`http://${host}`), /credentials go over https/, host);
  }
  for (const host of ['127.0.0.1:9000', '10.0.0.1', '172.31.0.1', 'localhost']) await open(`http://${host}`);
});

test('a document that breaks the profile stops the run before the first write', async () => {
  const store = await storeWith(boardFiles());
  const out = join(newFolder(), 'out');
  const text = await tool(1, [store.url, ...HOST, '--out', out, '--upload'], { node: changedSpec('portolan.mjs', 'title: itemTitle(path),', "title: '',") });
  assert.match(text, /has no title/);
  assert.match(text, /nothing was written/);
  assert.deepEqual(store.asked('PUT'), []);
  assert.ok(!existsSync(out));
  // With a limit on the time the log is the public one of a run, so it names the document and repeats nothing of it.
  const short = await tool(1, [store.url, ...HOST, '--out', out, '--minutes', '5'], { node: changedSpec('portolan.mjs', 'title: itemTitle(path),', "title: '',") });
  assert.match(short, /^thing=\S+\/catalog\.json does not follow the profile$/m);
  assert.doesNotMatch(short, /has no title/);
});

test('the upload itself goes through the check of the names', async () => {
  const store = await storeWith(boardFiles());
  const out = join(newFolder(), 'out');
  // The first call makes the local copy and passes. The second is the upload.
  const node = changedSpec('catalog-host.mjs', APPLY, `let calls = 0;\n${APPLY}\n  calls += 1;\n  if (calls === 2) throw new Error('refused by the check of the names');`);
  assert.match(await tool(1, [store.url, ...HOST, '--out', out, '--upload'], { node }), /refused by the check of the names/);
  assert.deepEqual(output(out), HOST_DOCS);
  assert.deepEqual(store.asked('PUT'), []);
});

test('the sizes of a folder are read up to a number of files', async () => {
  const store = await storeWith(Object.fromEntries([...Array.from({ length: 7 }, (_, n) => `${THING}/f${n}`), 'thing=x/other'].map((name) => [name, 'x'])));
  const s3 = await openS3(await loadSpec(folder), addressOf(store.url, { upload: true }));
  // The stand in gives two files in one answer and says 1 byte for each.
  for (const [most, count] of [[100, 7], [1, 2], [2, 4]]) assert.deepEqual(await s3.sizesOf(THING, most), Array(count).fill(1));
  assert.deepEqual(await s3.sizesOf('thing=none', 100), []);
});

test('what is left in a folder is known only from a whole listing', async () => {
  const spec = await loadSpec(folder);
  const files = only(boardFiles(), (name) => name.startsWith(THING));
  const store = await storeWith(files);
  const at = await openS3(spec, addressOf(store.url, {}));
  assert.deepEqual(await at.leftIn(THING), { hasData: true });
  const lists = () => store.asked('LIST').length;
  for (const name of Object.keys(files).filter((n) => n.endsWith('.parquet'))) store.objects.delete(PREFIX + name);
  const before = lists();
  const rest = Object.keys(files).filter((n) => !n.endsWith('.parquet')).length;
  assert.deepEqual(await at.leftIn(THING), { hasData: false, files: rest, isListed: true, isThere: true });
  assert.ok(lists() - before > 1, 'all pages');
  store.objects.delete(`${PREFIX}${THING}/collection.json`);
  assert.deepEqual(await at.leftIn(THING), { hasData: false, files: rest - 1, isListed: false, isThere: false });
  // The folder of a UUID that only begins the same is another one.
  store.set(`${THING}0/data.parquet`, 'x');
  for (const name of Object.keys(files)) store.objects.delete(PREFIX + name);
  assert.deepEqual(await at.leftIn(THING), { hasData: false, files: 0, isListed: false, isThere: false });
});

test('a listing that ends after the Collection does not say that there is no data', async () => {
  // It says itself that it is whole, and only the question for the data alone shows that it is not.
  const server = createServer((request, response) => {
    const { searchParams } = new URL(request.url, 'http://x');
    const name = `p/${THING}/${searchParams.get('prefix')?.endsWith('year=') ? 'year=2026/month=10/day=01/data_0000.parquet' : 'collection.json'}`;
    response.end(searchParams.has('list-type') ? `<ListBucketResult><IsTruncated>false</IsTruncated><KeyCount>1</KeyCount><Contents><Key>${name}</Key></Contents></ListBucketResult>` : '{}');
  });
  servers.push(server);
  await new Promise((ready) => { server.listen(0, '127.0.0.1', ready); });
  const at = await openS3(await loadSpec(folder), addressOf(`http://127.0.0.1:${server.address().port}/b/p`, {}));
  assert.deepEqual(await at.leftIn(THING), { hasData: true });
});

test('a file that its board sent since a time is found in the last days or by its Collection, and what the host writes does not count', async () => {
  const day = (n) => `year=2027/month=${n < 0 ? '01/day=3' : '02/day=0'}${n < 0 ? 2 + n : n}/data_0000`;
  const [time, before, later] = [Date.parse('2027-02-01T12:00:00Z'), '2027-02-01T11:59:59Z', '2027-02-01T12:00:00Z'];
  const at = (text) => `<LastModified>${text}</LastModified>`;
  const names = [`${day(1)}.parquet`, `${day(1)}.json`, `${day(-1)}.parquet`, 'collection.json', 'year=2027/month=02/catalog.json', 'year=2027/catalog.json', 'thumbnail.png', 'year=2026/month=10/day=01/data_0000.parquet'].map((name) => `${THING}/${name}`);
  const store = await storeWith(Object.fromEntries(names.map((name) => [name, 'x'])));
  const opened = await openS3(await loadSpec(folder), addressOf(store.url, {}));
  const sent = (times) => { store.times = { ...Object.fromEntries(names.map((name) => [name, at(before)])), ...times }; return opened.sentSince(THING, time); };
  assert.equal(await sent({}), false);
  for (const name of names.slice(0, 4)) assert.equal(await sent({ [name]: at(later) }), true, name);
  // Those of the host, and a file of an old day alone, which a board never sends without a new Collection.
  for (const name of names.slice(4)) assert.equal(await sent({ [name]: at(later) }), false, name);
  // No time and a fault are no answer.
  await assert.rejects(sent({ [names[0]]: '' }), /did not say when/);
  const asked = store.log.filter(({ method }) => method === 'LIST').length;
  store.objects.clear();
  assert.equal(await sent({}), false);
  assert.equal(store.log.filter(({ method }) => method === 'LIST').length - asked, 6);
});

for (const [name, listing, read = 404] of [
  ['says nothing about its end', ''], ['says that there is more and not where', '<IsTruncated>true</IsTruncated>'],
  ['counts more than it names', '<IsTruncated>false</IsTruncated><KeyCount>3</KeyCount>'], ['is good and the Collection gives an error', '<IsTruncated>false</IsTruncated>', 403],
  ['is an error', undefined],
]) {
  test(`a folder whose listing ${name} is not known to be empty`, async () => {
    const server = createServer((request, response) => {
      const isList = request.url.includes('list-type');
      response.writeHead(isList ? (listing === undefined ? 403 : 200) : read).end(isList ? (listing === undefined ? '<Error><Code>AccessDenied</Code></Error>' : `<ListBucketResult>${listing}</ListBucketResult>`) : '<Error><Code>x</Code></Error>');
    });
    servers.push(server);
    await new Promise((ready) => { server.listen(0, '127.0.0.1', ready); });
    const at = await openS3(await loadSpec(folder), addressOf(`http://127.0.0.1:${server.address().port}/b/p`, {}));
    await assert.rejects(at.leftIn(THING));
    if (read === 404) await assert.rejects(at.sentSince(THING, Date.now()));
  });
}

test('no name of a board can be written, and one such name stops the whole plan', async () => {
  const store = await storeWith(boardFiles());
  const before = new Map(store.objects);
  const spec = await loadSpec(folder);
  const s3 = await openS3(spec, addressOf(store.url, { upload: true }));
  const good = { path: 'README.md', body: Buffer.from('x') };
  for (const path of [
    `${THING}/collection.json`, `${THING}/README.md`, `${THING}/AGENTS.md`, `${THING}/thumbnail.png`, `${MONTH}/day=24/data_1300.parquet`,
    `${MONTH}/day=24/data_1300.json`, `${MONTH}/day=24/catalog.json`, '../catalog.json',
  ]) await assert.rejects(spec.applyPlan(s3, [good, { path, body: Buffer.from('x') }]), /is not a catalog host file/, path);
  assert.deepEqual(store.objects, before);
  assert.deepEqual(store.log, []);
  // The same call with only the good name does write.
  await spec.applyPlan(s3, [good]);
  assert.deepEqual(store.asked('PUT'), ['README.md']);
});

test('the plan file is never written through a link', async () => {
  const store = await storeWith(boardFiles());
  const at = newFolder();
  const [mine, plan] = [join(at, 'mine.txt'), join(at, 'out', PLAN_FILE)];
  writeFileSync(mine, 'keep');
  // The link appears after the folder was looked at.
  const node = changedSpec('catalog-host.mjs', APPLY, `${APPLY}\n  (await import('node:fs')).symlinkSync(${JSON.stringify(mine)}, ${JSON.stringify(plan)});`);
  assert.match(await tool(1, [store.url, ...HOST, '--out', join(at, 'out'), '--upload'], { node }), /EEXIST/);
  assert.equal(readFileSync(mine, 'utf8'), 'keep');
  assert.deepEqual(store.asked('PUT'), []);
});

test('an earlier output is never deleted through a link', async () => {
  const store = await storeWith(boardFiles());
  const at = newFolder();
  const [out, elsewhere] = [join(at, 'out'), join(at, 'elsewhere')];
  await tool(0, [store.url, ...HOST, '--out', out]);
  renameSync(join(out, MONTH), elsewhere);
  symlinkSync(elsewhere, join(out, MONTH));
  const before = tree(at);
  assert.match(await tool(2, [store.url, ...HOST, '--out', out]), /is a symlink/);
  assert.deepEqual(tree(at), before);
});

test('text of a store cannot control the terminal or fake a line', async () => {
  const files = boardFiles();
  const id = 'x\u001b[2K\r\nwould upload fake.json\u009b1m\u202e\u2028';
  files[`${THING}/collection.json`] = JSON.stringify({ ...JSON.parse(files[`${THING}/collection.json`]), id });
  files[`${MONTH}/day=24/\u202eodd\u009b.txt`] = 'x';
  const text = await tool(4, [(await storeWith(files)).url, ...HOST, '--out', join(newFolder(), 'out')]);
  assert.ok(text.includes('\\u{1b}[2K\\u{d}\\u{a}would upload fake.json'), text);
  assert.ok(text.includes('\\u{202e}odd\\u{9b}'), text);
  assert.doesNotMatch(text, /[\u001b\r\u009b\u202e\u2028]|^would upload fake/m);
});

test('a link whose Parquet file is lost stays until --drop', async () => {
  const store = await storeWith(boardFiles());
  const args = [store.url, ...HOST, '--out', join(newFolder(), 'out'), '--upload'];
  await tool(0, args);
  store.objects.delete(`${PREFIX}${MONTH}/day=24/data_1300.parquet`);
  store.log.length = 0;
  const id = THING.slice('thing='.length);
  assert.ok((await tool(3, args)).includes(`--drop ${id}`));
  assert.deepEqual(store.asked('PUT'), []);
  await tool(0, [...args, '--drop', id]);
  assert.deepEqual(hrefs(store.get(`${THING}/year=2026/catalog.json`), 'child'), []);
});

test('a local folder is only read, and the output cannot go into it', async () => {
  const store = join(newFolder(), 'store');
  for (const [name, body] of Object.entries(boardFiles())) {
    mkdirSync(dirname(join(store, name)), { recursive: true });
    writeFileSync(join(store, name), body);
  }
  const before = tree(store);
  const out = join(newFolder(), 'out');
  await tool(0, [store, ...HOST, '--out', out]);
  assert.deepEqual(output(out), HOST_DOCS);
  const link = join(newFolder(), 'link');
  symlinkSync(store, link);
  for (const inside of [store, link]) assert.match(await tool(2, [store, ...HOST, '--out', join(inside, 'out')]), /inside the store/);
  assert.match(await tool(2, [store, ...HOST, '--out', out, '--upload']), /needs an object store/);
  assert.deepEqual(tree(store), before);
});

test('a wrong call says why, repeats no secret and leaves a folder of someone else alone', async () => {
  const store = await storeWith(boardFiles());
  const at = newFolder();
  writeFileSync(join(at, 'notes.txt'), 'keep');
  assert.match(await tool(2, [store.url, ...HOST, '--out', at]), /not an earlier output/);
  assert.deepEqual(tree(at), { 'notes.txt': Buffer.from('keep') });
  const out = join(newFolder(), 'out');
  for (const address of ['https://user:hidden@example.org/b/p', 'https://example.org/b/p?X-Amz-Signature=hidden']) {
    const text = await tool(2, [address, '--out', out]);
    assert.match(text, /an address has no user/);
    assert.doesNotMatch(text, /hidden/);
  }
  assert.match(await tool(2, [`${store.url}${THING}/`, '--out', out]), /above the thing= folders/);
  assert.match(await tool(2, ['https://b.s3.us-west-2.amazonaws.com/p', '--out', out]), /for Amazon S3 give s3:\/\/bucket\/prefix/);
  assert.match(await tool(1, [store.url, '--out', out]), /Give its id, title and description with --host/);
  assert.ok(!existsSync(out));
  assert.deepEqual(store.asked('PUT'), []);
});
