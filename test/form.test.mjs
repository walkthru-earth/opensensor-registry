// The form with a GitHub sign in, admin/form.js. Runs offline. What a browser does with it is in docs/cms.md.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { constants, runInNewContext } from 'node:vm';
import YAML from 'yaml';
import { ROOT } from '../scripts/lib/spec.mjs';

const read = (path) => readFileSync(join(ROOT, 'admin', path), 'utf8');
const THING = '123e4567-e89b-12d3-a456-426614174000';
const collection = `https://data.example.org/thing=${THING}/collection.json`;
const other = collection.replace('123e', '223e');
const FORM = '#/collections/things/new';
const NAMES = ['registerStringTransformation', 'registerValidator', 'registerEventListener'];

const open = ({ lang = 'en-US', hash = FORM, user = '{"token":"made-up","login":"octocat"}', broken, folder = 'admin' } = {}) => {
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
  const run = () => runInNewContext(read('form.js'), context, { filename: join(ROOT, folder, 'form.js'), importModuleDynamically: constants.USE_MAIN_CONTEXT_DEFAULT_LOADER });
  if (broken) assert.throws(run, /test/);
  else run();
  return page;
};

test('the file name comes from the address, and a draft with no address cannot be saved', () => {
  const { publish_mode: mode, collections: [{ slug, fields }] } = YAML.parse(read('config.yml'));
  assert.deepEqual(slug, { template: '{{fields.collection | thing_uuid}}', editable: false });
  // Without the last one the CMS skips each check of a draft, and an empty address gets a random file name.
  assert.deepEqual(mode, { type: 'editorial_workflow', allow_incomplete_drafts: false });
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

const letters = { 'en-US': /^[ -~]+$/, ar: /[\u0621-\u064a]/ };
const fine = (message, lang) => {
  assert.match(message, letters[lang]);
  assert.doesNotMatch(message, /[;:\u2014\u064b-\u065f\u0660-\u0669]/);
};

test('the address of an entry that exists stays the one of its file name', async () => {
  for (const lang of ['en-US', 'ar']) {
    const [{ collection: name, validate }] = open({ lang }).registerValidator;
    assert.equal(name, 'things');
    for (const args of [{ data: { collection }, isNew: true, slug: '' }, { data: { collection }, isNew: false, slug: THING },
      // The pattern speaks for these.
      { data: {}, isNew: true, slug: '' }, { data: { collection: 'x' }, isNew: false, slug: THING }]) assert.equal(await validate(args), undefined);
    fine((await validate({ data: { collection: other }, isNew: false, slug: THING })).collection, lang);
    // The CMS skips its listeners without guest-entry.js, so nothing may be saved then.
    const [{ validate: alone }] = open({ lang, folder: 'docs' }).registerValidator;
    fine((await alone({ data: { collection }, isNew: true, slug: '' })).collection, lang);
  }
});

test('a Thing that has an entry is not saved again', () => {
  for (const lang of ['en-US', 'ar']) {
    const [{ name, handler }] = open({ lang }).registerEventListener;
    assert.equal(name, 'preSave');
    const run = (slug, address = collection) => handler({ entry: { data: { collection: address }, slug } });
    assert.equal(run(THING), undefined);
    for (const [slug, address] of [[`${THING}-1`], ['a1b2c3'], [undefined], [THING, other]]) {
      assert.throws(() => run(slug, address), (error) => { fine(error.message, lang); return true; });
    }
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
