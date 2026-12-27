// The language of the form, docs/languages.md. The real page and script in a small stand in for a browser.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { formList, readLanguages } from '../../scripts/lib/languages.mjs';
import { CONSENTS } from '../src/consent.ts';
import { Element, openPage, settle } from './page.ts';

const languages = readLanguages();
const [en, ar] = ['en', 'ar-EG'].map((tag) => languages.find((l: any) => l.tag === tag)) as any[];
const LIST = JSON.stringify(formList(languages));
const ARABIC = readFileSync(new URL('../public/lang/ar-EG.json', import.meta.url), 'utf8');
const FILES = { '/lang/index.json': LIST, '/lang/ar-EG.json': ARABIC };
const THING = '3f2b9c1e-6a7d-4e58-9b1c-2d4f6a8e0c13';
const COLLECTION = `https://data.example.org/thing=${THING}/collection.json`;
const HASH = 'ab'.repeat(32);
const open = async (options: Parameters<typeof openPage>[0] = {}) => {
  const page = openPage({ files: FILES, ...options });
  await settle();
  return page;
};
const changed = (change: (d: any) => void) => {
  const doc = JSON.parse(ARABIC);
  change(doc);
  return JSON.stringify(doc);
};
const submit = async (page: ReturnType<typeof openPage>, id = 'register') => {
  page.at(id).on.submit({ preventDefault: () => {} });
  await settle();
};
const fillIn = (page: ReturnType<typeof openPage>) => {
  Object.assign(page.at('thing'), { value: THING });
  Object.assign(page.at('collection'), { value: COLLECTION });
  Object.assign(page.at('contact'), { value: 'person@example.org' });
  Object.assign(page.at('notes'), { value: 'On the roof' });
  page.at('consent').checked = true;
  page.widgets.at(-1).callback('token');
};

const [NO_BLOCK, OTHER] = [{ tag: 'pt', name: 'Português', dir: 'ltr' }, { tag: 'zh-TW', name: '中文', dir: 'ltr' }];
for (const [what, hash, browser, tag] of [
  ['a language of the browser', '', ['ar-EG'], 'ar-EG'],
  ['the language alone', '', ['ar'], 'ar-EG'],
  ['another region', '', ['ar-SA'], 'ar-EG'],
  ['a region of a language without one', '', ['pt-BR'], 'pt'],
  ['the first language there is', '', ['fr-FR', 'AR', 'en'], 'ar-EG'],
  ['English before Arabic', '', ['fr', 'en-GB', 'ar'], 'en'],
  ['a browser with no known language', '', ['fr', 'arz'], 'en'],
  ['a browser that names none', '', [], 'en'],
  ['the link before the browser', '#lang=ar', ['en'], 'ar-EG'],
  ['a tag as some phones write it', '#lang=ar_EG', ['en'], 'ar-EG'],
  ['another region as some phones write it', '', ['ar_SA'], 'ar-EG'],
  ['the whole tag in the link', '#lang=AR-eg', ['en'], 'ar-EG'],
  ['English in the link', '#lang=en', ['ar'], 'en'],
  ['an unknown language in the link', '#lang=fr', ['ar'], 'en'],
  ['an empty language in the link', '#lang=', ['ar'], 'en'],
  ['a hostile language in the link', `#lang=${encodeURIComponent('../v1/x?<img src=x>')}`, ['ar'], 'en'],
  ['a key of every object in the link', '#lang=__proto__', ['ar'], 'en'],
] as [string, string, string[], string][]) {
  test(`the form starts with ${what}`, async () => {
    // The Portuguese file has the consent text of nobody, so it is made up here only.
    const portuguese = changed((d) => { d.consent.version = '2026-12-25-pt'; });
    const page = await open({ hash, languages: browser, files: { ...FILES, '/lang/index.json': JSON.stringify([...JSON.parse(LIST), OTHER, NO_BLOCK]), '/lang/pt.json': portuguese } });
    assert.deepEqual([page.html.attributes.lang, page.at('language').value], [tag, tag]);
    // Only the list and the file of a language in it were asked for, and nothing of the link is on the page.
    assert.deepEqual(page.addresses, ['/', '/lang/index.json', ...(tag === 'en' ? [] : [`/lang/${tag}.json`])]);
    assert.ok(!page.root.textContent.includes('<img'));
  });
}

test('each text of the page is in the language, with its direction and title', async () => {
  const page = await open({ languages: ['ar'] });
  assert.deepEqual([page.html.attributes.lang, page.html.attributes.dir, page.title()], ['ar-EG', 'rtl', ar.form.page_title]);
  for (const element of page.root.all.filter((e) => e.dataset.text)) {
    const [group, key] = element.dataset.text.split('.');
    const pieces = ar[group][key].split(/\{[a-z_]+\}/);
    for (const piece of pieces) assert.ok(element.textContent.includes(piece), key);
    // No placeholder is left, and what stands at one runs left to right.
    assert.doesNotMatch(element.textContent, /[{}]/);
    const slots = element.childNodes.filter((n): n is Element => n instanceof Element);
    assert.equal(slots.length, pieces.length - 1, key);
    for (const slot of slots) assert.equal(slot.attributes.dir, 'ltr', key);
    assert.deepEqual([element.attributes.lang, element.attributes.dir], [undefined, undefined], key);
  }
  assert.equal(page.at('collection-hint').textContent.includes(`/thing=<${ar.form.thing}>/collection.json`), true);
  // The menu has the own name of each language.
  assert.deepEqual(page.at('language').all.map((o: any) => [o.value, o.textContent, o.attributes.lang, o.attributes.dir]), [['en', 'English', 'en', 'ltr'], ['ar-EG', 'العربية', 'ar-EG', 'rtl']]);
  assert.equal(page.at('languages').hidden, false);
  // And back, with nothing lost.
  const english = openPage();
  page.choose('en');
  await settle();
  assert.equal(page.at('register').textContent, english.at('register').textContent.replace(english.at('receipt').textContent, page.at('receipt').textContent));
  assert.deepEqual([page.html.attributes.lang, page.html.attributes.dir, page.title()], ['en', 'ltr', en.form.page_title]);
});

test('a change of the language keeps what was typed and the receipt, and clears the tick and the token', async () => {
  const page = await open();
  fillIn(page);
  const receipt = page.at('receipt').textContent;
  assert.match(receipt, /^osr_[\w-]{43}$/);
  page.choose('ar-EG');
  await settle();
  assert.deepEqual(['thing', 'collection', 'contact', 'notes'].map((id) => page.at(id).value), [THING, COLLECTION, 'person@example.org', 'On the roof']);
  assert.deepEqual([page.at('receipt').textContent, page.at('consent').checked], [receipt, false]);
  assert.deepEqual([page.widgets.map((w) => w.language), page.removed], [['en', 'ar-eg'], [0]]);
  // The old token is gone, and the person did not read the new consent text.
  await submit(page);
  assert.equal(page.sent.length, 0);
  assert.deepEqual(['consent-error', 'token-error', 'thing-error', 'message'].map((id) => page.at(id).textContent), [ar.form.wrong_consent, ar.form.wrong_token, '', ar.form.say_correct]);
  // The same language again changes nothing.
  page.at('consent').checked = true;
  page.choose('ar-EG');
  await settle();
  assert.deepEqual([page.at('consent').checked, page.widgets.length], [true, 2]);
  // Nothing of the person got into an address.
  assert.deepEqual(page.addresses, ['/', '/lang/index.json', '/lang/ar-EG.json']);
});

test('a link of the app keeps its hash and its notices in each language', async () => {
  const hash = `#thing=${THING}&collection=${encodeURIComponent(COLLECTION)}&receipt_hash=${HASH}&lang=ar`;
  const page = await open({ hash });
  assert.deepEqual([page.at('from-app').hidden, page.at('from-app').textContent, page.at('own-copy').hidden, page.at('bad-link').hidden], [false, ar.form.from_app, true, true]);
  page.choose('en');
  await settle();
  assert.deepEqual([page.at('from-app').hidden, page.at('from-app').textContent, page.at('own-copy').hidden], [false, en.form.from_app, true]);
  fillIn(page);
  await submit(page);
  const body = JSON.parse(page.sent[0].body);
  assert.deepEqual([body.receipt_hash, body.receipt, 'lang' in body], [HASH, undefined, false]);
  assert.ok(page.addresses.every((address) => !address.includes(HASH) && !address.includes(THING)));
  const bad = await open({ hash: '#receipt_hash=x&lang=ar' });
  assert.deepEqual([bad.at('bad-link').hidden, bad.at('bad-link').textContent], [false, ar.form.bad_link]);
});

test('each version is sent with the text that was on screen', async () => {
  const page = await open({ api: () => ({ state: 'waiting' }) });
  const shown = [];
  for (const [tag, language] of [['en', en], ['ar-EG', ar], ['en', en]] as [string, any][]) {
    page.choose(tag);
    await settle();
    fillIn(page);
    await submit(page);
    const { consent } = JSON.parse(page.sent.at(-1).body);
    shown.push(consent);
    // The block as the page shows it has the hash that was approved for the version that was sent.
    const block: Record<string, string> = { version: consent };
    for (const element of page.root.all) {
      const [group, key] = (element.dataset.text ?? '').split('.');
      if (group === 'consent') block[key] = element.childNodes.map((n) => (n instanceof Element ? `{${n.dataset.slot}}` : n.data)).join('');
    }
    const hash = createHash('sha256').update(JSON.stringify(Object.entries(block).sort(([a], [b]) => (a < b ? -1 : 1)))).digest('hex');
    assert.equal(hash, CONSENTS[consent]);
    assert.equal(page.at('message').textContent, language.form.state_waiting);
  }
  assert.deepEqual(shown, ['2026-12-25', '2026-12-25-ar-EG', '2026-12-25']);
});

test('the state, its link and each error change with the language', async () => {
  let answer: object = {};
  const page = await open({ api: () => answer });
  const show = async (next: object) => {
    answer = next;
    page.at('own-thing').value = THING;
    page.at('own-receipt').value = `osr_${'A'.repeat(43)}`;
    page.choose('en');
    await submit(page, 'manage');
    const before = page.at('message').textContent;
    page.choose('ar-EG');
    await settle();
    return [before, page.at('message').textContent];
  };
  for (const state of ['waiting', 'review', 'listed', 'outdated', 'replaced', 'refused', 'removing']) {
    assert.deepEqual(await show({ state }), [en, ar].map((l) => l.form[`state_${state}`]));
  }
  assert.deepEqual(await show({ state: 'waiting', second_look: true }), [en, ar].map((l) => l.form.state_second_look));
  // A state nobody knows never reaches the page.
  assert.deepEqual(await show({ state: '<b>' }), [en, ar].map((l) => l.form.say_done));
  const pull = 'https://github.com/walkthru-earth/opensensor-registry/pull/7';
  await show({ state: 'review', pull_url: pull });
  assert.deepEqual([page.at('pull').hidden, page.at('pull').href, page.at('pull').textContent], [false, pull, ar.form.pull_link]);
  for (const [error, key] of [['origin', 'origin'], ['challenge', 'challenge'], ['not found', 'not_found'], ['registered', 'registered'], ['in_review', 'in_review'], ['slow', 'slow'], ['full', 'full'], ['try again later', 'other'], ['toString', 'other']]) {
    const answers = openPage({ files: FILES, languages: ['ar'], api: () => Response.json({ error }, { status: 400 }) });
    await settle();
    answers.at('own-thing').value = THING;
    answers.at('own-receipt').value = `osr_${'A'.repeat(43)}`;
    await submit(answers, 'manage');
    assert.equal(answers.at('message').textContent, ar.form[`error_${key}`]);
  }
  // A placeholder in a message is an element of its own, and the address in it names the Thing id in the language.
  page.at('collection').value = 'x';
  page.at('own-receipt').value = 'x';
  await submit(page);
  const codes = page.at('collection-error').childNodes.filter((n: any) => n instanceof Element);
  assert.deepEqual(codes.map((c: any) => [c.name, c.attributes.dir, c.textContent]), [['code', 'ltr', `/thing=<${ar.form.thing}>/collection.json`], ['code', 'ltr', '@']]);
  await submit(page, 'manage');
  assert.deepEqual(page.at('message').all.map((c: any) => [c.name, c.attributes.dir, c.textContent]), [['code', 'ltr', 'osr_']]);
});

test('a file that does not load keeps the language on screen, and the person is told', async () => {
  for (const file of [undefined, '{', 'null', '[]', '{"consent":{"version":"2026-12-25-ar-EG"}}', () => { throw new Error('offline'); }]) {
    const page = await open({ files: { ...FILES, '/lang/ar-EG.json': file } });
    fillIn(page);
    page.choose('ar-EG');
    await settle();
    assert.deepEqual([page.html.attributes.lang, page.at('language').value, page.at('consent').checked, page.at('language-error').textContent, page.widgets.length], ['en', 'en', true, en.form.error_other, 1]);
    page.choose('en');
    await settle();
    assert.equal(page.at('language-error').textContent, '');
    // At the start nobody asked for it, so nothing is said.
    const start = await open({ languages: ['ar'], files: { ...FILES, '/lang/ar-EG.json': file } });
    assert.deepEqual([start.html.attributes.lang, start.at('language-error').textContent], ['en', '']);
  }
  // Without a list, or with one that is wrong, there is no menu and the page is in English.
  for (const list of [undefined, '{}', '[]', '[null]', JSON.stringify([JSON.parse(LIST)[1]]), JSON.stringify([JSON.parse(LIST)[0], { tag: '../x', name: 'x', dir: 'ltr' }, { tag: 'fr', name: 'x', dir: 'up' }])]) {
    const page = await open({ languages: ['ar'], files: { ...FILES, '/lang/index.json': list } });
    assert.deepEqual([page.at('languages').hidden, page.html.attributes.lang, page.addresses], [true, 'en', ['/', '/lang/index.json']]);
  }
});

test('a file that takes more than 10 seconds is given up', async () => {
  const page = await open({ files: { ...FILES, '/lang/ar-EG.json': new Promise(() => {}) } });
  page.choose('ar-EG');
  await settle();
  assert.deepEqual(page.limits.map(({ ms }) => ms), [10_000, 10_000]);
  assert.equal(page.at('language').value, 'ar-EG');
  page.limits[1].end();
  await settle();
  assert.deepEqual([page.html.attributes.lang, page.at('language').value, page.at('language-error').textContent], ['en', 'en', en.form.error_other]);
});

test('a consent version that the Worker refuses asks for a new page, and not for a tick that is there', async () => {
  const page = await open({ languages: ['ar'], api: () => Response.json({ error: 'input', fields: ['consent'] }, { status: 400 }) });
  fillIn(page);
  await submit(page);
  assert.equal(page.sent.length, 1);
  assert.equal(page.at('consent-error').textContent, ar.form.wrong_receipt);
  // Another language clears the tick, so then the tick is what is missing.
  page.choose('en');
  await settle();
  assert.equal(page.at('consent-error').textContent, en.form.wrong_consent);
});

test('a browser does not bring back an old tick or an old choice after a reload', () => {
  const page = openPage();
  for (const id of ['consent', 'language']) assert.equal(page.at(id).attributes.autocomplete, 'off', id);
});

test('an older answer never replaces a newer choice', async () => {
  for (const good of [true, false]) {
    let answer: (file: string) => void = () => {};
    const slow = new Promise<string>((done) => { answer = done; });
    const page = await open({ files: { ...FILES, '/lang/ar-EG.json': slow } });
    page.choose('ar-EG');
    page.choose('en');
    fillIn(page);
    answer(good ? ARABIC : '{');
    await settle();
    assert.deepEqual([page.html.attributes.lang, page.at('language').value, page.at('consent').checked, page.at('language-error').textContent], ['en', 'en', true, '']);
  }
});

test('a hostile language file gives text only, and what does not fit is in English and says so', async () => {
  const text = '<img src=x onerror=alert(1)>';
  const file = changed((d) => {
    d.form.send.text = text;
    d.form.intro.en = 'Old';
    d.form.collection_hint.text = 'x {path} {path}';
    d.form.thing_hint.text = 'x {id} {constructor}';
    d.form.contact_hint.text = { toString: 'x' };
    d.form.notes_hint = 'x';
    d.form.receipt_text.text = ' ';
    delete d.form.manage_text;
    d.form.wrong_thing.en = 'Old';
  });
  const page = await open({ languages: ['ar'], files: { ...FILES, '/lang/ar-EG.json': file } });
  const send = page.root.all.find((e) => e.dataset.text === 'form.send')!;
  assert.deepEqual([send.textContent, send.all.length], [text, 0]);
  for (const key of ['intro', 'collection_hint', 'thing_hint', 'contact_hint', 'notes_hint', 'receipt_text', 'manage_text']) {
    const element = page.root.all.find((e) => e.dataset.text === `form.${key}`)!;
    assert.ok(element.textContent.startsWith(en.form[key].split('{')[0]), key);
    assert.deepEqual([element.attributes.lang, element.attributes.dir], ['en', 'ltr'], key);
  }
  await submit(page);
  assert.deepEqual([page.at('thing-error').textContent, page.at('thing-error').attributes.lang], [en.form.wrong_thing, 'en']);
  page.choose('en');
  await settle();
  assert.deepEqual([page.at('thing-error').attributes.lang, page.at('thing-hint').attributes.dir], [undefined, undefined]);
});

test('the consent text is never a mix of two languages', async () => {
  for (const change of [
    (d: any) => { d.consent.agree.en = 'Old'; }, (d: any) => { delete d.consent.licence; }, (d: any) => { d.consent.responsible.text = 'x'; },
    (d: any) => { delete d.consent.version; }, (d: any) => { d.consent.version = '2026-12-24-ar-EG'; }, (d: any) => { d.consent.version = '2026-12-25'; }, (d: any) => { d.consent.version = ['2026-12-25-ar-EG']; },
  ]) {
    const page = await open({ languages: ['ar'], files: { ...FILES, '/lang/ar-EG.json': changed(change) } });
    assert.deepEqual([page.html.attributes.lang, page.at('consent').dataset.version, page.root.textContent.includes(ar.form.title)], ['en', '2026-12-25', false]);
  }
});

test('the page stores nothing in the browser and never writes HTML', () => {
  const script = readFileSync(new URL('../public/form.js', import.meta.url), 'utf8');
  assert.doesNotMatch(script, /localStorage|sessionStorage|indexedDB|cookie|innerHTML|outerHTML|insertAdjacent|document\.write|DOMParser|console\./);
});
