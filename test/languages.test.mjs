// The language files, docs/languages.md. The network page shows them, and the English must be the text of the page for guests.
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { GRACE_DAYS } from '../scripts/lib/history.mjs';
import { LANGUAGES, listOf, partsOf, readLanguages } from '../scripts/lib/languages.mjs';
import { renderPages } from '../scripts/lib/network.mjs';

const languages = readLanguages();
const [en, ar] = ['en', 'ar-EG'].map((tag) => languages.find((l) => l.tag === tag));
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const fill = (text, values = {}) => partsOf(text).map((part, i) => {
  if (i % 2 === 0) return part;
  assert.ok(Object.hasOwn(values, part), `no value for {${part}} in ${text}`);
  return values[part];
}).join('');

// The texts a person sees, one for each block of the page.
const ENTITIES = { lt: '<', gt: '>', amp: '&', quot: '"', '#39': "'" };
const blocksOf = (html) => html
  .replace(/<!--[^]*?-->|<style>[^]*?<\/style>/g, '')
  .replace(/<\/?(?:a|bdi|code|strong|span|img|output)\b[^>]*>/g, '')
  .split(/<[^>]*>/)
  .map((text) => text.replace(/&([a-z]+|#39);/g, (_, name) => ENTITIES[name]).replace(/\s+/g, ' ').trim())
  .filter(Boolean);
const MAKER = { maker: 'walkthru.earth' };

test('the English texts are those of the network page', () => {
  assert.equal(GRACE_DAYS, 30, 'the word for days in a language can depend on the number, so read each grace text again');
  const n = en.network;
  const time = '2026-12-27T02:41:00Z';
  const thing = (status, more) => ({ title: 'A', collection: 'https://store.example/', status, mobility: 'fixed', last_checked: time, ...more });
  const old = { stale: true, last_checked: '2026-12-26T02:41:00Z' };
  const things = [thing('valid'), thing('invalid', { mobility: 'moving' }), thing('unreachable', old), thing('unread'), thing('valid', { id: '3f2b9c1e-6a7d-4e58-9b1c-2d4f6a8e0c13', entry: null })];
  const row = (status, mobility) => ['A', status, mobility];
  const stale = fill(n.status_stale, { status: n.status_unreachable });
  const html = renderPages({ generated: time, things }, languages, { form: true, site: 'https://net.example' })['index.html'];
  assert.ok(html.includes(`aria-label="${en.shared.language}"`));
  assert.deepEqual(blocksOf(html), [
    n.title, en.shared.header, ...languages.slice(1).map((l) => l.name), n.title, n.description, n.catalog_link, n.index_link, n.explore_link, n.add_link,
    n.head_thing, n.head_status, n.head_mobility, n.head_cell, n.head_since, n.head_updated,
    ...row(n.status_valid, n.mobility_fixed), ...row(n.status_invalid, n.mobility_moving),
    ...row(fill(n.status_carried, { status: stale, date: '2026-12-26' }), n.mobility_fixed), ...row(n.status_unread, n.mobility_fixed),
    fill(n.new_sensor, { start: '3f2b9c1e' }), n.status_valid, n.mobility_fixed,
    fill(n.grace, { days: GRACE_DAYS }), fill(n.last_run, { time: '2026-12-27 02:41 UTC' }), fill(en.shared.made_by, MAKER),
  ]);
});

test('the English texts are those of the page for guests', () => {
  const g = en.guest;
  assert.deepEqual(blocksOf(read('intake/public/guest.html')), [
    g.page_title, en.shared.header, en.shared.language, g.title, g.intro, fill(g.no_script, { registry_link: g.registry_link }),
    g.thing, g.collection, g.look_link, g.notes, g.no_notes, g.change, g.public_title, g.public_text, g.public_place, fill(g.licence, { licence: 'CC BY 4.0' }), g.no_contact, g.send, g.pull_link,
    g.removal_title, fill(g.removal_text, { email: 'hi@walkthru.earth' }), fill(en.shared.made_by, MAKER),
  ]);
  const script = read('intake/public/guest.js');
  const table = script.slice(script.indexOf('const MESSAGES'), script.indexOf('// The part after #'));
  assert.deepEqual({ ...runInNewContext(`${table}\nMESSAGES`) }, Object.fromEntries(Object.entries(g).filter(([key]) => /^(?:error|wrong|say)_/.test(key))));
  assert.doesNotMatch(script.replace(table, ''), /'[A-Z][^'\n]*\.'/);
});

test('every text is one a page uses', () => {
  const source = read('test/languages.test.mjs');
  for (const group of ['shared', 'network', 'guest']) {
    for (const key of Object.keys(en[group])) {
      if (group === 'guest' && /^(?:error|wrong|say)_/.test(key)) continue;
      const used = new RegExp(`\\b(?:${{ shared: 'en\\.shared', network: 'n', guest: 'g' }[group]})\\.${key}\\b`).test(source);
      assert.ok(used, `${group}.${key}`);
    }
  }
});

test('how complete each language is', (t) => {
  for (const { tag, total, missing, warnings } of languages) {
    t.diagnostic(`${tag} has ${total - missing.length} of ${total} texts`);
    for (const warning of warnings) t.diagnostic(warning);
  }
  assert.deepEqual([en.missing, ar.missing], [[], []]);
});

const scratch = mkdtempSync(join(tmpdir(), 'languages-test-'));
after(() => rmSync(scratch, { recursive: true, force: true }));
let folders = 0;
// The real files, with some changed or added. A value is an object, a text, or a function that changes the real file.
const withFiles = (files) => {
  folders += 1;
  const at = join(scratch, String(folders));
  cpSync(LANGUAGES, at, { recursive: true });
  for (const [name, change] of Object.entries(files)) {
    let content = change;
    if (typeof change === 'function') {
      content = JSON.parse(readFileSync(join(at, name), 'utf8'));
      change(content);
    }
    writeFileSync(join(at, name), typeof content === 'string' ? content : JSON.stringify(content));
  }
  return () => readLanguages(at);
};
const find = (all, tag = 'tlh') => all.find((l) => l.tag === tag);
const source = JSON.parse(readFileSync(join(LANGUAGES, 'en.json'), 'utf8'));
// A made up translation of the texts that keep() picks, into a language nobody adds. A Mac takes TLH.json and tlh.json for one file.
const klingon = (keep = () => true) => {
  const pairs = (group) => Object.fromEntries(Object.entries(source[group]).filter(([key]) => keep(`${group}.${key}`)).map(([key, text]) => [key, { en: text, text: `New ${text}` }]));
  return { tag: 'tlh', name: 'Klingon', dir: 'ltr', shared: pairs('shared'), network: pairs('network'), guest: pairs('guest'), desk: pairs('desk'), moving: pairs('moving') };
};

test('one new file with half of the texts is a new language, with English for the rest', () => {
  let count = 0;
  const half = klingon(() => { count += 1; return count % 2 === 1; });
  const all = withFiles({ 'tlh.json': half })();
  const de = all.find((l) => l.tag === 'tlh');
  assert.deepEqual([de.name, de.dir, de.shared.header, de.shared.made_by], ['Klingon', 'ltr', `New ${source.shared.header}`, source.shared.made_by]);
  assert.ok(de.missing.length > de.total / 2 - 1 && de.missing.length < de.total);
  assert.equal(de.warnings.length, de.missing.length);
  assert.ok(de.warnings.includes('tlh.json shared.made_by is missing'));
  for (const group of ['shared', 'network', 'guest']) assert.deepEqual(Object.keys(de[group]), Object.keys(source[group]));
  // Both pages have it, since nobody has to approve it in another place.
  assert.deepEqual(listOf(all).find(({ tag }) => tag === 'tlh'), { tag: 'tlh', name: 'Klingon', dir: 'ltr' });
  assert.deepEqual(listOf(languages), [{ tag: 'en', name: 'English', dir: 'ltr' }, { tag: 'ar-EG', name: ar.name, dir: 'rtl' }]);
  // The page for guests offers no language in which it has nothing to say.
  assert.equal(listOf(withFiles({ 'tlh.json': klingon((at) => !at.startsWith('guest.')) })()).some(({ tag }) => tag === 'tlh'), false);
  // The list ready.mjs writes is no language.
  assert.equal(withFiles({ 'index.json': '[]' })().length, languages.length);
});

test('an old translation is English with a warning, and an error in Arabic', () => {
  const old = (group, key) => (d) => { d[group][key].en = 'Old'; };
  const de = withFiles({ 'tlh.json': (() => { const d = klingon(); old('guest', 'send')(d); return d; })() })().find((l) => l.tag === 'tlh');
  assert.deepEqual([de.guest.send, de.missing, de.warnings], ['Send', ['guest.send'], ['tlh.json guest.send is a translation of an older English text']]);
  assert.throws(withFiles({ 'ar-EG.json': old('guest', 'send') }), { message: 'ar-EG.json guest.send is a translation of an older English text' });
  // A text that became too long only because the English is shorter now is old, and not wrong.
  const long = klingon();
  long.guest.send = { en: 'x'.repeat(50), text: 'y'.repeat(60) };
  assert.equal(find(withFiles({ 'tlh.json': long })()).guest.send, 'Send');
});

for (const [what, change, message] of [
  ['an unknown key', (d) => { d.guest.sned = { en: 'Send', text: 'x' }; }, 'guest.sned is not a known key'],
  ['an unknown group', (d) => { d.extra = {}; }, 'extra is not a known key'],
  ['a key of every object', (d) => { d.guest.constructor = { en: 'Send', text: 'x' }; }, 'guest.constructor is not a known key'],
  ['a missing text', (d) => { delete d.guest.send; }, 'guest.send is missing'],
  ['a missing placeholder', (d) => { d.network.grace.text = 'x'; }, 'network.grace must have the placeholders of the English text, days'],
  ['a changed placeholder', (d) => { d.network.last_run.text = '{zeit}'; }, 'network.last_run must have the placeholders of the English text, time'],
  ['a placeholder that stands twice', (d) => { d.network.last_run.text = '{time} {time}'; }, 'network.last_run must have the placeholders of the English text, time'],
  ['a new placeholder', (d) => { d.guest.send.text = '{x}'; }, 'guest.send must have the placeholders of the English text, which has none'],
  ['a broken placeholder', (d) => { d.network.last_run.text = '{time} {'; }, 'network.last_run has a { or } that is not part of a placeholder'],
  ['a changed number', (d) => { d.guest.wrong_notes.text = 'x 281'; }, 'guest.wrong_notes must have the numbers of the English text, 280'],
  ['other digits', (d) => { d.guest.wrong_notes.text = 'x \u0662'; }, 'guest.wrong_notes has other digits than 0 to 9'],
  ['a tag of HTML', (d) => { d.guest.send.text = '<b>x'; }, 'guest.send has one of the characters < > &, and no HTML is allowed'],
  ['an entity of HTML', (d) => { d.guest.send.text = '&amp;'; }, 'guest.send has one of the characters < > &, and no HTML is allowed'],
  ...['x://y', 'WWW.x', 'a@b', 'me\uff20b', 'me\ufe6bb', '//x', 'mailto:x', 'mailto: x', 'javascript:x', 'https:/x', 'https:\\\\x', 'java\u200dscript:x'].map((text) => [`the address ${text}`, (d) => { d.guest.send.text = text; }, 'guest.send has an address, and only a placeholder may stand for one']),
  ...[['go to evil.example/x', 'evil.example'], ['me (at) evil.example', 'evil.example'], ['evil\uff0eexample', 'evil.example'], ['evil\u200d.example', 'evil.example'], ['a.b.example', 'a.b.example'], ['One.Two', 'One.Two']]
    .map(([text, name]) => [`the name in ${text}`, (d) => { d.guest.send.text = text; }, `guest.send has ${name}, which the English text does not have`]),
  ...['x.OpenSensor.Space', 'xOpenSensor.Space', 'x-OpenSensor.Space', 'OpenSensor.Space.x1', 'OpenSensor.Spaces'].map((name) => [`${name} for OpenSensor.Space`, (d) => { d.shared.header.text = name; }, /^ar-EG\.json shared\.header has \S+, which the English text does not have$/m]),
  ['more after a host name', (d) => { d.guest.say_no_challenge.text = '{host}.evil'; }, /guest\.say_no_challenge has \S+, which/],
  ['a wide <', (d) => { d.guest.send.text = '\uff1cb\uff1e'; }, 'guest.send has one of the characters < > &, and no HTML is allowed'],
  ['a small 2', (d) => { d.guest.send.text = 'x\u00b2'; }, 'guest.send must have the numbers of the English text, which has none'],
  ...['\u2800', '\u2800\u200f', '\u200f', '...'].map((text) => [`only ${JSON.stringify(text)}`, (d) => { d.guest.send.text = text; }, 'guest.send has no letter or digit']),
  ['a name nobody sees', (d) => { d.name = '\u200f'; }, 'name has no letter or digit'],
  ['many marks', (d) => { d.guest.send.text = `a${'\u0301'.repeat(7)}`; }, 'guest.send has too many marks or joiners in a row'],
  ['many joiners', (d) => { d.guest.send.text = `a${'\u200f'.repeat(3)}b`; }, 'guest.send has too many marks or joiners in a row'],
  ['marks and joiners in turns', (d) => { d.guest.send.text = `a${'\u0301\u200d'.repeat(4)}`; }, 'guest.send has too many marks or joiners in a row'],
  ['a key with a line break', (d) => { d.guest['a\n::error::b'] = 'x'; }, 'guest.a\\u{a}::error::b is not a known key'],
  ...['034F', '3164', '000A', '0007', '202A', '202E', '2066', '2069', '200B', '2028', 'FEFF'].map((code) => [`the character ${code}`, (d) => { d.guest.send.text = `a${String.fromCodePoint(parseInt(code, 16))}b`; }, `guest.send has the hidden character U+${code}`]),
  ['an empty text', (d) => { d.guest.send.text = ' '; }, 'guest.send is empty or not a text'],
  ['a space at the end', (d) => { d.guest.send.text = 'x '; }, 'guest.send starts or ends with a space'],
  ['a text that is a number', (d) => { d.guest.send.text = 1; }, 'guest.send is empty or not a text'],
  ['a very long text', (d) => { d.guest.send.text = 'x'.repeat(49); }, 'guest.send is longer than 48 characters'],
  ['a text without the English', (d) => { d.guest.send = 'x'; }, 'guest.send must have en and text, and nothing else'],
  ['a group that is a text', (d) => { d.shared = 'x'; }, 'shared is not an object'],
  ['another tag', (d) => { d.tag = 'ar'; }, 'tag is not the file name'],
  ['a wrong direction', (d) => { d.dir = 'ltr'; }, 'dir must be rtl'],
  ['no name', (d) => { delete d.name; }, 'name is empty or not a text'],
  ['HTML in the name', (d) => { d.name = '<b>'; }, 'name has one of the characters < > &, and no HTML is allowed'],
  ['one more key beside a text', (d) => { d.guest.send.note = 'x'; }, 'guest.send must have en and text, and nothing else'],
]) {
  test(`a language file with ${what} is refused`, () => {
    let error;
    try { withFiles({ 'ar-EG.json': change })(); } catch (e) { error = e; }
    if (message instanceof RegExp) assert.match(error?.message ?? '', message);
    else assert.ok(error?.message.split('\n').includes(`ar-EG.json ${message}`), error?.message);
  });
}

test('a file that is not one language is refused', () => {
  assert.throws(withFiles({ 'tlh.json': '{' }), /^Error: tlh\.json is not JSON, /);
  assert.throws(withFiles({ 'tlh.json': '[]' }), { message: 'tlh.json is not an object' });
  assert.throws(withFiles({ 'tlh.json': '{"tag": "tlh", "name": "Klingon", "dir": "ltr", "guest": {"send": 1, "s\\u0065nd": 2}}' }), /tlh\.json has the key send twice/);
  assert.throws(withFiles({ 'TLH.json': klingon() }), /TLH\.json the file name is no language tag, use tlh/);
  assert.throws(withFiles({ 'x_y.json': klingon() }), /x_y\.json the file name is no language tag$/m);
  assert.throws(withFiles({ 'en.json': JSON.stringify(source).replace('"guest":{', '"guest":{"send":"Old",') }), { message: 'en.json has the key send twice' });
  assert.throws(withFiles({ 'en.json': (d) => { delete d.network; } }), { message: 'en.json network is missing' });
  assert.throws(withFiles({ 'en.json': (d) => { d.guest.send = '<b>'; } }), /en\.json guest\.send has one of/);
  for (const tag of ['admin', 'brand']) assert.throws(withFiles({ [`${tag}.json`]: { ...klingon(), tag } }), { message: `${tag}.json the file name is a folder of the site` });
  // Intl knows no direction for this one.
  assert.throws(withFiles({ 'qaa.json': { ...klingon(), tag: 'qaa', dir: 'up' } }), /^Error: qaa\.json dir must be /);
});

test('real texts pass', () => {
  const english = 'Read collection.json of OpenSensor.Space, CC BY 4.0. It is free.';
  const change = (d) => { d.guest.send = english; };
  const check = (text) => find(withFiles({ 'en.json': change, 'ar-EG.json': (d) => { d.guest.send = { en: english, text }; }, 'tlh.json': { ...klingon(() => false), guest: { send: { en: english, text } } } })()).guest.send;
  for (const text of [
    'Lies collection.json von OpenSensor.Space, CC BY 4.0. Es ist frei.', 'Die collection.json-Datei, z.B. 4.0 (OpenSensor.Space).', 'Note : collection.json. Et: 4.0 ?',
    '\u05d4-collection.json 4.0', 'ph\u01b0\u01a1ng ti\u1ec7n'.normalize('NFD') + ' 4.0.', '\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645 4.0', '\u0928\u092e\u0938\u094d\u0924\u0947 4.0\u0964', '\u4f60\u597d\u30024.0\u3002',
    '\u1019\u103c\u103d\u103e\u1031\u102c\u1037 4.0',
  ]) assert.equal(check(text), text);
});

test('Arabic and English must be there, and the invisible characters a language needs are fine', () => {
  const at = join(scratch, 'none');
  cpSync(LANGUAGES, at, { recursive: true });
  rmSync(join(at, 'ar-EG.json'));
  assert.throws(() => readLanguages(at), { message: 'ar-EG.json is missing' });
  const text = 'a\u200cb\u200dc\u200ed\u200fe';
  assert.equal(withFiles({ 'ar-EG.json': (d) => { d.guest.send.text = text; } })().find((l) => l.tag === 'ar-EG').guest.send, text);
});
