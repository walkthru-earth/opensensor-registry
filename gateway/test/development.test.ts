// The gateway of development, docs/environments.md. It has the checks of production, so only what is its own is tested here.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import dev from '../src/dev.ts';
import { DEVELOPMENT, handleDevelopment } from '../src/development.ts';
import { encoded } from '../src/files.ts';
import { handle, type Env } from '../src/index.ts';
import { checkOf } from '../src/keys.ts';
import { OUTSIDE } from '../src/outside.ts';
import { devConfig, readDevSettings, readSettings } from '../../scripts/lib/hosting.mjs';
import { PLACES } from '../../scripts/lib/places.mjs';
import { CREATE, MASTER, OVERWRITE, SOURCE_KEY, boardPut, startSource } from './support.ts';

const { account, production, development, archive } = PLACES;
const source = await startSource();
after(() => source.close());
const { error } = console;
console.error = () => {};
after(() => { console.error = error; });

// The settings of a Worker that writes to this prefix, all of them right, so that only its folder can be what is wrong.
const envFor = async (prefix: string, bucket = account): Promise<Env> => {
  const env = { ...source.env, BUCKET: bucket, PREFIX: prefix };
  return { ...env, SETTINGS_CHECK: await checkOf(MASTER, env) };
};
const putTo = (prefix: string, bucket = account, name = OVERWRITE) => boardPut(name, { path: `/${bucket}/${prefix}/${encoded(name)}` });
const codeOf = async (answer: Response) => [answer.status, /<Code>([^<]*)<\/Code>/.exec(await answer.text())?.[1]];

test('it writes into each folder of development', async () => {
  for (const folder of development.folders) {
    const prefix = `${development.product}/${folder}`;
    const before = source.uploads().length;
    assert.equal((await handleDevelopment(await putTo(prefix), await envFor(prefix), source.outside)).status, 200, prefix);
    assert.equal(source.uploads().length, before + 1);
    assert.ok(source.uploads().at(-1)?.path.startsWith(`/${account}/${prefix}/`));
  }
});

test('it writes nothing into production, into the archive or next to its folders, whatever its settings say', async () => {
  const before = source.got.length;
  const wrong = [...production.folders.map((folder: string) => `${production.product}/${folder}`), production.product, development.product,
    ...archive.flatMap((name: string) => [`${development.product}/${name}`, `${development.product}/${name}/dev`, `${development.product}/dev/${name}`]), `${development.product}/dev/`, `${development.product}/other`];
  for (const prefix of wrong) {
    const answer = await handleDevelopment(await putTo(prefix), await envFor(prefix), source.outside);
    assert.equal(answer.status, 503, prefix);
  }
  const [folder] = development.folders;
  assert.equal((await handleDevelopment(await putTo(`${development.product}/${folder}`, 'other'), await envFor(`${development.product}/${folder}`, 'other'), source.outside)).status, 503);
  assert.equal(source.got.length, before, 'nothing is sent, not even a sign in');
});

test('a board cannot name the archive or production in its path', async () => {
  const env = await envFor(`${development.product}/${development.folders[0]}`);
  const before = source.got.length;
  for (const prefix of [...archive.map((name: string) => `${development.product}/${name}`), `${production.product}/${production.folders[0]}`]) {
    for (const name of [OVERWRITE, CREATE]) assert.deepEqual(await codeOf(await handleDevelopment(await putTo(prefix, account, name), env, source.outside)), [403, 'AccessDenied'], prefix);
  }
  assert.equal(source.got.length, before);
});

test('the key of one gateway does not open the other', async () => {
  const prefix = `${development.product}/${development.folders[0]}`;
  const other = `${MASTER}-of-the-other-gateway`;
  const env = { ...await envFor(prefix), MASTER_SECRET: other };
  env.SETTINGS_CHECK = await checkOf(other, env);
  // The Thing is even in the list, and only the master secret differs.
  assert.deepEqual(await codeOf(await handleDevelopment(await putTo(prefix), env, source.outside)), [403, 'SignatureDoesNotMatch']);
  const production = { ...source.env, MASTER_SECRET: other };
  production.SETTINGS_CHECK = await checkOf(other, production);
  assert.deepEqual(await codeOf(await handle(await boardPut(OVERWRITE), production, source.outside)), [403, 'SignatureDoesNotMatch']);
});

test('its settings share nothing with production but the service', () => {
  const [mine, theirs] = [readDevSettings(), readSettings()];
  for (const name of ['HOSTNAME', 'PREFIX', 'ROLE_ARN'] as const) assert.notEqual(mine[name], theirs[name], name);
  assert.deepEqual([mine.UPSTREAM, mine.REGION, mine.BUCKET], [theirs.UPSTREAM, theirs.REGION, theirs.BUCKET]);
  assert.ok(mine.PREFIX.startsWith(`${development.product}/`));
  assert.match(mine.SETTINGS_CHECK, /^([0-9a-f]{16})?$/);
  const toml = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
  const config = devConfig();
  assert.notEqual(config.name, /^name = "(.+)"$/m.exec(toml)?.[1]);
  assert.equal(config.compatibility_date, /^compatibility_date = "(.+)"$/m.exec(toml)?.[1]);
  const numbers = [toml, readFileSync(new URL('../../intake/wrangler.toml', import.meta.url), 'utf8')].map((text) => /^namespace_id = "(\d+)"$/m.exec(text)?.[1]);
  assert.ok(!numbers.includes(config.ratelimits[0].namespace_id), 'Workers with one number would count together');
  assert.ok(config.ratelimits[0].simple.limit < 20);
  assert.deepEqual([config.workers_dev, config.preview_urls, config.observability.enabled, config.routes], [false, false, false, [{ pattern: development.gateway.host, custom_domain: true }]]);
  assert.notEqual(DEVELOPMENT.hosted, OUTSIDE.hosted);
  assert.notEqual(DEVELOPMENT.moving, OUTSIDE.moving);
  const list = (name: string) => JSON.parse(readFileSync(new URL(`../${name}.json`, import.meta.url), 'utf8'));
  assert.deepEqual([DEVELOPMENT.hosted, DEVELOPMENT.moving], [list('hosted-dev'), list('moving-dev')]);
  assert.notEqual(DEVELOPMENT.memory, OUTSIDE.memory);
  assert.deepEqual(Object.keys(dev), ['fetch']);
  assert.ok(!JSON.stringify(config).includes(SOURCE_KEY));
});

test('each command of it names its own settings, and nothing else is run', () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
  const { scripts } = JSON.parse(read('../package.json'));
  assert.deepEqual([scripts['deploy:dev'], scripts['secret:dev']], ['node ready.mjs --dev && node dev.mjs deploy', 'node dev.mjs secret']);
  assert.equal(scripts['delete:dev'], 'node dev.mjs delete');
  assert.match(read('../dev.mjs'), /\[\.\.\.args, '--config', config\]/);
  const run = (...args: string[]) => spawnSync(process.execPath, [fileURLToPath(new URL('../dev.mjs', import.meta.url)), ...args], { encoding: 'utf8', input: '' });
  for (const args of [[], ['x'], ['deploy', 'x'], ['check', '--name'], ['secret'], ['secret', 'OTHER'], ['secret', 'SOURCE_KEY', '--name=opensensor-gateway'], ['delete', 'opensensor-gateway'], ['toString'], ['constructor']]) {
    const { status, stderr } = run(...args);
    assert.deepEqual([status, /usage/.test(stderr)], [2, true], args.join(' '));
  }
});

// A copy of what the commands need, with a stand in for wrangler that only writes down how it was started.
const root = fileURLToPath(new URL('../..', import.meta.url));
const copy = mkdtempSync(join(tmpdir(), 'gateway-development-'));
after(() => rmSync(copy, { recursive: true, force: true }));
for (const path of ['scripts', 'gateway/src', 'gateway/dev.mjs', 'gateway/ready.mjs', 'gateway/hosted.json', 'gateway/hosted-dev.json', 'gateway/moving.json', 'gateway/moving-dev.json', 'gateway/wrangler.toml', 'gateway/package.json', 'package.json', 'places.json', 'spec.json']) cpSync(join(root, path), join(copy, path), { recursive: true });
const started = join(copy, 'started.json');
const tool = join(copy, 'gateway/node_modules/.bin/wrangler');
mkdirSync(join(copy, 'gateway/node_modules/.bin'), { recursive: true });
writeFileSync(tool, `#!${process.execPath}
const { existsSync, readFileSync, writeFileSync } = require('node:fs');
const args = process.argv.slice(2);
// As wrangler does it, a file .env in the folder where it starts counts for what is not set or empty.
const file = existsSync('.env') ? readFileSync('.env', 'utf8').split('\\n').map((line) => line.split('=')) : [];
for (const [name, value] of file) if (name && !process.env[name]) process.env[name] = value;
writeFileSync(${JSON.stringify(started)}, JSON.stringify({ args, config: JSON.parse(readFileSync(args.at(-1), 'utf8')), override: process.env.WRANGLER_CI_OVERRIDE_NAME, env: process.env.CLOUDFLARE_ENV }));
`);
chmodSync(tool, 0o755);
const TASKS = [['check'], ['deploy'], ['delete'], ['secret', 'MASTER_SECRET'], ['secret', 'SOURCE_KEY']];
const startWith = (gateway: unknown, args: string[], script = 'dev.mjs', env: Record<string, string | undefined> = {}) => {
  rmSync(started, { force: true });
  writeFileSync(join(copy, 'places.json'), JSON.stringify({ ...PLACES, development: { ...development, gateway } }));
  const { status, stderr } = spawnSync(process.execPath, [join(copy, 'gateway', script), ...args], { encoding: 'utf8', input: '', cwd: join(copy, 'gateway'), env: { ...process.env, CLOUDFLARE_ENV: 'other', WRANGLER_CI_OVERRIDE_NAME: 'opensensor-gateway', ...env } });
  return { status, stderr, run: existsSync(started) ? JSON.parse(readFileSync(started, 'utf8')) : undefined };
};

test('each command names the Worker of development, whatever the environment says', () => {
  for (const args of TASKS) {
    const { status, stderr, run } = startWith(development.gateway, args);
    assert.equal(status, 0, stderr);
    assert.deepEqual([run.args.at(-2), run.args.at(-1)], ['--config', join(copy, 'gateway/.dev/wrangler.json')]);
    assert.deepEqual([run.config.name, run.config.routes[0].pattern, run.override, run.env], [development.gateway.worker, development.gateway.host, development.gateway.worker, '']);
  }
});

test('a file .env in gateway/ that names the Worker of production has no effect', () => {
  const file = join(copy, 'gateway/.env');
  writeFileSync(file, 'WRANGLER_CI_OVERRIDE_NAME=opensensor-gateway\n');
  try {
    for (const args of TASKS) for (const old of [undefined, '', 'opensensor-gateway']) {
      const { status, stderr, run } = startWith(development.gateway, args, 'dev.mjs', { WRANGLER_CI_OVERRIDE_NAME: old });
      assert.equal(status, 0, stderr);
      assert.equal(run.override, development.gateway.worker);
    }
  } finally {
    rmSync(file);
  }
});

test('no command starts wrangler when places.json does not name a Worker and a host of development', () => {
  const production = { worker: /^name = "(.+)"$/m.exec(readFileSync(join(root, 'gateway/wrangler.toml'), 'utf8'))?.[1], host: readSettings().HOSTNAME };
  const { worker, host, ...rest } = development.gateway;
  const wrong: [unknown, RegExp][] = [
    [{ ...rest, host }, /no worker with a plain name/], [{ ...rest, worker }, /no host/], [undefined, /no worker/],
    [{ ...rest, host, worker: production.worker }, /names the Worker of production/], [{ ...rest, worker, host: production.host }, /names the host of production/],
    [{ ...development.gateway, folder: 'archive' }, /no folder of development/], [{ ...rest, host, worker, folder: undefined }, /no folder of development/], [{ ...development.gateway, settings_check: 'x' }, /settings_check/],
    ...['', null, 7, 'opensensor-intake', 'Opensensor-gateway-dev', 'opensensor-gateway-dev ', '--name=x-dev', 'a/b-dev', '-dev'].map((name): [unknown, RegExp] => [{ ...development.gateway, worker: name }, /no worker with a plain name/]),
    ...['', null, 'registry.opensensor.space', 'https://upload-dev.opensensor.space', 'Upload-dev.opensensor.space', 'upload-dev', `${production.host}.`].map((name): [unknown, RegExp] => [{ ...development.gateway, host: name }, /no host/]),
  ];
  for (const [gateway, why] of wrong) {
    // One command for each fault, and every command for the three that would reach production.
    for (const args of wrong.findIndex(([g]) => g === gateway) < 5 ? TASKS : [['deploy']]) {
      const { status, stderr, run } = startWith(gateway, args);
      assert.deepEqual([status, run], [1, undefined], JSON.stringify(gateway));
      assert.match(stderr, why);
    }
  }
  assert.match(startWith({ ...rest, host }, ['--dev'], 'ready.mjs').stderr, /not ready, .*no worker/);
  assert.throws(() => devConfig({ ...PLACES, development: { ...development, gateway: { ...rest, host } } }), /no worker/);
});

test('the package has the name of no Worker, since wrangler takes that one for a Worker without a name', () => {
  const read = (path: string) => readFileSync(join(root, path), 'utf8');
  const { name } = JSON.parse(read('gateway/package.json'));
  assert.deepEqual([JSON.parse(read('gateway/package-lock.json')).name, JSON.parse(read('gateway/package-lock.json')).packages[''].name], [name, name]);
  const workers = ['gateway', 'intake'].map((folder) => /^name = "(.+)"$/m.exec(read(`${folder}/wrangler.toml`))?.[1]);
  assert.ok(workers.every(Boolean));
  assert.ok(![...workers, development.gateway.worker].includes(name));
});
