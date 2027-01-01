// The names in the root of the shared store. The Things are examples of the pinned stac-opensensor. Nothing leaves this computer.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { isProduction } from '../scripts/lib/places.mjs';
import { acceptedIn, planWithNames } from '../scripts/lib/root-names.mjs';
import { ROOT, checkout } from '../scripts/lib/spec.mjs';
import { PLAN_FILE, loadSpec } from '../scripts/store-catalog.mjs';

const folder = checkout();
const spec = await loadSpec(folder);
const host = JSON.parse(readFileSync(join(folder, 'fixtures/host.json'), 'utf8'));
const [NEW, OLD] = ['3f2b9c1e-6a7d-4e58-9b1c-2d4f6a8e0c13', '7c1e4b9a-3d52-4f86-a0b7-e9d2c5f81a46'];
const STORE = 'https://data.source.coop/walkthru-earth/opensensor-space/dev';
const [OWN, NEUTRAL] = ['Badword [title]', 'New sensor 3f2b9c1e'];
const scratch = mkdtempSync(join(tmpdir(), 'registry-names-'));
after(() => rmSync(scratch, { recursive: true, force: true }));
let count = 0;
const newFolder = () => {
  count += 1;
  const at = join(scratch, String(count));
  mkdirSync(at);
  return at;
};
const example = (id) => JSON.parse(readFileSync(join(folder, 'examples', `thing=${id}`, 'collection.json'), 'utf8'));
const write = (at, id, doc) => writeFileSync(join(at, `thing=${id}`, 'collection.json'), typeof doc === 'string' ? doc : JSON.stringify(doc));
// A store with both Things as their boards leave them. The first one has a title that its owner typed.
const newStore = () => {
  const at = newFolder();
  for (const id of [NEW, OLD]) {
    cpSync(join(folder, 'examples', `thing=${id}`), join(at, `thing=${id}`), { recursive: true, filter: (path) => !/catalog\.json$|(year|month)=[^/]*\/(README|AGENTS)\.md$/.test(path) });
  }
  write(at, NEW, { ...example(NEW), title: OWN });
  return at;
};
const both = new Set([NEW, OLD]);
// One run, which also writes what it planned.
const run = async (at, accepted, options = {}) => {
  const store = spec.localStore(at);
  const read = [];
  const plan = await planWithNames(spec, { ...store, read: (path) => { read.push(path); return store.read(path); } }, host, options, new Set(accepted));
  await spec.applyPlan(store, plan.writes);
  return { ...plan, read, paths: plan.writes.map(({ path }) => path) };
};
const rootOf = (at) => ({ text: readFileSync(join(at, 'catalog.json'), 'utf8'), readme: readFileSync(join(at, 'README.md'), 'utf8') });
const namesIn = (at) => Object.fromEntries(JSON.parse(rootOf(at).text).links.filter((l) => l.rel === 'child').map((l) => [/thing=([^/]+)/.exec(l.href)[1], l.title]));
const treeOf = (at) => Object.fromEntries(readdirSync(at, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name)).sort().map((file) => [file.slice(at.length + 1), readFileSync(file, 'utf8')]));

test('a Thing with no entry has a neutral name in the root and its README, and its own one from the run after the merge', async () => {
  const at = newStore();
  const first = await run(at, [OLD]);
  assert.deepEqual(namesIn(at), { [NEW]: NEUTRAL, [OLD]: example(OLD).title });
  const { text, readme } = rootOf(at);
  assert.match(readme, new RegExp(`^- \\[${NEUTRAL}\\]\\(\\./thing=${NEW}/collection\\.json\\)$`, 'm'));
  assert.doesNotMatch(text + readme + readFileSync(join(at, 'AGENTS.md'), 'utf8'), /Badword/);
  // The links have no member more than those of the spec, and the root is the last file.
  assert.deepEqual(JSON.parse(text).links.filter((l) => l.rel === 'child').map((l) => Object.keys(l).join()), Array(2).fill('rel,href,type,title'));
  assert.equal(first.paths.at(-1), 'catalog.json');
  const again = await run(at, [OLD]);
  assert.deepEqual([again.paths, again.unchanged], [[], first.unchanged + first.writes.length]);
  assert.deepEqual((await run(at, both)).paths, ['README.md', 'catalog.json']);
  assert.deepEqual(namesIn(at), { [NEW]: OWN, [OLD]: example(OLD).title });
  // A root from before this rule, and an entry that was taken out.
  assert.deepEqual((await run(at, [OLD])).paths, ['README.md', 'catalog.json']);
  assert.deepEqual(rootOf(at), { text, readme });
});

test('with each Thing accepted the plan is the one of the spec byte for byte, and all other files are so in each case', async () => {
  const [plain, accepted, neutral] = [newStore(), newStore(), newStore()];
  await spec.applyPlan(spec.localStore(plain), (await spec.planOf(spec.localStore(plain), host)).writes);
  await run(accepted, both);
  await run(neutral, []);
  const expected = treeOf(plain);
  assert.deepEqual(treeOf(accepted), expected);
  const isSame = ([path]) => !['catalog.json', 'README.md'].includes(path);
  assert.deepEqual(Object.entries(treeOf(neutral)).filter(isSame), Object.entries(expected).filter(isSame));
  // The second run of the planner reads nothing of the store again.
  const { read } = await run(newStore(), []);
  assert.equal(new Set(read).size, read.length);
});

test('a link that is kept has the neutral name too, and one with an entry keeps what is published', async () => {
  for (const [what, breakIt] of [['gone', (at) => rmSync(join(at, `thing=${NEW}/collection.json`))], ['not JSON', (at) => write(at, NEW, '{')], ['refused', (at) => write(at, NEW, { ...example(NEW), title: OWN, license: 1 })]]) {
    const at = newStore();
    await run(at, both);
    breakIt(at);
    const kept = await run(at, both);
    assert.deepEqual([kept.paths, namesIn(at)[NEW]], [[], OWN], what);
    assert.deepEqual((await run(at, [OLD])).paths, ['README.md', 'catalog.json'], what);
    assert.equal(namesIn(at)[NEW], NEUTRAL, what);
    assert.doesNotMatch(rootOf(at).readme, /Badword/);
    assert.deepEqual((await run(at, [OLD])).paths, [], what);
  }
});

test('a Collection that the planner refuses gets no link by its neutral name, and --drop takes one out', async () => {
  const at = newStore();
  write(at, NEW, { ...example(NEW), title: '' });
  const { invalid } = await run(at, []);
  assert.deepEqual([invalid, Object.keys(namesIn(at))], [true, [OLD]]);
  assert.match(rootOf(at).readme, new RegExp(`## Things without a Collection[^]*- \`${NEW}\``));
  const gone = newStore();
  await run(gone, []);
  rmSync(join(gone, `thing=${NEW}`), { recursive: true });
  await run(gone, [], { drop: new Set([NEW]) });
  assert.deepEqual(Object.keys(namesIn(gone)), [OLD]);
});

test('the root of somebody else is left alone, also with a Thing that is not accepted', async () => {
  const at = newStore();
  const theirs = { ...host, type: 'Catalog', stac_version: '1.1.0', links: [{ rel: 'child', href: './other/catalog.json', title: 'Theirs' }, { rel: 'child', href: `./thing=${NEW}/collection.json`, title: OWN }] };
  writeFileSync(join(at, 'catalog.json'), JSON.stringify(theirs));
  assert.ok((await run(at, [])).paths.every((path) => path.includes('/')));
  assert.deepEqual(JSON.parse(readFileSync(join(at, 'catalog.json'), 'utf8')), theirs);
});

test('with --join a child that is no Thing keeps its name, also with a folder that looks like one', async () => {
  const at = newStore();
  const theirs = { rel: 'child', href: './thing=weather/collection.json', type: 'application/json', title: 'Weather archive' };
  writeFileSync(join(at, 'catalog.json'), JSON.stringify({ ...host, type: 'Catalog', stac_version: '1.1.0', links: [theirs] }));
  await run(at, [OLD], { join: true });
  const { links } = JSON.parse(readFileSync(join(at, 'catalog.json'), 'utf8'));
  assert.deepEqual(links[0], theirs);
  assert.deepEqual(links.slice(1).map((l) => l.title), [NEUTRAL, example(OLD).title]);
});

test('only an entry that can be read and that names a folder of production accepts a Thing', () => {
  const things = newFolder();
  const ids = Array.from({ length: 5 }, (_, n) => `00000000-0000-4000-8000-00000000000${n}`);
  const entry = (id, store = STORE) => `collection: ${store}/thing=${id}/collection.json\nguest: true\n`;
  [entry(ids[0]), entry(ids[1], 'https://store.example/net'), entry(ids[3]), 'collection: [', `collection: https://999.1.1.1/thing=${ids[4]}/collection.json\nguest: true\n`]
    .forEach((text, n) => writeFileSync(join(things, `${ids[n]}.yaml`), text));
  writeFileSync(join(things, 'note.txt'), entry(ids[0]));
  assert.deepEqual([...acceptedIn(things)], [ids[0]]);
  assert.deepEqual([...acceptedIn(join(things, 'none'))], []);
  // Each Thing of the repository that is in this store keeps its own name.
  const own = readdirSync(join(ROOT, 'things')).filter((name) => readFileSync(join(ROOT, 'things', name), 'utf8').includes(`${STORE}/`)).map((name) => name.slice(0, -5));
  assert.deepEqual([...acceptedIn()].sort(), own.sort());
});

test('the rule is for the shared store of production only', () => {
  const at = (bucket, prefix) => isProduction({ bucket, prefix });
  assert.ok(at('walkthru-earth', 'opensensor-space/dev'));
  for (const [bucket, prefix] of [['walkthru-earth', 'opensensor-space'], ['walkthru-earth', 'opensensor-space/dev/x'], ['walkthru-earth', 'opensensor-space-dev/test'], ['somebody', 'opensensor-space/dev'], ['things', 'product/open']]) assert.ok(!at(bucket, prefix), `${bucket}/${prefix}`);
});

// The whole command against a server with two stores of the same files, ours and one of another owner.
test('the command uses the neutral name in our store, with and without a limit on the time, and in no other one', { timeout: 60_000 }, async () => {
  const files = treeOf(newStore());
  for (const path of Object.keys(files).filter((name) => name.includes('/day='))) files[path.replace(/json$/, 'parquet')] = 'x';
  const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://x');
    const [, bucket, ...rest] = decodeURIComponent(url.pathname).split('/');
    if (url.searchParams.has('list-type')) {
      const prefix = url.searchParams.get('prefix');
      const at = prefix.replace(/^(opensensor-space\/dev|p)\//, '');
      const base = prefix.slice(0, prefix.length - at.length);
      const names = Object.keys(files).filter((name) => name.startsWith(at));
      const inside = at === '' ? [NEW, OLD].map((id) => `<CommonPrefixes><Prefix>${base}thing=${id}/</Prefix></CommonPrefixes>`) : names.map((name) => `<Contents><Key>${base}${name}</Key><Size>1</Size></Contents>`);
      return response.end(`<ListBucketResult><IsTruncated>false</IsTruncated>${inside.join('')}</ListBucketResult>`);
    }
    const body = files[rest.join('/').replace(/^(opensensor-space\/dev|p)\//, '')];
    if (body !== undefined && bucket) return response.end(body);
    response.statusCode = 404;
    return response.end('<Error><Code>NoSuchKey</Code></Error>');
  });
  await new Promise((ready) => { server.listen(0, '127.0.0.1', ready); });
  const plan = async (place, ...args) => {
    const out = newFolder();
    const child = spawn(process.execPath, [join(ROOT, 'scripts/store-catalog.mjs'), `http://127.0.0.1:${server.address().port}/${place}`, '--host', join(folder, 'fixtures/host.json'), '--out', out, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    let text = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (part) => { text += part; });
    const code = await new Promise((done) => { child.on('close', done); });
    assert.equal(code, 0, text);
    assert.ok(existsSync(join(out, PLAN_FILE)));
    return { text, names: namesIn(out), readme: rootOf(out).readme };
  };
  try {
    const [daily, byHand, other] = await Promise.all([plan('walkthru-earth/opensensor-space/dev', '--minutes', '30'), plan('walkthru-earth/opensensor-space/dev'), plan('b/p', '--minutes', '30')]);
    for (const { names, readme, text } of [daily, byHand]) {
      assert.deepEqual(names, { [NEW]: NEUTRAL, [OLD]: 'New sensor 7c1e4b9a' });
      assert.doesNotMatch(readme + text, /Badword/);
    }
    assert.equal(other.names[NEW], OWN);
  } finally {
    server.closeAllConnections();
    await new Promise((done) => { server.close(done); });
  }
});
