// The form with a GitHub sign in, admin/form.js. Runs offline. What a browser does with it is in docs/cms.md.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import YAML from 'yaml';
import { readEntry } from '../scripts/lib/entry.mjs';
import { buildIndex, indexText } from '../scripts/lib/network.mjs';
import { ROOT } from '../scripts/lib/spec.mjs';

const read = (path) => readFileSync(join(ROOT, 'admin', path), 'utf8');
const THING = '123e4567-e89b-12d3-a456-426614174000';
const collection = `https://data.example.org/thing=${THING}/collection.json`;
const other = collection.replace('123e', '223e');
const FORM = '#/collections/things/new';
const NAMES = ['registerStringTransformation', 'registerValidator'];

const open = ({ source = read('form.js'), lang = 'en-US', hash = FORM, user = '{"token":"made-up","login":"octocat"}', broken, answer = async () => new Response('', { status: 404 }) } = {}) => {
  const page = { calls: [], went: [], errors: 0, fetched: [], user };
  const add = (name) => (...args) => {
    if (name === broken) throw new Error('test');
    page.calls.push(name);
    page[name] = args;
  };
  const location = page.location = { hash };
  const window = { CMS: Object.fromEntries([...NAMES, 'init'].map((name) => [name, add(name)])), addEventListener: (name, handler) => { page[name] = handler; } };
  const history = { state: { from: 'x' }, replaceState: (state, title, to) => { page.went.push([state, to]); location.hash = to; } };
  page.dataset = {};
  const context = { window, location, history, URLSearchParams, AbortSignal, document: { body: {}, documentElement: { lang, dataset: page.dataset } },
    MutationObserver: class { constructor(run) { page.changed = run; } observe() {} },
    fetch: (address, { cache }) => { assert.equal(cache, 'no-cache'); page.fetched.push(address); return answer(); },
    localStorage: { getItem: (name) => (name === 'sveltia-cms.user' ? page.user : null) },
    console: { error: () => { page.errors += 1; } } };
  const run = () => runInNewContext(source, context);
  if (broken) assert.throws(run, /test/);
  else run();
  return page;
};

test('the file name comes from the address, and a draft with no address cannot be saved', () => {
  const { publish_mode: mode, collections: [{ slug, fields, delete: remove }] } = YAML.parse(read('config.yml'));
  assert.deepEqual(slug, { template: '{{fields.collection | thing_uuid}}', editable: false });
  assert.equal(remove, false);
  // Without the last one the CMS skips each check of a draft, and an empty address gets a random file name.
  assert.deepEqual(mode, { type: 'editorial_workflow', allow_incomplete_drafts: false });
  // For an entry that the CMS knows and the index of the site does not have yet.
  assert.equal(fields.find((f) => f.name === 'collection').unique, true);
  const [name, thingOf] = open().registerStringTransformation;
  assert.equal(name, 'thing_uuid');
  assert.equal(thingOf(collection), THING);
  assert.equal(thingOf(` ${collection}\n`), THING);
  // The rule of the field takes no address without a UUID in it.
  const rule = new RegExp(fields.find((f) => f.name === 'collection').pattern[0]);
  for (const bad of ['', undefined, null, 'x', collection.replace(THING, THING.toUpperCase()), collection.replace('/collection', '/x/collection'), `${collection}?x`]) {
    assert.equal(thingOf(bad), '', bad);
    assert.equal(rule.test(bad), false, bad);
  }
  assert.ok(rule.test(collection));
});

test('the CMS starts only after form.js has done all its work', () => {
  const html = read('index.html');
  const lock = html.indexOf('<template id="CMS_MANUAL_INIT"></template>');
  assert.ok(lock > 0 && lock < html.indexOf('src="sveltia-cms.js"'));
  assert.match(read('sveltia-cms.js'), /window\.CMS_MANUAL_INIT&&/);
  assert.deepEqual(open().calls, [...NAMES, 'init']);
  assert.equal(open().dataset.started, '');
  // A static text says so when it did not. It stands after the scripts, so the browser shows it only when they are done.
  for (const name of NAMES) {
    const page = open({ broken: name });
    assert.ok(!page.calls.includes('init') && page.dataset.started === undefined, name);
  }
  assert.ok(html.indexOf('<div id="not-loaded">') > html.indexOf('src="form.js"'));
  assert.match(html, /html\[data-started\] #not-loaded \{\s+display: none;/);
  assert.match(html, /<div id="not-loaded">\s*<p>[ -~]+<\/p>\s*<p lang="ar" dir="rtl">[^<]*[\u0621-\u064a][^<]*<\/p>/);
});

const LANGUAGES = [['en-US', /^[ -~]+$/], ['ar', /[\u0621-\u064a]/]];
const fresh = { data: { collection }, isNew: true, slug: '' };
const listed = (things) => async () => Response.json({ things });

test('the address of an entry that exists stays the one of its file name', async () => {
  for (const [lang, letters] of LANGUAGES) {
    const page = open({ lang });
    const [{ collection: name, validate }] = page.registerValidator;
    assert.equal(name, 'things');
    const saved = (address, slug = THING) => validate({ data: { collection: address }, isNew: false, slug });
    // The pattern speaks for the last two.
    for (const address of [collection, 'x', undefined]) assert.equal(await saved(address), undefined);
    const [moved, numbered] = [await saved(other), await saved(collection, `${THING}-1`)];
    assert.notEqual(moved.collection, numbered.collection);
    for (const { collection: message } of [moved, numbered]) {
      assert.match(message, letters);
      assert.doesNotMatch(message, /[;:\u2014\u064b-\u065f\u0660-\u0669]/);
    }
    assert.deepEqual(page.fetched, []);
  }
});

test('a language needs only its block in form.js, and English is for all others', async () => {
  const source = read('form.js').replace('const TEXTS = {', "const TEXTS = { fr: { taken: 'fr' }, 'zh-CN': { taken: 'zh-CN' },");
  const texts = {};
  for (const lang of ['en', 'ar', 'ar-EG', 'fr', 'fr-CA', 'zh-CN', 'zh-TW', 'arn', '']) {
    const [{ validate }] = open({ source, lang }).registerValidator;
    texts[lang] = (await validate({ data: { collection }, isNew: false, slug: `${THING}-1` })).collection;
  }
  const { en, ar } = texts;
  assert.notEqual(en, ar);
  assert.deepEqual(texts, { en, ar, 'ar-EG': ar, fr: 'fr', 'fr-CA': 'fr', 'zh-CN': 'zh-CN', 'zh-TW': en, arn: en, '': en });
});

test('a Thing in the index of the site is not saved as a new one, whatever its address', async () => {
  // What the build writes, also for a Thing that fails its check.
  const result = { id: THING, name: `${THING}.yaml`, entry: { collection }, errors: ['test'], warnings: [] };
  const { things } = JSON.parse(indexText(buildIndex([result], { commit: 'test' }, new Date().toISOString(), { status: 'off', things: new Map() })));
  assert.equal(things.length, 1);
  for (const [lang, letters] of LANGUAGES) {
    const page = open({ lang, answer: listed(things) });
    const [{ validate }] = page.registerValidator;
    for (const address of [collection, collection.replace('data.', 'copy.')]) assert.match((await validate({ ...fresh, data: { collection: address } })).collection, letters);
    assert.equal(await validate({ ...fresh, data: { collection: other } }), undefined);
    assert.equal(await validate({ ...fresh, data: {} }), undefined);
    assert.deepEqual(page.fetched, ['../index.json']);
  }
  // One that is in the list with no entry may get one, docs/hosting.md#the-public-list.
  const [{ validate }] = open({ answer: listed([{ ...things[0], entry: null }]) }).registerValidator;
  assert.equal(await validate(fresh), undefined);
});

test('an index that cannot be read stops no save, and is asked for once', async () => {
  const answers = [undefined, async () => { throw new TypeError('test'); }, async () => new Response('<html>'), listed(undefined), listed({}), listed([null]), async () => Response.json(null), async () => Response.json([])];
  for (const answer of answers) {
    const page = open({ answer });
    const [{ validate }] = page.registerValidator;
    assert.deepEqual([await validate(fresh), await validate(fresh)], [undefined, undefined]);
    assert.equal(page.fetched.length, 1);
  }
});

test('the check refuses each file name the CMS can make up, with a text that says why', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'form-test-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  // A number after a name that is taken, a random name for an empty address, and the address itself without thing_uuid.
  for (const name of [`${THING}-1.yaml`, '3f9a2b1c4d5e.yaml', 'https-data-example-org-thing.yaml']) {
    writeFileSync(join(folder, name), `collection: ${collection}\ncontact: octocat\n`);
    assert.deepEqual(readEntry(folder, name).errors, ['the file name is not a lower case UUID with .yaml'], name);
  }
});

test('the form gets the GitHub username as the first value of the contact', () => {
  const filled = `${FORM}?contact=octocat`;
  assert.deepEqual(open().went, [[{ from: 'x' }, filled]]);
  const page = open({ hash: '' });
  assert.deepEqual(page.went, []);
  page.location.hash = FORM;
  page.hashchange();
  assert.equal(page.location.hash, filled);
  // The page changes often, and the address only once.
  page.changed();
  assert.equal(page.went.length, 1);

  // The contact of another person in a link, or from before a change of person, goes. The other values stay.
  for (const [hash, next] of [[`${FORM}?contact=owner`, filled], [`${FORM}?contact=owner&contact=x`, filled], [`${FORM}?notes=roof`, `${FORM}?notes=roof&contact=octocat`],
    [`${FORM}/?contact=owner`, filled], [`${FORM}//`, filled], ['#collections/things/new?contact=owner', filled],
    [`${FORM}?notes=a%26b?&contact=owner`, `${FORM}?notes=a%26b%3F&contact=octocat`]]) assert.equal(open({ hash }).location.hash, next, hash);
  page.user = '{"login":"hubot"}';
  page.changed();
  assert.equal(page.location.hash, `${FORM}?contact=hubot`);
  for (const hash of ['#/collections/things', `#/collections/things/entries/${THING}`]) assert.deepEqual(open({ hash }).went, [], hash);

  // Nobody is signed in yet. The sign in then changes the page.
  for (const user of [null, '{}', '{"backendName":"github"}', 'null']) {
    const signedOut = open({ user });
    assert.deepEqual([signedOut.went, signedOut.errors], [[], 0], user);
    assert.equal(open({ user, hash: `${FORM}?contact=owner` }).location.hash, FORM);
    signedOut.user = '{"login":"octocat"}';
    signedOut.changed();
    assert.equal(signedOut.location.hash, filled);
  }
  // A broken value leaves the field empty and does not stop the form.
  const broken = open({ user: '{' });
  assert.deepEqual([broken.went, broken.errors, broken.calls.at(-1)], [[], 1, 'init']);
  assert.equal(open({ user: '{"login":"a&b"}' }).went[0][1], `${FORM}?contact=a%26b`);
});
