// The form in admin/ is a copy of someone else's code, so its files are compared with admin/SHA256SUMS.
// The font and the pictures in brand/ have such a list too.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

// These four are ours, and a hash beside them proves nothing, since one pull request could change both. What protects
// them, and the sign in address in config.yml, is CODEOWNERS and the check that refuses paths outside things/.
const OWN = new Set(['SHA256SUMS', 'config.yml', 'index.html', 'locales.js']);

export const adminErrors = (folder) => copyErrors(folder, 'admin', OWN);
export const brandErrors = (folder) => copyErrors(folder, 'brand', new Set(['SHA256SUMS']));

const copyErrors = (folder, name, own) => {
  const wanted = new Map(readFileSync(join(folder, 'SHA256SUMS'), 'utf8').split('\n').filter(Boolean).map((line) => {
    const [, digest, path] = /^([0-9a-f]{64}) [ *](.+)$/.exec(line) ?? [undefined, undefined, line];
    return [path, digest];
  }));
  const errors = [];
  for (const entry of readdirSync(folder, { recursive: true, withFileTypes: true })) {
    // Finder leaves .DS_Store behind. The build does not copy it.
    if (entry.isDirectory() || entry.name === '.DS_Store') continue;
    const path = relative(folder, join(entry.parentPath, entry.name)).split(sep).join('/');
    if (!entry.isFile()) errors.push(`${name}/${path} is not a regular file`);
    else if (wanted.has(path)) {
      const digest = createHash('sha256').update(readFileSync(join(folder, path))).digest('hex');
      if (digest !== wanted.get(path)) errors.push(`${name}/${path} is not the file SHA256SUMS names`);
    } else if (!own.has(path)) errors.push(`${name}/${path} is not in SHA256SUMS`);
    wanted.delete(path);
  }
  return [...errors, ...[...wanted.keys()].map((path) => `${name}/${path} is in SHA256SUMS and missing`)];
};
