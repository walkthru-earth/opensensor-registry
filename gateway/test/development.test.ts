// The gateway of development, docs/environments.md. It has the checks of production, so only what is its own is tested here.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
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
