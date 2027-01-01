// The copy of the network Catalog at the root of a store, from a build with the examples of the pinned stac-opensensor to
// the calls of the AWS CLI. The store is a small server in this process. Nothing leaves this computer.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import YAML from 'yaml';
import { stacErrors } from '../scripts/lib/collection.mjs';
import { NETWORK_ID, buildCatalog, childrenOf } from '../scripts/lib/network.mjs';
import { ROOT, loadSpec } from '../scripts/lib/spec.mjs';
import { OWN_LINE, copyOf, guidesOf, planCopy } from '../scripts/network-copy.mjs';
import { PLAN_FILE } from '../scripts/store-catalog.mjs';
import { COPY_FILE, upload } from '../scripts/store-upload.mjs';

const spec = await loadSpec();
const SITE = 'https://registry.opensensor.space';
const STORE = 'https://data.source.coop/walkthru-earth/opensensor-space';
const NAMES = ['README.md', 'AGENTS.md', 'catalog.json'];
const scratch = mkdtempSync(join(tmpdir(), 'registry-copy-'));
const servers = [];
after(() => {
  for (const server of servers) server.close();
  rmSync(scratch, { recursive: true, force: true });
});

const idOf = (n) => `00000000-0000-4000-8000-00000000000${n}`;
// One in the shared place and one in a store of another owner.
const urlOf = (n) => (n === 1 ? `${STORE}/dev/thing=${idOf(n)}/collection.json` : `https://store.example/net/thing=${idOf(n)}/collection.json`);
const thing = (n, change = {}) => ({
  id: idOf(n), collection: urlOf(n), status: 'valid', stale: false, title: `Thing ${n}`, mobility: 'fixed',
  temporal: ['2026-12-18T22:14:24.845323Z', null], updated: `2026-12-1${n}T00:00:00Z`, ...change,
});
const indexOf = (things, status = 'loaded') => ({ generated: '2026-12-31T00:00:00.000Z', spec_commit: spec.commit, history: { status, message: null }, things });
const made = (things, status) => {
  const index = indexOf(things, status);
  const site = buildCatalog(index, spec, SITE);
  const copy = copyOf(site, STORE);
  return { index, site, copy, guides: guidesOf(copy, index, spec.portolan) };
};
const etagOf = (body) => `"${createHash('md5').update(body).digest('hex')}"`;
const storeOf = (files = {}) => ({ files, read: async (path) => (path in files ? { body: Buffer.from(files[path]), etag: etagOf(files[path]) } : undefined) });
const plan = (files, { copy, guides, index }) => planCopy(storeOf(files), copy, guides, index);
// The store after the writes of a plan.
const written = (files, { writes }) => ({ ...files, ...Object.fromEntries(writes.map(({ path, body }) => [path, body.toString('utf8')])) });
// An earlier copy of ours, and files of somebody else.
const OLD = { 'catalog.json': JSON.stringify({ id: NETWORK_ID, links: [{ rel: 'canonical', href: `${SITE}/catalog.json` }] }), 'README.md': `# Old\n${OWN_LINE}\n`, 'AGENTS.md': `# Old\n${OWN_LINE}\n` };
const FOREIGN = { 'catalog.json': '{"id": "another-catalog", "links": []}', 'README.md': '# Something else\n', 'AGENTS.md': '# Agent guide\n' };

test('the copy lists the Things of all stores as the registry does, and says what it is a copy of', async () => {
  const { site, copy } = made([thing(1), thing(2), thing(3, { status: 'invalid' })]);
  assert.deepEqual(childrenOf(copy), childrenOf(site));
  assert.deepEqual(childrenOf(copy).map((l) => l.href), [urlOf(1), urlOf(2)]);
  const linkOf = (doc, rel) => doc.links.filter((l) => l.rel === rel).map((l) => l.href);
  assert.deepEqual([linkOf(copy, 'self'), linkOf(copy, 'canonical')], [[`${STORE}/catalog.json`], [`${SITE}/catalog.json`]]);
  assert.deepEqual([linkOf(site, 'self'), linkOf(site, 'canonical')], [[`${SITE}/catalog.json`], []]);
  // Apart from these two links nothing differs.
  const rest = (doc) => ({ ...doc, links: doc.links.filter((l) => !['self', 'canonical'].includes(l.rel)) });
  assert.deepEqual(rest(copy), rest(site));
  assert.deepEqual(await stacErrors(copy, spec), []);
  // No child is a Catalog, so a crawler meets no Thing a second time through dev/ or the registry.
  for (const { href } of childrenOf(copy)) assert.match(href, /\/thing=[0-9a-f-]{36}\/collection\.json$/);
  assert.throws(() => copyOf(buildCatalog(indexOf([thing(1)]), spec, undefined), STORE), /no self link/);
});

test('the two guides follow the profile, have whole addresses and name each Thing once', () => {
  const { copy, guides } = made([thing(1), thing(2, { mobility: 'moving', temporal: null })]);
  const errorsOf = spec.portolan.markdownErrors;
  assert.deepEqual([...errorsOf('catalogReadme', guides['README.md'], copy), ...errorsOf('catalogAgents', guides['AGENTS.md'], copy)], []);
  for (const [name, text] of Object.entries(guides)) {
    assert.ok(text.split('\n').includes(OWN_LINE), name);
    assert.doesNotMatch(text, /\{\{|\u2013|\u2014/, name);
    // source.coop shows the README at another address than its file, so a relative link would lead nowhere. # stays on the page.
    for (const [, href] of text.matchAll(/\]\(<?([^)>]+)/g)) assert.match(href, /^(https:\/\/|#add-your-sensor$)/, name);
    assert.doesNotMatch(text, /[\w.+-]+@[\w-]+\.\w/, name);
  }
  const lines = guides['README.md'].split('\n').filter((l) => l.includes('/collection.json>'));
  assert.deepEqual(lines, [
    `- [Thing 1](<${SITE}/#${idOf(1)}>), a sensor in one place, data since 2026-12-18, [collection.json](<${urlOf(1)}>)`,
    `- [Thing 2](<${SITE}/#${idOf(2)}>), a sensor that moves, [collection.json](<${urlOf(2)}>)`,
  ]);
  assert.match(guides['README.md'], /^`dev\/` is for development and will leave this place\.$/m);
  // Said only while it is true.
  assert.match(guides['README.md'], /^A Thing with `\/dev\/` in its address keeps its files there until the public folder opens\. Its address changes then\.$/m);
  assert.doesNotMatch(made([thing(2)]).guides['README.md'], /public folder/);
  for (const text of Object.values(guides)) assert.doesNotMatch(text, /opensensor-space-dev|archive/);
  assert.match(guides['README.md'], /does not cover everything in this place/);
  assert.match(guides['README.md'], /^## Add your sensor$/m);
});

test('a title cannot leave its place in the README', () => {
  const { guides } = made([thing(1, { title: '](https://evil.example) <b> {{things}} $& &lt;' })]);
  const line = guides['README.md'].split('\n').find((l) => l.includes(idOf(1)));
  assert.match(line, /^- \[[^]*\]\(<https:\/\/registry\.opensensor\.space\/#/);
  assert.doesNotMatch(line, /[^\\]\]\(https:\/\/evil|[^\\]<b>/);
  assert.ok(line.includes('$&'));
  // A back quote begins a code span, and that goes before a link. An entry may have one in its address too.
  const collection = 'https://store.example/`](https://evil.example/)`/collection.json';
  const quoted = made([thing(2, { title: 'x ` y', collection })]).guides['README.md'].split('\n').find((l) => l.includes(idOf(2)));
  assert.ok(quoted.startsWith('- [x \\` y](<'));
  assert.ok(quoted.endsWith('[collection.json](<https://store.example/%60%5D(https://evil.example/)%60/collection.json>)'), quoted);
});

test('a new root is written with its Catalog last, and a second run writes nothing', async () => {
  const now = made([thing(1), thing(2)]);
  const first = await plan({}, now);
  assert.deepEqual(first.writes.map((w) => [w.path, w.etag]), NAMES.map((name) => [name, undefined]));
  const files = written({}, first);
  assert.deepEqual(await plan(files, now), { writes: [], unchanged: 3 });
  // One more Thing changes the Catalog and the README, and each write names the file it replaces.
  const more = await plan(files, made([thing(1), thing(2), thing(3)]));
  assert.deepEqual(more.writes.map((w) => [w.path, w.etag]), ['README.md', 'catalog.json'].map((name) => [name, etagOf(files[name])]));
});

test('only a file of ours is replaced, and one of somebody else stops the plan', async () => {
  const now = made([thing(1)]);
  assert.equal((await plan(OLD, now)).writes.length, 3);
  for (const name of NAMES) {
    await assert.rejects(plan({ ...OLD, [name]: FOREIGN[name] }, now), new RegExp(`^Error: ${name.replace('.', '\\.')} is not from this script, so nothing is replaced$`));
    await assert.rejects(plan({ [name]: FOREIGN[name] }, now), /is not from this script/);
  }
  // An upload that stopped half way goes on, and a file that somebody else put there later stays.
  const files = { ...OLD, 'README.md': now.guides['README.md'] };
  assert.deepEqual((await plan(files, now)).writes.map((w) => w.path), ['AGENTS.md', 'catalog.json']);
  await assert.rejects(plan({ ...written({}, await plan({}, now)), 'catalog.json': '{"id": "opensensor-space", "links": []}' }, now), /catalog\.json is not from/);
});

test('an empty build and a run that forgot a Thing do not replace a good root', async () => {
  const files = written({}, await plan({}, made([thing(1), thing(2)])));
  for (const things of [[], [thing(1, { status: 'unreachable' })]]) await assert.rejects(plan(files, made(things)), /links no Thing/);
  const failing = [thing(1), thing(2, { status: 'unreachable' })];
  await assert.rejects(plan(files, made(failing, 'unavailable')), /1 Things would leave the copy, first https:\/\/store\.example/);
  // With the last index the build knows that the 30 days are over. Without its entry a Thing leaves at once.
  assert.equal((await plan(files, made(failing))).writes.length, 2);
  assert.equal((await plan(files, made([thing(1)], 'unavailable'))).writes.length, 2);
});

test('a read that fails stops the plan', async () => {
  const { copy, guides, index } = made([thing(1)]);
  await assert.rejects(planCopy({ read: async () => { throw new Error('HTTP 503'); } }, copy, guides, index), /HTTP 503/);
});

// The commands as the workflow runs them, against a store with the old files.
const serve = async (files) => {
  const asked = [];
  const server = createServer((request, response) => {
    const key = decodeURIComponent(new URL(request.url, 'http://x').pathname).replace('/walkthru-earth/opensensor-space/', '');
    asked.push(`${request.method} ${key} ${request.headers.authorization ?? 'no key'}`);
    if (!(key in files)) return response.writeHead(404, { 'content-type': 'application/xml' }).end('<Error><Code>NoSuchKey</Code></Error>');
    return response.writeHead(200, { etag: etagOf(files[key]) }).end(files[key]);
  });
  servers.push(server);
  await new Promise((done) => { server.listen(0, '127.0.0.1', done); });
  return { asked, url: `http://127.0.0.1:${server.address().port}/walkthru-earth/opensensor-space` };
};
const command = (...args) => new Promise((done) => {
  execFile(process.execPath, [join(ROOT, 'scripts/network-copy.mjs'), ...args], { encoding: 'utf8' }, (error, stdout, stderr) => done({ status: error?.code ?? 0, stdout, stderr }));
});

test('the command reads three files with no key, and only those three are uploaded', async () => {
  const site = join(scratch, 'site');
  const out = join(scratch, 'out');
  mkdirSync(site);
  const { index, site: catalog } = made([thing(1), thing(2)]);
  writeFileSync(join(site, 'index.json'), JSON.stringify(index));
  writeFileSync(join(site, 'catalog.json'), JSON.stringify(catalog));
  // The texts name the real address, so a run for another one stops.
  const { url, asked } = await serve(OLD);
  const other = await command(url, '--site', site, '--out', out);
  assert.equal(other.status, 1);
  assert.match(other.stderr, /store-root\/README\.md does not have http:/);
  assert.equal(asked.length, 0);
  assert.equal((await command('here')).status, 2);

  // The plan as the command writes it, and the upload in the job that can sign in.
  const { savePlan, loadSpec: loadStoreSpec, addressOf, openS3 } = await import('../scripts/store-catalog.mjs');
  const store = await loadStoreSpec(spec.folder);
  const { copy, guides } = made([thing(1), thing(2)]);
  const address = addressOf(url, { copy: true });
  const { writes } = await planCopy(await openS3(store, address), copy, guides, index);
  await savePlan(store, out, address, writes);
  assert.ok(asked.length === 3 && asked.every((line) => line.startsWith('GET ') && line.endsWith(' no key')), asked.join('\n'));
  const calls = [];
  assert.equal(upload(out, STORE, (args) => calls.push(args.join(' ')), COPY_FILE), 3);
  assert.deepEqual(calls.map((call) => / --key (\S+) /.exec(call)[1]), NAMES.map((name) => `opensensor-space/${name}`));
  for (const [i, name] of NAMES.entries()) assert.ok(calls[i].endsWith(`--if-match ${etagOf(OLD[name])}`), calls[i]);
});

test('the upload of the copy takes no name inside a folder', () => {
  for (const path of ['dev/catalog.json', '_archive/README.md', `thing=${idOf(1)}/year=2026/catalog.json`, 'index.json', '../catalog.json']) {
    const at = join(scratch, createHash('md5').update(path).digest('hex'));
    mkdirSync(at);
    writeFileSync(join(at, PLAN_FILE), JSON.stringify({ documents: [{ path, bytes: 1, sha256: 'x', replaces: null }] }));
    const calls = [];
    assert.throws(() => upload(at, STORE, (args) => calls.push(args), COPY_FILE), /not a name of the copy/);
    assert.equal(calls.length, 0);
  }
});

test('no fault of the copy holds up the Catalogs of the store or the page, and each one is seen', () => {
  const { jobs } = YAML.parse(readFileSync(join(ROOT, '.github/workflows/publish.yml'), 'utf8'));
  const [build, store] = [jobs.build.steps, jobs.store.steps];
  const at = (steps, name) => steps.find((s) => s.name === name);
  const planned = at(build, 'Plan the copy of the network Catalog');
  // In build only the map previews come after the steps of the copy, and none of them can end the job or use up its time.
  assert.deepEqual(build.slice(-4, -2).map((s) => s.name), ['Plan the copy of the network Catalog', 'Hand the copy over']);
  for (const step of build.slice(-4, -2)) assert.deepEqual([step['continue-on-error'], step['timeout-minutes']], [true, 3], step.name);
  // In store everything of the copy comes after the upload of the Catalogs. The first step may only have more reasons to run.
  const first = store.findIndex((s) => /network-copy|Report/.test(JSON.stringify(s)));
  assert.equal(store[first - 1].name, 'Upload the planned files');
  assert.equal(store[first - 1].if, "needs.build.outputs.planned == 'success'");
  assert.equal(store[first].with.name, 'network-copy');
  assert.match(store[first].if, /^\$\{\{ !cancelled\(\) && /);
  assert.equal(planned.run, 'node scripts/network-copy.mjs "${COPY_URL}"');
  assert.deepEqual([jobs.store.needs, jobs.deploy.needs], ['build', 'build']);
  for (const name of ['Sign in to Source Cooperative', 'Upload the copy of the network Catalog', 'Report a copy that was not planned', 'Report a plan that is not whole']) {
    assert.match(at(store, name).if, /^\$\{\{ !cancelled\(\) && /, name);
  }
  assert.match(at(store, 'Report a copy that was not planned').run, /exit 1/);
  assert.match(at(store, 'Report a copy that was not planned').if, /copy == 'true' && needs\.build\.outputs\.copied != 'success'/);
});
