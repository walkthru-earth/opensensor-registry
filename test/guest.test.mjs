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
  const [{ fields: theirs }] = form.collections;
  const [of, other] = [fields, theirs].map((list) => (name) => list.find((f) => f.name === name));
  assert.deepEqual(of('notes'), other('notes'));
  // The file of an entry has no thing, so only the guest form can call it required.
  assert.deepEqual({ ...of('thing'), required: false }, other('thing'));
  // Only the address may differ, in what the Worker asks for on top of the schema. So its rule, hint and message differ.
  const rest = ({ pattern, hint, hint_localized: local, ...field }) => field;
  assert.deepEqual(rest(of('collection')), rest(other('collection')));
  const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
  const [[rule, message], [loose]] = [of('collection').pattern, other('collection').pattern];
  assert.equal(rule.replace(`thing=${uuid}/`, ''), loose);
  for (const text of [message, of('collection').hint, of('collection').hint_localized.ar]) assert.match(text, /thing/);
  assert.match(message, /lower case[^]*[\u0621-\u064a]/);
  const good = (address) => new RegExp(rule).test(address);
  assert.deepEqual([COLLECTION, `https://data.example.org/thing=${THING}/collection.json`, `https://data.example.org/a/b/thing=${THING}/collection.json`].map(good), [true, true, true]);
  for (const bad of ['https://data.example.org/collection.json', COLLECTION.replace(THING, THING.toUpperCase()), COLLECTION.replace('thing=', 'xthing='),
    COLLECTION.replace('thing=', ''), COLLECTION.replace('/collection', '/x/collection'), `${COLLECTION}?x`, COLLECTION.replace('https', 'http')]) assert.equal(good(bad), false, bad);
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
  // The form with a sign in needs it too, for thing-uuid.js.
  assert.ok(other.includes(`<script type="importmap">${map}</script>`) && other.includes(`script-src 'self' 'sha256-${hash}';`));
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
const open = (lang = 'en-US', hash = '', languages = [lang]) => {
  const real = () => { throw new Error('the real storage was used'); };
  const page = { went: [], history: [], listeners: {}, hooks: {}, parts: {}, reloads: 0, logged: 0 };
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
  const window = {
    addEventListener: listen,
    CMS: {
      registerEventListener: ({ name, handler }) => { page.hooks[name] = handler; },
      registerValidator: ({ collection, validate }) => { page.hooks[collection] = validate; },
    },
  };
  const part = (id) => { page.parts[id] ??= { addEventListener: (name, handler) => { page.parts[id][name] = handler; }, querySelectorAll: () => [] }; return page.parts[id]; };
  for (const name of ['localStorage', 'sessionStorage', 'indexedDB']) Object.defineProperty(window, name, { get: real, configurable: true });
  window.FileSystemFileHandle = class {};
  const navigator = { storage: { getDirectory: real }, language: languages[0], languages };
  const document = { documentElement: { lang }, addEventListener: listen, getElementById: part };
  const history = { state: null, pushState: move, replaceState: move };
  const context = { window, navigator, document, history, location, URL, MutationObserver: class { observe() {} }, console: { error: () => { page.logged += 1; } } };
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
});

test('a browser in a language with no texts here gets English, and the Worker page is not told a language', async () => {
  for (const [languages, now, sent] of [[['de-DE', 'de', 'en'], ['en-US'], null], [['fr'], ['en-US'], null], [[], ['en-US'], null],
    [['en-GB', 'de'], ['en-US'], 'en'], [['en-US', 'ar'], ['en-US'], 'en'], [['en'], ['en-US'], 'en'], [['ar-SA', 'de'], ['ar-SA', 'de'], 'ar-EG']]) {
    // The CMS sets lang of the page to its own language.
    const { page, navigator } = open(languages[0]?.startsWith('ar') ? 'ar' : 'en-US', '', languages);
    assert.deepEqual([...navigator.languages], now);
    assert.equal(navigator.language, now[0]);
    await page.hooks.postSave({ entry: { data: { thing: THING, collection: COLLECTION } } });
    assert.equal(new URLSearchParams(new URL(page.went[0]).hash.slice(1)).get('lang'), sent, languages[0]);
  }
});

test('an address of another Thing is refused before the next page opens', () => {
  const other = COLLECTION.replace(THING, THING.replace('123e', '223e'));
  for (const lang of ['en-US', 'ar']) {
    const { page } = open(lang);
    const ask = (thing, collection) => page.hooks.things({ data: { thing, collection } });
    assert.equal(ask(THING, other).collection, textsOf(lang).guestTexts().other_thing);
    assert.equal(ask(THING, COLLECTION), undefined);
    assert.equal(ask(THING.toUpperCase(), COLLECTION), undefined);
    assert.equal(ask(` ${THING} `, `${other}\n`).collection, textsOf(lang).guestTexts().other_thing);
    assert.equal(ask(` ${THING}`, ` ${COLLECTION} `), undefined);
    // The patterns speak for these.
    for (const [thing, collection] of [['', other], [undefined, undefined], [THING, 'x'], ['123', other]]) assert.equal(ask(thing, collection), undefined);
  }
});

test('half an emoji in the notes does not stop the next page, and spaces around a value are left out', async () => {
  const data = { thing: ` ${THING}`, collection: `${COLLECTION} `, notes: ' a \ud83d b \udf31 c \ud83c\udf31 ' };
  const wanted = { thing: THING, collection: COLLECTION, notes: 'a \ufffd b \ufffd c \ud83c\udf31', lang: 'en' };
  const read = (address) => Object.fromEntries(new URLSearchParams(new URL(address).hash.slice(1)));
  const { page } = await save('en-US', data);
  assert.deepEqual(read(page.went[0]), wanted);
  assert.equal(page.logged, 0);
  // The message has the same link when the event did not come.
  const closed = open();
  closed.page.hooks.things({ data });
  closed.history.replaceState({}, '', `#/collections/things/entries/${THING}`);
  assert.deepEqual(read(closed.page.parts['guest-next'].href), wanted);
});

test('a Save that opens no page says so and keeps the values', async () => {
  const data = { thing: THING, collection: COLLECTION, notes: 'a & b' };
  const next = `https://opensensor-intake.walkthru-earth.workers.dev/guest#thing=${THING}&collection=${encodeURIComponent(COLLECTION)}&notes=a%20%26%20b&lang=en`;
  const broken = { entry: { get data() { throw new Error('test'); } } };
  // The event did not come, the event had an entry that cannot be read, and the browser refused to open the page.
  for (const way of ['none', 'entry', 'refused']) {
    const { page, history, location } = open();
    page.hooks.things({ data });
    if (way === 'entry') await page.hooks.postSave(broken);
    if (way === 'refused') {
      location.assign = () => { throw new Error('test'); };
      await page.hooks.postSave({ entry: { data } });
    }
    history.replaceState({}, '', `#/collections/things/entries/${THING}`);
    history.pushState({}, '', '#/collections/things');
    assert.deepEqual(page.went, [], way);
    assert.equal(page.logged, way === 'none' ? 0 : 1);
    assert.deepEqual([page.parts['nc-root'].hidden, page.parts['guest-note'].hidden, page.parts['guest-failed'].hidden], [true, true, false], way);
    assert.equal(page.parts['guest-next'].href, next);
    assert.ok(location.href.endsWith(`${FORM}?${next.split('#')[1].replace('&lang=en', '')}`), way);
    page.parts['guest-form'].click();
    assert.equal(page.reloads, 1);
  }
  // A Save that worked shows nothing of it, and the arrow of the form is no Save.
  const { page, history } = open();
  page.hooks.things({ data });
  await page.hooks.postSave({ entry: { data } });
  history.replaceState({}, '', `#/collections/things/entries/${THING}`);
  assert.deepEqual([page.went, page.parts['guest-next']], [[next], undefined]);
  const back = open();
  back.page.hooks.things({ data });
  back.history.pushState({}, '', '#/collections/things');
  assert.deepEqual([back.page.went, back.page.parts['guest-next']], [['./'], undefined]);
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
  assert.equal(isMap(undefined), false);
  assert.equal(isMap({ toJS: () => entry }), true);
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
  // The form with a sign in uses guest-entry.js too. It is no link to the other form.
  for (const name of pages) assert.doesNotMatch(readFileSync(join(off, name), 'utf8'), /guest(?!-entry\.js)/, name);

  const on = await site('on', { form: true, guest: true });
  const added = readFileSync(join(on, 'admin/index.html'), 'utf8');
  const start = '    <script src="guest-texts.js"></script>\n    <script src="guest-start.js"></script>\n';
  assert.equal(added.replace(start, ''), read('index.html'));
  assert.ok(added.indexOf(start) > added.indexOf('src="sveltia-cms.js"'));
  assert.equal(readFileSync(join(on, 'index.html'), 'utf8'), readFileSync(join(off, 'index.html'), 'utf8'));
  assert.throws(() => withGuestLink('<body>'), /one end of the body/);
});
