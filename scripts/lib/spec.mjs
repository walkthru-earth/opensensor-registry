// The pinned checkouts of stac-opensensor and opensensor-validator, and the vendored STAC schemas. spec.json is the only
// place that names a version. A checkout is fetched once into .cache/ and checked by its commit. Later runs need no
// network. Its packages come from its own package-lock.json with no install script. Each schema is in schema/vendor/ and
// is checked by its SHA-256.
//   npm run setup
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const PIN = JSON.parse(readFileSync(join(ROOT, 'spec.json'), 'utf8'));
const CACHE = join(ROOT, '.cache');
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const git = (folder, ...args) => execFileSync('git', ['-C', folder, ...args], { encoding: 'utf8' }).trim();

const fetched = (name, { repository, commit }, packages) => {
  const target = join(CACHE, name, commit);
  if (!existsSync(target)) {
    const partial = `${target}.partial`;
    rmSync(partial, { recursive: true, force: true });
    mkdirSync(partial, { recursive: true });
    git(partial, 'init', '--quiet');
    git(partial, 'fetch', '--quiet', '--depth', '1', repository, commit);
    git(partial, '-c', 'advice.detachedHead=false', 'checkout', '--quiet', 'FETCH_HEAD');
    execFileSync('npm', ['ci', packages, '--ignore-scripts', '--no-audit', '--no-fund', '--loglevel=error'],
      { cwd: partial, stdio: ['ignore', 'inherit', 'inherit'] });
    renameSync(partial, target);
  }
  const head = git(target, 'rev-parse', 'HEAD');
  if (head !== commit) throw new Error(`${target} is at ${head}, spec.json says ${commit}. Delete that folder and run again`);
  if (git(target, 'status', '--porcelain')) throw new Error(`${target} has local changes. Delete that folder and run again`);
  return target;
};

export const checkout = () => fetched('stac-opensensor', PIN, '--include=dev');
export const validatorCheckout = () => fetched('opensensor-validator', PIN.validator, '--omit=dev');

// Maps each schema URL a known document can name, or that one of those schemas refers to, to a local file.
// The two schemas of the profile come from the checkout. The published copies of them can be older than the pin.
export const schemaFiles = (folder) => {
  const files = new Map();
  for (const [url, digest] of Object.entries(PIN.schemas)) {
    const { host, pathname } = new URL(url);
    const file = join(ROOT, 'schema/vendor', host, pathname);
    if (sha256(readFileSync(file)) !== digest) throw new Error(`${file} is not the file spec.json names`);
    files.set(url, file);
  }
  for (const name of ['schema.json', 'profile.json']) files.set(`${PIN.published}${name}`, join(folder, 'json-schema', name));
  return files;
};

const script = (folder, name) => import(pathToFileURL(join(folder, 'scripts', name)));

// What the checks of stac-opensensor need, from a checkout that loadSpec has compared with the pin.
export const loadScripts = async (folder) => ({
  canonical: await script(folder, 'canonical.mjs'),
  checks: await script(folder, 'checks.mjs'),
  portolan: await script(folder, 'portolan.mjs'),
  h3: createRequire(join(folder, 'package.json'))('h3-js'),
});

export const loadSpec = async () => {
  const folder = checkout();
  return {
    folder,
    commit: PIN.commit,
    validator: validatorCheckout(),
    stacSchemas: schemaFiles(folder),
    ...await loadScripts(folder),
  };
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { folder, validator, stacSchemas } = await loadSpec();
  console.log(`${folder}\n${validator}\n${stacSchemas.size} schemas ready`);
}
