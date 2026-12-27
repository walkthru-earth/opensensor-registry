// The language files, docs/languages.md. The network page shows them, and the English must be the text of the intake form.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { CONSENTS } from '../intake/src/consent.ts';
import { GRACE_DAYS } from '../scripts/lib/history.mjs';
import { LANGUAGES, formList, partsOf, readLanguages } from '../scripts/lib/languages.mjs';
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
  const things = [thing('valid'), thing('invalid', { mobility: 'moving' }), thing('unreachable', old), thing('unread')];
  const row = (status, mobility) => ['A', status, mobility];
  const stale = fill(n.status_stale, { status: n.status_unreachable });
  const html = renderPages({ generated: time, things }, languages, { form: true, site: 'https://net.example' })['index.html'];
  assert.ok(html.includes(`aria-label="${en.shared.language}"`));
  assert.deepEqual(blocksOf(html), [
    n.title, en.shared.header, ...languages.slice(1).map((l) => l.name), n.title, n.description, n.catalog_link, n.index_link, n.explore_link, n.add_link,
    n.head_thing, n.head_status, n.head_mobility, n.head_cell, n.head_since, n.head_updated,
    ...row(n.status_valid, n.mobility_fixed), ...row(n.status_invalid, n.mobility_moving),
    ...row(fill(n.status_carried, { status: stale, date: '2026-12-26' }), n.mobility_fixed), ...row(n.status_unread, n.mobility_fixed),
    fill(n.grace, { days: GRACE_DAYS }), fill(n.last_run, { time: '2026-12-27 02:41 UTC' }), fill(en.shared.made_by, MAKER),
  ]);
});

const PATH = '/thing=<Thing id>/collection.json';
test('the English texts are those of the intake form', () => {
  const [f, c] = [en.form, en.consent];
  const html = read('intake/public/index.html');
  assert.equal(/data-version="([^"]+)"/.exec(html)[1], c.version);
  assert.deepEqual(blocksOf(html), [
    f.page_title, en.shared.header, en.shared.language, f.title, f.intro, fill(f.no_script, { registry_link: f.registry_link }), f.from_app, f.bad_link,
    f.thing, fill(f.thing_hint, { id: 'id', example: '123e4567-e89b-12d3-a456-426614174000' }),
    f.collection, fill(f.collection_hint, { path: PATH, at: '@' }), f.look_link,
    f.contact, f.contact_hint, f.notes, f.notes_hint, f.receipt_title, f.receipt_text, f.receipt_copy,
    c.title, c.private, c.public, fill(c.responsible, { publisher: 'Walkthru.Earth', email: 'hi@walkthru.earth' }), c.agree, fill(c.licence, { licence: 'CC BY 4.0' }),
    f.send, f.pull_link, f.manage_title, f.manage_text, f.thing, f.receipt, f.show_state, f.remove, fill(en.shared.made_by, MAKER),
  ]);
});

test('the English messages are those of form.js', () => {
  const f = en.form;
  // The table of the real script. What follows it needs a browser.
  const script = read('intake/public/form.js');
  const table = script.slice(script.indexOf('const MESSAGES'), script.indexOf('// The part after #'));
  const messages = runInNewContext(`${table}\nMESSAGES`);
  assert.deepEqual({ ...messages }, Object.fromEntries(Object.entries(f).filter(([key]) => /^(?:state|error|wrong|say)_/.test(key))));
  // No sentence stands outside of the table.
  assert.doesNotMatch(script.replace(table, ''), /'[A-Z][^'\n]*\.'/);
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
  for (const group of ['shared', 'network', 'form', 'guest', 'consent']) {
    for (const key of Object.keys(en[group])) {
      if (['form', 'guest'].includes(group) && /^(?:state|error|wrong|say)_/.test(key)) continue;
      const used = new RegExp(`\\b(?:${{ shared: 'en\\.shared', network: 'n', form: 'f', guest: 'g', consent: 'c' }[group]})\\.${key}\\b`).test(source);
      assert.ok(used, `${group}.${key}`);
    }
  }
});

test('how complete each language is', (t) => {
  for (const { tag, total, missing, warnings, formReady, consentHash } of languages) {
    t.diagnostic(`${tag} has ${total - missing.length} of ${total} texts${formReady ? '' : ', and the form does not use it, since its consent text is not approved'}. SHA-256 of the consent text ${consentHash}`);
    for (const warning of warnings) t.diagnostic(warning);
  }
  assert.deepEqual([en.missing, ar.missing], [[], []]);
});

test('the form uses Arabic, since its version is in the list with the hash of its text', () => {
  assert.deepEqual([ar.dir, ar.consent.version, ar.formReady, CONSENTS[ar.consent.version]], ['rtl', '2026-12-25-ar-EG', true, ar.consentHash]);
  assert.deepEqual([en.formReady, CONSENTS[en.consent.version]], [true, en.consentHash]);
  assert.deepEqual(formList(languages).map(({ tag }) => tag), languages.filter((l) => Object.hasOwn(CONSENTS, l.consent.version)).map(({ tag }) => tag));
  // The hash is over the version and the texts a person sees, sorted by key.
  assert.equal(ar.consentHash, createHash('sha256').update(JSON.stringify(Object.entries(ar.consent).sort(([a], [b]) => (a < b ? -1 : 1)))).digest('hex'));
});

const scratch = mkdtempSync(join(tmpdir(), 'languages-test-'));
after(() => rmSync(scratch, { recursive: true, force: true }));
let folders = 0;
// The real files, with some changed or added. A value is an object, a text, or a function that changes the real file.
const withFiles = (files, approved) => {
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
  return () => readLanguages(at, approved);
};
const find = (all, tag = 'tlh') => all.find((l) => l.tag === tag);
// The list with the consent text of this file in it.
const approve = (file) => {
  const { consent, consentHash } = find(withFiles({ 'tlh.json': file })());
  return { ...CONSENTS, [consent.version]: consentHash };
};
const source = JSON.parse(readFileSync(join(LANGUAGES, 'en.json'), 'utf8'));
// A made up translation of the texts that keep() picks, into a language nobody adds. A Mac takes TLH.json and tlh.json for one file.
const klingon = (keep = () => true) => {
  const pairs = (group) => Object.fromEntries(Object.entries(source[group]).filter(([key]) => key !== 'version' && keep(`${group}.${key}`)).map(([key, text]) => [key, { en: text, text: `New ${text}` }]));
  return { tag: 'tlh', name: 'Klingon', dir: 'ltr', shared: pairs('shared'), network: pairs('network'), form: pairs('form'), guest: pairs('guest'), consent: { version: '2026-12-25-tlh', ...pairs('consent') } };
};

test('one new file with half of the texts is a new language, with English for the rest', () => {
  let count = 0;
  const half = klingon((at) => { count += 1; return count % 2 === 1 && !at.startsWith('consent.'); });
  delete half.consent;
  const all = withFiles({ 'tlh.json': half })();
  const de = all.find((l) => l.tag === 'tlh');
  assert.deepEqual([de.name, de.dir, de.formReady, de.shared.header, de.shared.made_by], ['Klingon', 'ltr', false, `New ${source.shared.header}`, source.shared.made_by]);
  assert.ok(de.missing.length > de.total / 2 - 1 && de.missing.length < de.total);
  assert.equal(de.warnings.length, de.missing.length);
  assert.ok(de.warnings.includes('tlh.json shared.made_by is missing'));
  for (const group of ['shared', 'network', 'form']) assert.deepEqual(Object.keys(de[group]), Object.keys(source[group]));
  assert.equal(formList(all).some(({ tag }) => tag === 'tlh'), false);
  // With a whole and approved consent block the form may use it, also when other texts are in English.
  const whole = klingon((at) => at !== 'form.send');
  assert.ok(formList(withFiles({ 'tlh.json': whole }, approve(whole))()).some(({ tag }) => tag === 'tlh'));
  // The list ready.mjs writes is no language.
  assert.equal(withFiles({ 'index.json': '[]' })().length, languages.length);
});

test('an old translation is English with a warning, and an error in Arabic and in a consent text', () => {
  const old = (group, key) => (d) => { d[group][key].en = 'Old'; };
  const de = withFiles({ 'tlh.json': (() => { const d = klingon(); old('form', 'send')(d); return d; })() })().find((l) => l.tag === 'tlh');
  assert.deepEqual([de.form.send, de.missing, de.warnings], ['Send', ['form.send'], ['tlh.json form.send is a translation of an older English text']]);
  assert.throws(withFiles({ 'ar-EG.json': old('form', 'send') }), { message: 'ar-EG.json form.send is a translation of an older English text' });
  // A text that became too long only because the English is shorter now is old, and not wrong.
  const long = klingon();
  long.form.send = { en: 'x'.repeat(50), text: 'y'.repeat(60) };
  assert.equal(find(withFiles({ 'tlh.json': long })()).form.send, 'Send');
  const stale = klingon();
  old('consent', 'agree')(stale);
  assert.throws(withFiles({ 'tlh.json': stale }), { message: 'tlh.json consent.agree is a translation of an older English text' });
});

for (const [what, change, message] of [
  ['an unknown key', (d) => { d.form.sned = { en: 'Send', text: 'x' }; }, 'form.sned is not a known key'],
  ['an unknown group', (d) => { d.extra = {}; }, 'extra is not a known key'],
  ['a key of every object', (d) => { d.form.constructor = { en: 'Send', text: 'x' }; }, 'form.constructor is not a known key'],
  ['a missing text', (d) => { delete d.form.send; }, 'form.send is missing'],
  ['a missing placeholder', (d) => { d.network.grace.text = 'x'; }, 'network.grace must have the placeholders of the English text, days'],
  ['a changed placeholder', (d) => { d.network.last_run.text = '{zeit}'; }, 'network.last_run must have the placeholders of the English text, time'],
  ['a placeholder that stands twice', (d) => { d.network.last_run.text = '{time} {time}'; }, 'network.last_run must have the placeholders of the English text, time'],
  ['a new placeholder', (d) => { d.form.send.text = '{x}'; }, 'form.send must have the placeholders of the English text, which has none'],
  ['a broken placeholder', (d) => { d.network.last_run.text = '{time} {'; }, 'network.last_run has a { or } that is not part of a placeholder'],
  ['a changed number', (d) => { d.form.wrong_notes.text = 'x 281'; }, 'form.wrong_notes must have the numbers of the English text, 280'],
  ['other digits', (d) => { d.form.wrong_notes.text = 'x \u0662'; }, 'form.wrong_notes has other digits than 0 to 9'],
  ['a tag of HTML', (d) => { d.form.send.text = '<b>x'; }, 'form.send has one of the characters < > &, and no HTML is allowed'],
  ['an entity of HTML', (d) => { d.form.send.text = '&amp;'; }, 'form.send has one of the characters < > &, and no HTML is allowed'],
  ...['x://y', 'WWW.x', 'a@b', 'me\uff20b', 'me\ufe6bb', '//x', 'mailto:x', 'mailto: x', 'javascript:x', 'https:/x', 'https:\\\\x', 'java\u200dscript:x'].map((text) => [`the address ${text}`, (d) => { d.form.send.text = text; }, 'form.send has an address, and only a placeholder may stand for one']),
  ...[['go to evil.example/x', 'evil.example'], ['me (at) evil.example', 'evil.example'], ['evil\uff0eexample', 'evil.example'], ['evil\u200d.example', 'evil.example'], ['a.b.example', 'a.b.example'], ['One.Two', 'One.Two']]
    .map(([text, name]) => [`the name in ${text}`, (d) => { d.form.send.text = text; }, `form.send has ${name}, which the English text does not have`]),
  ...['x.OpenSensor.Space', 'xOpenSensor.Space', 'x-OpenSensor.Space', 'OpenSensor.Space.x1', 'OpenSensor.Spaces'].map((name) => [`${name} for OpenSensor.Space`, (d) => { d.shared.header.text = name; }, /^ar-EG\.json shared\.header has \S+, which the English text does not have$/m]),
  ['more after a host name', (d) => { d.form.say_no_challenge.text = '{host}.evil'; }, /form\.say_no_challenge has \S+, which/],
  ['a wide <', (d) => { d.form.send.text = '\uff1cb\uff1e'; }, 'form.send has one of the characters < > &, and no HTML is allowed'],
  ['a small 2', (d) => { d.form.send.text = 'x\u00b2'; }, 'form.send must have the numbers of the English text, which has none'],
  ...['\u2800', '\u2800\u200f', '\u200f', '...'].map((text) => [`only ${JSON.stringify(text)}`, (d) => { d.form.send.text = text; }, 'form.send has no letter or digit']),
  ['a name nobody sees', (d) => { d.name = '\u200f'; }, 'name has no letter or digit'],
  ['many marks', (d) => { d.form.send.text = `a${'\u0301'.repeat(7)}`; }, 'form.send has too many marks or joiners in a row'],
  ['many joiners', (d) => { d.form.send.text = `a${'\u200f'.repeat(3)}b`; }, 'form.send has too many marks or joiners in a row'],
  ['marks and joiners in turns', (d) => { d.form.send.text = `a${'\u0301\u200d'.repeat(4)}`; }, 'form.send has too many marks or joiners in a row'],
  ['a key with a line break', (d) => { d.form['a\n::error::b'] = 'x'; }, 'form.a\\u{a}::error::b is not a known key'],
  ...['034F', '3164', '000A', '0007', '202A', '202E', '2066', '2069', '200B', '2028', 'FEFF'].map((code) => [`the character ${code}`, (d) => { d.form.send.text = `a${String.fromCodePoint(parseInt(code, 16))}b`; }, `form.send has the hidden character U+${code}`]),
  ['an empty text', (d) => { d.form.send.text = ' '; }, 'form.send is empty or not a text'],
  ['a space at the end', (d) => { d.form.send.text = 'x '; }, 'form.send starts or ends with a space'],
  ['a text that is a number', (d) => { d.form.send.text = 1; }, 'form.send is empty or not a text'],
  ['a very long text', (d) => { d.form.send.text = 'x'.repeat(49); }, 'form.send is longer than 48 characters'],
  ['a text without the English', (d) => { d.form.send = 'x'; }, 'form.send must have en and text, and nothing else'],
  ['a group that is a text', (d) => { d.shared = 'x'; }, 'shared is not an object'],
  ['another tag', (d) => { d.tag = 'ar'; }, 'tag is not the file name'],
  ['a wrong direction', (d) => { d.dir = 'ltr'; }, 'dir must be rtl'],
  ['no name', (d) => { delete d.name; }, 'name is empty or not a text'],
  ['HTML in the name', (d) => { d.name = '<b>'; }, 'name has one of the characters < > &, and no HTML is allowed'],
  ['an approval of its own', (d) => { d.consent.approved = true; }, 'consent.approved is not a known key'],
  ['no consent block', (d) => { delete d.consent; }, 'consent.version is missing'],
  ['one more key beside a text', (d) => { d.form.send.note = 'x'; }, 'form.send must have en and text, and nothing else'],
  ['the version of another consent text', (d) => { d.consent.version = '2026-12-24-ar-EG'; }, 'consent.version must be 2026-12-25-ar-EG'],
  ...['-1', '-0', '-02', '-x', '2'].map((end) => [`the version end ${end}`, (d) => { d.consent.version += end; }, 'consent.version must be 2026-12-25-ar-EG']),
  ['no version', (d) => { delete d.consent.version; }, 'consent.version must be 2026-12-25-ar-EG'],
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
  assert.throws(withFiles({ 'tlh.json': '{"tag": "tlh", "name": "Klingon", "dir": "ltr", "form": {"send": 1, "s\\u0065nd": 2}}' }), /tlh\.json has the key send twice/);
  assert.throws(withFiles({ 'TLH.json': klingon() }), /TLH\.json the file name is no language tag, use tlh/);
  assert.throws(withFiles({ 'x_y.json': klingon() }), /x_y\.json the file name is no language tag$/m);
  assert.throws(withFiles({ 'en.json': JSON.stringify(source).replace('"form":{', '"form":{"send":"Old",') }), { message: 'en.json has the key send twice' });
  assert.throws(withFiles({ 'en.json': (d) => { delete d.network; } }), { message: 'en.json network is missing' });
  assert.throws(withFiles({ 'en.json': (d) => { d.consent.version = 'new'; } }), /en\.json consent\.version is not a date$/m);
  assert.throws(withFiles({ 'en.json': (d) => { d.form.send = '<b>'; } }), /en\.json form\.send has one of/);
  for (const tag of ['admin', 'brand']) assert.throws(withFiles({ [`${tag}.json`]: { ...klingon(), tag, consent: undefined } }), { message: `${tag}.json the file name is a folder of the site` });
  // Intl knows no direction for this one.
  assert.throws(withFiles({ 'qaa.json': { ...klingon(), tag: 'qaa', dir: 'up', consent: undefined } }), /^Error: qaa\.json dir must be /);
});

test('a consent text counts as approved only while the list has the hash of exactly this text', () => {
  const file = klingon();
  const list = approve(file);
  const ready = (d, approved = list) => find(withFiles({ 'tlh.json': d }, approved)()).formReady;
  const changed = (change) => { const d = structuredClone(file); change(d.consent); return d; };
  const message = (version) => ({ message: `tlh.json consent has the version ${version}, which is approved with another text` });
  assert.deepEqual([ready(file), ready(file, CONSENTS)], [true, false]);
  assert.throws(() => ready(changed((c) => { c.agree.text = 'Other'; })), message('2026-12-25-tlh'));
  assert.throws(() => ready(changed((c) => { delete c.agree; })), message('2026-12-25-tlh'));
  // A change of the translation alone has its own version, and that one is not approved yet.
  for (const end of ['-2', '-9', '-10']) assert.equal(ready(changed((c) => { c.version += end; c.agree.text = 'Other'; })), false);
  // The order of the keys says nothing.
  assert.equal(ready(changed((c) => { const { title } = c; delete c.title; c.title = title; })), true);
  // The English is held to the list as well, or its form would show a text that no version stands for.
  assert.throws(withFiles({ 'en.json': (d) => { d.consent.agree = 'I agree.'; } }), /en\.json consent has the version 2026-12-25, which is approved with another text\. Its SHA-256 is [0-9a-f]{64}$/m);
  assert.throws(withFiles({}, {}), /^Error: en\.json consent has the version 2026-12-25, which is not approved, and the form needs it\. /m);
});

test('real texts pass', () => {
  const english = 'Read collection.json of OpenSensor.Space, CC BY 4.0. It is free.';
  const change = (d) => { d.form.send = english; };
  const check = (text) => find(withFiles({ 'en.json': change, 'ar-EG.json': (d) => { d.form.send = { en: english, text }; }, 'tlh.json': { ...klingon(() => false), consent: undefined, form: { send: { en: english, text } } } })()).form.send;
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
  assert.equal(withFiles({ 'ar-EG.json': (d) => { d.form.send.text = text; } })().find((l) => l.tag === 'ar-EG').form.send, text);
});
