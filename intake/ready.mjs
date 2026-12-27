// Stops a deploy while a value only the owner knows is missing, while public/ is not exactly the page and its look, or
// while a language file is wrong. Then it writes the list of the languages of the page, docs/languages.md.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { LIST, listOf, readLanguages } from '../scripts/lib/languages.mjs';
import { complain, say } from '../scripts/lib/text.mjs';

const read = (path) => readFileSync(new URL(path, import.meta.url));
const errors = ['public/guest.html', 'wrangler.toml'].flatMap((file) =>
  (read(file).toString().match(/\[\[[A-Z ]+\]\]|"replace-me[^"]*"/g) ?? []).map((what) => `${file} still has ${what}`));

// Wrangler serves all of public/, so each file has to be named here. The look is a copy of brand/, docs/brand.md.
const LOOK = ['apple-touch-icon.png', 'cairo.LICENSE.txt', 'cairo.woff2', 'favicon.ico', 'favicon.png', 'logo.webp', 'quicksand.LICENSE.txt', 'quicksand.woff2', 'walkthru-earth.svg'];
const wanted = new Map(LOOK.map((name) => [name === 'favicon.ico' ? name : `brand/${name}`, name]));
const PAGE = ['_headers', 'form.css', 'guest.html', 'guest.js'];
const found = readdirSync(new URL('public/', import.meta.url), { recursive: true }).filter((path) => !['brand', 'lang'].includes(path));
for (const path of [...PAGE, ...wanted.keys()]) if (!found.includes(path)) errors.push(`public/${path} is missing`);
for (const path of found) {
  // readLanguages looks at each of these below.
  if (/^lang[/\\][^/\\]+\.json$/.test(path)) continue;
  if (wanted.has(path) ? !read(`public/${path}`).equals(read(`../brand/${wanted.get(path)}`)) : !PAGE.includes(path)) {
    errors.push(wanted.has(path) ? `public/${path} is not the file in brand/` : `public/${path} is not a file of the page`);
  }
}

let languages = [];
try {
  languages = readLanguages();
} catch (e) {
  errors.push(...e.message.split('\n').map((line) => `public/lang/${line}`));
}
if (errors.length === 0) writeFileSync(new URL(`public/lang/${LIST}`, import.meta.url), `${JSON.stringify(listOf(languages), null, 2)}\n`);

// A text that is missing in a language stops nothing.
for (const line of languages.flatMap((l) => l.warnings)) say(line);
for (const line of errors) complain(line);
process.exitCode = errors.length > 0 ? 1 : 0;
