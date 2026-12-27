// Reads an entry of main for the job that opens pull requests. That job can sign in, so it installs no package and has no
// YAML library, and it believes nothing that the job with the library hands over.
// This is not a second check of an entry. The check Entries has decided about each one before a person merged it. This
// only reads, and it knows only the simple forms, one key on each line with a plain or quoted value and comments. For
// every other form the answer is undefined, and the caller must then change nothing.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './spec.mjs';

const MAX_BYTES = 4096;
export const HIDDEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;
// Notes may have ZWNJ, ZWJ, LRM and RLM, as HIDDEN_IN_NOTES of intake/src/rules.ts says.
const HIDDEN_IN_NOTES = /(?![\u200c-\u200f])[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;
const { collection, contact, notes } = JSON.parse(readFileSync(join(ROOT, 'schema/entry.schema.json'), 'utf8')).properties;
const fits = (value, { pattern, maxLength }, hidden = HIDDEN) => [...value].length <= maxLength && !hidden.test(value) && (!pattern || new RegExp(pattern).test(value));
// The patterns of schema/entry.schema.json, so there is no copy of them.
export const isAddress = (value) => typeof value === 'string' && fits(value, collection);
export const isNotes = (value) => typeof value === 'string' && fits(value, notes, HIDDEN_IN_NOTES) && !new RegExp(notes.not.pattern).test(value);
const isContact = (value) => fits(value, contact);

// The text of a value, or undefined. rest is what stands behind the colon.
const valueOf = (rest) => {
  const quoted = /^(?:("(?:[^"\\]|\\.)*")|'((?:[^']|'')*)')(?: +#.*)?$/.exec(rest);
  if (quoted) {
    if (quoted[2] !== undefined) return quoted[2].replaceAll("''", "'");
    // JSON and YAML agree on these escapes. YAML has more of them, and a half of a pair is not a character.
    const escapes = quoted[1].match(/\\(?:u.{0,4}|.)/g) ?? [];
    return escapes.every((e) => /^\\(?:["\\/bfnrt]|u(?![dD][89a-fA-F])[0-9a-fA-F]{4})$/.test(e)) ? JSON.parse(quoted[1]) : undefined;
  }
  const plain = rest.replace(/ +#.*$/, '');
  // A plain value starts with a letter or a digit. A colon at its end or before a space would make a key of it.
  if (!/^[A-Za-z0-9]/.test(plain) || /:( |$)/.test(plain)) return undefined;
  // YAML reads these as a number, a date or a word of its own and not as text.
  return /^(true|false|null|yes|no|on|off|y|n|\d\S*)$/i.test(plain) ? undefined : plain;
};

// Gives { collection, notes, hidden }, where hidden says that the entry has contact_private, or undefined.
export const readSimpleEntry = (text) => {
  if (Buffer.byteLength(text) > MAX_BYTES) return undefined;
  const found = {};
  for (const line of text.replaceAll('\r\n', '\n').split('\n')) {
    if ((line.startsWith('notes:') ? HIDDEN_IN_NOTES : HIDDEN).test(line)) return undefined;
    if (/^ *(#.*)?$/.test(line)) continue;
    const [, key, rest] = /^(collection|contact|contact_private|guest|notes): +(\S.*?) *$/.exec(line) ?? [];
    if (!key || Object.hasOwn(found, key)) return undefined;
    if (key === 'contact_private' || key === 'guest') found[key] = /^true(?: +#.*)?$/.test(rest) || undefined;
    else found[key] = valueOf(rest);
    if (found[key] === undefined) return undefined;
  }
  if (!isAddress(found.collection) || (found.notes !== undefined && !isNotes(found.notes))) return undefined;
  const hidden = found.contact_private === true;
  // Exactly one of the three. An entry with guest is not one of the intake with receipts, so hidden is false for it.
  if ([found.contact, found.contact_private, found.guest].filter((value) => value !== undefined).length !== 1) return undefined;
  if (found.contact !== undefined && !isContact(found.contact)) return undefined;
  return { collection: found.collection, notes: found.notes, hidden };
};
