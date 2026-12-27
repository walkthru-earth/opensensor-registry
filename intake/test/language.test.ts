// The language of the page for guests, docs/languages.md. The real page and script in a small stand in for a browser.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { listOf, readLanguages } from '../../scripts/lib/languages.mjs';
import { Element, openPage, settle } from './page.ts';

const languages = readLanguages();
const [en, ar] = ['en', 'ar-EG'].map((tag) => languages.find((l: any) => l.tag === tag)) as any[];
const LIST = JSON.stringify(listOf(languages));
const ARABIC = readFileSync(new URL('../public/lang/ar-EG.json', import.meta.url), 'utf8');
const FILES = { '/lang/index.json': LIST, '/lang/ar-EG.json': ARABIC };
const THING = '3f2b9c1e-6a7d-4e58-9b1c-2d4f6a8e0c13';
const COLLECTION = `https://data.example.org/thing=${THING}/collection.json`;
const VALUES = `thing=${THING}&collection=${encodeURIComponent(COLLECTION)}&notes=${encodeURIComponent('On the roof')}`;
const open = async ({ hash = '', ...options }: Parameters<typeof openPage>[0] = {}) => {
  const page = openPage({ files: FILES, hash: `#${VALUES}${hash}`, ...options });
  await settle();
  return page;
};
const changed = (change: (d: any) => void) => {
  const doc = JSON.parse(ARABIC);
  change(doc);
  return JSON.stringify(doc);
};
const submit = async (page: ReturnType<typeof openPage>) => {
  page.at('guest').on.submit({ preventDefault: () => {} });
  await settle();
};
const shownOf = (page: ReturnType<typeof openPage>) => [page.html.attributes.lang, page.at('language').value];

const [PORTUGUESE, OTHER] = [{ tag: 'pt', name: 'Português', dir: 'ltr' }, { tag: 'zh-TW', name: '中文', dir: 'ltr' }];
for (const [what, hash, browser, tag] of [
  ['a language of the browser', '', ['ar-EG'], 'ar-EG'],
  ['the language alone', '', ['ar'], 'ar-EG'],
  ['another region', '', ['ar-SA'], 'ar-EG'],
  ['a region of a language without one', '', ['pt-BR'], 'pt'],
  ['the first language there is', '', ['fr-FR', 'AR', 'en'], 'ar-EG'],
  ['English before Arabic', '', ['fr', 'en-GB', 'ar'], 'en'],
  ['a browser with no known language', '', ['fr', 'arz'], 'en'],
  ['a browser that names none', '', [], 'en'],
  ['the link before the browser', '&lang=ar', ['en'], 'ar-EG'],
  ['a tag as some phones write it', '&lang=ar_EG', ['en'], 'ar-EG'],
  ['another region as some phones write it', '', ['ar_SA'], 'ar-EG'],
  ['the whole tag in the link', '&lang=AR-eg', ['en'], 'ar-EG'],
  ['English in the link', '&lang=en', ['ar'], 'en'],
  ['an unknown language in the link', '&lang=fr', ['ar'], 'en'],
  ['an empty language in the link', '&lang=', ['ar'], 'en'],
  ['a hostile language in the link', `&lang=${encodeURIComponent('../v1/x?<img src=x>')}`, ['ar'], 'en'],
  ['a key of every object in the link', '&lang=__proto__', ['ar'], 'en'],
] as [string, string, string[], string][]) {
  test(`the page starts with ${what}`, async () => {
    const page = await open({ hash, languages: browser, files: { ...FILES, '/lang/index.json': JSON.stringify([...JSON.parse(LIST), OTHER, PORTUGUESE]), '/lang/pt.json': ARABIC } });
    assert.deepEqual(shownOf(page), [tag, tag]);
    // Only the list and the file of a language in it were asked for, and nothing of the link is on the page.
    assert.deepEqual(page.addresses, ['/lang/index.json', ...(tag === 'en' ? [] : [`/lang/${tag}.json`])]);
    assert.ok(!page.root.textContent.includes('<img'));
  });
}

test('each text of the page is in the language, with its direction and title', async () => {
  const page = await open({ languages: ['ar'] });
  assert.deepEqual([page.html.attributes.lang, page.html.attributes.dir, page.title()], ['ar-EG', 'rtl', ar.guest.page_title]);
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
  // The menu has the own name of each language.
  assert.deepEqual(page.at('language').all.map((o: any) => [o.value, o.textContent, o.attributes.lang, o.attributes.dir]), [['en', 'English', 'en', 'ltr'], ['ar-EG', 'العربية', 'ar-EG', 'rtl']]);
  assert.equal(page.at('languages').hidden, false);
  // And back, with nothing lost.
  const english = await open();
  page.choose('en');
  await settle();
  assert.equal(page.at('guest').textContent, english.at('guest').textContent);
  assert.deepEqual([page.html.attributes.lang, page.html.attributes.dir, page.title()], ['en', 'ltr', en.guest.page_title]);
});

test('a change of the language keeps the values and clears the token, and the same language again changes nothing', async () => {
  const page = await open();
  page.widgets[0].callback('token');
  page.choose('ar-EG');
  await settle();
  assert.deepEqual(['thing', 'collection', 'notes'].map((id) => page.at(id).textContent), [THING, COLLECTION, 'On the roof']);
  assert.deepEqual([page.widgets.map((w) => w.language), page.removed], [['en', 'ar-eg'], [0]]);
  page.choose('ar-EG');
  await settle();
  assert.equal(page.widgets.length, 2);
  // The old token is gone.
  await submit(page);
  assert.deepEqual([page.sent.length, page.at('message').textContent], [0, ar.guest.wrong_token]);
  assert.deepEqual(page.addresses, ['/lang/index.json', '/lang/ar-EG.json']);
});

test('a file that does not load keeps the language on screen, and the person is told', async () => {
  for (const file of [undefined, '{', 'null', '[]', '{"guest":{}}', () => { throw new Error('offline'); }]) {
    const files = { ...FILES, '/lang/ar-EG.json': file };
    const page = await open({ files });
    page.choose('ar-EG');
    await settle();
    assert.deepEqual([...shownOf(page), page.at('language-error').textContent, page.widgets.length], ['en', 'en', en.guest.error_other, 1]);
    page.choose('en');
    await settle();
    assert.equal(page.at('language-error').textContent, '');
    // At the start nobody asked for it, so nothing is said.
    const start = await open({ languages: ['ar'], files });
    assert.deepEqual([start.html.attributes.lang, start.at('language-error').textContent], ['en', '']);
  }
  // Without a list, or with one that is wrong, there is no menu and the page is in English.
  for (const list of [undefined, '{}', '[]', '[null]', JSON.stringify([JSON.parse(LIST)[1]]), JSON.stringify([JSON.parse(LIST)[0], { tag: '../x', name: 'x', dir: 'ltr' }, { tag: 'fr', name: 'x', dir: 'up' }])]) {
    const page = await open({ languages: ['ar'], files: { ...FILES, '/lang/index.json': list } });
    assert.deepEqual([page.at('languages').hidden, page.html.attributes.lang, page.addresses], [true, 'en', ['/lang/index.json']]);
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
  assert.deepEqual([...shownOf(page), page.at('language-error').textContent], ['en', 'en', en.guest.error_other]);
});

test('a browser does not bring back an old choice after a reload', () => {
  assert.equal(openPage().at('language').attributes.autocomplete, 'off');
});

test('an older answer never replaces a newer choice', async () => {
  for (const good of [true, false]) {
    let answer: (file: string) => void = () => {};
    const slow = new Promise<string>((done) => { answer = done; });
    const page = await open({ files: { ...FILES, '/lang/ar-EG.json': slow } });
    page.choose('ar-EG');
    page.choose('en');
    answer(good ? ARABIC : '{');
    await settle();
    assert.deepEqual([...shownOf(page), page.at('language-error').textContent], ['en', 'en', '']);
  }
});

test('a hostile language file gives text only, and what does not fit is in English and says so', async () => {
  const text = '<img src=x onerror=alert(1)>';
  const file = changed((d) => {
    d.guest.send.text = text;
    d.guest.intro.en = 'Old';
    d.guest.licence.text = 'x {licence} {licence}';
    d.guest.removal_text.text = 'x {constructor}';
    d.guest.public_text.text = { toString: 'x' };
    d.guest.public_place = 'x';
    d.guest.no_contact.text = ' ';
    delete d.guest.change;
    d.guest.wrong_token.en = 'Old';
  });
  const page = await open({ languages: ['ar'], files: { ...FILES, '/lang/ar-EG.json': file } });
  const send = page.root.all.find((e) => e.dataset.text === 'guest.send')!;
  assert.deepEqual([send.textContent, send.all.length], [text, 0]);
  for (const key of ['intro', 'licence', 'removal_text', 'public_text', 'public_place', 'no_contact', 'change']) {
    const element = page.root.all.find((e) => e.dataset.text === `guest.${key}`)!;
    assert.ok(element.textContent.startsWith(en.guest[key].split('{')[0]), key);
    assert.deepEqual([element.attributes.lang, element.attributes.dir], ['en', 'ltr'], key);
  }
  await submit(page);
  assert.deepEqual([page.at('message').textContent, page.at('message').attributes.lang], [en.guest.wrong_token, 'en']);
  page.choose('en');
  await settle();
  assert.deepEqual([page.at('message').attributes.lang, send.attributes.dir], [undefined, undefined]);
});
