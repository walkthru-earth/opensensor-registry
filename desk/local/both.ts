// Both Workers in the local runtime of Cloudflare, with the real D1 and the real binding between them, for each side. npm run test:local starts it, after
// npm ci --ignore-scripts in desk/ and gateway/. Nothing here signs in or leaves this computer, all addresses outside are a stand in.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after } from 'node:test';
import { fileURLToPath } from 'node:url';
import { needsOf, prepareDatabase, setDesk, taskOf } from '../../gateway/database.mjs';
import { KEYS_URL, WORKFLOW, startGitHub } from '../../gateway/test/token.ts';
import { checkOf } from '../../gateway/src/keys.ts';
import { deskConfig } from '../../scripts/lib/desk.mjs';
import { devConfig, readDatabase, readSettings } from '../../scripts/lib/hosting.mjs';
import { usedThings } from '../../scripts/lib/used.mjs';
import { prepareDesk } from '../desk.mjs';
import { NOTICE, TRIPS_NOTICE } from '../src/notice.ts';
import { proofOf } from '../src/index.ts';
import { EMPTY, RECEIPT, THING } from '../test/support.ts';

// The one that wrangler brings.
const require = createRequire(createRequire(import.meta.url).resolve('wrangler/package.json'));
const { Miniflare, Response: Answer, convertV4MiniflareOptions } = require('miniflare');
const gateway = fileURLToPath(new URL('../../gateway/', import.meta.url));
const MASTER = 'canary-master-secret-of-the-tests-0123456789abc';
const env = { ...process.env, WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true' };

export const check = async (side: 'production' | 'development') => {
  const folder = mkdtempSync(join(tmpdir(), 'desk-local-'));
  after(() => rmSync(folder, { recursive: true, force: true }));
  const isDev = side === 'development';
  const dev = devConfig();
  const vars = isDev ? dev.vars : readSettings();
  const [name, host] = [isDev ? dev.name : readDatabase().database_name, vars.HOSTNAME];
  let config = join(gateway, 'wrangler.toml');
  if (isDev) {
    mkdirSync(join(folder, 'gateway'));
    config = join(folder, 'gateway/wrangler.json');
    writeFileSync(config, JSON.stringify({ ...dev, main: join(gateway, 'src/dev.ts'), d1_databases: [{ ...dev.d1_databases[0], migrations_dir: join(gateway, 'migrations') }] }));
  }
  const data = { name, host, config, kind: side, where: ['--local', '--persist-to', join(folder, 'data')], env };
  prepareDatabase({ ...data, used: usedThings(side) });

  const { config: deskFile, settings } = prepareDesk(side, join(folder, 'desk'), { ...deskConfig(side), main: fileURLToPath(new URL('../src/index.ts', import.meta.url)) });
  const bundle = (from: string, to: string) => {
    const { status, stderr } = spawnSync(join(gateway, 'node_modules/.bin/wrangler'), ['deploy', '--dry-run', '--outdir', join(folder, to), '--config', from], { encoding: 'utf8', env });
    assert.equal(status, 0, stderr);
    return readFileSync(join(folder, to, isDev && to === 'a' ? 'dev.js' : 'index.js'), 'utf8');
  };
  const asked: string[] = [];
  const github = startGitHub();
  const outboundService = async (request: Request) => {
    asked.push(request.url);
    if (request.url === KEYS_URL) return new Answer(await (await github.fetcher(request.url)).text());
    if (request.url.startsWith('https://challenges.cloudflare.com/')) return Answer.json({ success: true, hostname: settings.vars.HOSTNAME, action: (await request.json() as { response: string }).response });
    if (settings.vars.LISTS.includes(request.url)) return new Answer(request.url.endsWith('/index.json') ? '{"things":[]}' : '{}');
    if (request.url.startsWith(settings.vars.ENTRIES)) return new Answer('', { status: 404 });
    return new Answer(EMPTY);
  };
  const shared = { modules: true, compatibilityDate: settings.compatibility_date, outboundService };
  const both = new Miniflare(convertV4MiniflareOptions({
    resourcePersistencePath: join(folder, 'data/v3'),
    workers: [
      { ...shared, name: settings.name, script: bundle(deskFile, 'b'), bindings: { ...settings.vars, TURNSTILE_SECRET: 'canary-turnstile' }, serviceBindings: { DESK: { name: settings.services[0].service, entrypoint: 'Desk' } }, ratelimits: { LIMITER: { namespace_id: '1', simple: settings.ratelimits[0].simple } } },
      { ...shared, name, script: bundle(config, 'a'), bindings: { ...vars, MASTER_SECRET: MASTER, SOURCE_KEY: 'canary-source', SETTINGS_CHECK: await checkOf(MASTER, vars) }, d1Databases: { THINGS: 'THINGS' }, ratelimits: { LIMITER: { namespace_id: '2', simple: { limit: 20, period: 60 } }, REPORTS: { namespace_id: '3', simple: { limit: 5, period: 60 } } } },
    ],
  }));
  after(() => both.dispose());
  // The limit counts each address, so the part for trips comes from one of its own.
  let client = '192.0.2.7';
  const send = async (path: string, body?: object) => {
    const answer = await both.dispatchFetch(`https://${settings.vars.HOSTNAME}${path}`, body && { method: 'POST', headers: { origin: `https://${settings.vars.HOSTNAME}`, 'cf-connecting-ip': client }, body: JSON.stringify(body) });
    return [answer.status, await answer.json(), answer.headers.get('cache-control')];
  };
  const proof = await proofOf(THING, RECEIPT);
  const yes = () => send('/v1/pass', { proof, end: THING.slice(-4), notice: NOTICE, token: 'desk' });
  assert.deepEqual([await send('/v1/state'), await yes()], [[200, { state: 'closed', moving: 'closed' }, 'no-store'], [503, { error: 'closed' }, 'no-store']]);
  assert.throws(() => setDesk(taskOf('open')!, { ...data, host: 'upload.example.org' }), /belongs to .* Nothing was changed/);
  setDesk(taskOf('open')!, { ...data, ...await needsOf(taskOf('open')!, side) });
  assert.deepEqual([await send('/v1/state'), await yes()], [[200, { state: 'open', moving: 'closed' }, 'no-store'], [200, {}, 'no-store']]);
  const answers = await Promise.all(Array.from({ length: 6 }, () => send('/v1/key', { thing: THING, receipt: RECEIPT })));
  const good = answers.filter(([status]) => status === 200);
  assert.deepEqual([good.length, answers.filter(([status]) => status === 403).length], [1, 5]);
  assert.match((good[0][1] as { secret: string }).secret, /^[A-Za-z0-9_-]{43}$/);
  assert.equal((good[0][1] as { for: string }).for, 'fixed');
  assert.ok(!asked.join().includes((good[0][1] as { secret: string }).secret));
  // The page for trips has a switch of its own, which only development has until the owner says so.
  const TRIPS = '22222222-2222-4333-8444-555555555555';
  const tripsOf = async (thing: string) => send('/v1/moving-pass', { proof: await proofOf(thing, RECEIPT), end: thing.slice(-4), notice: TRIPS_NOTICE, token: 'desk-trips' });
  const moving = (thing: string) => send('/v1/moving', { thing, receipt: RECEIPT });
  const refused = [403, { error: 'refused' }, 'no-store'];
  client = '192.0.2.8';
  assert.deepEqual([await tripsOf(THING), await moving(THING)], [[503, { error: 'closed' }, 'no-store'], refused]);
  if (!isDev) assert.throws(() => setDesk(taskOf('trips-open')!, data), /for development only until the owner says so/);
  else {
    setDesk(taskOf('trips-open')!, data);
    assert.deepEqual(await send('/v1/state'), [200, { state: 'open', moving: 'open' }, 'no-store']);
    // One with a place, whose yes for a fixed sensor counts for no trip, and then a new one.
    await yes();
    assert.deepEqual(await moving(THING), refused);
    await tripsOf(THING);
    const times = await Promise.all(Array.from({ length: 4 }, () => moving(THING)));
    const { from } = times[0][1] as { from: string };
    assert.deepEqual(new Set(times.map((time) => JSON.stringify(time))), new Set([JSON.stringify([200, { from }, 'no-store'])]));
    const ahead = Date.parse(from) - Date.now();
    assert.ok(Date.parse(from) % 900_000 === 0 && ahead > -60_000 && ahead <= 900_000, from);
    await tripsOf(TRIPS);
    const key = await send('/v1/key', { thing: TRIPS, receipt: RECEIPT });
    assert.deepEqual([key[0], Object.keys(key[1] as object), (key[1] as { for: string }).for, (await moving(TRIPS))[0]], [200, ['secret', 'for'], 'trips', 200]);
    setDesk(taskOf('trips-close')!, data);
    assert.deepEqual([await send('/v1/state'), await moving(THING)], [[200, { state: 'open', moving: 'closed' }, 'no-store'], times[0]]);
  }
  // The host name of the gateway has no way to the inner side.
  const gate = await both.getWorker(name);
  for (const path of ['/state', '/key', '/moving', '/moving-pass']) assert.ok((await gate.fetch(`https://${host}${path}`, { method: 'POST', body: JSON.stringify({ gateway: host }) })).status >= 400);
  // The daily report in the real runtime, with its own check of a signature. It has a limit of its own.
  const claims = { aud: `https://${host}`, workflow_ref: isDev ? WORKFLOW.replace('daily.yml', 'dev.yml').replace('main', 'a-branch') : WORKFLOW };
  const report = async (token: string, things = [[THING, 'good']]) => (await gate.fetch(`https://${host}/v1/report`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify({ at: Math.floor(Date.now() / 1000) - 5, things }) })).status;
  const token = github.token(Date.now(), { claims });
  github.add('stranger');
  assert.deepEqual([await report(github.token(Date.now(), { claims, by: 'stranger' })), await report(token), await report(token), await report(github.token(Date.now(), { claims: { ...claims, aud: 'https://upload.example.org' } }))], [401, 200, 409, 401]);
  // The fifth one of a minute is the last that is heard. A minute can end in between, since the runtime counts by the clock, and then five more are.
  const more: number[] = [];
  while (more.at(-1) !== 429 && more.length < 10) more.push(await report('x'));
  assert.deepEqual([...new Set(more)], [401, 429], more.join());
  assert.equal(asked.filter((url) => url === KEYS_URL).length, 1);
  setDesk(taskOf('close')!, data);
  assert.deepEqual(await send('/v1/state'), [200, { state: 'closed', moving: 'closed' }, 'no-store']);
};
