// The daily report, docs/hosting.md#the-daily-report. Nothing here reads the network outside of this computer.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { DEVELOPMENT, handleDevelopment } from '../src/development.ts';
import { TOKEN_AGE } from '../src/github.ts';
import { handle, type Env } from '../src/index.ts';
import { OUTSIDE } from '../src/outside.ts';
import { MAX_THINGS } from '../src/report.ts';
import { readDevSettings, readSettings } from '../../scripts/lib/hosting.mjs';
import { answering, startDatabase } from './database.ts';
import { HOST, MASTER, OTHER, PARQUET, THING, VERSION, boardPut, startSource } from './support.ts';
import { KEYS_URL, REPORTER, WORKFLOW, startGitHub } from './token.ts';

const all: { close: () => Promise<void> }[] = [];
after(() => Promise.all(all.map(({ close }) => close())));
const log: string[] = [];
const { error } = console;
console.error = (...parts) => { log.push(parts.join(' ')); };
after(() => { console.error = error; });
const DAY = 86_400;
const THIRD = '11111111-2222-4333-8444-555555555555';

const start = async (more: Partial<Env> = {}) => {
  const source = await startSource();
  all.push(source);
  const github = startGitHub();
  const { sqlite, database, asked } = startDatabase(HOST);
  sqlite.prepare('INSERT INTO things (id, version) VALUES (?, 5)').run(OTHER);
  const limited: string[] = [];
  const env: Env = { ...source.env, ...REPORTER, THINGS: database, REPORTS: { limit: async ({ key }) => { limited.push(key); return { success: key !== 'busy' }; } }, ...more };
  const outside = { ...source.outside, github: {}, fetcher: (async (url: string, init?: RequestInit) => (url === KEYS_URL ? github.fetcher(url, init) : source.outside.fetcher(url, init))) as typeof fetch };
  const now = () => Math.floor(source.clock.now / 1000);
  const send = async (things: unknown, { at = now() - 60, token = github.token(source.clock.now), body = JSON.stringify({ at, things }), headers = {} as Record<string, string> } = {}) => {
    const answer = await handle(new Request(`https://${HOST}/v1/report`, { method: 'POST', body, headers: { authorization: `Bearer ${token}`, ...headers } }), env, outside);
    assert.equal(answer.headers.get('cache-control'), 'no-store');
    return [answer.status, await answer.json()];
  };
  const line = (id = OTHER) => { const { valid, checked, faults, stopped, version } = { ...sqlite.prepare('SELECT * FROM things WHERE id = ?').get(id) }; return { valid, checked, faults, stopped, version }; };
  return { source, github, sqlite, asked, limited, env, outside, now, send, line, later: (seconds: number) => { source.clock.now += seconds * 1000; } };
};
const TAKEN = [200, {}];
const [NO_TOKEN, OLD, AGAIN, INPUT] = [[401, { error: 'token' }], [409, { error: 'old' }], [503, { error: 'again' }], [400, { error: 'input' }]];

test('a good day makes a new Thing full for good, and days with faults are only counted', async () => {
  const { send, line, now, later } = await start();
  const at = () => now() - 60;
  assert.deepEqual(line(), { valid: 0, checked: 0, faults: 0, stopped: null, version: 5 });
  assert.deepEqual(await send([[OTHER, 'faults']]), TAKEN);
  assert.deepEqual(line(), { valid: 0, checked: at(), faults: 1, stopped: null, version: 5 });
  // Two reports of one day are one day.
  later(600);
  assert.deepEqual(await send([[OTHER, 'faults']]), TAKEN);
  assert.equal(line().faults, 1);
  for (const faults of [2, 3, 4]) {
    later(DAY);
    assert.deepEqual(await send([[OTHER, 'faults']]), TAKEN);
    assert.deepEqual(line(), { valid: 0, checked: at(), faults, stopped: null, version: 5 }, 'nothing holds it');
  }
  later(DAY);
  assert.deepEqual(await send([[OTHER, 'good']]), TAKEN);
  assert.deepEqual(line(), { valid: 1, checked: at(), faults: 0, stopped: null, version: 5 });
  later(DAY);
  await send([[OTHER, 'faults']]);
  assert.deepEqual(line(), { valid: 1, checked: at(), faults: 1, stopped: null, version: 5 }, 'it is never new again');
});

test('a Thing with a state keeps its line as it is, and one with no line gets none', async () => {
  const { send, line, later, sqlite } = await start();
  for (const stopped of ['hold', 'ended']) {
    sqlite.prepare('UPDATE things SET stopped = ?').run(stopped);
    later(DAY);
    const before = line();
    for (const result of ['good', 'faults']) { later(60); assert.deepEqual(await send([[OTHER, result], [THIRD, result]]), TAKEN); }
    assert.deepEqual(line(), before);
  }
  assert.deepEqual(sqlite.prepare('SELECT id FROM things').all().map(({ id }) => id), [OTHER]);
});

test('the answer is the same for a Thing that is there and for one that is not', async () => {
  const { send, later, asked } = await start();
  const rounds = [];
  for (const id of [OTHER, THIRD, THING]) {
    later(60);
    asked.length = 0;
    rounds.push(JSON.stringify([await send([[id, 'good']]), asked]));
  }
  assert.equal(new Set(rounds).size, 1);
});

test('a token counts once, also for two requests at the same moment', async () => {
  const { send, github, source, line, later, now } = await start();
  const token = github.token(source.clock.now);
  const answers = await Promise.all([send([[OTHER, 'faults']], { token }), send([[OTHER, 'good']], { token })]);
  // Either one can come first, and only that one changes the line.
  const isFirst = answers[0][0] === 200;
  const valid = isFirst ? 0 : 1;
  assert.deepEqual(answers, isFirst ? [TAKEN, OLD] : [OLD, TAKEN]);
  assert.equal(line().valid, valid);
  later(30);
  assert.deepEqual(await send([[OTHER, 'good']], { token, at: now() - 31 }), OLD);
  // A token from before the last one is used up too.
  const [early, late] = [github.token(source.clock.now), github.token(source.clock.now + 10_000)];
  later(10);
  assert.deepEqual(await send([], { token: late }), TAKEN);
  assert.deepEqual(await send([[OTHER, 'good']], { token: early }), OLD);
  assert.equal(line().valid, valid);
});

test('the answer says that all Things of the database wait, the same for each UUID', async () => {
  const { send, sqlite, later } = await start();
  sqlite.exec('UPDATE gateway SET is_paused = 1');
  for (const things of [[], [[OTHER, 'good']], [[THING, 'good']]]) { later(5); assert.deepEqual(await send(things), [200, { paused: true }]); }
  sqlite.exec('UPDATE gateway SET is_paused = 0');
  later(5);
  assert.deepEqual(await send([]), TAKEN);
});

test('a report of an older check never comes after a newer one, and none is from after its token or from days ago', async () => {
  const { send, line, later, now } = await start();
  const first = now() - 60;
  later(3600);
  const second = now() - 60;
  assert.deepEqual(await send([[OTHER, 'good']], { at: second }), TAKEN);
  later(60);
  assert.deepEqual(await send([[OTHER, 'faults']], { at: first }), OLD);
  assert.deepEqual([line().faults, line().checked], [0, second]);
  // The same check again, as after an answer that got lost, changes nothing. What it did not say before still counts.
  later(60);
  assert.deepEqual(await send([[OTHER, 'faults']], { at: second }), TAKEN);
  assert.deepEqual([line().faults, line().checked], [0, second]);
  later(60);
  for (const at of [now() + 1, now() - DAY - 1]) assert.deepEqual(await send([[OTHER, 'good']], { at }), OLD);
});

test('only the daily workflow on main of this repository is taken, for some minutes', async () => {
  const { send, github, source, line, sqlite, asked } = await start();
  const now = source.clock.now;
  const wrong: [string, string][] = [
    ...[
      { aud: 'https://data.source.coop' }, { aud: [`https://${HOST}`] }, { aud: HOST }, { iss: 'https://token.actions.githubusercontent.com.example.org' },
      { repository_id: '1511599127' }, { repository_id: 1511599126 }, { repository_id: undefined }, { repository_owner_id: '1' },
      { workflow_ref: WORKFLOW.replace('main', 'other') }, { workflow_ref: WORKFLOW.replace('daily', 'dev') }, { workflow_ref: WORKFLOW.replace('refs/heads/main', 'refs/pull/7/merge') }, { workflow_ref: `x/${WORKFLOW}` }, { workflow_ref: undefined }, { workflow_ref: [WORKFLOW] },
      { workflow_ref: WORKFLOW.replace('daily.yml@', 'daily.yml@refs/heads/x@') }, { event_name: 'pull_request' }, { event_name: 'push' }, { event_name: undefined }, { runner_environment: 'self-hosted' },
      { iat: undefined }, { exp: undefined }, { nbf: 'x' }, { exp: now / 1000 - 1 }, { nbf: Math.floor(now / 1000) + 61 },
    ].map((claims): [string, string] => [JSON.stringify(claims), github.token(now, { claims })]),
    ['too old', github.token(now - (TOKEN_AGE + 1) * 1000, { claims: { exp: now } })], ['from later', github.token(now + 62_000)],
    ...[{ alg: 'none' }, { alg: 'HS256' }, { alg: 'RS512' }, { kid: 5 }].map((head): [string, string] => [JSON.stringify(head), github.token(now, { head })]),
    ['no token', ''], ['no parts', 'x.y'], ['no JSON', 'AAAA.AAAA.AAAA'], ['too long', `${github.token(now, { claims: { more: 'x'.repeat(8192) } })}`],
  ];
  for (const [what, token] of wrong) assert.deepEqual(await send([[OTHER, 'good']], { token }), NO_TOKEN, what);
  assert.deepEqual([github.asked, asked], [[], []], 'GitHub and the database are asked for none of them');
  // These say the right things, and the signature is none of GitHub.
  github.add('stranger');
  const right = github.token(now);
  for (const token of [github.token(now, { by: 'stranger' }), github.token(now, { kid: 'nobody', by: 'stranger' }), `${right.slice(0, -4)}AAAA`, `${right.split('.').slice(0, 2).join('.')}.AAAA`]) assert.deepEqual(await send([[OTHER, 'good']], { token }), NO_TOKEN);
  assert.deepEqual([asked, line().valid, sqlite.prepare('SELECT report_token FROM gateway').get()?.report_token], [[], 0, 0]);
  assert.deepEqual(await send([[OTHER, 'good']], { token: right }), TAKEN);
  assert.equal(line().valid, 1);
});

test('with no keys of GitHub the report is refused, and uploads go on', async () => {
  const { send, github, line, later, env, outside } = await start();
  const upload = async () => (await handle(await boardPut(PARQUET, { headers: { 'if-none-match': '*' } }), env, outside)).status;
  const broken = [async () => { throw new Error(`canary ${MASTER}`); }, async () => new Response('', { status: 500 }), async () => new Response('<html>'), async () => Response.json({}), async () => new Response(null, { status: 302, headers: { location: 'https://example.org' } }), async () => new Response('x'.repeat(70_000))];
  for (const answer of broken) {
    github.state.answer = answer;
    later(1);
    assert.deepEqual(await send([[OTHER, 'good']]), AGAIN);
    assert.ok([200, 412].includes(await upload()));
  }
  assert.equal(line().valid, 0);
  delete github.state.answer;
  github.asked.length = 0;
  assert.deepEqual(await send([[OTHER, 'good']]), TAKEN);
  // The keys are kept for an hour. A new one is looked for when it comes, and not more than once in a minute.
  later(30);
  await send([]);
  assert.equal(github.asked.length, 1);
  github.add('second');
  assert.deepEqual(await send([], { token: github.token(outside.clock() + 1000, { kid: 'second' }) }), NO_TOKEN);
  later(31);
  assert.deepEqual(await send([], { token: github.token(outside.clock(), { kid: 'second' }) }), TAKEN);
  assert.equal(github.asked.length, 2);
  later(3600);
  await send([]);
  assert.equal(github.asked.length, 3);
});

test('an upload never meets the report, its limit or its keys', async () => {
  const { env, outside, github, limited, asked } = await start();
  // A report that hangs holds up nothing.
  github.state.answer = () => new Promise(() => {});
  const hanging = handle(new Request(`https://${HOST}/v1/report`, { method: 'POST', body: '{}', headers: { authorization: `Bearer ${github.token(outside.clock())}` } }), env, outside);
  while (github.asked.length === 0) await new Promise((done) => { setTimeout(done, 1); });
  const before = [limited.length, github.asked.length];
  const limits: string[] = [];
  const own = { ...env, LIMITER: { limit: async ({ key }: { key: string }) => { limits.push(key); return { success: true }; } } };
  const began = performance.now();
  assert.equal((await handle(await boardPut(PARQUET), own, outside)).status, 200);
  assert.ok(performance.now() - began < 1000);
  assert.deepEqual([limits, [limited.length, github.asked.length], asked], [[THING], before, []]);
  // Without the settings of the report only the report fails.
  for (const name of ['REPORTS', 'REPORT_REPOSITORY', 'REPORT_OWNER', 'REPORT_FROM'] as const) {
    const less = { ...own, [name]: undefined };
    assert.ok([200, 412].includes((await handle(await boardPut(PARQUET), less, outside)).status));
    assert.equal((await handle(new Request(`https://${HOST}/v1/report`, { method: 'POST', body: '{}' }), less, outside)).status, 503);
  }
  // Each other way is the one of before.
  for (const [method, path] of [['GET', '/v1/report'], ['POST', '/v1/report?x'], ['POST', '/v1/reports'], ['POST', '/'], ['DELETE', '/v1/report']]) assert.equal((await handle(new Request(`https://${HOST}${path}`, { method }), own, outside)).status, 405, `${method} ${path}`);
  void hanging;
});

test('a wrong report, a busy address and a database that is away change nothing', async () => {
  const { send, now, line, later, env, outside, github, source } = await start();
  const at = now() - 60;
  const many = Array.from({ length: MAX_THINGS + 1 }, (_, i) => [`${String(i).padStart(8, '0')}-2222-4333-8444-555555555555`, 'good']);
  for (const body of ['', 'x', '[]', 'null', '{}', JSON.stringify({ at, things: {} }), JSON.stringify({ at: `${at}`, things: [] }), JSON.stringify({ at: 1.5, things: [] }), JSON.stringify({ at, things: [], more: 1 }), JSON.stringify({ at, things: many }),
    ...[[OTHER], [OTHER, 'full'], [OTHER, 'good', 1], [OTHER.toUpperCase(), 'good'], ["' OR 1=1 --", 'good'], OTHER].map((wrong) => JSON.stringify({ at, things: [wrong] })),
    JSON.stringify({ at, things: [[OTHER, 'good'], [OTHER, 'faults']] }), ' '.repeat(20_000)]) assert.deepEqual(await send(undefined, { body }), INPUT, body.slice(0, 60));
  assert.equal((await send(many.slice(0, MAX_THINGS)))[0], 200, 'the largest one fits');
  later(60);
  assert.deepEqual(await send([[OTHER, 'good']], { headers: { 'cf-connecting-ip': 'busy' } }), [429, { error: 'slow' }]);
  for (const database of [undefined, answering(async () => { throw new Error(`canary ${MASTER}`); }), startDatabase('upload-dev.example.org').database, startDatabase(undefined).database]) {
    const answer = await handle(new Request(`https://${HOST}/v1/report`, { method: 'POST', body: JSON.stringify({ at, things: [[OTHER, 'good']] }), headers: { authorization: `Bearer ${github.token(source.clock.now)}` } }), { ...env, THINGS: database }, outside);
    assert.deepEqual([answer.status, await answer.json()], AGAIN);
  }
  assert.equal(line().valid, 0);
  assert.deepEqual([...new Set(log)].sort(), ['the report got no answer']);
});

test('each side takes the report of its own workflow, and the numbers are those of this repository', async () => {
  const [mine, theirs] = [readDevSettings(), readSettings()];
  for (const settings of [mine, theirs]) assert.deepEqual([settings.REPORT_REPOSITORY, settings.REPORT_OWNER], ['1511599126', '230347109']);
  assert.deepEqual([theirs.REPORT_FROM, mine.REPORT_FROM], ['daily.yml@refs/heads/main', 'dev.yml']);
  assert.notEqual(DEVELOPMENT.github, OUTSIDE.github);
  const { github, sqlite, env, outside, source } = await start();
  const dev = { ...env, REPORT_FROM: mine.REPORT_FROM, PREFIX: mine.PREFIX };
  const send = async (claims: object) => (await handleDevelopment(new Request(`https://${HOST}/v1/report`, { method: 'POST', body: JSON.stringify({ at: 1 + Math.floor(source.clock.now / 1000) - 60, things: [] }), headers: { authorization: `Bearer ${github.token(source.clock.now, { claims })}` } }), dev, outside)).status;
  assert.equal(await send({}), 401, 'the one of production');
  assert.equal(await send({ workflow_ref: WORKFLOW.replace('daily', 'dev'), event_name: 'push' }), 401);
  assert.equal(await send({ workflow_ref: WORKFLOW.replace('daily', 'dev').replace('main', 'a/branch@x'), event_name: 'workflow_dispatch' }), 200);
  assert.ok(Number(sqlite.prepare('SELECT report_token FROM gateway').get()?.report_token) > 0);
  // No column and no text of the report can hold or end a Thing or change a key.
  const code = readFileSync(new URL('../src/report.ts', import.meta.url), 'utf8');
  assert.deepEqual([...code.matchAll(/UPDATE (\w+) SET ([^]*?)\n? *(?:FROM|WHERE)/g)].map(([, table, set]) => [table, [...set.matchAll(/(?:^|,)\s*(\w+) = /g)].map(([, field]) => field)]), [['gateway', ['report_token', 'report_at']], ['things', ['valid', 'faults', 'checked']]]);
  assert.doesNotMatch(code, /\.(?:prepare|batch|run)\(|\b(?:INSERT|DELETE|REPLACE|DROP|ALTER)\b|(?:SELECT|WHERE|JOIN)[^'`]*\$\{/);
  void VERSION;
});
