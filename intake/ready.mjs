// Stops a deploy while a value only the owner knows is missing, or while public/ is not exactly the form and its look.
import { readFileSync, readdirSync } from 'node:fs';

const read = (path) => readFileSync(new URL(path, import.meta.url));
const errors = ['public/index.html', 'wrangler.toml'].flatMap((file) =>
  (read(file).toString().match(/\[\[[A-Z ]+\]\]|"replace-me[^"]*"/g) ?? []).map((what) => `${file} still has ${what}`));

// Wrangler serves all of public/, so each file has to be named here. The look is a copy of brand/, docs/brand.md.
const LOOK = ['apple-touch-icon.png', 'favicon.ico', 'favicon.png', 'logo.webp', 'quicksand.LICENSE.txt', 'quicksand.woff2', 'walkthru-earth.svg'];
const wanted = new Map(LOOK.map((name) => [name === 'favicon.ico' ? name : `brand/${name}`, name]));
const FORM = ['_headers', 'form.css', 'form.js', 'index.html'];
const found = readdirSync(new URL('public/', import.meta.url), { recursive: true }).filter((path) => path !== 'brand');
for (const path of [...FORM, ...wanted.keys()]) if (!found.includes(path)) errors.push(`public/${path} is missing`);
for (const path of found) {
  if (wanted.has(path) ? !read(`public/${path}`).equals(read(`../brand/${wanted.get(path)}`)) : !FORM.includes(path)) {
    errors.push(wanted.has(path) ? `public/${path} is not the file in brand/` : `public/${path} is not a file of the form`);
  }
}

for (const line of errors) console.error(line);
process.exitCode = errors.length > 0 ? 1 : 0;
