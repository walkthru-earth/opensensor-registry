// The texts of the network page and of the intake form in each language, docs/languages.md. ready.mjs of intake/ runs
// this too, so it needs no package.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { printable } from './text.mjs';

export const LANGUAGES = fileURLToPath(new URL('../../intake/public/lang/', import.meta.url));
// ready.mjs writes this list for the form.
export const LIST = 'index.json';
// A missing or old text in these is an error. In any other language it is a warning, and that text is in English.
const COMPLETE = ['en', 'ar-EG'];
const GROUPS = ['shared', 'network', 'form', 'consent'];
const CONSENT_FIELDS = ['version', 'approved'];

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const has = (object, key) => isObject(object) && Object.hasOwn(object, key);

// 'a {b} c' gives ['a ', 'b', ' c']. Each second part is the name of a placeholder.
export const partsOf = (text) => text.split(/\{([a-z_]+)\}/);
const placeholdersOf = (text) => partsOf(text).filter((_, i) => i % 2 === 1).sort().join(', ');
const numbersOf = (text) => (text.match(/[0-9]+/g) ?? []).sort().join(', ');

// What no text may have. ZWJ, ZWNJ, LRM and RLM are the only invisible characters some languages need.
const textError = (text, limit) => {
  if (typeof text !== 'string' || text.trim() === '') return 'is empty or not a text';
  if (text !== text.trim()) return 'starts or ends with a space';
  if ([...text].length > limit) return `is longer than ${limit} characters`;
  if (/[<>&]/.test(text)) return 'has one of the characters < > &, and no HTML is allowed';
  if (/:\/\/|www\.|@/i.test(text)) return 'has an address, and only a placeholder may stand for one';
  const hidden = /(?![\u200c-\u200f])[\p{C}\p{Zl}\p{Zp}]/u.exec(text);
  if (hidden) return `has the hidden character U+${hidden[0].codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}`;
  if (/(?![0-9])\p{Nd}/u.test(text)) return 'has other digits than 0 to 9';
  if (/[{}]/.test(partsOf(text).filter((_, i) => i % 2 === 0).join(''))) return 'has a { or } that is not part of a placeholder';
  return undefined;
};

// JSON.parse keeps only the last of two equal keys and says nothing, so the first text would be lost.
const twice = (json) => {
  const open = [];
  for (const [token, name, colon] of json.matchAll(/("(?:[^"\\]|\\.)*")(\s*:)?|[{}]/g)) {
    if (token === '{') open.push(new Set());
    else if (token === '}') open.pop();
    else if (colon) {
      const key = JSON.parse(name);
      if (open.at(-1).has(key)) return key;
      open.at(-1).add(key);
    }
  }
  return undefined;
};

const directionOf = (tag) => {
  const locale = new Intl.Locale(tag);
  return (locale.getTextInfo?.() ?? locale.textInfo)?.direction;
};

const parse = (folder, name) => {
  const json = readFileSync(join(folder, name), 'utf8');
  let doc;
  try {
    doc = JSON.parse(json);
  } catch (e) {
    throw new Error(printable(`${name} is not JSON, ${e.message}`));
  }
  if (!isObject(doc)) throw new Error(`${name} is not an object`);
  return { doc, double: twice(json) };
};

const headErrors = (tag, doc) => {
  const errors = [];
  let canonical;
  try { [canonical] = Intl.getCanonicalLocales(tag); } catch { /* no tag at all */ }
  if (canonical !== tag) errors.push(`the file name is no language tag${canonical ? `, use ${canonical}` : ''}`);
  if (doc.tag !== tag) errors.push('tag is not the file name');
  const wrong = textError(doc.name, 40);
  if (wrong) errors.push(`name ${wrong}`);
  const expected = canonical && directionOf(canonical);
  if (!['ltr', 'rtl'].includes(doc.dir) || (expected && doc.dir !== expected)) errors.push(`dir must be ${expected ?? 'ltr or rtl'}`);
  for (const key of Object.keys(doc)) if (!['tag', 'name', 'dir', ...GROUPS].includes(key)) errors.push(`${key} is not a known key`);
  return errors;
};

const readEnglish = (doc) => {
  const errors = headErrors('en', doc);
  for (const group of GROUPS) {
    if (!isObject(doc[group])) errors.push(`${group} is missing`);
    for (const [key, text] of Object.entries(doc[group] ?? {})) {
      const wrong = group === 'consent' && CONSENT_FIELDS.includes(key) ? undefined : textError(text, 1000);
      if (wrong) errors.push(`${group}.${key} ${wrong}`);
    }
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(doc.consent?.version)) errors.push('consent.version is not a date');
  if (doc.consent?.approved !== true) errors.push('consent.approved must be true, since the form falls back to English');
  return errors;
};

// Compares one translation with the English. Gives its texts, with English where one is missing or old.
const readTranslation = (tag, doc, english) => {
  const [errors, warnings, missing, texts] = [headErrors(tag, doc), [], [], {}];
  for (const group of GROUPS) {
    const own = has(doc, group) ? doc[group] : {};
    if (!isObject(own)) {
      errors.push(`${group} is not an object`);
      continue;
    }
    const fields = group === 'consent' ? CONSENT_FIELDS : [];
    for (const key of Object.keys(own)) if (!has(english[group], key)) errors.push(`${group}.${key} is not a known key`);
    texts[group] = {};
    for (const [key, en] of Object.entries(english[group])) {
      if (fields.includes(key)) continue;
      const at = `${group}.${key}`;
      const pair = has(own, key) ? own[key] : undefined;
      texts[group][key] = en;
      let gap;
      if (pair === undefined) gap = `${at} is missing`;
      else if (!isObject(pair) || Object.keys(pair).sort().join() !== 'en,text') errors.push(`${at} must have en and text, and nothing else`);
      else {
        const wrong = textError(pair.text, 2 * [...en].length + 40);
        if (wrong) errors.push(`${at} ${wrong}`);
        // The old English of a stale text says which placeholders and numbers belong in it. The new text is not judged by them.
        else if (pair.en !== en) gap = `${at} is a translation of an older English text`;
        else if (placeholdersOf(pair.text) !== placeholdersOf(en)) errors.push(`${at} must have the placeholders of the English text, ${placeholdersOf(en) || 'which has none'}`);
        else if (numbersOf(pair.text) !== numbersOf(en)) errors.push(`${at} must have the numbers of the English text, ${numbersOf(en) || 'which has none'}`);
        else texts[group][key] = pair.text;
      }
      if (gap === undefined) continue;
      missing.push(at);
      // Nobody may agree to a text that says something else than the English one.
      (COMPLETE.includes(tag) || (group === 'consent' && pair !== undefined) ? errors : warnings).push(gap);
    }
  }
  const { version, approved } = doc.consent ?? {};
  if (isObject(doc.consent)) {
    if (typeof approved !== 'boolean') errors.push('consent.approved must be true or false');
    // A number at the end is for a change of the translation alone.
    const wanted = `${english.consent.version}-${tag}`;
    const rest = typeof version === 'string' && version.startsWith(wanted) ? version.slice(wanted.length) : 'x';
    if (!/^(-[2-9])?$/.test(rest)) errors.push(`consent.version must be ${wanted}`);
    if (approved === true && missing.some((at) => at.startsWith('consent.'))) errors.push('consent.approved is true, and a text of the block is missing');
  } else if (COMPLETE.includes(tag)) errors.push('consent.version is missing');
  const { consent, ...rest } = texts;
  return { errors, warnings, language: { ...rest, consent: { version, approved: approved === true, ...consent }, missing } };
};

// All languages, English first. Throws with one line for each fault. `formReady` says if the intake form may use a
// language. When it is false, the whole form is in English. `missing` names the texts that are in English.
export const readLanguages = (folder = LANGUAGES) => {
  const { doc: english, double } = parse(folder, 'en.json');
  const faults = [...readEnglish(english), ...(double === undefined ? [] : [`has the key ${double} twice`])].map((e) => `en.json ${e}`);
  if (faults.length > 0) throw new Error(faults.map(printable).join('\n'));
  const total = GROUPS.reduce((sum, group) => sum + Object.keys(english[group]).length, -CONSENT_FIELDS.length);
  const languages = [{ ...english, missing: [], warnings: [], formReady: true, total }];
  for (const name of readdirSync(folder).filter((n) => n.endsWith('.json') && !['en.json', LIST].includes(n)).sort()) {
    const tag = name.slice(0, -'.json'.length);
    try {
      const { doc, double: again } = parse(folder, name);
      const { errors, warnings, language } = readTranslation(tag, doc, english);
      if (again !== undefined) errors.push(`has the key ${again} twice`);
      faults.push(...errors.map((e) => `${name} ${e}`));
      languages.push({ tag, name: doc.name, dir: doc.dir, ...language, warnings: warnings.map((w) => `${name} ${w}`), formReady: language.consent.approved, total });
    } catch (e) {
      faults.push(e.message);
    }
  }
  for (const tag of COMPLETE) if (!languages.some((l) => l.tag === tag) && !faults.some((f) => f.startsWith(`${tag}.json `))) faults.push(`${tag}.json is missing`);
  if (faults.length > 0) throw new Error(faults.map(printable).join('\n'));
  return languages;
};

// The list the form reads, with only the languages it may use.
export const formList = (languages) => languages.filter((l) => l.formReady).map(({ tag, name, dir }) => ({ tag, name, dir }));
