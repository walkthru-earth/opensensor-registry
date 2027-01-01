#!/usr/bin/env node
// Uploads the documents a dry run of store-catalog.mjs planned.
//   node scripts/store-upload.mjs <folder> <https://host/bucket/prefix> [--network-copy | --previews | --development]
//
// With --network-copy the documents come from network-copy.mjs, and the three files of the root are the only names it takes.
// With --previews they come from previews.mjs, and the map preview of a Thing is the only name it takes.
// With --development the store is the product for tests, docs/environments.md. Without it that one is refused.
// This runs in the job that holds the store sign in. It needs no npm package and reads no document of a Thing. The
// folder comes from a job that did both, so nothing in it is trusted. A name must be one a catalog host may write, and
// each file must have the size and SHA-256 of the plan. All of that is checked before the first write. Each write holds
// only while the object is still the one the plan read. The AWS CLI does the write, with the credentials in the environment.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PLAN_FILE, addressOf, contentTypeOf, mayUseHttp } from './store-catalog.mjs';
import { MAX_BYTES } from './lib/plan-guard.mjs';
import { complain, say } from './lib/text.mjs';

// The same names as HOST_FILE in catalog-host.mjs of the spec. A test compares both.
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
export const HOST_FILE = new RegExp(`^(thing=${UUID}/year=[0-9]{4}/(month=(0[1-9]|1[0-2])/)?)?(catalog\\.json|README\\.md|AGENTS\\.md)$`);
// The copy of the network Catalog lies beside folders of others, docs/network-copy.md, so it gets no name inside a folder.
export const COPY_FILE = /^(catalog\.json|README\.md|AGENTS\.md)$/;
// The one file that the host writes beside the documents of a board.
export const PREVIEW_FILE = new RegExp(`^thing=${UUID}/thumbnail\\.png$`);
const KIND = new Map([[HOST_FILE, 'a catalog host may write'], [COPY_FILE, 'of the copy of the network Catalog'], [PREVIEW_FILE, 'of a map preview']]);

// A folder that is a link is not entered, and is then a file the plan does not name.
const filesOf = (folder, at = '') => readdirSync(join(folder, at), { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? filesOf(folder, `${at}${e.name}/`) : [`${at}${e.name}`]));

export const plannedFiles = (folder, names = HOST_FILE) => {
  const { documents } = JSON.parse(readFileSync(join(folder, PLAN_FILE), 'utf8'));
  if (!Array.isArray(documents)) throw new Error('the plan has no list of documents');
  const seen = new Set();
  const found = filesOf(folder);
  for (const { path, bytes, sha256, replaces } of documents) {
    if (typeof path !== 'string' || !names.test(path)) throw new Error(`${path} is not a name ${KIND.get(names)}`);
    if (seen.has(path)) throw new Error(`${path} is in the plan twice`);
    seen.add(path);
    if (replaces !== null && !(typeof replaces === 'string' && /^"[0-9a-f]{32}(-[0-9]{1,5})?"$/.test(replaces))) throw new Error(`${path} has no usable ETag`);
    if (!found.includes(path)) throw new Error(`${path} is in the plan and not in the folder`);
    const file = join(folder, path);
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.size > MAX_BYTES || stat.size !== bytes) throw new Error(`${path} is not a file of the planned size`);
    if (createHash('sha256').update(readFileSync(file)).digest('hex') !== sha256) throw new Error(`${path} is not the file of the plan`);
  }
  const extra = found.find((path) => path !== PLAN_FILE && !seen.has(path));
  if (extra) throw new Error(`${extra} is not in the plan`);
  return documents;
};

export const upload = (folder, store, aws = (args) => execFileSync('aws', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }), names = HOST_FILE, development = false) => {
  const { bucket, prefix, endpoint, region } = addressOf(store, { upload: true, development, copy: names === COPY_FILE });
  if (!endpoint || (!endpoint.startsWith('https://') && !mayUseHttp(new URL(endpoint).hostname))) throw new Error('the store is not an https address');
  const documents = plannedFiles(folder, names);
  // A Catalog links what was written before it, so a refused write stops the rest. No map preview needs another one.
  const refused = [];
  for (const { path, replaces } of documents) {
    try {
      aws(['s3api', 'put-object', '--endpoint-url', endpoint, '--region', region ?? 'us-east-1', '--bucket', bucket,
        '--key', prefix ? `${prefix}/${path}` : path, '--body', join(folder, path),
        '--content-type', contentTypeOf(path), '--cache-control', 'no-cache',
        ...(replaces ? ['--if-match', replaces] : ['--if-none-match', '*'])]);
    } catch (e) {
      const why = `${path} was not uploaded, ${String(e.stderr || e.message).trim().slice(0, 500)}`;
      if (names !== PREVIEW_FILE) throw new Error(why);
      refused.push(why);
      continue;
    }
    say(`uploaded ${path}`);
  }
  if (refused.length > 0) throw new Error(`${refused.length} of ${documents.length} files, ${refused.join('. ').slice(0, 2000)}`);
  return documents.length;
};

// With links resolved, or a start through one would do nothing and still end well.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [folder, store, option, ...rest] = process.argv.slice(2);
  if (!folder || !store || ![undefined, '--network-copy', '--previews', '--development'].includes(option) || rest.length > 0) {
    complain('usage: node scripts/store-upload.mjs <folder> <https://host/bucket/prefix> [--network-copy | --previews | --development]');
    process.exit(2);
  }
  try {
    say(`${upload(resolve(folder), store, undefined, { '--network-copy': COPY_FILE, '--previews': PREVIEW_FILE }[option] ?? HOST_FILE, option === '--development')} files uploaded`);
  } catch (e) {
    complain(`failed, ${e.message}`);
    process.exitCode = 1;
  }
}
