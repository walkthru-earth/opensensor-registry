// The Things that Walkthru.Earth hosts, docs/hosting.md. gateway/hosted.json lists them with the version of their key, and
// gateway/wrangler.toml says where their files go. The Worker in gateway/ uses the same two files.
import { lstatSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, sep } from 'node:path';
import { UUID, versionOf } from '../../gateway/src/keys.ts';
import { ROOT } from './spec.mjs';

export { UUID };
export const HOSTED_FILE = join(ROOT, 'gateway/hosted.json');
const SETTINGS_FILE = join(ROOT, 'gateway/wrangler.toml');

export const textOf = (hosted) => `${JSON.stringify(Object.fromEntries(Object.entries(hosted).sort(([a], [b]) => (a < b ? -1 : 1))), null, 2)}\n`;

// One line for each Thing in the order of the UUIDs, so a pull request shows exactly what it changes.
export const readHosted = (file = HOSTED_FILE) => {
  const text = readFileSync(file, 'utf8');
  const hosted = JSON.parse(text);
  if (typeof hosted !== 'object' || hosted === null || Array.isArray(hosted)) throw new Error('hosted.json is not an object');
  for (const id of Object.keys(hosted)) if (!UUID.test(id) || !versionOf(hosted, id)) throw new Error(`hosted.json has a line that is no UUID with a version, ${id}`);
  if (textOf(hosted) !== text) throw new Error('hosted.json is not written as host-thing.mjs writes it, or names a Thing twice');
  return hosted;
};

export const writeHosted = (hosted, file = HOSTED_FILE) => {
  writeFileSync(`${file}.new`, textOf(hosted), { flag: 'wx' });
  renameSync(`${file}.new`, file);
};

// The time as YYYYMMDDHHMMSS. It is higher than each version before it, also when the line was gone for a while, so a key
// that has ended never works again.
export const nextVersion = (old = 0, now = Date.now()) => Math.max(Number(new Date(now).toISOString().replace(/\D/g, '').slice(0, 14)), old + 1);

// The [vars] of the Worker, which are plain texts.
export const readSettings = (file = SETTINGS_FILE) => {
  const [, vars = ''] = /^\[vars\]\n([^]*?)(?=^\[)/m.exec(readFileSync(file, 'utf8')) ?? [];
  const settings = Object.fromEntries([...vars.matchAll(/^([A-Z_]+) = "([^"\\\n]+)"$/gm)].map(([, name, value]) => [name, value]));
  for (const name of ['HOSTNAME', 'UPSTREAM', 'BUCKET', 'PREFIX', 'REGION', 'ROLE_ARN']) if (!settings[name]) throw new Error(`wrangler.toml has no ${name}`);
  if (!/^https:\/\/[a-z0-9.-]+$/.test(settings.UPSTREAM)) throw new Error('UPSTREAM of wrangler.toml is not an https address with nothing after the host');
  return settings;
};

export const folderOf = (id, { UPSTREAM, BUCKET, PREFIX }) => `${UPSTREAM}/${BUCKET}/${PREFIX}/thing=${id}/`;

// The upload target of the board, by the names of its settings. The secret is not one of these lines.
export const boardSettings = (id, { HOSTNAME, UPSTREAM, BUCKET, PREFIX, REGION }) => [
  ['up.kind', 's3'], ['up.s3.flavor', 'generic'], ['up.endpoint', `https://${HOSTNAME}`], ['up.s3.style', 'path'], ['up.s3.region', REGION],
  ['up.s3.bucket', BUCKET], ['up.prefix', PREFIX], ['up.public_endpoint', UPSTREAM], ['up.s3.key_id', id],
  ['up.host_name', 'Walkthru.Earth'], ['up.host_url', 'https://walkthru.earth'], ['up.source_url', `https://registry.opensensor.space/#${id}`],
];

// With links resolved and the spelling of the disk, since macOS takes a path in upper or lower case for the same one.
const isInside = (folder) => {
  const way = relative(realpathSync.native(ROOT), realpathSync.native(folder));
  return way !== '..' && !way.startsWith(`..${sep}`);
};

// Looked at before anything is made. The file must be a new one.
export const checkKeyFile = (file) => {
  if (lstatSync(file, { throwIfNoEntry: false })) throw new Error(`${file} exists. Look at it first, it can hold a key`);
  const folder = dirname(file);
  if (!statSync(folder, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`the folder ${folder} does not exist`);
  if (isInside(folder)) throw new Error('the key file is inside this repository. Give a path outside of it');
};

export const readMaster = (file) => {
  const stat = statSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile()) throw new Error('--master is not a file');
  const real = realpathSync.native(file);
  if (isInside(dirname(real))) throw new Error('the master secret is inside this repository. Move it out, and make a new one if it was ever committed');
  if (process.platform !== 'win32' && (stat.mode & 0o077) !== 0) throw new Error(`others on this computer can read the master secret. Run chmod 600 on ${basename(real)}`);
  return readFileSync(real, 'utf8');
};
