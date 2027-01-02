import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { handle as upload } from '../../gateway/src/index.ts';
import { OVERWRITE, THING as HOSTED, boardPut } from '../../gateway/test/support.ts';
import { SIDES, deskConfig } from '../../scripts/lib/desk.mjs';
import { NOTICE, TRIPS_NOTICE } from '../src/notice.ts';
import { EMPTY, HOST, KEY, RECEIPT, THING, TURNSTILE, hashOf, start } from './support.ts';

const log: string[] = [];
for (const name of ['error', 'log', 'warn', 'info', 'debug'] as const) console[name] = (...parts) => { log.push(parts.join(' ')); };
const REFUSED = { status: 403, body: { error: 'refused' } };
const short = ({ status, body }: { status: number; body: object }) => ({ status, body });

test('a person says yes on the page, the app gets the key once, and the board can use it', async () => {
  const desk = await start();
  assert.deepEqual(short(await desk.send('/v1/state')), { status: 200, body: { state: 'open', moving: 'closed' } });
  assert.deepEqual(short(await desk.pass()), { status: 200, body: {} });
  const answer = await desk.key();
  assert.deepEqual([answer.status, Object.keys(answer.body), answer.body.for, answer.headers['cache-control']], [200, ['secret', 'for'], 'fixed', 'no-store']);
  assert.match(answer.body.secret, KEY);
  assert.deepEqual(short(await desk.key()), REFUSED);
  const sent = await upload(await boardPut(OVERWRITE.replace(HOSTED, THING), { key: THING, secret: answer.body.secret }), desk.gatewayEnv, desk.source.outside);
  assert.equal(sent.status, 200);
});

test('many requests of the app at once get one key', async () => {
  const desk = await start();
  await desk.pass();
  const answers = await Promise.all(Array.from({ length: 10 }, () => desk.key()));
  assert.deepEqual([answers.filter(({ status }) => status === 200).length, answers.filter(({ status }) => status === 403).length], [1, 9]);
});

test('the desk is closed by its switch, and the page and the app hear it', async () => {
  const desk = await start({}, 0);
  assert.deepEqual(short(await desk.send('/v1/state')), { status: 200, body: { state: 'closed', moving: 'closed' } });
  assert.deepEqual(short(await desk.pass()), { status: 503, body: { error: 'closed' } });
  assert.deepEqual(short(await desk.key()), REFUSED);
});

test('nobody hears from the page or the app if a UUID is known', async () => {
  const world = {
    'not known': {}, 'in hosted.json': { thing: HOSTED }, 'an entry on main': { entry: () => new Response('collection: x') }, 'in the list on main': { hosted: () => new Response(`{"${THING}":1}`) }, 'in the registry': { index: () => new Response(`{"things":[{"id":"${THING}"}]}`) },
    'in the store': { store: (url: URL) => new Response(url.searchParams.get('prefix')?.startsWith('product/things/') ? '<ListBucketResult><Key>x</Key></ListBucketResult>' : EMPTY) },
    'in the database': { line: true },
  } as Record<string, { thing?: string; index?: () => Response; entry?: () => Response; hosted?: () => Response; store?: (url: URL) => Response; line?: boolean }>;
  const answers: Record<string, string> = {};
  for (const [what, { thing = THING, line, ...state }] of Object.entries(world)) {
    const desk = await start();
    Object.assign(desk.state, state);
    if (line) desk.sqlite.prepare('INSERT INTO things (id, version) VALUES (?, 1)').run(thing);
    // A stranger has the UUID and no pass.
    const stranger = await desk.key({ thing });
    const page = await desk.pass(await desk.linkOf(thing));
    // And one with another receipt than that of the page.
    const other = await desk.key({ thing, receipt: RECEIPT.replace('0', '1') });
    answers[what] = JSON.stringify([stranger, page, other]);
    const own = await desk.key({ thing });
    assert.deepEqual(short({ ...own, body: what === 'not known' ? {} : own.body }), what === 'not known' ? { status: 200, body: {} } : REFUSED, what);
    // The same questions in the same order, whatever the answer is.
    answers[`${what} questions`] = JSON.stringify([desk.asked.map(({ url }) => url.replaceAll(thing, 'id')), desk.inner.map((text) => text.split(' ')[0])]);
  }
  assert.equal(new Set(Object.entries(answers).filter(([what]) => !what.endsWith('questions')).map(([, text]) => text)).size, 1);
  assert.equal(new Set(Object.entries(answers).filter(([what]) => what.endsWith('questions')).map(([, text]) => text)).size, 1);
});

test('when a list does not say, nobody gets a key and the pass stays', async () => {
  const desk = await start();
  await desk.pass();
  const good = { ...desk.state };
  const faults: Partial<typeof desk.state>[] = [
    { index: () => new Response('', { status: 404 }) }, { index: () => new Response('<html>') }, { index: () => new Response('{"things":[') }, { index: () => new Response('', { status: 302, headers: { location: 'https://x.example' } }) },
    { index: () => { throw new Error('canary-fault'); } }, { hosted: () => new Response('', { status: 429 }) }, { hosted: () => new Response('404: Not Found') }, { entry: () => new Response('', { status: 429 }) }, { entry: () => new Response('', { status: 302 }) }, { store: () => new Response('', { status: 503 }) }, { store: () => new Response('<Error/>') }, { store: () => new Response('<ListBucketResult>') }, { store: () => new Response('x'.repeat(70_000)) },
    // Whole to the eye and still no answer. A list that is cut after a bracket, another text with the status 200, and a listing that says there is more.
    { index: () => new Response('{"things":[{"id":"8d5b4f8e-0f6b-4b3e-9c55-2b8d0e7c1a10"}') }, { index: () => new Response('{"message":"busy"}') }, { index: () => new Response('{}') }, { index: () => new Response('[]') }, { index: () => new Response('null') },
    { hosted: () => new Response('{"message":"busy"}') }, { hosted: () => new Response('{"things":[]}') }, { hosted: () => new Response('{"8d5b4f8e-0f6b-4b3e-9c55-2b8d0e7c1a10":"1"}') },
    { store: () => new Response(EMPTY.replace('>0<', '>1<')) }, { store: () => new Response(EMPTY.replace('false', 'true')) }, { store: () => new Response('<ListBucketResult></ListBucketResult>') },
  ];
  for (const fault of faults) {
    Object.assign(desk.state, good, fault);
    assert.deepEqual(short(await desk.key()), { status: 503, body: { error: 'again' } });
  }
  Object.assign(desk.state, good);
  assert.equal((await desk.key()).status, 200);
});

test('no Thing gets a place on both sides, and one address of either side that does not say is enough for no key', async () => {
  for (const side of SIDES) {
    const { LISTS, ENTRIES, STORES } = deskConfig(side).vars;
    const places = [...LISTS, `${ENTRIES}${THING}.yaml`, ...STORES] as string[];
    // Where a request goes, as one of these places.
    const placeOf = (url: string) => places.find((place) => {
      if (!STORES.includes(place)) return url === place;
      const [, account, ...folder] = new URL(place).pathname.split('/');
      return url.startsWith(`https://data.source.coop/${account}?`) && new URL(url).searchParams.get('prefix') === `${folder.join('/')}/thing=${THING}/`;
    });
    const nothing = (place: string) => (STORES.includes(place) ? new Response(EMPTY) : LISTS.includes(place) ? new Response(place.endsWith('/index.json') ? '{"things":[]}' : '{}') : new Response('', { status: 404 }));
    const found = (place: string) => new Response(STORES.includes(place) ? '<ListBucketResult><Key>x</Key></ListBucketResult>' : place.endsWith('/index.json') ? `{"things":[{"id":"${THING}"}]}` : `{"${THING}":1}`);
    const faults = [() => new Response('', { status: 500 }), () => new Response('', { status: 403 }), () => new Response(''), () => new Response('', { status: 302, headers: { location: 'https://x.example' } }), () => { throw new Error('no answer'); }];
    const desk = await start({ LISTS, ENTRIES, STORES });
    const seen = new Set<string>();
    const answer = (at?: string, other?: (place: string) => Response) => {
      desk.state.world = (url) => {
        const place = placeOf(url);
        if (place === undefined) return undefined;
        seen.add(place);
        return place === at ? other!(place) : nothing(place);
      };
    };
    await desk.pass();
    for (const place of places) {
      answer(place, found);
      assert.deepEqual(short(await desk.key()), REFUSED, `${side} ${place}`);
      for (const [n, fault] of faults.entries()) {
        // An empty answer for an entry has the status of one that is there.
        if (n === 2 && place.startsWith(ENTRIES)) continue;
        answer(place, fault);
        assert.deepEqual(short(await desk.key()), { status: 503, body: { error: 'again' } }, `${side} ${place} ${n}`);
      }
    }
    assert.equal(desk.sqlite.prepare('SELECT count(*) AS n FROM things').get()!.n, 0);
    assert.deepEqual([...seen].sort(), [...places].sort());
    // The yes is still there, and with an answer of all of them the key comes.
    answer();
    assert.equal((await desk.key()).status, 200, side);
  }
});

test('a yes fits one Thing, one receipt and what was on the screen', async () => {
  const other = '11111111-2222-4333-8444-5555555566ab';
  const desk = await start();
  await desk.pass();
  // The link alone, with what stands in it, gives no key.
  const { proof, end } = await desk.linkOf();
  for (const change of [{ thing: other }, { receipt: RECEIPT.replace('c', 'd') }]) assert.deepEqual(short(await desk.key(change)), REFUSED);
  for (const receipt of [proof, hashOf(`${proof}.${end}`), proof.slice(0, 43)]) assert.equal((await desk.key({ receipt })).body.secret, undefined);
  // The page showed the end of another Thing than the one in the link.
  const wrong = await start();
  await wrong.pass({ end: other.slice(-4) });
  assert.deepEqual(short(await wrong.key()), REFUSED);
  assert.equal((await desk.key()).status, 200);
});

test('without a pass the desk reads no list and no store', async () => {
  const desk = await start();
  await desk.key();
  await desk.key({ thing: HOSTED });
  assert.deepEqual([desk.asked, desk.inner.map((text) => text.split(' ')[0])], [[], ['/look', '/look']]);
});

test('only a person on the page of this desk gives a yes', async () => {
  const desk = await start();
  for (const headers of [{}, { origin: 'https://evil.example' }, { origin: 'null' }, { origin: `http://${HOST}` }] as Record<string, string>[]) assert.deepEqual(short(await desk.pass({}, headers)), { status: 403, body: { error: 'origin' } });
  for (const change of [{ proof: RECEIPT }, { proof: 'A'.repeat(64) }, { proof: undefined }, { end: 'x' }, { end: 'ABCD' }, { end: THING }, { end: 5555 }, { thing: THING }, { notice: NOTICE - 1 }, { notice: String(NOTICE) }, { more: 1 }]) assert.deepEqual(short(await desk.pass(change)), { status: 400, body: { error: 'input' } }, JSON.stringify(change));
  assert.equal(desk.asked.length, 0);
  for (const change of [{ token: '' }, { token: 'x'.repeat(2049) }, { token: 1 }]) assert.deepEqual(short(await desk.pass(change)), { status: 403, body: { error: 'challenge' } });
  assert.equal(desk.asked.length, 0);
  for (const person of [{ success: false }, { hostname: 'opensensor-intake.example' }, { action: 'guest' }, { action: undefined }]) {
    const before = { ...desk.state.person };
    Object.assign(desk.state.person, person);
    assert.deepEqual(short(await desk.pass()), { status: 403, body: { error: 'challenge' } }, JSON.stringify(person));
    desk.state.person = before;
  }
  assert.deepEqual(desk.inner, []);
  assert.deepEqual(JSON.parse(desk.asked[0].body), { secret: TURNSTILE, response: 'desk' });
});

test('a wrong request, a wrong way and too many requests end before anything is asked', async () => {
  const desk = await start();
  for (const [path, method] of [['/v1/moving', 'GET'], ['/v1/moving-pass', 'GET'], ['/v1/moving?thing=x', 'POST'], ['/moving', 'POST'], ['toString', 'GET'], ['/', 'GET'], ['/v1/key', 'GET'], ['/v1/state', 'POST'], ['/v1/pass', 'PUT'], ['/v1/key?thing=x', 'POST'], ['/key', 'POST'], ['/v1/look', 'POST'], ['/v1/key/', 'POST']]) assert.equal((await desk.send(path, method === 'GET' ? undefined : '{}', { method })).status, 404, `${method} ${path}`);
  assert.equal(desk.limit.keys.length, 0);
  for (const body of ['', 'x', '[]', 'null', '{}', { thing: THING }, { thing: THING, receipt: hashOf(RECEIPT) }, { thing: THING, receipt: RECEIPT, known: false }, { thing: 'x', receipt: RECEIPT }, 'x'.repeat(9000)]) for (const path of ['/v1/key', '/v1/moving']) assert.deepEqual(short(await desk.send(path, body, { method: 'POST' })), { status: 400, body: { error: 'input' } });
  desk.limit.success = false;
  for (const answer of [await desk.pass(), await desk.key(), await desk.send('/v1/state'), await desk.trips(), await desk.moving()]) assert.deepEqual(short(answer), { status: 429, body: { error: 'slow' } });
  assert.deepEqual([desk.asked, desk.inner, new Set(desk.limit.keys)], [[], [], new Set(['192.0.2.7'])]);
  desk.env.LIMITER = undefined as never;
  assert.equal((await desk.key()).status, 503);
});

test('the key, the receipt and the secret of Turnstile are in no log, no address and no other answer', async () => {
  log.length = 0;
  const desk = await start();
  const answers = [await desk.pass()];
  const { body: { secret } } = await desk.key();
  answers.push(await desk.key(), await desk.send('/v1/state'), await desk.pass({ token: '' }), await desk.key({ receipt: secret }));
  desk.env.DESK = { fetch: async () => { throw new Error(`canary ${secret} ${RECEIPT}`); } };
  answers.push(await desk.key(), await desk.send('/v1/state'));
  desk.env.DESK = { fetch: async () => new Response(`{"secret":"${secret}"`) };
  answers.push(await desk.key());
  for (const hidden of [secret, RECEIPT, TURNSTILE]) {
    for (const text of [log.join(), desk.asked.map(({ url }) => url).join(), JSON.stringify(answers)]) assert.ok(!text.includes(hidden));
  }
  // The gateway never sees the receipt. The yes that it keeps is neither the one of the link, nor does it say for which Thing it is.
  const { proof } = await desk.linkOf();
  const kept = hashOf(`${proof}.${THING.slice(-4)}`);
  assert.ok(!desk.inner.join().includes(RECEIPT) && !desk.inner.join().includes(proof) && desk.inner.join().includes(kept));
  for (const text of desk.inner.filter((line) => line.startsWith('/pass'))) assert.ok(text.includes(kept) && !text.includes(THING), text);
  assert.deepEqual([...new Set(log)], ['the desk failed']);
  for (const { headers } of answers) assert.equal(headers['cache-control'], 'no-store');
  // And no code writes them anywhere.
  const folder = new URL('../src/', import.meta.url);
  const code = readdirSync(folder).map((name) => readFileSync(new URL(name, folder), 'utf8')).join('\n');
  assert.doesNotMatch(code, /console\.(?!error\('the desk failed'\))|writeDataPoint|waitUntil|caches\b|access-control|MASTER_SECRET|SOURCE_KEY|THINGS\b/);
});

test('a desk never gets a key from the gateway of the other side', async () => {
  const desk = await start({ GATEWAY: 'upload-dev.example.org' });
  for (const answer of [await desk.send('/v1/state'), await desk.pass(), await desk.key(), await desk.trips(), await desk.moving()]) assert.deepEqual(short(answer), { status: 503, body: { error: 'again' } });
});

// The desk with its page for trips open, after a look at the time of the next quarter of an hour.
const startTrips = async () => {
  const desk = await start();
  desk.sqlite.exec('UPDATE gateway SET is_trips_open = 1');
  const text = (ms: number) => new Date(ms).toISOString().replace('.000Z', 'Z');
  return { ...desk, next: () => text((Math.floor(desk.source.clock.now / 900_000) + 1) * 900_000) };
};

test('a person says yes to trips, and the app of the phone that got the place hears from when on, with no key', async () => {
  const desk = await startTrips();
  assert.deepEqual(short(await desk.send('/v1/state')), { status: 200, body: { state: 'open', moving: 'open' } });
  await desk.pass();
  await desk.key();
  // The yes for a fixed sensor is none for trips.
  await desk.pass();
  assert.deepEqual(short(await desk.moving()), REFUSED);
  assert.deepEqual(short(await desk.trips()), { status: 200, body: {} });
  desk.asked.length = 0;
  const given = await desk.moving();
  assert.deepEqual([short(given), given.headers['cache-control']], [{ status: 200, body: { from: desk.next() } }, 'no-store']);
  assert.match(given.body.from, /^\d{4}-\d\d-\d\dT\d\d:(?:00|15|30|45):00Z$/);
  desk.source.clock.now += 3_600_000;
  assert.deepEqual((await desk.moving()).body, given.body);
  // With another receipt or for another Thing nobody hears more than the one refusal, and no list is asked.
  for (const change of [{ receipt: RECEIPT.replace('0', '1') }, { thing: HOSTED }, { thing: `${THING.slice(0, -1)}6` }]) assert.deepEqual(short(await desk.moving(change)), REFUSED);
  assert.deepEqual(desk.asked, []);
  assert.ok(!desk.inner.join().includes(RECEIPT));
});

test('a new sensor that moves gets its key by the page for trips, and hears the time after it', async () => {
  const desk = await startTrips();
  await desk.trips();
  assert.deepEqual(short(await desk.moving()), REFUSED);
  const answer = await desk.key();
  assert.deepEqual([answer.status, Object.keys(answer.body), answer.body.for, (await desk.moving()).body], [200, ['secret', 'for'], 'trips', { from: desk.next() }]);
  // One that is public already gets neither.
  const other = await startTrips();
  other.state.entry = () => new Response('collection: x');
  await other.trips();
  assert.deepEqual([short(await other.key()), short(await other.moving())], [REFUSED, REFUSED]);
});

test('the app hears for which place its key is, by the page that had the last yes', async () => {
  for (const isHeld of [false, true]) for (const [pages, place] of [[['pass'], 'fixed'], [['trips'], 'trips'], [['trips', 'pass'], 'fixed'], [['pass', 'trips'], 'trips']] as const) {
    const desk = await startTrips();
    // A first key, and then a later one.
    for (let n = 0; n < 2; n += 1) {
      for (const page of pages) await desk[page]();
      const { status, body } = await desk.key();
      assert.deepEqual([status, Object.keys(body), body.for], [200, ['secret', 'for'], place]);
      desk.source.clock.now += 60_000;
    }
    // A hold after the key changes nothing of what the app heard with it.
    if (isHeld) desk.sqlite.exec("UPDATE things SET stopped = 'hold'");
    assert.equal((await desk.moving()).status, place === 'trips' && !isHeld ? 200 : 403);
  }
  // A desk that is full or closed after the yes says the one refusal and no place.
  for (const text of ['places = 0', 'is_open = 0']) {
    const desk = await startTrips();
    await desk.trips();
    desk.sqlite.exec(`UPDATE gateway SET ${text}`);
    assert.deepEqual(short(await desk.key()), REFUSED);
  }
});

test('with a gateway that does not say for which place a key is, the app gets the key with no such field', async () => {
  const desk = await start();
  const { DESK } = desk.env;
  for (const [more, expected] of [[{}, {}], [{ for: 'other' }, {}], [{ for: 1 }, {}], [{ for: 'trips' }, { for: 'trips' }]]) {
    desk.env.DESK = { fetch: async (request) => new URL(request.url).pathname === '/key' ? Response.json({ secret: 'x', ...more }) : DESK.fetch(request) };
    await desk.pass();
    assert.deepEqual(short(await desk.key()), { status: 200, body: { secret: 'x', ...expected } });
  }
  // A place without a key is the one refusal.
  desk.env.DESK = { fetch: async (request) => new URL(request.url).pathname === '/key' ? Response.json({ for: 'trips' }) : DESK.fetch(request) };
  assert.deepEqual(short(await desk.key()), REFUSED);
});

test('the page for trips takes a yes of its own only, by the same checks', async () => {
  const desk = await startTrips();
  for (const headers of [{}, { origin: 'https://evil.example' }] as Record<string, string>[]) assert.deepEqual(short(await desk.trips({}, headers)), { status: 403, body: { error: 'origin' } });
  for (const change of [{ proof: RECEIPT }, { end: 'x' }, { thing: THING }, { notice: TRIPS_NOTICE + 1 }, { notice: undefined }]) assert.deepEqual(short(await desk.trips(change)), { status: 400, body: { error: 'input' } });
  desk.state.person = { success: false };
  assert.deepEqual(short(await desk.trips()), { status: 403, body: { error: 'challenge' } });
  // Turnstile names the page that the person was on, and the other page takes none of it.
  desk.state.person = { success: true, hostname: HOST };
  for (const answer of [await desk.trips({ token: 'desk' }), await desk.pass({ token: 'desk-trips' })]) assert.deepEqual(short(answer), { status: 403, body: { error: 'challenge' } });
  assert.deepEqual(desk.inner, []);
  const closed = await start();
  assert.deepEqual(short(await closed.trips()), { status: 503, body: { error: 'closed' } });
  // A gateway from before knows neither the page nor its path, and must never take this yes for one of a fixed sensor.
  const old = await start();
  const now = old.env.DESK;
  old.env.DESK = { fetch: async (request) => {
    const { pathname } = new URL(request.url);
    if (pathname === '/state') return Response.json({ state: 'open' });
    return pathname.startsWith('/moving') ? Response.json({}, { status: 503 }) : now.fetch(request);
  } };
  assert.deepEqual([(await old.send('/v1/state')).body, (await old.trips()).body, (await old.moving()).body], [{ state: 'open', moving: 'closed' }, { error: 'again' }, { error: 'again' }]);
  assert.equal(old.sqlite.prepare('SELECT count(*) AS n FROM passes').get()?.n, 0);
});
