// The gateway of development, docs/environments.md. It has the checks of production, so only what is its own is tested here.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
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
import { HOSTED_DEV_FILE, devConfig, readDatabase, readDevSettings, readHosted, readSettings } from '../../scripts/lib/hosting.mjs';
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
  // The files of a Thing that moves wait here, and in production only after the owner said so. Then this line changes together with wrangler.toml.
  assert.deepEqual([mine.MOVING_WAIT, devConfig().vars.MOVING_WAIT, theirs.MOVING_WAIT], ['on', 'on', undefined]);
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
  assert.match(read('../dev.mjs'), /\[\.\.\.args, '--config', side\.config\]/);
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
for (const path of ['scripts', 'gateway/src', 'gateway/dev.mjs', 'gateway/database.mjs', 'gateway/ready.mjs', 'gateway/hosted.json', 'gateway/hosted-dev.json', 'gateway/moving.json', 'gateway/moving-dev.json', 'gateway/wrangler.toml', 'gateway/package.json', 'package.json', 'places.json', 'spec.json', 'schema']) cpSync(join(root, path), join(copy, path), { recursive: true });
// A deploy reads the past of the lists and the entries.
mkdirSync(join(copy, 'things'));
const [ENTRY, GONE, AWAY] = ['11111111-2222-4333-8444-555555555555', '11111111-2222-4333-8444-666666666666', '11111111-2222-4333-8444-777777777777'];
const STORE = `https://data.source.coop/${PLACES.account}/${PLACES.production.product}/${PLACES.production.folders[0]}`;
for (const [id, store] of [[ENTRY, STORE], [GONE, STORE], [AWAY, 'https://example.org/data']]) writeFileSync(join(copy, `things/${id}.yaml`), `collection: ${store}/thing=${id}/collection.json\ncontact: x\n`);
const git = (...args: string[]) => assert.equal(spawnSync('git', ['-C', copy, '-c', 'user.name=x', '-c', 'user.email=x@example.org', '-c', 'commit.gpgsign=false', ...args]).status, 0, args.join(' '));
git('init', '-q');
git('add', '-A');
git('commit', '-qm', 'first');
git('rm', '-q', `things/${GONE}.yaml`);
git('commit', '-qm', 'second');
// The packages that read an entry.
symlinkSync(join(root, 'node_modules'), join(copy, 'node_modules'));
const started = join(copy, 'started.json');
const calls = join(copy, 'calls.txt');
// What is at Cloudflare in these tests, the names of the databases and the host in each one.
const cloud = join(copy, 'cloud.json');
const [THEIRS, MINE] = [readDatabase()?.database_name ?? '', devConfig().d1_databases[0].database_name];
const tool = join(copy, 'gateway/node_modules/.bin/wrangler');
mkdirSync(join(copy, 'gateway/node_modules/.bin'), { recursive: true });
writeFileSync(tool, `#!${process.execPath}
const { appendFileSync, existsSync, readFileSync, writeFileSync } = require('node:fs');
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(calls)}, args.slice(0, -2).join(' ').replace(/INSERT INTO things [^]*/, 'THE ENDED').replace(/SELECT things.id, [^]*/, 'THE DOUBTS').replace(/SELECT things.id FROM [^]*/, 'THE WAITS') + '\\n');
if (args[0] === 'd1') {
  const cloud = JSON.parse(readFileSync(${JSON.stringify(cloud)}, 'utf8'));
  const keep = () => writeFileSync(${JSON.stringify(cloud)}, JSON.stringify(cloud));
  if (cloud.fails === args[1]) process.exit(1);
  if (args[1] === 'list') console.log(JSON.stringify(Object.keys(cloud.databases).map((name) => ({ name }))));
  if (args[1] === 'create') { cloud.databases[args[2]] = null; keep(); }
  if (args[1] === 'execute') {
    const command = args[args.indexOf('--command') + 1];
    const [, thing] = /LEFT JOIN things ON things\\.id = '([^']+)'$/.exec(command) ?? [];
    if (thing) {
      const before = cloud.states?.[args[2]]?.[thing];
      const yes = () => (command.includes('things.moves') ? { moves: cloud.yes ?? null, waits: cloud.yes === undefined ? null : 1767225600 } : {});
      const look = (state) => ({ results: [{ host: cloud.databases[args[2]], id: state === undefined ? null : thing, stopped: state === 'full' ? null : state ?? null, valid: state === 'full' ? 1 : 0, ...yes() }] });
      if (command.includes('moves = ')) {
        const first = look(before);
        if (cloud.answer === 'old') process.exit(1);
        if (before !== undefined && command.includes('moves = NULL, moves_notice = NULL')) cloud.yes = null;
        else if (before !== undefined && before !== 'ended') cloud.yes ??= 1767225600;
        keep();
        console.log(JSON.stringify([first, { results: [] }, look(before)]));
        process.exit(0);
      }
      const state = command.includes('SET valid = 1') ? 'full' : /SET stopped = (?:'(\\w+)'|NULL)/.exec(command)[1] ?? null;
      const after = before === undefined || before === 'ended' ? before : state;
      if (before !== undefined) { cloud.states[args[2]][thing] = after; keep(); }
      if (cloud.answer === 'lost') process.exit(1);
      console.log(cloud.answer ?? JSON.stringify([look(before), { results: [] }, look(after)]));
      process.exit(0);
    }
    if (command.includes('SELECT things.id FROM json_each')) {
      const listed = JSON.parse(/json_each\\('([^']+)'\\)/.exec(command)[1]);
      console.log(JSON.stringify([{ results: (cloud.waits ?? []).filter((id) => listed.includes(id)).map((id) => ({ id })) }]));
      process.exit(0);
    }
    if (command.includes('SELECT things.id, things.stopped FROM json_each')) {
      console.log(JSON.stringify([{ results: cloud.doubts ?? [] }]));
      process.exit(0);
    }
    if (command.includes('json_each')) {
      cloud.used = { ...cloud.used, [args[2]]: JSON.parse(/json_each\\('([^']+)'\\)/.exec(command)[1]) };
      keep();
      console.log(JSON.stringify([{ results: [] }, { results: [] }, { results: [{ missing: cloud.fails === 'used' ? 1 : 0 }] }]));
      process.exit(0);
    }
    if (command.includes('SET is_trips_open')) {
      const trips = Number(/is_trips_open = (\\d)/.exec(command)[1]);
      cloud.trips = { ...cloud.trips, [args[2]]: trips };
      keep();
      console.log(JSON.stringify([{ results: [] }, { results: [{ host: cloud.databases[args[2]], is_open: 1, places: 25, is_trips_open: trips, is_paused: 0 }] }]));
      process.exit(0);
    }
    if (command.includes('SET is_paused')) {
      if (cloud.answer === 'old') process.exit(1);
      const paused = Number(/is_paused = (\\d)/.exec(command)[1]);
      cloud.paused = { ...cloud.paused, [args[2]]: paused };
      if (command.includes('is_open = 0')) cloud.open = { ...cloud.open, [args[2]]: 0 };
      keep();
      console.log(JSON.stringify([{ results: [] }, { results: [{ host: cloud.databases[args[2]], is_open: cloud.open?.[args[2]] ?? 0, places: 25, is_paused: paused }] }]));
      process.exit(0);
    }
    cloud.databases[args[2]] ??= /VALUES \\(1, '([^']+)'\\)/.exec(command)[1];
    const [, isOpen, host] = /SET (?:is_open|places) = (\\d+) WHERE host = '([^']+)'/.exec(command) ?? [];
    if (host && host === cloud.databases[args[2]]) cloud[command.includes('SET places') ? 'places' : 'open'] = { ...cloud[command.includes('SET places') ? 'places' : 'open'], [args[2]]: Number(isOpen) };
    keep();
    console.log(JSON.stringify([{ results: [] }, { results: [{ host: cloud.databases[args[2]], is_open: cloud.open?.[args[2]] ?? 0, places: cloud.places?.[args[2]] ?? 25, ...(command.includes('is_paused') ? { is_paused: cloud.paused?.[args[2]] ?? 0 } : {}) }] }]));
  }
  process.exit(0);
}
// As wrangler does it, a file .env in the folder where it starts counts for what is not set or empty.
const file = existsSync('.env') ? readFileSync('.env', 'utf8').split('\\n').map((line) => line.split('=')) : [];
for (const [name, value] of file) if (name && !process.env[name]) process.env[name] = value;
writeFileSync(${JSON.stringify(started)}, JSON.stringify({ args, config: JSON.parse(readFileSync(args.at(-1), 'utf8')), override: process.env.WRANGLER_CI_OVERRIDE_NAME, env: process.env.CLOUDFLARE_ENV }));
`);
chmodSync(tool, 0o755);
const HOSTED_HERE: Record<string, object> = { [MINE]: readHosted(HOSTED_DEV_FILE), [THEIRS]: readHosted() };
const TASKS = [['check'], ['deploy'], ['delete'], ['secret', 'MASTER_SECRET'], ['secret', 'SOURCE_KEY']];
const startWith = (gateway: unknown, args: string[], script = 'dev.mjs', env: Record<string, string | undefined> = {}) => {
  for (const file of [started, calls]) rmSync(file, { force: true });
  if (!existsSync(cloud)) writeFileSync(cloud, JSON.stringify({ databases: {} }));
  writeFileSync(join(copy, 'places.json'), JSON.stringify({ ...PLACES, development: { ...development, gateway } }));
  const { status, stdout, stderr } = spawnSync(process.execPath, [join(copy, 'gateway', script), ...args], { encoding: 'utf8', input: '', cwd: join(copy, 'gateway'), env: { ...process.env, CLOUDFLARE_ENV: 'other', WRANGLER_CI_OVERRIDE_NAME: 'opensensor-gateway', ...env } });
  return { status, stdout, stderr, run: existsSync(started) ? JSON.parse(readFileSync(started, 'utf8')) : undefined, calls: existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n') : [] };
};

test('the switch of the desk moves for its own side alone, with one question and no deploy', () => {
  const stateOf = () => JSON.parse(readFileSync(cloud, 'utf8')).open;
  // Production opens only from main as it is on GitHub.
  const origin = join(copy, 'github.git');
  const onGitHub = (commit = 'HEAD') => git('push', '-q', '-f', 'origin', `${commit}:refs/heads/main`);
  git('init', '-q', '--bare', origin);
  git('remote', 'add', 'origin', origin);
  onGitHub();
  writeFileSync(cloud, JSON.stringify({ databases: { [THEIRS]: readSettings().HOSTNAME, [MINE]: development.gateway.host } }));
  for (const [script, args, open] of [['dev.mjs', ['open'], { [MINE]: 1 }], ['database.mjs', ['open'], { [MINE]: 1, [THEIRS]: 1 }], ['dev.mjs', ['close'], { [MINE]: 0, [THEIRS]: 1 }], ['database.mjs', ['close'], { [MINE]: 0, [THEIRS]: 0 }]] as const) {
    const { status, run, calls: asked } = startWith(development.gateway, [...args], script);
    const name = script === 'dev.mjs' ? MINE : THEIRS;
    // Before it opens it asks if what stays ended is there, and writes nothing for that.
    assert.deepEqual([status, run, asked.length, asked.every((line) => line.startsWith(`d1 execute ${name} --remote`)), stateOf()], [0, undefined, args[0] === 'open' ? 3 : 1, true, open]);
    if (args[0] === 'open') assert.match(asked[1], /--command SELECT count\(\*\) AS missing FROM json_each/);
  }
  // The database does not have what stays ended, as before a deploy or after it went back in time.
  const now = readFileSync(cloud, 'utf8');
  for (const script of ['dev.mjs', 'database.mjs']) {
    writeFileSync(cloud, JSON.stringify({ ...JSON.parse(now), fails: 'used' }));
    const { status, stderr } = startWith(development.gateway, ['open'], script);
    assert.deepEqual([status, /stays as it is.* Deploy the gateway first/.test(stderr), stateOf()], [1, true, { [MINE]: 0, [THEIRS]: 0 }]);
  }
  // A place in use whose entry speaks against it, for each side with its own commands.
  for (const [script, end] of [['dev.mjs', 'desk:end:dev'], ['database.mjs', 'desk:end']]) {
    writeFileSync(cloud, JSON.stringify({ ...JSON.parse(now), doubts: [{ id: AWAY, stopped: null }] }));
    const { status, stderr } = startWith(development.gateway, ['open'], script);
    assert.deepEqual([status, stderr.startsWith('The desk stays as it is. No place was ended.'), stderr.includes(`\n  ${AWAY}, its entry names another store`), stderr.includes(`npm run ${end} -- `)], [1, true, true, true], stderr);
  }
  writeFileSync(cloud, now);
  // The number of a day, for each side alone.
  for (const [script, task] of [['dev.mjs', '40'], ['database.mjs', '0']]) assert.equal(startWith(development.gateway, ['places', task], script).status, 0);
  assert.deepEqual(JSON.parse(readFileSync(cloud, 'utf8')).places, { [MINE]: 40, [THEIRS]: 0 });
  for (const args of [['places'], ['places', '1001'], ['places', '-1'], ['places', '1; DROP'], ['places', '01'], ['open', '1'], ['close', 'x'], ['places', '1', '2'], ['hold'], ['free', 'x'], ['full'], ['full', `${ENTRY}'`], ['end', `${ENTRY}'`], ['end', 'C89980F8-6bf1-4f99-b7ac-3ba7d46b85b0'], ['end', ENTRY, 'x'], ['toString', ENTRY], ['moving'], ['moving', `${ENTRY}'`], ['moving', ENTRY, '2026-01-01T00:00:00Z'], ['moving-end', 'x'], ['pause', 'x'], ['trips-open', 'x'], ['trips-close', ENTRY], ['moving-back', ENTRY], ['moving-back', ENTRY, 'soon'], ['moving-back', ENTRY, '2026-01-01T00:01:00Z'], ['moving-back', ENTRY, '2026-02-31T00:00:00Z'], ['moving-back', ENTRY, '2026-01-02T00:00:00Z', '2026-01-01T00:00:00Z'], ['moving-back', ENTRY, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', 'x'], ['moving-back', `${ENTRY}'`, '2026-01-01T00:00:00Z']]) for (const script of ['dev.mjs', 'database.mjs']) {
    const { status, stderr, calls: asked } = startWith(development.gateway, args, script);
    assert.deepEqual([status === 0, /usage/.test(stderr), asked], [false, true, []], `${script} ${args.join(' ')}`);
  }
  // Production stays closed while a public form asks for a UUID. Development has no form.
  const forms = join(copy, '.github/ISSUE_TEMPLATE');
  mkdirSync(forms, { recursive: true });
  writeFileSync(join(forms, 'hosting.yml'), 'body:\n  - type: input\n    id: thing\n');
  for (const field of ['    id: thing', '  - id: thing', '    id: "thing"', "    id: 'thing'  # the sensor", '    id: uuid', '    id: sensor\n    attributes:\n      label: The UUID of your sensor',
    '  - {type: input, id: thing}', '  - {type: input, "id": "uuid", attributes: {label: x}}', '  - {attributes: {label: "UUID"}}', '  - id: &a thing', 'not: [a form']) {
    writeFileSync(join(forms, 'hosting.yml'), `body:\n  - type: input\n${field}\n`);
    const asks = startWith(development.gateway, ['open'], 'database.mjs');
    assert.deepEqual([asks.status, /hosting\.yml in .* ask for a UUID/.test(asks.stderr), asks.calls], [1, true, []], field);
  }
  for (const [script, task] of [['dev.mjs', 'open'], ['dev.mjs', 'close'], ['database.mjs', 'close']]) assert.equal(startWith(development.gateway, [task], script).status, 0);
  // A point to agree to names the UUID and asks for none. The checkout is not main, also with no npm in front, or GitHub does not say so.
  writeFileSync(join(forms, 'hosting.yml'), 'body:\n  - type: input\n    id: board\n  - type: checkboxes\n    attributes:\n      options:\n        - label: The UUID is public\n');
  const opened = () => { const { status, stderr, calls: asked } = startWith(development.gateway, ['open'], 'database.mjs'); return [status, /this checkout is not main as it is on GitHub, or GitHub did not say so/.test(stderr), asked.length > 0]; };
  onGitHub('HEAD~1');
  assert.deepEqual(opened(), [1, true, false]);
  onGitHub();
  assert.deepEqual(opened(), [0, false, true]);
  git('remote', 'remove', 'origin');
  assert.deepEqual(opened(), [1, true, false]);
  rmSync(join(copy, '.github'), { recursive: true });
  // The states of one Thing, for each side alone. Each answer names the host and the side.
  const [HOSTED] = Object.keys(OUTSIDE.hosted);
  const SIDES = [['dev.mjs', MINE, `${development.gateway.host}, which is development`], ['database.mjs', THEIRS, `${readSettings().HOSTNAME}, which is production`]];
  const at = (more: object) => writeFileSync(cloud, JSON.stringify({ ...JSON.parse(now), ...more }));
  const run = (script: string, ...args: string[]) => startWith(development.gateway, args, script);
  // The copy has no GitHub yet, which is a warning of its own below.
  const quiet = (stderr: string) => stderr.replace(/^warning, .*\n/, '');
  const states = () => JSON.parse(readFileSync(cloud, 'utf8')).states;
  for (const [script, name, side] of SIDES) {
    at({ states: { [name]: { [ENTRY]: null } } });
    for (const [task, state, said] of [['hold', 'hold', 'is on hold now and waits'], ['hold', 'hold', 'was on hold already'], ['free', null, 'may send files again'], ['free', null, 'was not on hold'], ['full', 'full', 'is full now'], ['full', 'full', 'was full already'], ['end', 'ended', 'has ended and stays so'], ['end', 'ended', 'had ended already']] as const) {
      const { status, stdout, calls: asked } = run(script, task, ENTRY);
      assert.deepEqual([status, asked.length, states()], [0, 1, { [name]: { [ENTRY]: state } }]);
      assert.ok(stdout.includes(`${ENTRY} ${said} at ${side}`), stdout);
      // Only production has a public list.
      assert.equal(/public list .* docs\/hosting\.md#the-public-list/.test(stdout), name === SIDES[1][1] && ['hold', 'end'].includes(task), `${name} ${task}`);
    }
    // The yes for moving, by the same way. The time is the one that the database says.
    at({ states: { [name]: { [ENTRY]: null } } });
    const TIME = 'for files from 2026-01-01T00:00:00Z on';
    for (const [task, said, more] of [['moving', 'has a yes for moving now', TIME], ['moving', 'had a yes for moving already', TIME], ['moving-end', 'has no yes for moving any more', 'from the next file on'], ['moving-end', 'had no yes for moving', '']] as const) {
      const { status, stdout, calls: asked } = run(script, task, ENTRY);
      assert.deepEqual([status, asked.length, states()], [0, 1, { [name]: { [ENTRY]: null } }]);
      assert.ok(stdout.includes(`${ENTRY} ${said} at ${side}${more && `, ${more}`}\n`), stdout);
    }
    // The time that the owner hears leaves room for a clock that is behind.
    at({ states: { [name]: { [ENTRY]: null } } });
    assert.match(run(script, 'moving', ENTRY).stdout, /to Moving at 2026-01-01T00:15:00Z or later, and not before/);
    // The pause of one side alone, which closes its desk too.
    at({ open: { [MINE]: 1, [THEIRS]: 1 } });
    const pauses = () => { const { paused, open } = JSON.parse(readFileSync(cloud, 'utf8')); return [paused, open]; };
    const other = name === MINE ? THEIRS : MINE;
    assert.deepEqual([run(script, 'pause').status, pauses()], [0, [{ [name]: 1 }, { [name]: 0, [other]: 1 }]]);
    assert.match(run(script, 'pause').stdout, /all wait now and lose nothing, until desk:resume\nThe desk of .* is closed/);
    assert.deepEqual([run(script, 'resume').status, pauses()], [0, [{ [name]: 0 }, { [name]: 0, [other]: 1 }]]);
    at({ answer: 'old' });
    assert.match(run(script, 'pause').stderr, /from before this command/);
    // Who opens the desk during a pause hears of it. To close it needs no such word.
    at({ paused: { [name]: 1 } });
    assert.doesNotMatch(run(script, 'close').stderr, /all wait/);
    if (script === 'dev.mjs') assert.match(run(script, 'open').stderr, /^warning, the Things in the database of .* all wait until desk:resume/m);
    at({ states: { [name]: { [ENTRY]: 'hold' } } });
    assert.match(run(script, 'moving', ENTRY).stderr, /is still on hold/);
    at({ states: { [name]: { [ENTRY]: null } }, answer: 'old' });
    assert.match(run(script, 'moving', ENTRY).stderr, /Run the same command again, that is safe\. .* the gateway on this side is from before this command\. Then deploy it first$/m);
    // The others ask for nothing that a database from before does not have.
    at({ states: { [name]: { [ENTRY]: null } } });
    for (const task of ['hold', 'free', 'full', 'end']) assert.doesNotMatch(run(script, task, ENTRY).calls.join(), /moves|waits|tried/);
    for (const task of ['hold', 'free', 'full', 'moving']) assert.match(quiet(run(script, task, ENTRY).stderr), /^nothing was changed, since .* has ended at /);
    // One with no place, as after a wrong digit, gets no line and no word that sounds like done.
    for (const task of ['hold', 'free', 'end', 'full', 'moving', 'moving-end']) {
      const { status, stdout, stderr } = run(script, task, AWAY);
      assert.deepEqual([status, stdout, states()], [1, '', { [name]: { [ENTRY]: 'ended' } }]);
      assert.ok(quiet(stderr).startsWith(`nothing was changed and no board was stopped. There is no such place on this side. The database of ${side}, does not have ${AWAY}.`), stderr);
      // One of hosted.json, by the command of its side and by the one of the other.
      const listed = run(script, task, HOSTED);
      assert.deepEqual([listed.status, listed.stdout, listed.calls.length], [1, '', script === 'dev.mjs' ? 1 : 0]);
      assert.match(listed.stderr, script === 'dev.mjs' ? /no board was stopped\. There is no such place on this side\. .* is in the list of production, and this command did nothing there/ : /no board was stopped, since .* a state does nothing for it/);
    }
    // The answer is lost or cut, after the change or before it. Nobody knows, and the same command says it.
    for (const answer of ['lost', 'no JSON', '{}', '[]', '[{}]', '[{"results":[]},{}]', '[{},{"results":[]}]']) {
      at({ states: { [name]: { [ENTRY]: null } }, answer });
      const broken = run(script, 'end', ENTRY);
      assert.deepEqual([broken.status, broken.stdout], [1, '']);
      assert.match(broken.stderr, /not known if the change was made\. Run the same command again, that is safe/, answer);
      assert.doesNotMatch(broken.stderr, /from before this command/);
      at({ states: states() });
      assert.match(run(script, 'end', ENTRY).stdout, /had ended already/);
    }
  }
  // A checkout that is not main on GitHub, and one that cannot tell. It is a warning, and the end works. Development may be any branch.
  const warningOf = (script = 'database.mjs') => { at({ states: { [THEIRS]: { [ENTRY]: null }, [MINE]: { [ENTRY]: null } } }); const { status, stderr } = run(script, 'end', ENTRY); assert.equal(status, 0); return stderr; };
  assert.match(warningOf(), /^warning, GitHub did not say/);
  git('remote', 'add', 'origin', origin);
  assert.equal(warningOf(), '');
  onGitHub('HEAD~1');
  assert.match(warningOf(), /^warning, this checkout is not main as it is on GitHub, so its gateway\/hosted\.json can be old/);
  assert.equal(warningOf('dev.mjs'), '');
  // The warning also stands beside a refusal.
  assert.match(run('database.mjs', 'end', HOSTED).stderr, /^warning, this checkout[^]*a state does nothing for it/);
  // A place that is there obeys, also when the list of the other side has the Thing. The words say that nothing was done over there.
  onGitHub();
  at({ states: { [MINE]: { [HOSTED]: null } } });
  for (const [task, state] of [['hold', 'hold'], ['free', null], ['end', 'ended'], ['end', 'ended']] as const) {
    const { status, stderr } = run('dev.mjs', task, HOSTED);
    assert.deepEqual([status, states()[MINE]], [0, { [HOSTED]: state }], task);
    assert.match(stderr, /^warning, .* is in the list of production, and this command did nothing there$/m);
  }
  assert.match(run('dev.mjs', 'hold', HOSTED).stderr, /has ended at .* is in the list of production, and this command did nothing there/);
  // The database of the other side, and a name that is no task.
  writeFileSync(cloud, JSON.stringify({ databases: { [THEIRS]: 'upload-dev.example.org' } }));
  const other = startWith(development.gateway, ['open'], 'database.mjs');
  assert.deepEqual([other.status, /belongs to .* Nothing was changed/.test(other.stderr), stateOf()], [1, true, undefined]);
  assert.match(startWith(development.gateway, ['opened'], 'database.mjs').stderr, /usage/);
  rmSync(cloud);
});

test('each side has a database of its own, with the name of its Worker', () => {
  const toml = readFileSync(join(root, 'gateway/wrangler.toml'), 'utf8');
  assert.deepEqual([THEIRS, MINE], [/^name = "(.+)"$/m.exec(toml)?.[1], development.gateway.worker]);
  assert.notEqual(THEIRS, MINE);
  // The other name, an id, a second block and a name in another form are all refused, in both directions.
  const file = join(copy, 'other.toml');
  const read = (text: string) => { writeFileSync(file, text); return readDatabase(file); };
  const line = `database_name = "${THEIRS}"`;
  assert.deepEqual(read(toml), readDatabase());
  for (const wrong of [toml.replace(line, `database_name = "${MINE}"`), toml.replace(line, `database_name = '${THEIRS}'`), toml.replace(line, `${line}\ndatabase_id = "00000000-0000-4000-8000-000000000000"`),
    toml.replace(line, 'database_id = "00000000-0000-4000-8000-000000000000"'), toml.replace('binding = "THINGS"', 'binding = "OTHER"'), `${toml}\n[[d1_databases]]\nbinding = "MORE"\n`, toml.replace(/^name = .*$/m, 'name = "other"')]) {
    assert.throws(() => read(wrong), /the database in wrangler.toml is not the one block/);
  }
  assert.equal(read(toml.replace(/\[\[d1_databases\]\]\n(?:\w.*\n)+/, '')), undefined);
  assert.throws(() => devConfig({ ...PLACES, development: { ...development, gateway: { ...development.gateway, worker: THEIRS } } }), /names the Worker of production/);
  writeFileSync(join(copy, 'gateway/wrangler.toml'), toml.replace(line, `database_name = "${MINE}"`));
  try {
    for (const script of ['ready.mjs', 'database.mjs']) {
      const { status, stderr, calls: made } = startWith(development.gateway, [], script);
      assert.deepEqual([status, made, /the database in wrangler.toml is not/.test(stderr)], [1, [], true], script);
    }
  } finally {
    writeFileSync(join(copy, 'gateway/wrangler.toml'), toml);
  }
});

test('a deploy makes its database once, and stops at one of the other side before anything is sent', () => {
  const at = (databases: Record<string, string | null>, more = {}) => writeFileSync(cloud, JSON.stringify({ databases, ...more }));
  const hosts = [readSettings().HOSTNAME, development.gateway.host];
  const SIDES: [string, string, string[], string, string][] = [[THEIRS, hosts[0], [], 'database.mjs', hosts[1]], [MINE, hosts[1], ['deploy'], 'dev.mjs', hosts[0]]];
  for (const [name, host, args, script, other] of SIDES) {
    at({});
    const first = startWith(development.gateway, args, script);
    assert.equal(first.status, 0, first.stderr);
    const steps = [`d1 migrations apply ${name} --remote`, `d1 execute ${name} --remote --json --command INSERT INTO gateway (one, host) VALUES (1, '${host}') ON CONFLICT DO NOTHING; SELECT host, is_paused FROM gateway`, ...(Object.keys(HOSTED_HERE[name]).length > 0 ? [`d1 execute ${name} --remote --json --command THE WAITS`] : []), `d1 execute ${name} --remote --json --command THE DOUBTS`, `d1 execute ${name} --remote --json --command THE ENDED`, ...args];
    assert.deepEqual(first.calls, ['d1 list --json', `d1 create ${name} --update-config=false`, ...steps]);
    assert.deepEqual(startWith(development.gateway, args, script).calls, ['d1 list --json', ...steps]);
    const { databases, used } = JSON.parse(readFileSync(cloud, 'utf8'));
    assert.deepEqual(databases, { [name]: host });
    // Each Thing of hosted.json ends. One with an entry only gets a line when it has none.
    const lines = Object.fromEntries(used[name].map(([id, , ended]: [string, number, number]) => [id, ended]));
    assert.deepEqual([lines[GONE], lines[AWAY], lines[ENTRY], ...Object.keys(OUTSIDE.hosted).map((id) => lines[id])], [0, 0, 0, ...Object.keys(OUTSIDE.hosted).map(() => 1)]);
    // A line in the file for a Thing whose files wait. The deploy stops before it writes anything.
    const [listed] = Object.keys(HOSTED_HERE[name]);
    if (listed) {
      at({}, { waits: [listed] });
      const waiting = startWith(development.gateway, args, script);
      assert.deepEqual([waiting.status, waiting.run, waiting.calls.at(-1)?.endsWith('THE WAITS')], [1, undefined, true]);
      assert.ok(waiting.stderr.startsWith(`Nothing is deployed. The list of the repository has ${listed}, whose files wait by the database.`), waiting.stderr);
    }
    // A place in use, with an entry that speaks against it. The deploy stops before it writes a line, and goes on when it is on hold.
    at({}, { doubts: [{ id: GONE, stopped: null }, { id: AWAY, stopped: 'hold' }] });
    const stopped = startWith(development.gateway, args, script);
    assert.deepEqual([stopped.status, stopped.run, stopped.calls.at(-1)?.endsWith('THE DOUBTS')], [1, undefined, true]);
    assert.ok(stopped.stderr.startsWith('Nothing is deployed. No place was ended.') && stopped.stderr.includes(`\n  ${GONE}, its entry was taken out\n`) && !stopped.stderr.includes(AWAY), stopped.stderr);
    at({}, { doubts: [{ id: AWAY, stopped: 'hold' }] });
    const held = startWith(development.gateway, args, script);
    assert.deepEqual([held.status, held.stdout.includes(`${AWAY} stays on hold at ${host}`)], [0, true]);
    // It runs in the last steps of a pause, and also when somebody forgot one.
    assert.doesNotMatch(held.stderr, /all wait/);
    at({}, { paused: { [name]: 1 } });
    const paused = startWith(development.gateway, args, script);
    assert.deepEqual([paused.status, paused.stderr.includes(`warning, the Things in the database of ${host} all wait until desk:resume`)], [0, true]);
    at({}, { fails: 'used' });
    const without = startWith(development.gateway, args, script);
    assert.deepEqual([without.status, without.run, /stay ended\. Nothing is deployed/.test(without.stderr)], [1, undefined, true]);
    at({ [name]: other });
    const swapped = startWith(development.gateway, args, script);
    assert.deepEqual([swapped.status, swapped.run, /belongs to .* Nothing is deployed/.test(swapped.stderr)], [1, undefined, true]);
    // Without the packages nothing is asked and nothing is sent.
    at({});
    rmSync(join(copy, 'node_modules'));
    const bare = startWith(development.gateway, args, script);
    symlinkSync(join(root, 'node_modules'), join(copy, 'node_modules'));
    assert.deepEqual([bare.status, bare.calls, /npm ci --ignore-scripts in the top folder/.test(bare.stderr)], [1, [], true], bare.stderr);
    for (const fails of ['list', 'create', 'migrations', 'execute']) {
      at({}, { fails });
      const broken = startWith(development.gateway, args, script);
      assert.deepEqual([broken.status, broken.run, /is not ready/.test(broken.stderr)], [1, undefined, true], fails);
    }
  }
  at({});
  const { scripts } = JSON.parse(readFileSync(join(root, 'gateway/package.json'), 'utf8'));
  assert.equal(scripts.deploy, 'node ready.mjs && node database.mjs && wrangler deploy');
  // Production opens only from main as it is on GitHub, since the public forms and the entries are the ones there.
  assert.equal(scripts['desk:open'], 'node ready.mjs && node database.mjs open');
  for (const task of ['close', 'places', 'hold', 'free', 'end', 'full', 'moving', 'moving-end', 'moving-back', 'pause', 'resume']) assert.deepEqual([scripts[`desk:${task}`], scripts[`desk:${task}:dev`]], [`node database.mjs ${task}`, `node dev.mjs ${task}`]);
  // The page for trips is for development only, and no command of production opens it.
  for (const task of ['trips-open', 'trips-close']) {
    assert.deepEqual([scripts[`desk:${task}`], scripts[`desk:${task}:dev`]], [undefined, `node dev.mjs ${task}`]);
    at({ [MINE]: development.gateway.host });
    const refused = startWith(development.gateway, [task], 'database.mjs');
    assert.deepEqual([refused.status, refused.calls, JSON.parse(readFileSync(cloud, 'utf8')).trips], [1, [], undefined]);
    assert.match(refused.stderr, /development only until the owner says so/);
    const { status, stdout } = startWith(development.gateway, [task]);
    assert.deepEqual([status, JSON.parse(readFileSync(cloud, 'utf8')).trips], [0, { [MINE]: task === 'trips-open' ? 1 : 0 }]);
    assert.match(stdout, task === 'trips-open' ? /^The page for trips of .* is open, as long as the desk is\nThe desk of .* is open/ : /^The page for trips of .* is closed\n/);
  }
});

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
