// The Thing UUID field of the form with a GitHub sign in, admin/thing-uuid.js. Runs offline. What a browser does with it is in docs/cms.md.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import YAML from 'yaml';
import { ROOT } from '../scripts/lib/spec.mjs';

const read = (path) => readFileSync(join(ROOT, 'admin', path), 'utf8');
const THING = '123e4567-e89b-12d3-a456-426614174000';
const collection = `https://data.example.org/thing=${THING}/collection.json`;
const other = collection.replace('123e', '223e');

const open = (lang = 'en-US', hash = '#/collections/things/new', broken) => {
  const page = { calls: [], shown: undefined };
  const add = (name) => (...args) => {
    if (name === broken) throw new Error('test');
    page.calls.push(name);
    page[name] = args;
  };
  const window = { CMS: Object.fromEntries(['registerValidator', 'registerEventListener', 'registerCustomFormat', 'init'].map((name) => [name, add(name)])) };
  const document = {
    documentElement: { lang, toggleAttribute: (name, on) => { page.shown = on; } },
    createElement: () => ({}),
    head: { append: (style) => { page.style = style.textContent; } },
  };
  const run = () => runInNewContext(read('thing-uuid.js'), { window, document, location: { hash }, MutationObserver: class { observe() {} } });
  if (broken) assert.throws(run, /test/);
  else run();
  return page;
};
const plain = (value) => value && JSON.parse(JSON.stringify(value));

test('the file name comes from the field, and a draft with no UUID cannot be saved', () => {
  const { publish_mode: mode, collections: [{ slug, fields }] } = YAML.parse(read('config.yml'));
  assert.deepEqual(slug, { template: '{{fields.thing}}', editable: false });
  // Without the last one the CMS skips each validator for a draft, and an empty UUID gets a random file name.
  assert.deepEqual(mode, { type: 'editorial_workflow', allow_incomplete_drafts: false });
  assert.equal(fields[0].name, 'thing');
});

test('the CMS starts only after thing-uuid.js has done all its work', () => {
  const html = read('index.html');
  assert.ok(html.indexOf('<template id="CMS_MANUAL_INIT"></template>') < html.indexOf('src="sveltia-cms.js"'));
  assert.ok(html.includes('<template id="CMS_MANUAL_INIT"></template>'));
  assert.match(read('sveltia-cms.js'), /window\.CMS_MANUAL_INIT&&/);
  const names = ['registerValidator', 'registerEventListener', 'registerCustomFormat'];
  assert.deepEqual(open().calls, [...names, 'init']);
  for (const name of names) assert.ok(!open('en', '', name).calls.includes('init'), name);
});

test('a new entry needs a UUID and the address of that Thing, and an old one the address of its file name', () => {
  for (const lang of ['en-US', 'ar']) {
    const [{ collection: name, validate }] = open(lang).registerValidator;
    assert.equal(name, 'things');
    const letters = lang === 'ar' ? /[\u0621-\u064a]/ : /^[ -~]+$/;
    const bad = (field, args) => {
      const answer = plain(validate(args));
      assert.deepEqual(Object.keys(answer ?? {}), [field], JSON.stringify(args));
      assert.match(answer[field], letters);
      assert.doesNotMatch(answer[field], /[;:\u2014\u064b-\u065f\u0660-\u0669]/);
    };
    for (const thing of [THING, THING.toUpperCase(), ` ${THING} `]) assert.equal(validate({ data: { thing, collection }, isNew: true, slug: '' }), undefined);
    for (const thing of [undefined, null, '', ' ']) bad('thing', { data: { thing, collection }, isNew: true, slug: '' });
    for (const address of [undefined, other, collection.toUpperCase(), collection.replace(`thing=${THING}/`, '')]) bad('collection', { data: { thing: THING, collection: address }, isNew: true, slug: '' });
    assert.equal(validate({ data: { collection }, isNew: false, slug: THING }), undefined);
    // What is in the hidden field of an old entry does not count.
    assert.equal(validate({ data: { thing: 'x', collection }, isNew: false, slug: THING }), undefined);
    bad('collection', { data: { thing: THING, collection: other }, isNew: false, slug: THING });
  }
});

test('the UUID is out of the file, and a Thing that has an entry is not saved again', async () => {
  const [{ name, handler }] = open().registerEventListener;
  assert.equal(name, 'preSave');
  const { isMap } = await import('../admin/guest-entry.js');
  const run = (data, slug, newRecord) => {
    const result = handler({ entry: { data, slug, newRecord } });
    assert.ok(isMap(result));
    return plain(result.toJS());
  };
  const rest = { collection, contact: 'octocat', notes: 'roof' };
  const typed = { thing: THING.toUpperCase(), ...rest };
  assert.deepEqual(run(typed, THING, true), rest);
  assert.equal(typed.thing, THING.toUpperCase());
  assert.deepEqual(run(rest, THING, false), rest);
  assert.deepEqual(run({ thing: '', ...rest }, THING, false), rest);
  for (const slug of [`${THING}-1`, 'a1b2c3', undefined]) assert.throws(() => run(typed, slug, true), /already has an entry/);
});

test('no file is written when the listener was skipped', () => {
  const [name, extension, { toFile, fromFile }] = open().registerCustomFormat;
  assert.deepEqual([name, extension, fromFile], ['yaml', 'yaml', undefined]);
  const tools = { serialize: YAML.stringify };
  assert.equal(toFile({ collection, contact: 'octocat' }, tools), `collection: ${collection}\ncontact: octocat\n`);
  for (const thing of [THING, '', undefined]) assert.throws(() => toFile({ thing, collection }, tools), /was not saved/);
});

test('only a new entry shows the field', () => {
  for (const [hash, shown] of [['#/collections/things/new', true], ['#/collections/things/new?notes=x', true], [`#/collections/things/entries/${THING}`, false], ['#/collections/things', false], ['', false]]) assert.equal(open('en', hash).shown, shown, hash);
  assert.match(open().style, /html:not\(\[data-new-thing\]\) \[data-key-path="thing"\] \{ display: none; \}/);
});
