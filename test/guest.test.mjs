// The form without an account, admin/guest.html. Runs offline. What a browser does with it is in docs/cms.md.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { runInNewContext } from 'node:vm';
import YAML from 'yaml';
import { build } from '../scripts/build.mjs';
import { withGuestLink } from '../scripts/lib/admin.mjs';
import { readLanguages } from '../scripts/lib/languages.mjs';
import { ROOT } from '../scripts/lib/spec.mjs';

const admin = join(ROOT, 'admin');
const read = (path) => readFileSync(join(admin, path), 'utf8');
const scratch = mkdtempSync(join(tmpdir(), 'guest-test-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

const THING = '123e4567-e89b-12d3-a456-426614174000';
const COLLECTION = `https://data.example.org/thing=${THING}/collection.json`;
const FORM = '#/collections/things/new';
const textsOf = (lang) => {
  const window = {};
  runInNewContext(read('guest-texts.js'), { window, document: { documentElement: { lang } } });
  return window;
};

test('the form without an account has the rules and the look of the other one, and asks for no contact', () => {
  const [guest, form] = ['guest.yml', 'config.yml'].map((path) => YAML.parse(read(path)));
  for (const key of ['app_title', 'logo', 'theme', 'media_folder']) assert.deepEqual(guest[key], form[key], key);
  assert.deepEqual(guest.backend, { name: 'test-repo' });
  assert.equal(guest.editor.assistant, false);
  assert.equal(guest.publish_mode, undefined);
  const [{ fields }] = guest.collections;
  assert.deepEqual(fields.map((f) => f.name), ['thing', 'collection', 'notes']);
  const [{ fields: theirs, slug }] = form.collections;
  for (const name of ['collection', 'notes']) assert.deepEqual(fields.find((f) => f.name === name), theirs.find((f) => f.name === name));
  assert.deepEqual(fields[0].pattern, slug.pattern);
  for (const option of ['label_localized', 'hint_localized']) assert.match(fields[0][option].ar, /[\u0621-\u064a]/);
  assert.equal([guest.collections[0].slug, guest.collections[0].name].join(), '{{fields.thing}},things');
});

test('the page without an account talks to no other host, and runs the same copy of the CMS', () => {
  const [html, other, cms] = [read('guest.html'), read('index.html'), read('sveltia-cms.js')];
  const policy = Object.fromEntries(/http-equiv="Content-Security-Policy"\s+content="([^"]*)"/.exec(html)[1].split('; ').map((part) => {
    const [name, ...values] = part.split(' ');
    return [name, values.join(' ')];
  }));
  const map = /<script type="importmap">([^<]*)<\/script>/.exec(html)[1];
  const hash = createHash('sha256').update(map).digest('base64');
  assert.equal(policy['default-src'], "'self'");
  assert.equal(policy['script-src'], `'self' 'sha256-${hash}'`);
  assert.equal(policy['connect-src'], "'self' blob: data:");
  assert.equal(policy['form-action'], "'none'");
  assert.doesNotMatch(Object.values(policy).join(' '), /https?:/);

  // The CMS skips an event listener when this import fails, and then Save would lead nowhere.
  const version = /[,{]immutable:`\^([0-9.]+)`/.exec(cms)[1];
  assert.match(cms, /`immutable`,`dist\/immutable\.es\.js`/);
  assert.deepEqual(JSON.parse(map), { imports: { [`https://unpkg.com/immutable@${version}/dist/immutable.es.js`]: './guest-entry.js' } });

  const same = (pattern) => assert.equal(pattern.exec(html)[0], pattern.exec(other)[0]);
  same(/integrity="[^"]*"/);
  same(/Sveltia CMS [0-9.]+,/);
  same(/<style>[^]*?<\/style>/);
  assert.equal(/cms@[0-9.]+/.exec(read('guest.yml'))[0], /cms@[0-9.]+/.exec(read('config.yml'))[0]);
  // guest.js must run before the CMS, or the CMS sees the sign in of the other form.
  const scripts = [...html.matchAll(/<script\s+([^>]*)>/g)].map(([, text]) => text).filter((text) => text.includes('src='));
  assert.deepEqual(scripts.map((text) => /src="([^"]*)"/.exec(text)[1]), ['locales.js', 'guest-texts.js', 'guest.js', 'sveltia-cms.js']);
  for (const text of scripts) assert.doesNotMatch(text, /async|defer|type=/);
});

// Runs guest.js with a stand in for the browser.
const open = (lang = 'en-US', hash = '') => {
  const real = () => { throw new Error('the real storage was used'); };
  const page = { went: [], history: [], listeners: {}, hooks: {}, reloads: 0 };
  const location = {
    href: `https://site.example/admin/guest.html${hash}`,
    assign: (to) => page.went.push(to),
    reload: () => { page.reloads += 1; },
  };
  const move = (state, title, to) => {
    page.history.push(to);
    if (to) location.href = new URL(to, location.href).href;
  };
  const listen = (name, handler) => { page.listeners[name] = handler; };
  const window = { addEventListener: listen, CMS: { registerEventListener: ({ name, handler }) => { page.hooks[name] = handler; } } };
  for (const name of ['localStorage', 'sessionStorage', 'indexedDB']) Object.defineProperty(window, name, { get: real, configurable: true });
  window.FileSystemFileHandle = class {};
  const navigator = { storage: { getDirectory: real } };
  const document = { documentElement: { lang }, addEventListener: listen, getElementById: () => ({ addEventListener() {} }) };
  const history = { state: null, pushState: move, replaceState: move };
  const context = { window, navigator, document, history, location, URL, MutationObserver: class { observe() {} } };
  runInNewContext(read('guest-texts.js'), context);
  runInNewContext(read('guest.js'), context);
  page.listeners.DOMContentLoaded();
  return { page, window, navigator, history, location };
};
const save = async (lang, data) => {
  const all = open(lang);
  await all.page.hooks.postSave({ entry: { data } });
  return all;
};

test('the CMS of a guest gets a storage of its own and never the real one', () => {
  const { window, navigator } = open();
  assert.deepEqual(JSON.parse(window.localStorage.getItem('sveltia-cms.user')), { backendName: 'test-repo' });
  window.localStorage.setItem('a', 1);
  assert.equal(window.localStorage.getItem('a'), '1');
  assert.equal(window.localStorage.length, 3);
  assert.equal(window.localStorage.key(2), 'a');
  window.localStorage.removeItem('a');
  assert.equal(window.localStorage.getItem('a'), null);
  assert.equal(window.sessionStorage.length, 0);
  assert.deepEqual([window.indexedDB, window.FileSystemFileHandle, navigator.storage], [undefined, undefined, undefined]);
  assert.equal(open().window.localStorage.getItem('a'), null);
});

test('Save opens the page of the Worker with the values in the fragment, once', async () => {
  const notes = 'roof & garden + 100% #1 =\nجهاز';
  const { page, history, location } = await save('ar', { thing: THING.toUpperCase(), collection: COLLECTION, notes });
  assert.equal(page.went.length, 1);
  const url = new URL(page.went[0]);
  assert.equal(url.origin + url.pathname + url.search, 'https://opensensor-intake.walkthru-earth.workers.dev/guest');
  const sent = { thing: THING, collection: COLLECTION, notes, lang: 'ar-EG' };
  assert.deepEqual(Object.fromEntries(new URLSearchParams(url.hash.slice(1))), sent);
  // A reader that does not take + for a space gets the same.
  assert.deepEqual(Object.fromEntries(url.hash.slice(1).split('&').map((part) => part.split('=').map(decodeURIComponent))), sent);
  // Back shows the form with the values.
  assert.ok(location.href.includes(`guest.html${FORM}?thing=${THING}&collection=`));
  // The CMS then closes the form. That must not take the place of the page that opens.
  history.pushState({}, '', '#/collections/things');
  assert.equal(page.went.length, 1);

  const plain = await save('en-US', { thing: THING, collection: COLLECTION, notes: '  ' });
  assert.equal(plain.page.went[0], `https://opensensor-intake.walkthru-earth.workers.dev/guest#thing=${THING}&collection=${encodeURIComponent(COLLECTION)}&lang=en`);
  assert.match((await save('de', { thing: THING, collection: COLLECTION })).page.went[0], /&lang=en$/);
});

test('a guest sees only the form, and each way out of it leads to the start page', () => {
  assert.deepEqual(open().page.history, [FORM]);
  assert.deepEqual(open('en', '#/settings').page.history, [FORM]);
  assert.deepEqual(open('en', `${FORM}?thing=x`).page.history, []);
  const { page, history, location } = open();
  history.replaceState({}, '');
  history.pushState({}, '', `${FORM}?notes=x`);
  assert.deepEqual(page.went, []);
  history.pushState({}, '', '#/collections/things');
  assert.deepEqual(page.went, ['./']);
  assert.ok(location.href.endsWith('?notes=x'));
  const typed = open();
  typed.location.href = 'https://site.example/admin/guest.html#/settings';
  typed.page.listeners.hashchange();
  assert.deepEqual(typed.page.went, ['./']);
  typed.page.listeners.pageshow({ persisted: false });
  assert.equal(typed.page.reloads, 0);
  typed.page.listeners.pageshow({ persisted: true });
  assert.equal(typed.page.reloads, 1);
});

test('the stand in for Immutable.js gives the entry as it is', async () => {
  const { fromJS, isMap } = await import('../admin/guest-entry.js');
  const entry = { data: { thing: THING } };
  assert.equal(fromJS(entry), entry);
  assert.equal(isMap(entry), false);
});

test('each language of the CMS here has all texts of the form without an account', () => {
  const { GUEST_TEXTS: texts } = textsOf('en');
  const names = readdirSync(join(admin, 'locales')).map((file) => file.replace(/\.json$/, ''));
  assert.deepEqual(Object.keys(texts).sort(), ['en', ...names].sort());
  const languages = readLanguages();
  for (const [name, block] of Object.entries(texts)) {
    assert.deepEqual(Object.keys(block), Object.keys(texts.en), name);
    for (const [key, text] of Object.entries(block)) assert.match(text, /^[^<>&@\u064b-\u065f\u0660-\u0669—;:]+$/, `${name} ${key}`);
    // The Worker page knows this language.
    assert.equal(languages.find((l) => l.tag === block.lang)?.dir, block.dir, name);
    assert.ok(block.note.includes(block.save), name);
    if (name !== 'en') assert.equal(block.save, JSON.parse(read(`locales/${name}.json`)).save);
  }
  for (const [lang, tag] of [['en-US', 'en'], ['ar', 'ar-EG'], ['ar-SA', 'ar-EG'], ['de', 'en'], ['', 'en']]) assert.equal(textsOf(lang).guestTexts().lang, tag, lang);
});

test('the start page links to the form without an account only when the switch is on', async () => {
  const things = join(scratch, 'things');
  mkdirSync(things);
  const site = async (name, options) => {
    const out = join(scratch, name);
    await build({ things, out, admin, now: '2026-01-01T00:00:00.000Z', options: { fetcher: async () => new Response('', { status: 404 }), waitMs: 0 }, ...options });
    return out;
  };
  const off = await site('off', { form: true });
  assert.equal(readFileSync(join(off, 'admin/index.html'), 'utf8'), read('index.html'));
  const pages = readdirSync(off, { recursive: true }).filter((name) => name.endsWith('.html') && name !== join('admin', 'guest.html'));
  assert.ok(pages.length > 2);
  for (const name of pages) assert.doesNotMatch(readFileSync(join(off, name), 'utf8'), /guest/, name);

  const on = await site('on', { form: true, guest: true });
  const added = readFileSync(join(on, 'admin/index.html'), 'utf8');
  const start = '    <script src="guest-texts.js"></script>\n    <script src="guest-start.js"></script>\n';
  assert.equal(added.replace(start, ''), read('index.html'));
  assert.ok(added.indexOf(start) > added.indexOf('src="sveltia-cms.js"'));
  assert.equal(readFileSync(join(on, 'index.html'), 'utf8'), readFileSync(join(off, 'index.html'), 'utf8'));
  assert.throws(() => withGuestLink('<body>'), /one end of the body/);
});
