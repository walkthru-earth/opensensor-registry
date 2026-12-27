// The rules of schema/entry.schema.json for the public fields, for both ways into the registry. A test compares them.
export const COLLECTION = /^https:\/\/[A-Za-z0-9.-]+(:[0-9]+)?\/([^\s?#@\\<>"]+\/)?collection\.json$/;
export const EMAIL_IN_NOTES = /[^\s@]@[^\s@]/;
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const HIDDEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;
export const PUBLIC_LIMITS = { collection: 1000, notes: 280, token: 2048 };
