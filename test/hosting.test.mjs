// A place for a Thing that has no store. Nothing here reads the network. The Worker itself is tested in gateway/test/.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import YAML from 'yaml';
import { kindOf, movingSince } from '../gateway/src/files.ts';
import { checkOf, secretOf } from '../gateway/src/keys.ts';
import { allowMoving, checkLine, hostThing as realHostThing, rekeyPlace } from '../scripts/host-thing.mjs';
import { parseEntry, readEntry } from '../scripts/lib/entry.mjs';
import { HOSTED_DEV_FILE, boardSettings, checkKeyFile, endedVersions, folderOf, futureVersions, highestVersion, MOVING_DEV_FILE, lateYeses, listsOf, movingError, nextQuarter, nextVersion, onBothSides, readDevSettings, readHosted, readMaster, readMoving, readSettings, strangersOf, textOf } from '../scripts/lib/hosting.mjs';
import { doubtOf, usedThings } from '../scripts/lib/used.mjs';
import { MAX_FILES, MAX_STORED } from '../scripts/lib/plan-guard.mjs';
import { PLACES, addressError } from '../scripts/lib/places.mjs';
import { ROOT, checkout } from '../scripts/lib/spec.mjs';
import { addressOf } from '../scripts/store-catalog.mjs';

const [A, B] = ['a', 'b'].map((x) => `${x.repeat(8)}-0000-4000-8000-${x.repeat(12)}`);
const MASTER = 'canary-master-secret-of-the-tests-0123456789abc';
const NOW = Date.UTC(2026, 11, 28, 12, 0, 0);
const MOVING_FORM = '.github/ISSUE_TEMPLATE/hosting-moving.yml';
// The settings of the repository with the check value of the test secret.
const SETTINGS = { ...readSettings(), SETTINGS_CHECK: await checkOf(MASTER, readSettings()) };
const hostThing = (id, options, outside) => realHostThing(id, options, { settings: SETTINGS, ...outside });
const scratch = mkdtempSync(join(tmpdir(), 'registry-hosting-'));
after(() => rmSync(scratch, { recursive: true, force: true }));
let count = 0;
const place = (hosted = {}) => {
  count += 1;
  const at = join(scratch, String(count));
  mkdirSync(join(at, 'things'), { recursive: true });
  const [file, master] = [join(at, 'hosted.json'), join(at, 'master')];
  writeFileSync(file, textOf(hosted));
  writeFileSync(master, `${MASTER}\n`, { mode: 0o600 });
  const list = (inside) => async () => new Response(`<ListBucketResult>${inside}</ListBucketResult>`);
  return { file, things: join(at, 'things'), options: { master, keyFile: join(at, 'board.key') }, empty: list(''), full: list('<Contents><Key>x</Key></Contents>') };
};

test('a Thing is added with a key that the Worker makes again from the list', async () => {
  const { file, things, options, empty } = place({ [B]: 7 });
  const asked = [];
  const { version } = await hostThing(A, options, { file, things, now: NOW, fetcher: (url) => { asked.push(url); return empty(); } });
  assert.equal(version, 20261228120000);
  assert.equal(readFileSync(file, 'utf8'), `{\n  "${A}": 20261228120000,\n  "${B}": 7\n}\n`);
  assert.equal(readFileSync(options.keyFile, 'utf8'), `${await secretOf(MASTER, A, version)}\n`);
  assert.equal(statSync(options.keyFile).mode & 0o777, 0o600);
  assert.deepEqual(asked, [`https://data.source.coop/walkthru-earth?list-type=2&max-keys=1&prefix=opensensor-space%2Fdev%2Fthing%3D${A}%2F`]);
});

test('a new key has a higher version, and no version ever comes back', async () => {
  const { file, things, options } = place({ [A]: 20261228120000 });
  const fetcher = () => assert.fail('a hosted Thing is not looked up');
  await assert.rejects(hostThing(A, options, { file, things, fetcher }), /add --new-key/);
  await assert.rejects(hostThing(B, { ...options, newKey: true }, { file, things, fetcher }), /is not hosted/);
  assert.equal(existsSync(options.keyFile), false);
  assert.equal((await hostThing(A, { ...options, newKey: true }, { file, things, fetcher, now: NOW })).version, 20261228120001);
  assert.equal(nextVersion(undefined, NOW + 1000), 20261228120001);
  assert.equal(nextVersion(20301228120000, NOW), 20301228120001);
});

test('a new key for a place in the database changes its version alone, and never makes a line in the file', async () => {
  const LINE = { id: A, version: 20261228120000, stopped: null, waits: 1766923200, moves: null };
  const go = async ({ line = LINE, give, used = {}, options = {}, isMain = true } = {}) => {
    const { options: mine } = place();
    const asked = [];
    const answer = { look: () => line, give: give ?? ((id, old, version) => { asked.push([id, old, version]); return { ...line, version }; }) };
    const given = await rekeyPlace(A, { ...mine, ...options }, { settings: SETTINGS, place: answer, used: { ended: [], doubts: {}, ...used }, now: NOW, isMain: () => isMain }).catch((e) => e.message);
    return { given, asked, key: existsSync(mine.keyFile) ? readFileSync(mine.keyFile, 'utf8') : undefined };
  };
  const good = await go();
  assert.deepEqual(good.asked, [[A, 20261228120000, 20261228120001]]);
  assert.deepEqual([good.given.waits, good.key], [LINE.waits, `${await secretOf(MASTER, A, 20261228120001)}\n`]);
  // One that had a line in the file stays ended, but for one with a wait, whose key never worked by the file.
  assert.match((await go({ line: { ...LINE, waits: null }, used: { ended: [[A, 5]] } })).given, /stays ended, since it had a line .* reset the board, which gives it a new UUID, .* leave --new-key out/);
  assert.equal((await go({ used: { ended: [[A, 5]] } })).given.version, 20261228120001);
  // A deploy would stop at it. Only the one with no wait may have a line in the file.
  const doubts = { [A]: 'its entry was taken out' };
  assert.match((await go({ line: { ...LINE, waits: null }, used: { doubts } })).given, /since its entry was taken out\. When its files ever had to wait, .* leave --new-key out/);
  assert.match((await go({ used: { doubts } })).given, /gets no new key, since its entry was taken out, .* Reset the board/);
  const { options } = place();
  await assert.rejects(rekeyPlace(A, options, { settings: SETTINGS, place: { look: () => undefined, give: () => assert.fail() }, used: { ended: [], doubts: {} }, isMain: () => true }), /is not hosted in production, so it has no old key\. When its files ever had to wait, .* must get no line .* reset the board/);
  // With an old list here the key of a line on main would go on. Nothing is asked or changed.
  for (const isMain of [false, null]) {
    const old = await go({ isMain, line: { get version() { return assert.fail(); } } });
    assert.deepEqual([old.asked, old.key], [[], undefined]);
    assert.match(old.given, /^nothing was changed, and the old key goes on\. This checkout is not main/);
  }
  // No key file stays when the change was not made or nobody knows.
  for (const give of [() => LINE, () => undefined, () => { throw new Error('not known'); }]) {
    const { given, key } = await go({ give });
    assert.deepEqual([typeof given, key], ['string', undefined]);
  }
  assert.match((await go({ options: { master: join(ROOT, 'package.json') } })).given, /inside this repository/);
});

test('the command for a new key asks the database for one that is in no list, and names what stays', async () => {
  const copy = join(scratch, 'rekey');
  for (const path of ['scripts', 'schema', 'gateway/src', 'gateway/database.mjs', 'gateway/hosted-dev.json', 'gateway/wrangler.toml', 'package.json', 'places.json', 'spec.json']) cpSync(join(ROOT, path), join(copy, path), { recursive: true });
  symlinkSync(join(ROOT, 'node_modules'), join(copy, 'node_modules'));
  mkdirSync(join(copy, 'things'));
  writeFileSync(join(copy, 'gateway/hosted.json'), textOf({ [B]: 7 }));
  const toml = join(copy, 'gateway/wrangler.toml');
  writeFileSync(toml, readFileSync(toml, 'utf8').replace(/^SETTINGS_CHECK = .*$/m, `SETTINGS_CHECK = "${SETTINGS.SETTINGS_CHECK}"`));
  // A stand in for wrangler with one line, which takes a new version when the old one is right.
  const [bin, state] = [join(copy, 'gateway/node_modules/.bin'), join(copy, 'line.json')];
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'wrangler'), `#!${process.execPath}
const { readFileSync, writeFileSync } = require('node:fs');
const command = process.argv[process.argv.indexOf('--command') + 1];
const line = JSON.parse(readFileSync(${JSON.stringify(state)}, 'utf8'));
if (line.fails) process.exit(1);
const before = { ...line };
const [, version, old] = /SET version = (\\d+), .* AND version = (\\d+) /.exec(command) ?? [];
if (version && Number(old) === line.version) writeFileSync(${JSON.stringify(state)}, JSON.stringify(Object.assign(line, { version: Number(version) })));
console.log(JSON.stringify([{ results: [before] }, { results: [line] }]));
`, { mode: 0o755 });
  const git = (...args) => assert.equal(spawnSync('git', ['-C', copy, '-c', 'user.name=t', '-c', 'user.email=t@example.org', '-c', 'commit.gpgsign=false', ...args]).status, 0);
  git('init', '-q', '-b', 'main');
  git('remote', 'add', 'origin', copy);
  git('add', 'gateway/hosted.json', 'gateway/hosted-dev.json');
  git('commit', '-qm', 'x');
  const { options } = place();
  const run = (id, line) => {
    writeFileSync(state, JSON.stringify({ host: SETTINGS.HOSTNAME, id, version: 5, stopped: null, waits: 1766923200, moves: 1766923200, ...line }));
    const { status, stdout, stderr } = spawnSync(process.execPath, [join(copy, 'scripts/host-thing.mjs'), id, '--master', options.master, '--key-file', options.keyFile, '--new-key'], { encoding: 'utf8' });
    assert.ok(!`${stdout}${stderr}`.includes(MASTER));
    return { status, stdout, stderr, line: JSON.parse(readFileSync(state, 'utf8')) };
  };
  const lost = run(A, { fails: true });
  assert.deepEqual([lost.status, existsSync(options.keyFile)], [1, false]);
  const good = run(A, {});
  assert.equal(good.status, 0, good.stderr);
  assert.match(good.stdout, /It works now, and the old one does not\. Nothing has to be deployed\.\nIts files still wait for a day, and its yes for moving goes on\./);
  const key = readFileSync(options.keyFile, 'utf8');
  assert.deepEqual([key, good.stdout.includes(key.trim())], [`${await secretOf(MASTER, A, good.line.version)}\n`, false]);
  assert.deepEqual(readHosted(join(copy, 'gateway/hosted.json')), { [B]: 7 });
  rmSync(options.keyFile);
  assert.match(run(A, { waits: null, moves: null, stopped: 'hold' }).stdout, /It has no yes for moving\. It is still on hold\./);
  rmSync(options.keyFile);
  assert.match(run(A, { is_paused: 1, moves: null }).stdout, /this one works after desk:resume, since all Things of the database wait now\. [^]* its yes for moving has ended\. Who wants it again needs a new one\./);
  rmSync(options.keyFile);
  // A list that is not the one of main. No key is made, and the line stays.
  git('commit', '-q', '--allow-empty', '-m', 'y');
  git('branch', 'ahead');
  git('reset', '-q', '--hard', 'HEAD~1');
  git('checkout', '-q', '-b', 'mine');
  git('branch', '-f', 'main', 'ahead');
  const behind = run(A, {});
  assert.deepEqual([behind.status, behind.line.version, existsSync(options.keyFile)], [1, 5, false]);
  assert.match(behind.stderr, /the old key goes on\. This checkout is not main as it is on GitHub/);
  git('merge', '-q', '--ff-only', 'main');
  // One in the list never asks, and its line there changes.
  const listed = run(B, { fails: true });
  assert.equal(listed.status, 0, listed.stderr);
  assert.ok(readHosted(join(copy, 'gateway/hosted.json'))[B] > 7);
});

test('a UUID that is in use is given out only when the maintainer says so', async () => {
  const { file, things, options, empty, full } = place();
  const before = readFileSync(file, 'utf8');
  for (const [fetcher, why] of [[full, /has files of it/], [async () => { throw new Error('x'); }, /did not say/], [async () => new Response('x', { status: 500 }), /did not say/], [async () => new Response('x'), /did not say/]]) {
    await assert.rejects(hostThing(A, options, { file, things, fetcher }), why);
  }
  writeFileSync(join(things, `${A}.yaml`), '');
  await assert.rejects(hostThing(A, options, { file, things, fetcher: empty }), /entry in things/);
  assert.equal(readFileSync(file, 'utf8'), before);
  assert.equal(existsSync(options.keyFile), false);
  await hostThing(A, { ...options, known: true }, { file, things, fetcher: () => assert.fail() });
  assert.deepEqual(Object.keys(readHosted(file)), [A]);
});

test('a Thing gets a place on one side only, and no option changes that', async () => {
  const settings = { ...readDevSettings(), SETTINGS_CHECK: await checkOf(MASTER, readDevSettings()) };
  const [dev, real] = [place(), place({ [B]: 7 })];
  const asked = [];
  const go = (id, more = {}, outside = {}) => realHostThing(id, { ...dev.options, dev: true, ...more }, { file: dev.file, other: real.file, things: real.things, settings, now: NOW, fetcher: (url) => { asked.push(url); return dev.empty(); }, ...outside });
  for (const known of [false, true]) await assert.rejects(go(B, { known }), /in the list of production/);
  writeFileSync(join(real.things, `${A}.yaml`), '');
  for (const known of [false, true]) await assert.rejects(go(A, { known }), /has an entry in things\//);
  rmSync(join(real.things, `${A}.yaml`));
  assert.deepEqual([readHosted(dev.file), existsSync(dev.options.keyFile), asked], [{}, false, []]);
  await go(A);
  assert.deepEqual([Object.keys(readHosted(dev.file)), Object.keys(readHosted(real.file))], [[A], [B]]);
  assert.match(asked[0], /prefix=opensensor-space-dev%2Fdev%2Fthing%3D/);
  for (const known of [false, true]) await assert.rejects(hostThing(A, { ...real.options, known }, { file: real.file, other: dev.file, things: real.things, fetcher: real.empty }), /in the list of development/);
  assert.deepEqual(onBothSides(readHosted(real.file), readHosted(dev.file)), []);
  assert.deepEqual(onBothSides({ [A]: 1, [B]: 1 }, { [B]: 2 }), [B]);
  assert.deepEqual(onBothSides(), []);
  readHosted(HOSTED_DEV_FILE);
  const board = Object.fromEntries(boardSettings(A, settings));
  assert.deepEqual([board['up.endpoint'], board['up.prefix'], board['up.host_url']], [`https://${settings.HOSTNAME}`, settings.PREFIX, 'https://source.coop/walkthru-earth/opensensor-space-dev']);
  // A test has no row in the registry.
  assert.doesNotMatch(board['up.source_url'], /registry\.opensensor\.space/);
  assert.ok(board['up.source_url'].length <= 96);
});

test('the two gateways cannot get one master secret', async () => {
  const [mine, theirs] = [readDevSettings(), SETTINGS];
  await assert.rejects(checkLine(MASTER, true, [mine, theirs]), /master secret of the other gateway/);
  const other = `${MASTER}-another`;
  assert.equal(await checkLine(other, true, [mine, theirs]), `"settings_check": "${await checkOf(other, mine)}"`);
  assert.equal(await checkLine(MASTER, false, [theirs, mine]), `SETTINGS_CHECK = "${theirs.SETTINGS_CHECK}"`);
});

test('no key and no master secret lies in this repository, and no key file is overwritten', async () => {
  const { file, things, options, empty } = place();
  const go = (more, id = A) => hostThing(id, { ...options, ...more }, { file, things, fetcher: empty });
  await assert.rejects(go({}, A.toUpperCase()), /UUID/);
  await assert.rejects(go({}, '../x'), /UUID/);
  await assert.rejects(go({ keyFile: join(ROOT, 'docs/x') }), /inside this repository/);
  await assert.rejects(go({ keyFile: join(scratch, 'no/x') }), /does not exist/);
  const link = join(scratch, 'link');
  symlinkSync(join(ROOT, 'docs'), link);
  await assert.rejects(go({ keyFile: join(link, 'x') }), /inside this repository/);
  // The same folder in another spelling, where the disk takes it for the same.
  const other = join(ROOT.toUpperCase(), 'docs');
  if (existsSync(other)) assert.throws(() => checkKeyFile(join(other, 'x')), /inside this repository/);
  writeFileSync(options.keyFile, 'old');
  await assert.rejects(go({}), /exists/);
  assert.equal(readFileSync(options.keyFile, 'utf8'), 'old');
  // A link that leads nowhere would let the key go where it points.
  const dangling = join(scratch, 'dangling');
  symlinkSync(join(scratch, 'elsewhere'), dangling);
  await assert.rejects(go({ keyFile: dangling }), /exists/);

  assert.throws(() => readMaster(join(ROOT, 'package.json')), /inside this repository/);
  symlinkSync(join(ROOT, 'package.json'), join(scratch, 'master-link'));
  assert.throws(() => readMaster(join(scratch, 'master-link')), /inside this repository/);
  assert.throws(() => readMaster(scratch), /not a file/);
  if (process.platform !== 'win32') {
    chmodSync(options.master, 0o644);
    assert.throws(() => readMaster(options.master), /chmod 600/);
    chmodSync(options.master, 0o600);
  }
  writeFileSync(options.master, 'too short');
  rmSync(options.keyFile);
  await assert.rejects(go({}), /43 to 256 random characters/);
  assert.equal(existsSync(options.keyFile), false);
});

test('the command shows neither the key nor the master secret', () => {
  const { options } = place();
  const script = join(ROOT, 'scripts/host-thing.mjs');
  // It stops at the UUID or at the key file, so it changes nothing here.
  for (const args of [[], [A], [A, '--master'], ['x', '--master', options.master], [A, '--master', options.master, '--key-file', options.master]]) {
    const { status, stdout, stderr } = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });
    assert.equal(status, 1);
    assert.ok(!`${stdout}${stderr}`.includes(MASTER));
  }
  // A copy of the repository, so that the whole way changes nothing here. --known asks no store.
  const copy = join(scratch, 'copy');
  for (const path of ['scripts', 'gateway/src', 'gateway/hosted.json', 'gateway/hosted-dev.json', 'gateway/moving.json', 'gateway/moving-dev.json', 'gateway/wrangler.toml', 'package.json', 'places.json', 'spec.json']) cpSync(join(ROOT, path), join(copy, path), { recursive: true });
  // The list of this repository can have a yes by now, and the copy has its own.
  writeFileSync(join(copy, 'gateway/moving.json'), textOf({}));
  const toml = join(copy, 'gateway/wrangler.toml');
  writeFileSync(toml, readFileSync(toml, 'utf8').replace(/^SETTINGS_CHECK = .*$/m, `SETTINGS_CHECK = "${SETTINGS.SETTINGS_CHECK}"`));
  // This Thing was in the list once, with a wrong year.
  const list = readFileSync(join(copy, 'gateway/hosted.json'), 'utf8');
  const git = (...args) => { const done = spawnSync('git', ['-C', copy, '-c', 'user.name=t', '-c', 'user.email=t@example.org', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }); assert.equal(done.status, 0, done.stderr); };
  git('init', '-q', '-b', 'main');
  for (const text of [textOf({ [A]: 20970101120000 }), list]) {
    writeFileSync(join(copy, 'gateway/hosted.json'), text);
    git('add', '-A');
    git('commit', '-q', '-m', 'x');
  }
  const { status, stdout, stderr } = spawnSync(process.execPath, [join(copy, 'scripts/host-thing.mjs'), A, '--master', options.master, '--key-file', options.keyFile, '--known'], { encoding: 'utf8' });
  assert.equal(status, 0, stderr);
  const key = readFileSync(options.keyFile, 'utf8').trim();
  assert.match(key, /^[A-Za-z0-9_-]{43}$/);
  assert.ok(!`${stdout}${stderr}`.includes(key) && !`${stdout}${stderr}`.includes(MASTER));
  assert.match(stdout, new RegExp(`up\\.s3\\.key_id=${A}\n`));
  assert.match(stdout, /up\.source_url is the page of the owner about the Thing when there is one/);
  assert.match(stdout, /up\.create_only stays on auto/);
  assert.equal(readHosted(join(copy, 'gateway/hosted.json'))[A], 20970101120001);
  // The yes of one that moves needs no secret, and goes into the list of its own side only.
  const yes = (...args) => spawnSync(process.execPath, [join(copy, 'scripts/host-thing.mjs'), A, '--moving', ...args], { encoding: 'utf8' });
  for (const args of [['--master', options.master], ['--known'], ['--check'], ['--new-key']]) assert.match(yes(...args).stderr, /usage/, args.join(' '));
  assert.match(yes('--dev').stderr, /not in the list of development/);
  const given = yes();
  assert.equal(given.status, 0, given.stderr);
  assert.match(given.stdout, /when the deploy is done and that time is 15 minutes past, not before/);
  assert.deepEqual([Object.keys(readMoving(join(copy, 'gateway/moving.json'))), readMoving(join(copy, 'gateway/moving-dev.json'))], [[A], readMoving(MOVING_DEV_FILE)]);
});

test('the list in this repository is one the Worker can use', () => {
  readHosted();
  const { file } = place();
  for (const text of ['[]', 'null', '{"x": 1}\n', '{\n  "x": 1\n}\n', `{"${A}": 1}`, `{\n  "${A}": 0\n}\n`, `{\n  "${A}": "1"\n}\n`, `{\n  "${B}": 1,\n  "${A}": 1\n}\n`, `{\n  "${A}": 1,\n  "${A}": 2\n}\n`]) {
    writeFileSync(file, text);
    assert.throws(() => readHosted(file), text);
  }
});

test('the settings fit the limits of a board, and lead to the store that the daily job reads', () => {
  const settings = readSettings();
  const board = Object.fromEntries(boardSettings(A, settings));
  assert.equal(board['up.source_url'], `https://registry.opensensor.space/#${A}`);
  assert.equal(board['up.public_endpoint'], 'https://data.source.coop');
  assert.notEqual(board['up.endpoint'], board['up.public_endpoint']);
  // STAC names as host who offers the data on their storage, and wants a page about the data.
  assert.deepEqual([board['up.host_name'], board['up.host_url']], ['Source Cooperative', `https://source.coop/${settings.BUCKET}/${settings.PREFIX.split('/')[0]}`]);
  for (const name of ['up.source_url', 'up.public_endpoint', 'up.endpoint', 'up.host_url']) assert.ok(board[name].length <= 96, name);
  assert.match(board['up.s3.bucket'], /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/);
  assert.match(board['up.prefix'], /^[A-Za-z0-9][\w.-]*(\/[A-Za-z0-9][\w.-]*)*$/);
  assert.ok(board['up.prefix'].length <= 128 && board['up.host_name'].length <= 64);
  assert.match(board['up.s3.key_id'], /^[\x21-\x2b\x2d\x2e\x30-\x7e]{3,128}$/);
  const url = `${folderOf(A, settings)}collection.json`;
  assert.deepEqual(parseEntry(`collection: ${url}\ncontact: octocat\n`).errors, []);
  const { bucket, prefix, endpoint } = addressOf(url.slice(0, url.indexOf('/thing=')), { upload: true });
  assert.deepEqual([endpoint, bucket, prefix], [settings.UPSTREAM, settings.BUCKET, settings.PREFIX]);
});

test('the request form asks what the docs promise, and for no secret', () => {
  const form = readFileSync(join(ROOT, '.github/ISSUE_TEMPLATE/hosting.yml'), 'utf8');
  const { body } = YAML.parse(form);
  const byId = Object.fromEntries(body.filter((part) => part.id).map((part) => [part.id, part]));
  assert.deepEqual(byId.place.attributes.options, ['Outdoors', 'Indoors']);
  for (const id of ['thing', 'board', 'place', 'purpose']) assert.equal(byId[id].validations.required, true, id);
  const terms = byId.terms.attributes.options;
  assert.ok(terms.every(({ required }) => required));
  const text = terms.map(({ label }) => label).join('\n');
  for (const words of [/stays in one place/, /files from a time when it moved/, /CC BY 4\.0/, /test upload/, /people are at home/, /0\.74 km²/]) assert.match(`${form}${text}`, words);
  const docs = readFileSync(join(ROOT, 'docs/hosting.md'), 'utf8');
  for (const words of [/test upload is public/i, /people are at home/, /0\.74 km²/, /--drop <uuid>/, /_probe\/thing=<uuid>/]) assert.match(docs, words);
  assert.match(docs, /within 30 days of the request/);
  assert.doesNotMatch(form, /[\w.]+@[\w.]+/);
  // All say it until the first real upload is done, and then none.
  const waits = /\*\*Places open after .+/;
  assert.equal(waits.exec(form)?.[0], waits.exec(docs)?.[0]);
  assert.equal(waits.exec(readFileSync(join(ROOT, MOVING_FORM), 'utf8'))?.[0], waits.exec(docs)?.[0]);
});

test('the form for a Thing that moves has the whole notice, and the guide says the same', () => {
  const form = readFileSync(join(ROOT, MOVING_FORM), 'utf8');
  const { body } = YAML.parse(form);
  const byId = Object.fromEntries(body.filter((part) => part.id).map((part) => [part.id, part]));
  for (const id of ['thing', 'board', 'purpose']) assert.equal(byId[id].validations.required, true, id);
  const terms = byId.terms.attributes.options;
  assert.equal(terms.length, 8);
  assert.ok(terms.every(({ required }) => required));
  const docs = readFileSync(join(ROOT, 'docs/hosting.md'), 'utf8');
  const guide = /\n## A sensor that moves\n([^]+?)\n## /.exec(docs)[1];
  // The notice comes before the first question.
  const notice = body.slice(0, body.findIndex(({ id }) => id)).map(({ attributes }) => attributes.value).join('\n');
  for (const text of [notice, guide]) {
    for (const words of [/This makes trips public/, /every 10 seconds/, /0\.74 km²/, /where\s+you live and work/, /nobody is home/, /cannot be taken back/, /not the copies of others/, /research and education, but not limited to them/,
      /CC BY 4\.0 lets anyone use the data for any purpose, also for business/, /your GitHub name next\s+to the/, /write to hi@walkthru\.earth/,
      // A person who writes a mail to keep a name away must not be named by another form, the Collection or the entry.
      /for the (upload )?key of the board too/, /do not send the\s+form/i, /site name/, /organisation/, /not yours/, /Deployment ID/, /registry can have no contact|\*\*Continue without an account\*\*/]) assert.match(text, words);
  }
  assert.ok(notice.includes('docs/hosting.md#which-names-become-public'));
  assert.match(guide, /\n### Which names become public\n/);
  // The one step that erases a board is told with all that it does, and never for a change of a name.
  for (const words of [/A new name alone needs no reset/, /keeps all files/, /new UUID/, /erases all settings, such as the Wi-Fi, the PIN, the place/, /upload target with its key/, /app cannot do it/, /USB cable/, /parquet factory-reset <pin>/]) assert.match(guide, words);
  // A late yes of one Thing must not hold up the end of a key or of the yes of another one for long.
  assert.equal(docs.split('names a late yes of another Thing, take that line out in the same pull request').length, 3);
  // No text for a Thing that moves asks for what is not true of it, and the way of the owner starts after the form for a fixed one.
  assert.doesNotMatch(terms.map(({ label }) => label).join('\n'), /stays in one place/);
  assert.match(docs, /\n## For an owner\n\nA sensor that moves starts with step 2/);
  // Upload off, Fixed, files off the card, upload on.
  const steps = /\*\*Take the yes back in this order\.\*\*\n([^]+?)\n\*\*/.exec(guide)[1];
  assert.deepEqual([...steps.matchAll(/^(\d)\. (Turn the upload off|Set the sensor to Fixed|Copy the moving files|Turn the upload on)/gm)].map(([, number]) => number), ['1', '2', '3', '4']);
  // Hiding an area is not there, so nothing may sound as if it were.
  assert.doesNotMatch(form, /\bhid(e|es|den|ing)\b|private|anonym/i);
  assert.match(guide, /No part of a trip is left out/);
  // The only address in it is the public one of the network.
  assert.deepEqual([...new Set(form.match(/[\w.]+@[\w.]+\w/g))], ['hi@walkthru.earth']);
  // The other form leads here, and the guide to both.
  for (const text of [readFileSync(join(ROOT, '.github/ISSUE_TEMPLATE/hosting.yml'), 'utf8'), guide]) assert.ok(text.includes('issues/new?template=hosting-moving.yml'));
});

const YES = '2027-01-10T09:00:00Z';
const listAt = (list) => {
  count += 1;
  const file = join(scratch, `list-${count}.json`);
  writeFileSync(file, textOf(list));
  return file;
};

test('a yes counts from a quarter of an hour that is a day away, for a hosted Thing only, and is never given twice', () => {
  const [hosted, file] = [listAt({ [A]: 1 }), listAt({})];
  const now = Date.parse(YES) - 24 * 60 * 60_000 - 789;
  assert.throws(() => allowMoving(B, {}, { hosted, file, now }), /not in the list of production/);
  assert.throws(() => allowMoving(B, { dev: true }, { hosted, file, now }), /not in the list of development/);
  for (const id of [undefined, 'x', A.toUpperCase()]) assert.throws(() => allowMoving(id, {}, { hosted, file, now }), /UUID/);
  assert.equal(allowMoving(A, {}, { hosted, file, now }), YES);
  assert.equal(readFileSync(file, 'utf8'), `{\n  "${A}": "${YES}"\n}\n`);
  assert.throws(() => allowMoving(A, {}, { hosted, file, now: now + 1000 }), /has a yes already/);
  assert.deepEqual(readMoving(file, now), { [A]: YES });
  assert.equal(movingSince(readMoving(file, now), A), Date.parse(YES));
  // So no window is partly before a yes. One that starts then is all after it.
  for (const [at, since] of [['09:00:00.000', '09:00:00'], ['09:00:00.001', '09:15:00'], ['09:14:59.999', '09:15:00'], ['23:45:01.000', '24:00:00']]) {
    assert.equal(nextQuarter(Date.parse(`2027-01-10T${at}Z`)), `${since === '24:00:00' ? '2027-01-11T00:00:00' : `2027-01-10T${since}`}Z`);
  }
});

test('a list of a yes that the Worker would not read as it stands is refused', () => {
  const now = Date.parse(YES);
  for (const list of [{ [A]: 1 }, { [A]: '' }, { [A]: '2027-01-10' }, { [A]: '2027-01-10T09:00:00.000Z' }, { [A]: '2027-01-10T09:00:00+00:00' }, { [A]: '2027-01-10T08:59:00Z' }, { [A]: '2027-01-10T08:45:01Z' }, { [A]: '2026-02-30T09:00:00Z' }, { [A]: '2026-13-01T09:00:00Z' }, { [A]: null }, { x: YES },
    // A time further in the future would let nothing in, and a right one could not follow it.
    { [A]: '2027-01-11T09:15:00Z' }]) assert.throws(() => readMoving(listAt(list), now), /no UUID with the time of a yes/, JSON.stringify(list));
  assert.deepEqual(readMoving(listAt({ [A]: '2027-01-11T09:00:00Z' }), now), { [A]: '2027-01-11T09:00:00Z' });
  for (const side of ['production', 'development']) assert.deepEqual(strangersOf(listsOf(side)), []);
  assert.deepEqual(strangersOf({ hosted: { [A]: 1 }, moving: { [A]: YES, [B]: YES } }), [B]);
});

test('a hosted Thing that moves needs its line, and nobody else does', () => {
  const [moving, fixed] = ['moving', 'fixed'].map((mobility) => ({ 'opensensor:mobility': mobility }));
  assert.match(movingError(A, moving, { hosted: { [A]: 1 }, moving: { [B]: YES } }), /no yes of its owner/);
  assert.equal(movingError(A, moving, { hosted: { [A]: 1 }, moving: { [A]: YES } }), undefined);
  assert.equal(movingError(A, fixed, { hosted: { [A]: 1 }, moving: {} }), undefined);
  assert.equal(movingError(A, moving, { hosted: { [B]: 1 }, moving: {} }), undefined);
});

test('every text says that Source Cooperative hosts the files', () => {
  const { stdout } = spawnSync('git', ['-C', ROOT, 'grep', '-lIi', 'walkthru', '--', ':!schema/vendor', ':!admin/chunks', ':!admin/sveltia-cms.js', ':!AGENTS.md', ':!test'], { encoding: 'utf8' });
  const paths = stdout.split('\n').filter(Boolean);
  assert.ok(paths.includes('docs/hosting.md') && paths.includes('README.md'));
  for (const path of paths) {
    assert.doesNotMatch(readFileSync(join(ROOT, path), 'utf8').replace(/\s+/g, ' '), /walkthru\.earth (?:also )?hosts\b|host(?:ed|ing) (?:by|at|with|of) walkthru|stores? of walkthru/i, path);
  }
  for (const path of ['docs/hosting.md', 'README.md', '.github/ISSUE_TEMPLATE/hosting.yml']) assert.match(readFileSync(join(ROOT, path), 'utf8'), /Source Cooperative\S* hosts/, path);
  const page = readFileSync(join(ROOT, 'docs/hosting.md'), 'utf8');
  for (const [, path] of page.matchAll(/(?:src|srcset)="([^"]+)"/g)) assert.ok(existsSync(join(ROOT, 'docs', path)), path);
});

test('dropping a Thing takes its links out of the root Catalog once its files are gone', () => {
  const folder = checkout();
  const [store, out] = [join(scratch, 'store'), join(scratch, 'store-out')];
  const things = ['3f2b9c1e-6a7d-4e58-9b1c-2d4f6a8e0c13', '7c1e4b9a-3d52-4f86-a0b7-e9d2c5f81a46'];
  for (const id of things) {
    mkdirSync(join(store, `thing=${id}`), { recursive: true });
    cpSync(join(folder, 'examples', `thing=${id}`, 'collection.json'), join(store, `thing=${id}`, 'collection.json'));
  }
  const run = (...args) => spawnSync(process.execPath, [join(ROOT, 'scripts/store-catalog.mjs'), store, '--out', out, ...args], { encoding: 'utf8' });
  assert.equal(run('--host', join(folder, 'fixtures/host.json')).status, 0);
  cpSync(out, store, { recursive: true });
  rmSync(join(store, 'store-catalog-plan.json'));
  rmSync(join(store, `thing=${things[0]}`), { recursive: true });
  // Without --drop the link stays, so the daily job alone never takes a Thing out.
  assert.equal(run().status, 3);
  const dropped = run('--drop', things[0]);
  assert.equal(dropped.status, 0, dropped.stdout);
  for (const name of ['catalog.json', 'README.md']) {
    const text = readFileSync(join(out, name), 'utf8');
    assert.ok(!text.includes(things[0]) && text.includes(things[1]), name);
  }
});

// A repository with one commit for each list, as main gets them.
const historyOf = (...lists) => {
  // The time of the next commits, or now.
  count += 1;
  const root = join(scratch, `history-${count}`);
  mkdirSync(join(root, 'gateway'), { recursive: true });
  const clock = { at: undefined };
  const git = (...args) => {
    const env = clock.at ? { ...process.env, GIT_COMMITTER_DATE: clock.at, GIT_AUTHOR_DATE: '2020-01-01T00:00:00Z' } : process.env;
    const { status, stdout, stderr } = spawnSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@example.org', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8', env });
    assert.equal(status, 0, stderr);
    return stdout;
  };
  git('init', '-q', '-b', 'main');
  const commit = (list) => {
    writeFileSync(join(root, 'gateway/hosted.json'), typeof list === 'string' ? list : textOf(list));
    git('add', '-A');
    git('commit', '-q', '--allow-empty', '-m', 'x');
  };
  lists.forEach(commit);
  return { root, git, commit, clock };
};

test('a version that was used before is refused, however it comes back', () => {
  const good = [[{}], [{}, { [A]: 5 }], [{ [A]: 5 }, { [A]: 5, [B]: 1 }], [{ [A]: 5 }, { [A]: 6 }], [{ [A]: 5 }, {}, { [A]: 6 }], [{ [A]: 5 }, {}],
    // One that came back by mistake is fine again with a higher version, or without its line.
    [{ [A]: 5 }, { [A]: 6 }, { [A]: 5 }, { [A]: 7 }], [{ [A]: 5 }, {}, { [A]: 5 }, {}]];
  for (const lists of good) assert.deepEqual(endedVersions(historyOf(...lists).root), [], JSON.stringify(lists));
  const bad = [[{ [A]: 5 }, {}, { [A]: 5 }], [{ [A]: 5 }, { [A]: 6 }, { [A]: 5 }], [{ [A]: 5 }, {}, { [A]: 4 }], [{ [A]: 5 }, { [A]: 4 }], [{ [A]: 5 }, {}, { [A]: 5 }, { [A]: 5, [B]: 1 }],
    [{ [A]: 5 }, { [A]: 6 }, { [A]: 5 }, { [A]: 6 }], [{ [A]: 5 }, 'broken', { [A]: 5 }]];
  for (const lists of bad) assert.deepEqual(endedVersions(historyOf(...lists).root), [A], JSON.stringify(lists));
});

const IN_STORE = (id, folder = 'opensensor-space/dev') => `collection: https://data.source.coop/walkthru-earth/${folder}/thing=${id}/collection.json\ncontact: yharby\n`;
test('each Thing that had a key stays ended, and one that had an entry is only taken, with a doubt when the entry speaks against a place', () => {
  const [ENTRY, GONE, BOTH, AWAY, BACK, LOST, NEXT, BROKEN] = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `11111111-2222-4333-8444-00000000000${n}`);
  const { root, git, commit } = historyOf({ [A]: 5 }, { [A]: 7, [B]: 1 }, 'broken', { [B]: 1 });
  mkdirSync(join(root, 'things'));
  const write = (name, text = IN_STORE(name)) => writeFileSync(join(root, `things/${name}.yaml`), text);
  for (const name of [ENTRY, GONE, BOTH, 'README', 'not-a-uuid']) write(name);
  commit({ [B]: 1, [BOTH]: 9 });
  git('rm', '-q', `things/${GONE}.yaml`);
  commit({ [B]: 1 });
  const ended = [[A, 7], [B, 1], [BOTH, 9]].sort();
  const [OUT, AGAIN, ELSEWHERE] = ['its entry was taken out', 'its entry was taken out once and came back', 'its entry names another store than the one of production'];
  assert.deepEqual(usedThings('production', root), { listed: [B], ended, taken: [ENTRY, GONE], doubts: { [GONE]: OUT } });
  // A file that only moved on a branch counts, and the list of development for its own side alone.
  git('checkout', '-q', '-b', 'side');
  writeFileSync(join(root, 'gateway/hosted-dev.json'), textOf({ [ENTRY]: 3 }));
  git('rm', '-q', `things/${BOTH}.yaml`);
  commit({ [B]: 1 });
  git('checkout', '-q', 'main');
  git('merge', '-q', '--no-ff', '-m', 'x', 'side');
  assert.deepEqual(usedThings('production', root), { listed: [B], ended, taken: [ENTRY, GONE], doubts: { [GONE]: OUT } });
  assert.deepEqual(usedThings('development', root), { listed: [ENTRY], ended: [...ended, [ENTRY, 3]].sort(), taken: [GONE], doubts: { [GONE]: OUT } });
  // An entry that names a store of its owner, one that cannot be read, and one that came back also when no deploy saw it gone.
  write(AWAY, `collection: https://example.org/thing=${AWAY}/collection.json\ncontact: yharby\n`);
  write(BROKEN, 'collection: [\n');
  write(NEXT, IN_STORE(NEXT, 'opensensor-space/things'));
  write(BACK);
  commit({ [B]: 1 });
  git('rm', '-q', `things/${BACK}.yaml`);
  commit({ [B]: 1 });
  write(BACK);
  commit({ [B]: 1 });
  const found = usedThings('production', root);
  assert.match(found.doubts[BROKEN], new RegExp(`^things/${BROKEN}\\.yaml cannot be read, not valid YAML`));
  const doubts = { [GONE]: OUT, [AWAY]: ELSEWHERE, [BACK]: AGAIN, [BROKEN]: found.doubts[BROKEN] };
  assert.deepEqual(found, { listed: [B], ended, taken: [ENTRY, GONE, AWAY, BACK, NEXT, BROKEN].sort(), doubts });
  // One that a merge took out, which no commit of its own shows.
  write(LOST);
  commit({ [B]: 1 });
  git('checkout', '-q', '-b', 'old');
  write('OLD');
  commit({ [B]: 1 });
  git('checkout', '-q', 'main');
  commit({ [B]: 1 });
  git('merge', '-q', '--no-ff', '--no-commit', 'old');
  git('rm', '-q', `things/${LOST}.yaml`);
  git('commit', '-q', '-m', 'x');
  assert.equal(git('rev-list', '--merges', '--count', 'HEAD~1..HEAD').trim(), '1');
  assert.deepEqual(usedThings('production', root), { listed: [B], ended, taken: [ENTRY, GONE, AWAY, BACK, LOST, NEXT, BROKEN].sort(), doubts: { ...doubts, [LOST]: OUT } });
  // No entry is in the store of development.
  assert.equal(usedThings('development', root).doubts[NEXT], 'its entry names another store than the one of development');
  // A checkout without its past would forget some, so nothing is deployed from it.
  const shallow = join(scratch, 'shallow-used');
  assert.equal(spawnSync('git', ['clone', '-q', '--depth', '1', `file://${root}`, shallow]).status, 0);
  assert.throws(() => usedThings('production', shallow), /no full history/);
});

test('the guide for the app names each setting of both places and both desks, and each command of a maintainer', () => {
  const guide = readFileSync(join(ROOT, 'docs/desk.md'), 'utf8');
  const sides = [readSettings(), { ...readSettings(), ...readDevSettings() }].map((settings) => boardSettings('<uuid>', settings));
  const textFor = (key, value) => (key === 'up.s3.key_id' ? 'The UUID' : `\`${value}\``);
  for (const [i, [key, value]] of sides[0].entries()) {
    assert.equal(sides[1][i][0], key);
    assert.ok(guide.includes(`| \`${key}\` | ${textFor(key, value)} | ${textFor(key, sides[1][i][1])} |\n`), key);
  }
  assert.equal(guide.match(/^\| `up\.[a-z0-9_.]+` \|/gm).length, sides[0].length);
  assert.ok(guide.includes(`| The desk | \`https://${PLACES.production.desk.host}\` | \`https://${PLACES.development.desk.host}\` |`));
  const { scripts } = JSON.parse(readFileSync(join(ROOT, 'gateway/package.json'), 'utf8'));
  const named = ['hosting', 'desk'].flatMap((name) => [...readFileSync(join(ROOT, `docs/${name}.md`), 'utf8').matchAll(/npm run (desk:[a-z:-]+)/g)].map(([, script]) => script));
  assert.deepEqual([...new Set(named)].sort(), Object.keys(scripts).filter((script) => script.startsWith('desk:')).sort());
});

test('a deploy reads each form of an entry as the check of a pull request does, and has no doubt about one that it takes', () => {
  const place = `walkthru-earth/opensensor-space/dev/thing=${A}/collection.json`;
  const url = `https://data.source.coop/${place}`;
  const of = (value) => `collection: ${value}\ncontact: someone\n`;
  const taken = {
    plain: of(url), 'space before the colon': `collection : ${url}\ncontact: x\n`, 'two spaces in front': `  collection: ${url}\n  contact: x\n`, 'flow form': `{collection: "${url}", contact: x}\n`,
    JSON: JSON.stringify({ collection: url, contact: 'x' }), 'JSON with lines': JSON.stringify({ collection: url, contact: 'x' }, null, 2), 'folded': `collection: >-\n  ${url}\ncontact: x\n`, literal: `collection: |-\n  ${url}\ncontact: x\n`,
    'next line': `collection:\n  ${url}\ncontact: x\n`, 'quoted on the next line': `collection:\n  "${url}"\ncontact: x\n`, tag: `collection: !!str ${url}\ncontact: x\n`, 'question mark': `? collection\n: ${url}\ncontact: x\n`,
    'document start': `---\n${of(url)}`, 'start on one line': `--- {collection: "${url}", contact: x}\n`, BOM: `\ufeff${of(url)}`, CRLF: of(url).replaceAll('\n', '\r\n'), 'contact first': `contact: x\n${`collection: ${url}\n`}`,
    'no last line end': `contact: x\ncollection: ${url}`, comment: `collection: ${url} # my sensor\ncontact: x\n`, escape: of(`"${url.replace('/thing', '\\/thing')}"`), 'notes in front': `notes: "x\n\n  collection: https://example.org/collection.json"\n${of(url)}`,
    'capital host': of(url.replace('data.source', 'Data.Source')), port: of(url.replace('.coop/', '.coop:443/')), 'dot folder': of(url.replace('/dev/', '/./dev/')), 'up folder': of(url.replace('/dev/', '/things/../dev/')), 'folder things': of(url.replace('/dev/', '/things/')),
  };
  // The check refuses these two, so they are on no main.
  const refused = { percent: of(url.replace('thing=', 'thing%3D')), 'two slashes': of(url.replace('/dev/', '/dev//')) };
  assert.equal(Object.keys({ ...taken, ...refused }).length, 28);
  const folder = mkdtempSync(join(scratch, 'forms-'));
  const check = (text) => {
    writeFileSync(join(folder, `${A}.yaml`), text);
    const { entry, errors } = readEntry(folder, `${A}.yaml`);
    return errors[0] ?? addressError(A, entry.collection);
  };
  for (const [name, text] of Object.entries(taken)) assert.deepEqual([check(text), doubtOf(A, text)], [undefined, undefined], name);
  for (const [name, text] of Object.entries(refused)) assert.ok(check(text) && doubtOf(A, text), name);
  // A store of its own, with the shared one in the notes or in a comment.
  for (const text of [`notes: "x\n  \n  collection: ${url}\n  y"\n${of(`https://example.org/thing=${A}/collection.json`)}`, `${of('https://example.org/collection.json')}# collection: ${url}\n`, of(url.replace(A, B))]) assert.match(doubtOf(A, text), /another store/);
  // An address that is none although the pattern takes it. It is a doubt with the name of the file, and no error that stops each deploy.
  assert.equal(doubtOf(A, of('https://1.2.3.400/x/collection.json')), `things/${A}.yaml has an address that is none`);
  for (const name of readdirSync(join(ROOT, 'things'))) assert.equal(doubtOf(name.slice(0, -5), readFileSync(join(ROOT, 'things', name), 'utf8')), undefined, name);
});

test('a version with a wrong year stops a deploy only while its line is there, and a new key goes on after it', async () => {
  const now = Date.UTC(2027, 0, 1, 12);
  const wrong = 20370101120000;
  for (const path of ['gateway/hosted.json', 'gateway/hosted-dev.json']) {
    const { root, git } = historyOf({});
    const commitList = (list) => { writeFileSync(join(root, path), textOf(list)); git('add', '-A'); git('commit', '-q', '--allow-empty', '-m', 'x'); };
    const found = () => [futureVersions(root, path, now), endedVersions(root, path)];
    commitList({ [A]: 20270101120000, [B]: 20270101120001 });
    assert.deepEqual([found(), futureVersions(root, path, now + 1000)], [[[B], []], []]);
    commitList({ [A]: wrong, [B]: 5 });
    assert.deepEqual(found(), [[A], [B]]);
    // Out again, and the end of another key can go out.
    commitList({});
    assert.deepEqual(found(), [[], []]);
    // The time alone is below the wrong year, so it would be refused as an old one.
    commitList({ [A]: 20270101120000 });
    assert.deepEqual(found(), [[], [A]]);
    assert.equal(highestVersion(A, root, path), wrong);
    assert.equal(highestVersion('c'.repeat(8), root, path), 0);
    commitList({ [A]: nextVersion(highestVersion(A, root, path), now) });
    assert.deepEqual([found(), highestVersion(A, root, path)], [[[], []], wrong + 1]);
    // The script ran some more times before the merge, and another wrong year after it.
    commitList({ [A]: wrong + 5 });
    assert.deepEqual(found(), [[], []]);
    commitList({ [A]: wrong + 10000000000 });
    assert.deepEqual(found(), [[A], []]);
    assert.deepEqual(futureVersions(ROOT, path), []);
  }
  // The script looks at the past too, for a line that is there and for one that was taken out.
  const { options, file, things, empty } = place();
  const give = async (newKey) => { rmSync(options.keyFile, { force: true }); return (await hostThing(A, { ...options, newKey }, { file, things, fetcher: empty, now, highest: () => wrong })).version; };
  assert.deepEqual([await give(false), await give(true)], [wrong + 1, wrong + 2]);
});

test('taking the pull request back that ended a key is refused, and so is a checkout without its past', () => {
  const { root, git, commit } = historyOf({ [A]: 5, [B]: 1 });
  git('checkout', '-q', '-b', 'end');
  commit({ [B]: 1 });
  git('checkout', '-q', 'main');
  git('merge', '-q', '--no-ff', '-m', 'merge', 'end');
  assert.deepEqual(endedVersions(root), []);
  // What a branch did before its merge was never in use, so only the merge counts.
  const side = historyOf({});
  side.git('checkout', '-q', '-b', 'side');
  for (const list of [{ [A]: 5 }, {}, { [A]: 5 }]) side.commit(list);
  assert.deepEqual(endedVersions(side.root), [A]);
  side.git('checkout', '-q', 'main');
  side.git('merge', '-q', '--no-ff', '-m', 'merge', 'side');
  assert.deepEqual(endedVersions(side.root), []);
  git('revert', '--no-edit', '-m', '1', 'HEAD');
  assert.deepEqual(Object.keys(readHosted(join(root, 'gateway/hosted.json'))), [A, B]);
  assert.deepEqual(endedVersions(root), [A]);
  const shallow = join(scratch, 'shallow');
  assert.equal(spawnSync('git', ['clone', '-q', '--depth', '1', `file://${root}`, shallow]).status, 0);
  assert.throws(() => endedVersions(shallow), /no full history/);
  assert.throws(() => endedVersions(scratch));
});

test('CI and the deploy both compare the versions with the past', () => {
  const { jobs } = YAML.parse(readFileSync(join(ROOT, '.github/workflows/test.yml'), 'utf8'));
  const { steps } = jobs.test;
  assert.equal(steps[0].with['fetch-depth'], 0);
  assert.ok(steps.some(({ run }) => run === 'node gateway/ready.mjs --list'));
  const { scripts } = JSON.parse(readFileSync(join(ROOT, 'gateway/package.json'), 'utf8'));
  assert.equal(scripts.deploy, 'node ready.mjs && node database.mjs && wrangler deploy');
  // The script itself, in a copy of the repository with a past of its own.
  const { root, git, commit } = historyOf({ [A]: 5 }, {}, {});
  for (const path of ['scripts', 'gateway/src', 'gateway/ready.mjs', 'gateway/hosted-dev.json', 'gateway/moving.json', 'gateway/moving-dev.json', 'gateway/wrangler.toml', 'package.json', 'places.json', 'spec.json']) cpSync(join(ROOT, path), join(root, path), { recursive: true });
  // The list of this repository can have a yes by now, and the copy has its own.
  writeFileSync(join(root, 'gateway/moving.json'), textOf({}));
  const ready = (...args) => spawnSync(process.execPath, [join(root, 'gateway/ready.mjs'), ...args], { encoding: 'utf8' });
  commit({});
  assert.equal(ready('--list').status, 0, ready('--list').stderr);
  writeFileSync(join(root, 'gateway/hosted.json'), `{"${A}": 7}`);
  assert.match(ready('--list').stderr, /not written as host-thing\.mjs writes it/);
  writeFileSync(join(root, 'gateway/hosted.json'), textOf({}));
  // The checks of a deploy, one after the other. origin is the repository itself.
  const settings = readFileSync(join(root, 'gateway/wrangler.toml'), 'utf8');
  if (!readSettings().SETTINGS_CHECK) assert.match(ready().stderr, /SETTINGS_CHECK/);
  writeFileSync(join(root, 'gateway/wrangler.toml'), settings.replace(/^SETTINGS_CHECK = .*$/m, 'SETTINGS_CHECK = "0123456789abcdef"'));
  assert.match(ready().stderr, /not committed/);
  commit({});
  git('remote', 'add', 'origin', root);
  assert.equal(ready().status, 0, ready().stderr);
  // It says whether the files of a Thing that moves wait, which is different on the two sides.
  assert.match(ready().stdout, /the files of these do not wait/);
  assert.match(ready('--dev').stdout, /the files of these wait for 24 hours after the end of their day/);
  // A wrong year stops it, and both ways that the text names let it go on.
  const C = 'cccccccc-0000-4000-8000-cccccccccccc';
  commit({ [C]: 20970101120000 });
  for (const args of [[], ['--list']]) assert.match(ready(...args).stderr, new RegExp(`still to come, for ${C}\\. Run host-thing\\.mjs with --new-key .*, or take the line out`));
  for (const list of [{ [C]: 20970101120001 }, {}]) {
    commit(list);
    assert.equal(ready().status, 0, ready().stderr);
  }
  git('checkout', '-q', '-b', 'other');
  commit({ [B]: 1 });
  assert.match(ready().stderr, /not main/);
  commit({ [A]: 5 });
  for (const args of [[], ['--list'], ['--dev']]) {
    const { status, stderr } = ready(...args);
    assert.equal(status, 1);
    assert.match(stderr, new RegExp(`used before, for ${A}`));
  }
  // The gateway of development goes out from any branch, with its own list compared with its own past.
  commit({ [A]: 6 });
  const listDev = (list) => writeFileSync(join(root, 'gateway/hosted-dev.json'), textOf(list));
  const places = JSON.parse(readFileSync(join(root, 'places.json'), 'utf8'));
  writeFileSync(join(root, 'places.json'), JSON.stringify({ ...places, development: { ...places.development, gateway: { ...places.development.gateway, settings_check: '' } } }));
  assert.match(ready('--dev').stderr, /places\.json is empty/);
  writeFileSync(join(root, 'places.json'), JSON.stringify({ ...places, development: { ...places.development, gateway: { ...places.development.gateway, settings_check: '0123456789abcdef' } } }));
  listDev({ [B]: 1 });
  assert.match(ready('--dev').stderr, /not committed/);
  commit({ [A]: 6 });
  assert.equal(ready('--dev').status, 0, ready('--dev').stderr);
  assert.match(ready('--dev').stdout, /for 1 Things and write them to \S+opensensor-space-dev\/dev$/m);
  listDev({ [A]: 1 });
  for (const args of [['--dev'], ['--list']]) assert.match(ready(...args).stderr, new RegExp(`both have ${A}`));
  // A fault on the side of development stops no deploy of production, since that can be the end of a key.
  git('checkout', '-q', '-B', 'main');
  commit({ [A]: 6 });
  assert.equal(ready().status, 0, ready().stderr);
  const good = readFileSync(join(root, 'places.json'), 'utf8');
  writeFileSync(join(root, 'places.json'), JSON.stringify({ ...places, development: { ...places.development, gateway: {} } }));
  writeFileSync(join(root, 'gateway/hosted-dev.json'), 'x');
  commit({ [A]: 6 });
  assert.equal(ready().status, 0, ready().stderr);
  for (const args of [['--dev'], ['--list']]) assert.equal(ready(...args).status, 1);
  writeFileSync(join(root, 'places.json'), good);
  listDev({});
  commit({ [A]: 6 });
  listDev({ [B]: 1 });
  commit({ [A]: 6 });
  for (const args of [['--dev'], ['--list']]) assert.match(ready(...args).stderr, new RegExp(`hosted-dev\\.json has a version that was used before, for ${B}`));
});

test('a yes that was taken back comes back with a later time only, and ends with the key', () => {
  const { root, commit, clock } = historyOf({ [A]: 5 });
  clock.at = '2026-11-30T12:00:00Z';
  for (const path of ['scripts', 'gateway/src', 'gateway/ready.mjs', 'gateway/hosted-dev.json', 'gateway/moving-dev.json', 'gateway/wrangler.toml', 'package.json', 'places.json', 'spec.json']) cpSync(join(ROOT, path), join(root, path), { recursive: true });
  const allow = (moving, hosted = { [A]: 5 }, name = 'moving.json') => {
    writeFileSync(join(root, 'gateway', name), textOf(moving));
    commit(hosted);
  };
  const ready = (...args) => spawnSync(process.execPath, [join(root, 'gateway/ready.mjs'), ...args], { encoding: 'utf8' });
  const [first, second, third] = ['2026-12-01T00:00:00Z', '2026-12-02T00:00:00Z', '2026-12-03T00:00:00Z'];
  allow({ [A]: second });
  assert.equal(ready('--list').status, 0, ready('--list').stderr);
  allow({});
  for (const time of [first, second]) {
    allow({ [A]: time });
    for (const args of [[], ['--list'], ['--dev']]) assert.match(ready(...args).stderr, new RegExp(`moving\\.json has a time that is not later than each one before, for ${A}`));
    allow({});
  }
  allow({ [A]: third });
  assert.equal(ready('--list').status, 0, ready('--list').stderr);
  allow({ [A]: third }, {});
  for (const args of [[], ['--list']]) assert.match(ready(...args).stderr, new RegExp(`moving\\.json has ${A}, which hosted\\.json does not have`));
  // A yes on the side of development counts for nothing in production, and a fault there does not stop its deploy.
  allow({}, { [A]: 6 });
  allow({ [A]: third }, { [A]: 6 }, 'moving-dev.json');
  for (const args of [['--dev'], ['--list']]) assert.match(ready(...args).stderr, new RegExp(`moving-dev\\.json has ${A}, which hosted-dev\\.json does not have`));
  assert.doesNotMatch(ready().stderr, /moving/);
});

test('a yes with a time from before the change that brings it is refused, and one of main stays good', () => {
  const FILE = 'gateway/moving.json';
  const { root, git, commit, clock } = historyOf({ [A]: 5, [B]: 5 });
  const at = (time, list) => {
    clock.at = time;
    writeFileSync(join(root, FILE), textOf(list));
    commit({ [A]: 5, [B]: 5 });
  };
  const late = (now = Date.parse(YES)) => lateYeses(root, FILE, now);
  // No later run may change the answer for a line that came in time.
  at('2027-01-09T10:00:00Z', { [A]: YES });
  for (const now of [YES, '2027-02-01T00:00:00Z', '2036-01-01T00:00:00Z']) assert.deepEqual(late(Date.parse(now)), []);
  // A line in no commit yet is compared with now.
  writeFileSync(join(root, FILE), textOf({ [A]: YES, [B]: '2027-01-10T08:45:00Z' }));
  assert.deepEqual(late(), [B]);
  assert.deepEqual(late(Date.parse('2027-01-10T08:45:00Z')), []);
  // An old year, one quarter too late, and a line that is changed to an older time. Without the line, or with a right time, it is good again.
  at('2027-01-10T09:00:01Z', { [A]: YES, [B]: YES });
  assert.deepEqual(late(), [B]);
  at('2027-01-10T09:01:00Z', { [A]: YES });
  assert.deepEqual(late(), []);
  for (const time of ['2020-01-01T00:00:00Z', '2027-01-10T09:00:00Z']) {
    at('2027-01-10T09:02:00Z', { [A]: YES, [B]: time });
    assert.deepEqual(late(), [B], time);
    at('2027-01-10T09:03:00Z', { [A]: YES, [B]: '2027-01-11T09:15:00Z' });
    assert.deepEqual(late(), [], time);
    at('2027-01-10T09:03:30Z', { [A]: YES });
  }
  for (const time of ['2027-01-01T00:00:00Z', YES]) {
    at('2027-01-10T09:04:00Z', { [A]: time });
    assert.deepEqual(late(), [A], time);
  }
  at('2027-01-10T09:05:00Z', {});
  // A pull request that was in time and is merged too late. The commit of the branch does not count on main.
  git('checkout', '-q', '-b', 'slow');
  at('2027-01-11T10:00:00Z', { [A]: '2027-01-12T10:00:00Z' });
  assert.deepEqual(late(), []);
  git('checkout', '-q', 'main');
  clock.at = '2027-01-12T10:00:01Z';
  git('merge', '-q', '--no-ff', '-m', 'merge', 'slow');
  assert.deepEqual(late(), [A]);
  at('2027-01-12T10:01:00Z', {});
  // A branch gets a line of main by a merge, days after its time. It is a line of main that nobody changed.
  git('checkout', '-q', '-b', 'other');
  git('checkout', '-q', 'main');
  at('2027-01-13T10:00:00Z', { [A]: '2027-01-14T10:00:00Z' });
  git('remote', 'add', 'origin', root);
  git('checkout', '-q', 'other');
  clock.at = '2027-01-20T00:00:00Z';
  git('commit', '-q', '--allow-empty', '-m', 'x');
  git('merge', '-q', '--no-ff', '-m', 'merge', 'main');
  assert.deepEqual(late(), [A], 'nothing says yet what is on main');
  git('fetch', '-q', 'origin');
  assert.deepEqual(late(), []);
  // The exception is for that line only.
  at('2027-01-20T00:00:01Z', { [A]: '2027-01-14T10:15:00Z' });
  assert.deepEqual(late(), [A]);
  at('2027-01-20T00:00:02Z', { [A]: '2027-01-14T10:00:00Z', [B]: '2027-01-14T10:00:00Z' });
  assert.deepEqual(late(), [B]);
  // A line that came too late to main itself is no exception, as in each deploy, where the branch is main.
  git('checkout', '-q', 'main');
  at('2027-01-20T00:00:03Z', { [A]: '2027-01-14T10:00:00Z', [B]: '2027-01-14T10:00:00Z' });
  git('fetch', '-q', 'origin');
  assert.deepEqual(late(), [B]);
});

test('CI and both deploys refuse a yes that reaches back', () => {
  const { root, commit, clock } = historyOf({ [A]: 5 });
  for (const path of ['scripts', 'gateway/src', 'gateway/ready.mjs', 'gateway/hosted-dev.json', 'gateway/moving-dev.json', 'gateway/wrangler.toml', 'package.json', 'places.json', 'spec.json']) cpSync(join(ROOT, path), join(root, path), { recursive: true });
  const ready = (...args) => spawnSync(process.execPath, [join(root, 'gateway/ready.mjs'), ...args], { encoding: 'utf8' }).stderr;
  clock.at = '2026-12-02T00:00:00Z';
  for (const [time, refused] of [['2020-01-01T00:00:00Z', true], ['2026-12-01T23:45:00Z', true], ['2026-12-02T00:00:00Z', false]]) {
    writeFileSync(join(root, 'gateway/moving.json'), textOf({ [A]: time }));
    commit({ [A]: 5 });
    for (const args of [[], ['--list'], ['--dev']]) assert.equal(new RegExp(`moving\\.json has a time from before the change that brought it, for ${A}`).test(ready(...args)), refused, `${time} ${args}`);
  }
  writeFileSync(join(root, 'gateway/moving-dev.json'), textOf({ [B]: '2026-12-01T00:00:00Z' }));
  writeFileSync(join(root, 'gateway/hosted-dev.json'), textOf({ [B]: 1 }));
  commit({ [A]: 5 });
  for (const args of [['--dev'], ['--list']]) assert.match(ready(...args), new RegExp(`moving-dev\\.json has a time from before the change that brought it, for ${B}`));
  assert.doesNotMatch(ready(), /moving/);
});

test('the master secret must be the one of the Worker', async () => {
  const { file, things, options, empty } = place();
  const go = (settings) => hostThing(A, options, { file, things, fetcher: empty, settings });
  await assert.rejects(go({ ...SETTINGS, SETTINGS_CHECK: '' }), /is empty/);
  for (const change of [{ SETTINGS_CHECK: '0123456789abcdef' }, { HOSTNAME: 'x.example.org' }, { UPSTREAM: 'https://x.example.org' }, { BUCKET: 'x' }, { PREFIX: 'x' }, { REGION: 'x' }]) {
    await assert.rejects(go({ ...SETTINGS, ...change }), /not the master secret of the Worker/);
  }
  writeFileSync(options.master, `${MASTER}x`);
  await assert.rejects(go(SETTINGS), /not the master secret of the Worker/);
  assert.equal(existsSync(options.keyFile), false);
  assert.deepEqual(readHosted(file), {});
  assert.match(SETTINGS.SETTINGS_CHECK, /^[0-9a-f]{16}$/);
  const { status, stdout } = spawnSync(process.execPath, [join(ROOT, 'scripts/host-thing.mjs'), '--check', '--master', place().options.master], { encoding: 'utf8' });
  assert.deepEqual([status, stdout], [0, `SETTINGS_CHECK = "${SETTINGS.SETTINGS_CHECK}"\n`]);
});

test('the host name is the one Cloudflare gives the Worker, and stands in one file', () => {
  // A network of its own may choose the other way, so both are made from the file as it is.
  const real = readFileSync(join(ROOT, 'gateway/wrangler.toml'), 'utf8');
  const { HOSTNAME } = readSettings();
  const route = /^workers_dev = false\n\[\[routes\]\]\npattern = "[^"\n]+"\ncustom_domain = true$/m;
  const either = new RegExp(`${route.source}|^workers_dev = true$`, 'm');
  assert.match(real, either);
  const own = 'gateway.example.org';
  const text = real.replace(`HOSTNAME = "${HOSTNAME}"`, `HOSTNAME = "${own}"`).replace(either, `workers_dev = false\n[[routes]]\npattern = "${own}"\ncustom_domain = true`);
  const file = join(scratch, 'wrangler.toml');
  const read = (change) => { writeFileSync(file, change(text)); return readSettings(file); };
  assert.equal(read((t) => t).HOSTNAME, own);
  assert.throws(() => read((t) => t.replace(`HOSTNAME = "${own}"`, 'HOSTNAME = "x.example.org"')), /HOSTNAME/);
  assert.throws(() => read((t) => t.replace('\ncustom_domain = true', '')), /HOSTNAME/);
  assert.throws(() => read((t) => t.replace('custom_domain = true', 'custom_domain = false')), /HOSTNAME/);
  // The same name in both places, and still not one that the Worker can compare.
  for (const name of [`https://${own}`, own.toUpperCase(), `${own}/`, `${own}:443`, 'localhost']) assert.throws(() => read((t) => t.replaceAll(`"${own}"`, `"${name}"`)), /HOSTNAME/, name);
  for (const second of ['[[routes]]\npattern = "x.example.org"\ncustom_domain = true\n\n[vars]', '[[ routes ]]\npattern="x.example.org"\n\n[vars]']) assert.throws(() => read((t) => t.replace('[vars]', second)), /more than one route/);
  assert.throws(() => read((t) => t.replace('workers_dev = false', 'workers_dev = true')), /HOSTNAME/);
  assert.throws(() => read((t) => t.replace(route, 'workers_dev = false')), /HOSTNAME/);
  assert.throws(() => read((t) => t.replace(route, 'workers_dev = true')), /HOSTNAME/);
  // The wait of a Thing that moves is on in this one form, and a line that says something else must not count as none. A comment may name it.
  const withLine = (line) => read((t) => t.replace('[vars]\n', `[vars]\n${line}\n`)).MOVING_WAIT;
  assert.deepEqual(['MOVING_WAIT = "on"', '# MOVING_WAIT = "on"'].map(withLine), ['on', undefined]);
  for (const line of ['MOVING_WAIT = on', 'MOVING_WAIT = true', 'MOVING_WAIT = "off"', 'MOVING_WAIT="on"', ' MOVING_WAIT = "on"', '"MOVING_WAIT" = "on"']) assert.throws(() => withLine(line), /MOVING_WAIT/, line);
  // In another part of the file, or twice, it is not read as none.
  for (const wrong of [(t) => `${t}\nMOVING_WAIT = "on"\n`, (t) => `MOVING_WAIT = "on"\n${t}`, (t) => t.replace('[vars]\n', '[vars]\nMOVING_WAIT = "on"\nMOVING_WAIT = "on"\n')]) assert.throws(() => read(wrong), /MOVING_WAIT/);
  const dev = read((t) => t.replace(route, 'workers_dev = true').replace(`HOSTNAME = "${own}"`, 'HOSTNAME = "gateway.example.workers.dev"'));
  assert.equal(dev.HOSTNAME, 'gateway.example.workers.dev');
  // It is in one place, so that a network of its own has one file to change.
  for (const path of ['docs/hosting.md', 'README.md', 'AGENTS.md', '.github/ISSUE_TEMPLATE/hosting.yml', 'gateway/src/index.ts', 'scripts/host-thing.mjs']) {
    assert.ok(!readFileSync(join(ROOT, path), 'utf8').includes(HOSTNAME), path);
  }
});

test('the docs name the limits that the Worker has', () => {
  const [, limit, period] = /simple = \{ limit = (\d+), period = (\d+) \}/.exec(readFileSync(join(ROOT, 'gateway/wrangler.toml'), 'utf8'));
  assert.deepEqual([limit, period], ['20', '60']);
  assert.match(readFileSync(join(ROOT, 'docs/hosting.md'), 'utf8'), new RegExp(`${limit} files in ${period} seconds`));
  const docs = readFileSync(join(ROOT, 'docs/hosting.md'), 'utf8');
  const file = kindOf(A, `thing=${A}/year=2026/month=01/day=01/data_0000.parquet`).bytes;
  const day = Number(limit) * 24 * 60;
  assert.ok(docs.includes(`${day.toLocaleString('en')} files with ${file / 1024} KiB in a day, which is **about ${Math.round(day * file / 1024 ** 3)} GiB**`));
  assert.ok(docs.includes(`One Thing may have ${MAX_FILES.toLocaleString('en')} files and ${MAX_STORED / 1024 ** 3} GiB.`));
  // A key at full speed is above the limit within the day, so the next daily run names the Thing.
  assert.ok(day * file > MAX_STORED);
  for (const [name, size] of [['parquet`, also with `_NN`', '256 KiB'], ['The File Item beside it, `.json`', '40 KiB']]) assert.ok(docs.includes(`${name} | ${size} |`), name);
  assert.equal(kindOf(A, `thing=${A}/year=2026/month=01/day=01/data_0000.json`).bytes, 40 * 1024);
});
