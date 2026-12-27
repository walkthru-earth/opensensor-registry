import { CONSENTS } from './consent.ts';

// The same rules as schema/entry.schema.json for the public fields. The address must end in the folder of the Thing,
// as the registry asks. The registry checks an entry again before it opens a pull request.
// The contact is an email address and stays private.
export const COLLECTION = /^https:\/\/[A-Za-z0-9.-]+(:[0-9]+)?\/([^\s?#@\\<>"]+\/)?collection\.json$/;
export const EMAIL_IN_NOTES = /[^\s@]@[^\s@]/;
export const LIMITS = { collection: 1000, contact: 254, notes: 280, token: 2048 };
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// Narrow on purpose. No quotes, no display name, ASCII only.
const EMAIL = /^[A-Za-z0-9][A-Za-z0-9._%+-]{0,63}@([A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$/;
// osr_ and 32 random bytes as base64url. The prefix tells it from a hash, since a SHA-256 as base64url also has 43
// characters and would be hashed again.
export const RECEIPT = /^osr_[A-Za-z0-9_-]{43}$/;
// SHA-256 of the receipt text, from a client that keeps the receipt.
const RECEIPT_HASH = /^[0-9a-f]{64}$/;
const HIDDEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;

export type Entry = { thing: string; collection: string; contact: string; notes: string | null; consent: string; receipt: string | null; receiptHash: string | null };
export type Checked = { ok: true; entry: Entry; token: string } | { ok: false; fields: string[] };

const FIELDS = ['thing', 'collection', 'contact', 'notes', 'consent', 'receipt', 'receipt_hash', 'token'];
const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

// Names the bad fields and never repeats a value.
export const check = (body: unknown): Checked => {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return { ok: false, fields: ['body'] };
  const b = body as Record<string, unknown>;
  const thing = text(b.thing).toLowerCase();
  const collection = text(b.collection);
  const contact = text(b.contact);
  const notes = text(b.notes);
  const token = text(b.token);
  const fields: string[] = [];
  if (Object.keys(b).some((key) => !FIELDS.includes(key))) fields.push('body');
  if (!UUID.test(thing)) fields.push('thing');
  if (collection.length > LIMITS.collection || HIDDEN.test(collection) || !COLLECTION.test(collection)
    || !collection.endsWith(`/thing=${thing}/collection.json`)) fields.push('collection');
  if (contact.length > LIMITS.contact || !EMAIL.test(contact)) fields.push('contact');
  if ((b.notes !== undefined && b.notes !== null && typeof b.notes !== 'string') || notes.length > LIMITS.notes
    || HIDDEN.test(notes) || EMAIL_IN_NOTES.test(notes)) fields.push('notes');
  // The version of the text the person read. Each language has its own.
  if (typeof b.consent !== 'string' || !Object.hasOwn(CONSENTS, b.consent)) fields.push('consent');
  // Exactly one of the two. They are not trimmed or changed, since a wrong hash would lock the owner out.
  const [receipt, receiptHash] = [b.receipt, b.receipt_hash];
  if (receipt !== undefined && receiptHash !== undefined) fields.push('receipt', 'receipt_hash');
  else if (receiptHash !== undefined) { if (typeof receiptHash !== 'string' || !RECEIPT_HASH.test(receiptHash)) fields.push('receipt_hash'); }
  else if (typeof receipt !== 'string' || !RECEIPT.test(receipt)) fields.push('receipt');
  if (token === '' || token.length > LIMITS.token) fields.push('token');
  if (fields.length > 0) return { ok: false, fields };
  return { ok: true, token, entry: { thing, collection, contact, notes: notes || null, consent: b.consent as string, receipt: (receipt as string | undefined) ?? null, receiptHash: (receiptHash as string | undefined) ?? null } };
};
