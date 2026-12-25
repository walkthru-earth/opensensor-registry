// A title, an id or an error text can come from a store or from a pull request. Control, format and line separator
// characters are shown as \u{..}, so such a text cannot fake a line of the log or send a terminal code.
// GitHub Actions reads ::name:: at the start of a line and ##[name] anywhere in it as a command, so both are broken up.
export const printable = (text) => String(text)
  .replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/gu, (ch) => `\\u{${ch.codePointAt(0).toString(16)}}`)
  .replaceAll('##[', '## [')
  .replace(/^(\s*):(?=:)/, '$1: ');

export const say = (line) => console.log(printable(line));
export const complain = (line) => console.error(printable(line));

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = (text) => String(text ?? '').replace(/[&<>"']/g, (ch) => ENTITIES[ch]);
