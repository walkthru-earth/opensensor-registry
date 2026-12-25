// Stops a deploy while a value only the owner knows is missing.
import { readFileSync } from 'node:fs';

const missing = ['public/index.html', 'wrangler.toml'].flatMap((file) =>
  (readFileSync(new URL(file, import.meta.url), 'utf8').match(/\[\[[A-Z ]+\]\]|"replace-me[^"]*"/g) ?? []).map((what) => `${file} still has ${what}`));
for (const line of missing) console.error(line);
process.exitCode = missing.length > 0 ? 1 : 0;
