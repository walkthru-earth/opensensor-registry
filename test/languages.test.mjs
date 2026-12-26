// The language files, docs/languages.md. English must be the text the two pages show now, so nothing drifts.
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { GRACE_DAYS } from '../scripts/lib/history.mjs';
import { LANGUAGES, formList, partsOf, readLanguages } from '../scripts/lib/languages.mjs';
import { renderPage } from '../scripts/lib/network.mjs';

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
  .replace(/<\/?(?:a|code|strong|span|img|output)\b[^>]*>/g, '')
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
  assert.deepEqual(blocksOf(renderPage({ generated: time, things }, { form: true })), [
    n.title, en.shared.header, n.title, n.description, n.catalog_link, n.index_link, n.add_link,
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
    f.page_title, en.shared.header, f.title, f.intro, fill(f.no_script, { registry_link: f.registry_link }), f.from_app, f.bad_link,
    f.thing, fill(f.thing_hint, { id: 'id', example: '123e4567-e89b-12d3-a456-426614174000' }),
    f.collection, fill(f.collection_hint, { path: PATH, at: '@' }), f.look_link,
    f.contact, f.contact_hint, f.notes, f.notes_hint, f.receipt_title, f.receipt_text, f.receipt_copy,
    c.title, c.private, c.public, fill(c.responsible, { publisher: 'Walkthru.Earth', email: 'hi@walkthru.earth' }), c.agree, fill(c.licence, { licence: 'CC BY 4.0' }),
    f.send, f.pull_link, f.manage_title, f.manage_text, f.thing, f.receipt, f.show_state, f.remove, fill(en.shared.made_by, MAKER),
  ]);
});

test('the English messages are those of form.js', () => {
  const f = en.form;
  const script = read('intake/public/form.js');
  // The tables of the real script. What follows them needs a browser.
  const tables = script.slice(script.indexOf('const STATES'), script.indexOf('// The part after #'));
  const { STATES, SECOND_LOOK, ERRORS, FIELDS } = runInNewContext(`${tables}\n({ STATES, SECOND_LOOK, ERRORS, FIELDS })`);
  const values = { path: '/thing=<the Thing id above>/collection.json', at: '@', host: 'challenges.cloudflare.com', start: 'osr_' };
  const group = (start) => Object.fromEntries(Object.entries(f).filter(([key]) => key.startsWith(start)).map(([key, text]) => [key.slice(start.length), fill(text, values)]));
  const named = (table) => Object.fromEntries(Object.entries(table).map(([key, text]) => [key.replaceAll(' ', '_'), text]));
  assert.deepEqual({ ...named(STATES), second_look: SECOND_LOOK }, group('state_'));
  assert.deepEqual(named(FIELDS), group('wrong_'));
  const { other, no_answer: silent, ...errors } = group('error_');
  assert.deepEqual(named(ERRORS), errors);
  // All other sentences of the script.
  const rest = [...script.replace(tables, '').matchAll(/'([A-Z][^'\n]*\.)'/g)].map((m) => m[1]);
  assert.deepEqual(rest.sort(), [other, silent, ...Object.values(group('say_'))].sort());
});

test('every text is one a page uses now, or one of the two that come later', () => {
  const source = read('test/languages.test.mjs');
  const later = ['shared.language', 'network.explore_link'];
  for (const group of ['shared', 'network', 'form', 'consent']) {
    for (const key of Object.keys(en[group])) {
      if (group === 'form' && /^(?:state|error|wrong|say)_/.test(key)) continue;
      const used = new RegExp(`\\b(?:${{ shared: 'en\\.shared', network: 'n', form: 'f', consent: 'c' }[group]})\\.${key}\\b`).test(source);
      assert.equal(used || key === 'approved', !later.includes(`${group}.${key}`), `${group}.${key}`);
    }
  }
});

test('how complete each language is', (t) => {
  for (const { tag, total, missing, warnings, formReady } of languages) {
    t.diagnostic(`${tag} has ${total - missing.length} of ${total} texts${formReady ? '' : ', and the form does not use it, since its consent text is not approved'}`);
    for (const warning of warnings) t.diagnostic(warning);
  }
  assert.deepEqual([en.missing, ar.missing], [[], []]);
});

test('Arabic is not used by the form before a person approves its consent text', () => {
  assert.deepEqual([ar.dir, ar.consent.version, ar.consent.approved, ar.formReady], ['rtl', '2026-12-25-ar-EG', false, false]);
  assert.deepEqual(formList(languages).map(({ tag }) => tag), languages.filter((l) => l.consent.approved).map(({ tag }) => tag));
  assert.ok(formList(languages).some(({ tag }) => tag === 'en'));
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
const source = JSON.parse(readFileSync(join(LANGUAGES, 'en.json'), 'utf8'));
// A made up translation into German of the texts that keep() picks.
const german = (keep = () => true) => {
  const pairs = (group) => Object.fromEntries(Object.entries(source[group]).filter(([key]) => !['version', 'approved'].includes(key) && keep(`${group}.${key}`)).map(([key, text]) => [key, { en: text, text: `De ${text}` }]));
  return { tag: 'de', name: 'Deutsch', dir: 'ltr', shared: pairs('shared'), network: pairs('network'), form: pairs('form'), consent: { version: '2026-12-25-de', approved: true, ...pairs('consent') } };
};

test('one new file with half of the texts is a new language, with English for the rest', () => {
  let count = 0;
  const half = german((at) => { count += 1; return count % 2 === 1 && !at.startsWith('consent.'); });
  delete half.consent;
  const all = withFiles({ 'de.json': half })();
  const de = all.find((l) => l.tag === 'de');
  assert.deepEqual([de.name, de.dir, de.formReady, de.shared.header, de.shared.made_by], ['Deutsch', 'ltr', false, `De ${source.shared.header}`, source.shared.made_by]);
  assert.ok(de.missing.length > de.total / 2 - 1 && de.missing.length < de.total);
  assert.equal(de.warnings.length, de.missing.length);
  assert.ok(de.warnings.includes('de.json shared.made_by is missing'));
  for (const group of ['shared', 'network', 'form']) assert.deepEqual(Object.keys(de[group]), Object.keys(source[group]));
  assert.equal(formList(all).some(({ tag }) => tag === 'de'), false);
  // With a whole and approved consent block the form may use it, also when other texts are in English.
  assert.ok(formList(withFiles({ 'de.json': german((at) => at !== 'form.send') })()).some(({ tag }) => tag === 'de'));
  // The list ready.mjs writes is no language.
  assert.equal(withFiles({ 'index.json': '[]' })().length, languages.length);
});

test('an old translation is English with a warning, and an error in Arabic and in a consent text', () => {
  const old = (group, key) => (d) => { d[group][key].en = 'Old'; };
  const de = withFiles({ 'de.json': (() => { const d = german(); old('form', 'send')(d); return d; })() })().find((l) => l.tag === 'de');
  assert.deepEqual([de.form.send, de.missing, de.warnings], ['Send', ['form.send'], ['de.json form.send is a translation of an older English text']]);
  assert.throws(withFiles({ 'ar-EG.json': old('form', 'send') }), { message: 'ar-EG.json form.send is a translation of an older English text' });
  const stale = german();
  stale.consent.approved = false;
  old('consent', 'agree')(stale);
  assert.throws(withFiles({ 'de.json': stale }), { message: 'de.json consent.agree is a translation of an older English text' });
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
  ...['x://y', 'WWW.x', 'a@b'].map((text) => [`the address ${text}`, (d) => { d.form.send.text = text; }, 'form.send has an address, and only a placeholder may stand for one']),
  ...['000A', '0007', '202A', '202E', '2066', '2069', '200B', '2028', 'FEFF'].map((code) => [`the character ${code}`, (d) => { d.form.send.text = `a${String.fromCodePoint(parseInt(code, 16))}b`; }, `form.send has the hidden character U+${code}`]),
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
  ['an approval that is a text', (d) => { d.consent.approved = 'true'; }, 'consent.approved must be true or false'],
  ['the version of another consent text', (d) => { d.consent.version = '2026-12-24-ar-EG'; }, 'consent.version must be 2026-12-25-ar-EG'],
  ['no version', (d) => { delete d.consent.version; }, 'consent.version must be 2026-12-25-ar-EG'],
]) {
  test(`a language file with ${what} is refused`, () => {
    let error;
    try { withFiles({ 'ar-EG.json': change })(); } catch (e) { error = e; }
    assert.ok(error?.message.split('\n').includes(`ar-EG.json ${message}`), error?.message);
  });
}

test('a file that is not one language is refused', () => {
  assert.throws(withFiles({ 'de.json': '{' }), /^Error: de\.json is not JSON, /);
  assert.throws(withFiles({ 'de.json': '[]' }), { message: 'de.json is not an object' });
  assert.throws(withFiles({ 'de.json': '{"tag": "de", "name": "Deutsch", "dir": "ltr", "form": {"send": 1, "s\\u0065nd": 2}}' }), /de\.json has the key send twice/);
  assert.throws(withFiles({ 'DE.json': german() }), /DE\.json the file name is no language tag, use de/);
  assert.throws(withFiles({ 'x_y.json': german() }), /x_y\.json the file name is no language tag$/m);
  assert.throws(withFiles({ 'en.json': (d) => { d.consent.approved = false; } }), /en\.json consent\.approved must be true/);
  assert.throws(withFiles({ 'en.json': (d) => { d.form.send = '<'; } }), /en\.json form\.send has one of/);
  // An approved consent text is whole.
  assert.throws(withFiles({ 'de.json': german((at) => at !== 'consent.agree') }), { message: 'de.json consent.approved is true, and a text of the block is missing' });
});

test('Arabic and English must be there, and the invisible characters a language needs are fine', () => {
  const at = join(scratch, 'none');
  cpSync(LANGUAGES, at, { recursive: true });
  rmSync(join(at, 'ar-EG.json'));
  assert.throws(() => readLanguages(at), { message: 'ar-EG.json is missing' });
  const text = 'a\u200cb\u200dc\u200ed\u200fe';
  assert.equal(withFiles({ 'ar-EG.json': (d) => { d.form.send.text = text; } })().find((l) => l.tag === 'ar-EG').form.send, text);
});
