#!/usr/bin/env node
// Gives a Thing with no store a place in the shared store at Source Cooperative, see docs/hosting.md. A maintainer runs it on their
// own computer.
//   node scripts/host-thing.mjs <thing-uuid> --master <file> [--key-file <file>] [--new-key] [--known]
//   node scripts/host-thing.mjs --check --master <file>     prints SETTINGS_CHECK for wrangler.toml, once in the setup
// It adds the Thing to gateway/hosted.json and writes the upload key of its board into a new file that only you can read. The key
// works once that change is on main and the Worker is deployed. Neither the key nor the master secret is ever shown.
import { existsSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { checkOf, secretOf } from '../gateway/src/keys.ts';
import { HOSTED_FILE, UUID, boardSettings, checkKeyFile, checkMaster, folderOf, nextVersion, readHosted, readMaster, readSettings, writeHosted } from './lib/hosting.mjs';
import { ROOT } from './lib/spec.mjs';
import { complain, say } from './lib/text.mjs';

const usage = 'usage: node scripts/host-thing.mjs <thing-uuid> --master <file> [--key-file <file>] [--new-key] [--known], or node scripts/host-thing.mjs --check --master <file>';

// Whoever gets the key can replace the Collection of that Thing. So a UUID that is in use already is never given out by accident.
const inUse = async (id, settings, { things, fetcher }) => {
  if (existsSync(join(things, `${id}.yaml`))) return 'it has an entry in things/';
  const { UPSTREAM, BUCKET, PREFIX } = settings;
  const url = `${UPSTREAM}/${BUCKET}?list-type=2&max-keys=1&prefix=${encodeURIComponent(`${PREFIX}/thing=${id}/`)}`;
  const answer = await fetcher(url, { redirect: 'error', signal: AbortSignal.timeout(20_000) }).catch(() => undefined);
  const text = answer?.status === 200 ? await answer.text() : '';
  if (!text.includes('<ListBucketResult')) return 'the shared store did not say if it has files of it';
  return text.includes('<Key>') ? 'the shared store has files of it' : undefined;
};

export const hostThing = async (id, { master, keyFile, newKey = false, known = false }, { file = HOSTED_FILE, things = join(ROOT, 'things'), settings = readSettings(), fetcher = fetch, now = Date.now() } = {}) => {
  if (!UUID.test(id ?? '')) throw new Error('give the UUID of the Thing in lower case');
  const hosted = readHosted(file);
  const old = hosted[id];
  if (old && !newKey) throw new Error('this Thing is hosted already. For a new key, which ends the old one, add --new-key');
  if (!old && newKey) throw new Error('this Thing is not hosted, so it has no old key. Leave --new-key out');
  checkKeyFile(keyFile);
  const version = nextVersion(old, now);
  const text = readMaster(master);
  await checkMaster(text, settings);
  const secret = await secretOf(text, id, version);
  if (!old && !known) {
    const why = await inUse(id, settings, { things, fetcher });
    if (why) throw new Error(`${why}. Make sure that the owner of this Thing is the one who asks, then add --known`);
  }
  writeFileSync(keyFile, `${secret}\n`, { flag: 'wx', mode: 0o600 });
  try {
    writeHosted({ ...hosted, [id]: version }, file);
  } catch (e) {
    rmSync(keyFile);
    throw e;
  }
  return { version, settings };
};

// With links resolved, or a start through one would do nothing and still end well.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { values, positionals } = parseArgs({
      allowPositionals: true,
      options: { master: { type: 'string' }, 'key-file': { type: 'string' }, 'new-key': { type: 'boolean' }, check: { type: 'boolean' }, known: { type: 'boolean' } },
    });
    const [id] = positionals;
    if (positionals.length !== (values.check ? 0 : 1) || !values.master) throw new Error(usage);
    if (values.check) {
      say(`SETTINGS_CHECK = "${await checkOf(readMaster(resolve(values.master)), readSettings())}"`);
      process.exit();
    }
    const keyFile = resolve(values['key-file'] ?? join(homedir(), `opensensor-${id}.key`));
    const { settings } = await hostThing(id, { master: resolve(values.master), keyFile, newKey: values['new-key'], known: values.known });
    say(`The key of the board is in ${keyFile}, and gateway/hosted.json has the Thing.`);
    say('Next open a pull request with gateway/hosted.json, merge it and deploy the Worker. The key works after that.');
    say('Then give the key to the owner in private and delete the file.');
    say('Settings for the board');
    for (const [name, value] of boardSettings(id, settings)) say(`  ${name}=${value}`);
    say('  up.s3.secret is the text in the key file');
    say('  up.source_url is the page of the owner about the Thing when there is one, and the line above when there is none');
    say('  up.create_only stays on auto, since the gateway needs the header If-None-Match that it sends');
    say(`The address to register after the first upload, ${folderOf(id, settings)}collection.json`);
  } catch (e) {
    complain(e.message);
    process.exitCode = 1;
  }
}
