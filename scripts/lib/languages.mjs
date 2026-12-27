// The texts of the network page, the intake form and the page for guests in each language, docs/languages.md. ready.mjs of intake/ runs
// this too, so it needs no package.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONSENTS } from '../../intake/src/consent.ts';
import { printable } from './text.mjs';

export const LANGUAGES = fileURLToPath(new URL('../../intake/public/lang/', import.meta.url));
// ready.mjs writes this list for the form.
export const LIST = 'index.json';
// A missing or old text in these is an error. In any other language it is a warning, and that text is in English.
const COMPLETE = ['en', 'ar-EG'];
// A language gets a folder of its own on the site, and these are taken. Each could be a language tag.
const TAKEN = ['admin', 'brand'];
const GROUPS = ['shared', 'network', 'form', 'guest', 'consent'];
const LIMIT = 1000;

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const has = (object, key) => isObject(object) && Object.hasOwn(object, key);

// 'a {b} c' gives ['a ', 'b', ' c']. Each second part is the name of a placeholder.
export const partsOf = (text) => text.split(/\{([a-z_]+)\}/);
const placeholdersOf = (text) => partsOf(text).filter((_, i) => i % 2 === 1).sort().join(', ');
const numbersOf = (text) => (text.normalize('NFKC').match(/[0-9]+/g) ?? []).sort().join(', ');

// Names with a dot, such as collection.json. The last part needs two characters, so that z.B. is none.
const NAME = /[\p{L}\p{M}\p{N}-]+(?:\.[\p{L}\p{M}\p{N}-]+)*\.[\p{L}\p{M}\p{N}-]{2,}/gu;
const namesOf = (text) => (text.match(NAME) ?? []).filter((name) => /\p{L}/u.test(name));
// A language can put a word part before or after a name, as in collection.json-Datei. But no Latin letter or digit may touch
// it, since evilOpenSensor.Space is another host.
const withoutNames = (text, english) => namesOf(english).reduce(
  (rest, name) => rest.replace(new RegExp(`(?<![a-z0-9]-*)${name.replaceAll('.', '\\.')}(?![a-z0-9])`, 'giu'), 'xx'), text);

// What no text may have. ZWJ, ZWNJ, LRM and RLM are the only invisible characters some languages need, with the variation
// selectors. This finds what is easy to find. A person still reads each text.
const textError = (text, limit, english = '') => {
  if (typeof text !== 'string' || text.trim() === '') return 'is empty or not a text';
  if (text !== text.trim()) return 'starts or ends with a space';
  if ([...text].length > limit) return `is longer than ${limit} characters`;
  const hidden = /(?![\u200c-\u200f]|\p{Variation_Selector})[\p{C}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u.exec(text);
  if (hidden) return `has the hidden character U+${hidden[0].codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}`;
  // Burmese has six marks in a row.
  if (/[\p{M}\u200c-\u200f]{7}|[\u200c-\u200f]{3}/u.test(text)) return 'has too many marks or joiners in a row';
  if (/(?![0-9])\p{Nd}/u.test(text)) return 'has other digits than 0 to 9';
  if (/[{}]/.test(partsOf(text).filter((_, i) => i % 2 === 0).join(''))) return 'has a { or } that is not part of a placeholder';
  // The plain form, in which a wide or small @ is an @. A placeholder counts as a word.
  const plain = partsOf(text).map((part, i) => (i % 2 === 0 ? part : 'xx')).join('').normalize('NFKC').replace(/[\u200c-\u200f]/g, '');
  if (!/(?!\p{Default_Ignorable_Code_Point})[\p{L}\p{N}]/u.test(plain)) return 'has no letter or digit';
  if (/[<>&]/.test(plain)) return 'has one of the characters < > &, and no HTML is allowed';
  if (/@|\/\/|\\|www\.|mailto:|[a-z][a-z0-9+.-]*:\S/i.test(plain)) return 'has an address, and only a placeholder may stand for one';
  const [name] = namesOf(withoutNames(plain, english));
  if (name) return `has ${name}, which the English text does not have`;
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

// SHA-256 of all a person agrees to, the version and each text, sorted by key.
const hashOf = (consent) => createHash('sha256').update(JSON.stringify(Object.entries(consent).sort(([a], [b]) => (a < b ? -1 : 1)))).digest('hex');
// Only the list in intake/src/consent.ts approves a text. The same version with another text is an error, not a new text.
const approval = ({ version }, hash, approved) => {
  if (!Object.hasOwn(approved, version)) return { ready: false, errors: [] };
  const ready = approved[version] === hash;
  return { ready, errors: ready ? [] : [`consent has the version ${version}, which is approved with another text`] };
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
  if (TAKEN.includes(tag)) errors.push('the file name is a folder of the site');
  if (doc.tag !== tag) errors.push('tag is not the file name');
  const wrong = textError(doc.name, 40);
  if (wrong) errors.push(`name ${wrong}`);
  if (canonical && doc.dir !== directionOf(canonical)) errors.push(`dir must be ${directionOf(canonical)}`);
  for (const key of Object.keys(doc)) if (!['tag', 'name', 'dir', ...GROUPS].includes(key)) errors.push(`${key} is not a known key`);
  return errors;
};

const readEnglish = (doc, approved) => {
  const errors = headErrors('en', doc);
  for (const group of GROUPS) {
    if (!isObject(doc[group])) errors.push(`${group} is missing`);
    for (const [key, text] of Object.entries(doc[group] ?? {})) {
      const wrong = textError(text, LIMIT, String(text));
      if (wrong) errors.push(`${group}.${key} ${wrong}`);
    }
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(doc.consent?.version)) errors.push('consent.version is not a date');
  if (errors.length > 0) return { errors };
  const consentHash = hashOf(doc.consent);
  const { ready, errors: other } = approval(doc.consent, consentHash, approved);
  if (!ready && other.length === 0) other.push(`consent has the version ${doc.consent.version}, which is not approved, and the form needs it`);
  return { errors: other.map((e) => `${e}. Its SHA-256 is ${consentHash}`), consentHash };
};

// Compares one translation with the English. Gives its texts, with English where one is missing or old.
const readTranslation = (tag, doc, english, approved) => {
  const [errors, warnings, missing, texts] = [headErrors(tag, doc), [], [], {}];
  for (const group of GROUPS) {
    const own = has(doc, group) ? doc[group] : {};
    if (!isObject(own)) {
      errors.push(`${group} is not an object`);
      continue;
    }
    for (const key of Object.keys(own)) if (!has(english[group], key)) errors.push(`${group}.${key} is not a known key`);
    texts[group] = {};
    for (const [key, en] of Object.entries(english[group])) {
      if (group === 'consent' && key === 'version') continue;
      const at = `${group}.${key}`;
      const pair = has(own, key) ? own[key] : undefined;
      texts[group][key] = en;
      let gap;
      if (pair === undefined) gap = `${at} is missing`;
      else if (!isObject(pair) || Object.keys(pair).sort().join() !== 'en,text') errors.push(`${at} must have en and text, and nothing else`);
      else {
        // An old text is held to its own English, since it was right for that one.
        const wrong = textError(pair.text, pair.en === en ? 2 * [...en].length + 40 : LIMIT, String(pair.en));
        if (wrong) errors.push(`${at} ${wrong}`);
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
  const version = isObject(doc.consent) ? doc.consent.version : undefined;
  if (isObject(doc.consent)) {
    // A number at the end is for a change of the translation alone.
    const wanted = `${english.consent.version}-${tag}`;
    const rest = typeof version === 'string' && version.startsWith(wanted) ? version.slice(wanted.length) : 'x';
    if (!/^(-([2-9]|[1-9][0-9]+))?$/.test(rest)) errors.push(`consent.version must be ${wanted}`);
  } else if (COMPLETE.includes(tag)) errors.push('consent.version is missing');
  const consent = { version, ...texts.consent };
  // A block with a gap has no hash, so it is never the text of a version.
  const consentHash = missing.some((at) => at.startsWith('consent.')) ? undefined : hashOf(consent);
  const { ready, errors: other } = approval(consent, consentHash, approved);
  return { errors: [...errors, ...other], warnings, language: { ...texts, consent, consentHash, missing, formReady: ready } };
};

// All languages, English first. Throws with one line for each fault. `formReady` says if the intake form may use a
// language. When it is false, the whole form is in English. `missing` names the texts that are in English. `consentHash`
// goes in the list of approved texts once the owner, or the manager agent the owner gave this to, approves the text.
export const readLanguages = (folder = LANGUAGES, approved = CONSENTS) => {
  const { doc: english, double } = parse(folder, 'en.json');
  const { errors: wrong, consentHash } = readEnglish(english, approved);
  const faults = [...wrong, ...(double === undefined ? [] : [`has the key ${double} twice`])].map((e) => `en.json ${e}`);
  if (faults.length > 0) throw new Error(faults.map(printable).join('\n'));
  const total = GROUPS.reduce((sum, group) => sum + Object.keys(english[group]).length, -1);
  const languages = [{ ...english, missing: [], warnings: [], consentHash, formReady: true, total }];
  for (const name of readdirSync(folder).filter((n) => n.endsWith('.json') && !['en.json', LIST].includes(n)).sort()) {
    const tag = name.slice(0, -'.json'.length);
    try {
      const { doc, double: again } = parse(folder, name);
      const { errors, warnings, language } = readTranslation(tag, doc, english, approved);
      if (again !== undefined) errors.push(`has the key ${again} twice`);
      faults.push(...errors.map((e) => `${name} ${e}`));
      languages.push({ tag, name: doc.name, dir: doc.dir, ...language, warnings: warnings.map((w) => `${name} ${w}`), total });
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
