// The approved consent texts, each version with the SHA-256 of its whole block in public/lang/. The owner approves a text,
// or the manager agent the owner gave this to, see docs/languages.md.
// The Worker accepts each version here and no other, and registration.schema.json names the same ones.
// This is the only list. A language file cannot approve itself, docs/languages.md says how a text gets in here.
export const CONSENTS: Record<string, string> = {
  '2026-12-25': 'a67fcd70f2ceda7048fa918dc793e3f73a9bc1c84334fdd94c70b083eaeca7f1',
  '2026-12-25-ar-EG': '997099b9e9f241a88dffca6133140021219ed66f41ad036893207a32b8672056',
};
