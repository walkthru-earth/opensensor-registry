// The rules of schema/entry.schema.json for the public fields, for both ways into the registry. A test compares them.
export const COLLECTION = /^https:\/\/[A-Za-z0-9.-]+(:[0-9]+)?\/([^\s?#@\\<>"]+\/)?collection\.json$/;
export const EMAIL_IN_NOTES = /[^\s@]@[^\s@]/;
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const HIDDEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;
// What the notes of a guest may not have. ZWNJ, ZWJ, LRM and RLM are fine, since an emoji of a family, Persian and Arabic use
// them, and so are the variation selectors. What turns the direction of the text around it is not.
export const HIDDEN_IN_NOTES = /(?![\u200c-\u200f]|\p{Variation_Selector})[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u;
// Something a person can see.
export const SEEN = /(?!\p{Default_Ignorable_Code_Point})\S/u;
export const PUBLIC_LIMITS = { collection: 1000, notes: 280, token: 2048 };
