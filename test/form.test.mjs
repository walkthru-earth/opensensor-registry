// The form with a GitHub sign in, admin/form.js. Runs offline. What a browser does with it is in docs/cms.md.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import YAML from 'yaml';
import { readEntry } from '../scripts/lib/entry.mjs';
import { ROOT } from '../scripts/lib/spec.mjs';

const read = (path) => readFileSync(join(ROOT, 'admin', path), 'utf8');
const THING = '123e4567-e89b-12d3-a456-426614174000';
const collection = `https://data.example.org/thing=${THING}/collection.json`;
const other = collection.replace('123e', '223e');
const FORM = '#/collections/things/new';
const NAMES = ['registerStringTransformation', 'registerValidator'];

const open = ({ lang = 'en-US', hash = FORM, user = '{"token":"made-up","login":"octocat"}', broken } = {}) => {
  const page = { calls: [], went: [], errors: 0 };
  const add = (name) => (...args) => {
    if (name === broken) throw new Error('test');
    page.calls.push(name);
    page[name] = args;
  };
  const location = page.location = { hash };
  const window = { CMS: Object.fromEntries([...NAMES, 'init'].map((name) => [name, add(name)])), addEventListener: (name, handler) => { page[name] = handler; } };
  const history = { state: { from: 'x' }, replaceState: (state, title, to) => { page.went.push([state, to]); location.hash = to; } };
  const context = { window, location, history, document: { documentElement: { lang } }, localStorage: { getItem: (name) => (name === 'sveltia-cms.user' ? user : null) },
    console: { error: () => { page.errors += 1; } } };
  const run = () => runInNewContext(read('form.js'), context);
  if (broken) assert.throws(run, /test/);
  else run();
  return page;
};

test('the file name comes from the address, and a draft with no address cannot be saved', () => {
  const { publish_mode: mode, collections: [{ slug, fields }] } = YAML.parse(read('config.yml'));
  assert.deepEqual(slug, { template: '{{fields.collection | thing_uuid}}', editable: false });
  // Without the last one the CMS skips each check of a draft, and an empty address gets a random file name.
  assert.deepEqual(mode, { type: 'editorial_workflow', allow_incomplete_drafts: false });
  // A Thing with an entry has its address in the list, and the CMS refuses it with this.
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
  for (const name of NAMES) assert.ok(!open({ broken: name }).calls.includes('init'), name);
});

test('the address of an entry that exists stays the one of its file name', () => {
  for (const [lang, letters] of [['en-US', /^[ -~]+$/], ['ar', /[\u0621-\u064a]/]]) {
    const [{ collection: name, validate }] = open({ lang }).registerValidator;
    assert.equal(name, 'things');
    for (const args of [{ data: { collection }, isNew: true, slug: '' }, { data: { collection }, isNew: false, slug: THING },
      // The pattern speaks for these.
      { data: {}, isNew: true, slug: '' }, { data: { collection: 'x' }, isNew: false, slug: THING }]) assert.equal(validate(args), undefined);
    const message = validate({ data: { collection: other }, isNew: false, slug: THING }).collection;
    assert.match(message, letters);
    assert.doesNotMatch(message, /[;:\u2014\u064b-\u065f\u0660-\u0669]/);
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
  // An entry that exists keeps its contact, and values that are in the address stay.
  for (const hash of ['#/collections/things', `#/collections/things/entries/${THING}`, `${FORM}?contact=owner`]) assert.deepEqual(open({ hash }).went, [], hash);
  for (const user of [null, '{}', '{"backendName":"github"}', 'null']) assert.deepEqual([open({ user }).went, open({ user }).errors], [[], 0], user);
  // A broken value leaves the field empty and does not stop the form.
  const broken = open({ user: '{' });
  assert.deepEqual([broken.went, broken.errors, broken.calls.at(-1)], [[], 1, 'init']);
  assert.equal(open({ user: '{"login":"a&b"}' }).went[0][1], `${FORM}?contact=a%26b`);
});
