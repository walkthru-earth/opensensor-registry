// The Things that Walkthru.Earth hosts. Nothing here reads the network or runs source-coop.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import YAML from 'yaml';
import { commandOf, host, settingsOf, stepsOf } from '../scripts/host-thing.mjs';
import { hostOf, planAll, planOne, unread, uploadAll } from '../scripts/hosted-catalogs.mjs';
import { parseEntry } from '../scripts/lib/entry.mjs';
import { collectionOf, hostedThings, storeOf } from '../scripts/lib/hosting.mjs';
import { ROOT } from '../scripts/lib/spec.mjs';
import { addressOf } from '../scripts/store-catalog.mjs';

const [A, B, C] = ['a', 'b', 'c'].map((x) => `${x.repeat(8)}-0000-4000-8000-${x.repeat(12)}`);
const scratch = mkdtempSync(join(tmpdir(), 'registry-hosting-'));
after(() => rmSync(scratch, { recursive: true, force: true }));
let count = 0;
const folder = (files = {}) => {
  count += 1;
  const at = join(scratch, String(count));
  mkdirSync(at);
  for (const [name, text] of Object.entries(files)) writeFileSync(join(at, name), text);
  return at;
};
const entry = (url) => `collection: ${url}\ncontact: octocat\n`;

test('a hosted address is a good entry and a store of its own', () => {
  assert.deepEqual(parseEntry(entry(collectionOf(A))).errors, []);
  const { bucket, prefix, endpoint } = addressOf(storeOf(A), { upload: true });
  assert.deepEqual([bucket, prefix, endpoint], ['walkthru-earth', A, 'https://data.source.coop']);
});

test('an entry is hosted only at the product of its own UUID', () => {
  const things = folder({
    [`${A}.yaml`]: entry(collectionOf(A)),
    [`${B}.yaml`]: entry(collectionOf(A)),
    [`${C}.yaml`]: `# collection: ${collectionOf(C)}\n${entry(`https://data.source.coop/walkthru-earth/opensensor-space/thing=${C}/collection.json`)}`,
    'README.md': collectionOf(B),
    'evil.yaml': entry(collectionOf('evil')),
  });
  assert.deepEqual(hostedThings(things), [A]);
  writeFileSync(join(things, `${B}.yaml`), `contact: octocat\ncollection: "${collectionOf(B)}" # mine\n`);
  assert.deepEqual(hostedThings(things), [A, B]);
  rmSync(join(things, `${B}.yaml`));
  symlinkSync(join(things, `${A}.yaml`), join(things, `${B}.yaml`));
  assert.deepEqual(hostedThings(things), [A]);
});

const plan = (at, id, body = 'x') => {
  mkdirSync(join(at, id), { recursive: true });
  writeFileSync(join(at, id, 'README.md'), body);
  writeFileSync(join(at, id, 'store-catalog-plan.json'), JSON.stringify({ documents: [
    { path: 'README.md', bytes: 1, sha256: createHash('sha256').update('x').digest('hex'), replaces: null }] }));
};
const all = () => folder(Object.fromEntries([A, B, C].map((id) => [`${id}.yaml`, entry(collectionOf(id))])));

test('a store that cannot be planned leaves no plan, and the others go on', async () => {
  const out = join(folder(), 'plans');
  const codes = { [A]: 'ETIMEDOUT', [B]: 4, [C]: 0 };
  const failed = await planAll(all(), out, { plan: async (id, at) => { plan(at, id); return { code: codes[id], output: 'one\ntwo' }; } });
  assert.deepEqual(failed, [A, B]);
  assert.deepEqual([A, B, C].map((id) => existsSync(join(out, id))), [false, true, true]);
});

test('a write goes only to the store of its own Thing, and one that fails does not stop the others', () => {
  const plans = folder();
  plan(plans, A);
  plan(plans, B, 'y');
  plan(plans, C);
  // A plan of a Thing that is not on main is not looked at.
  plan(plans, 'dddddddd-0000-4000-8000-dddddddddddd');
  const keys = [];
  const failed = uploadAll(all(), plans, (args) => keys.push(args[args.indexOf('--key') + 1]));
  assert.deepEqual(failed, [B]);
  assert.deepEqual(keys.sort(), [`${A}/README.md`, `${C}/README.md`]);
});

test('the upload of hosted plans starts with no npm package', () => {
  const bare = folder();
  for (const path of ['scripts', 'spec.json', 'package.json', 'things']) cpSync(join(ROOT, path), join(bare, path), { recursive: true });
  const { status, stderr } = spawnSync(process.execPath, [join(bare, 'scripts/hosted-catalogs.mjs'), 'upload', join(bare, 'plans')], { encoding: 'utf8' });
  assert.equal(status, 0, stderr);
  assert.equal(spawnSync(process.execPath, [join(bare, 'scripts/hosted-catalogs.mjs'), 'nothing']).status, 2);
});

test('the daily run plans hosted stores with no sign in, and nothing else waits for them', () => {
  const { jobs } = YAML.parse(readFileSync(join(ROOT, '.github/workflows/daily.yml'), 'utf8'));
  assert.deepEqual(jobs['hosted-plan'].permissions, { contents: 'read' });
  assert.equal(jobs['hosted-plan'].environment, undefined);
  assert.equal(jobs['hosted-plan'].needs, undefined);
  assert.equal(jobs['hosted-store'].needs, 'hosted-plan');
  for (const name of ['store', 'deploy']) assert.equal(jobs[name].needs, 'build');
  for (const name of ['build', 'store', 'deploy']) assert.doesNotMatch(JSON.stringify(jobs[name]), /hosted/, name);
  const download = jobs['hosted-store'].steps.find((s) => s.with?.name === 'hosted-plans');
  assert.ok(download.with.path.startsWith('${{ runner.temp }}/'));
});

test('a store that sends a document without an end is given up early', { timeout: 60_000 }, async () => {
  let sent = 0;
  const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://x');
    response.on('error', () => {});
    if (url.searchParams.has('list-type')) {
      const top = !url.searchParams.get('prefix').includes('thing=');
      response.setHeader('content-type', 'application/xml');
      response.end(`<ListBucketResult><IsTruncated>false</IsTruncated>${top ? `<CommonPrefixes><Prefix>${A}/thing=${A}/</Prefix></CommonPrefixes>`
        : `<Contents><Key>${A}/thing=${A}/collection.json</Key><ETag>"x"</ETag></Contents>`}</ListBucketResult>`);
      return;
    }
    if (!url.pathname.endsWith('collection.json')) {
      response.statusCode = 404;
      response.end('<Error><Code>NoSuchKey</Code></Error>');
      return;
    }
    const block = Buffer.alloc(64 * 1024, 0x20);
    const more = () => {
      while (!response.destroyed) {
        sent += block.length;
        if (!response.write(block)) return;
      }
    };
    response.on('drain', more);
    more();
  });
  await new Promise((ready) => { server.listen(0, '127.0.0.1', ready); });
  const out = folder();
  const { code, output } = await planOne(A, out, 50_000, { store: `http://127.0.0.1:${server.address().port}/bucket/${A}`, maxBytes: 1024 * 1024 });
  server.closeAllConnections();
  await new Promise((ready) => { server.close(ready); });
  assert.equal(code, 1, output);
  assert.match(output, /larger than 1048576 bytes, at thing=.*collection\.json/);
  assert.ok(sent < 32 * 1024 * 1024, `${sent} bytes were sent`);
  assert.equal(existsSync(join(out, A, 'store-catalog-plan.json')), false);
});

test('a store that takes too long to upload makes room for the next', () => {
  const plans = folder();
  for (const id of [A, B]) plan(plans, id);
  assert.deepEqual(uploadAll(all(), plans, () => assert.fail('no file is started'), { ms: -1 }), [A, B]);
});

test('an entry the simple reader misses is named', async () => {
  const things = folder({ [`${A}.yaml`]: entry(collectionOf(A)), [`${B}.yaml`]: `"collection": ${collectionOf(B)}\ncontact: octocat\n`,
    [`${C}.yaml`]: entry('https://example.org/collection.json') });
  assert.deepEqual(await unread(things), [`${B}.yaml`]);
  assert.deepEqual(hostedThings(join(things, 'none')), []);
});

test('a new host gives write on one product only, and never shows or overwrites a key', () => {
  const keyFile = join(folder(), 'board.key');
  const steps = [];
  host(A, { keyFile }, (args) => steps.push(args));
  assert.deepEqual(steps, stepsOf(A, { keyFile }));
  assert.deepEqual(steps.map((s) => s.slice(0, 3)), [['product', 'create', `walkthru-earth/${A}`],
    ['service-account', 'create', `walkthru-earth--${A}`], ['service-account', 'edit', 'walkthru-earth--registry-catalog']]);
  const grants = steps.flatMap((s) => s.filter((_, at) => s[at - 1] === '--access'));
  assert.deepEqual(grants, [`walkthru-earth/${A}=write`, `walkthru-earth/${A}=write`]);
  assert.ok(steps[1].includes('--out'));
  writeFileSync(keyFile, 'old');
  assert.throws(() => host(A, { keyFile }, () => assert.fail()), /exists/);
  assert.throws(() => host('../x', { keyFile: join(scratch, 'none') }, () => assert.fail()), /UUID/);
  let calls = 0;
  assert.throws(() => host(A, { keyFile: join(scratch, 'none') }, () => { calls += 1; throw Object.assign(new Error('x'), { stderr: 'conflict' }); }), /step 1 failed, conflict/);
  assert.equal(calls, 1);
  // A stop halfway names each command that is left. A key goes neither into this repository nor into a folder that is missing.
  const left = stepsOf(A, { keyFile: join(scratch, 'none') }).slice(1).map((args) => `  ${commandOf(args)}`).join('\n');
  calls = 0;
  assert.throws(() => host(A, { keyFile: join(scratch, 'none') }, () => { calls += 1; if (calls === 2) throw new Error('x'); }), (e) => e.message.endsWith(left));
  assert.throws(() => host(A, { keyFile: join(ROOT, 'docs/x') }, () => assert.fail()), /inside this repository/);
  assert.throws(() => host(A, { keyFile: join(scratch, 'no/x') }, () => assert.fail()), /does not exist/);
  host(A, { keyFile: join(homedir(), 'opensensor-test-none.key'), dryRun: true }, () => assert.fail());
  host(A, { keyFile: join(scratch, 'none'), dryRun: true }, () => assert.fail());
});

test('the settings fit the limits of a board', () => {
  const { Account, Product, 'Service account': service, 'Source URL': source } = Object.fromEntries(settingsOf(A));
  assert.ok(Account.length <= 40 && Product.length <= 40 && service.length <= 82 && source.length <= 96);
  assert.ok(['id', 'title', 'description'].every((key) => hostOf(A)[key]));
});
