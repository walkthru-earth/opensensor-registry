#!/usr/bin/env node
// Gives a Thing with no store a place in the shared store at Source Cooperative, see docs/hosting.md. A maintainer runs it on their
// own computer.
//   node scripts/host-thing.mjs <thing-uuid> --master <file> [--key-file <file>] [--new-key] [--known]
//   node scripts/host-thing.mjs <thing-uuid> --master <file> --new-key for one that has its place in the database changes its line there
//   node scripts/host-thing.mjs --check --master <file>     prints SETTINGS_CHECK for wrangler.toml, once in the setup
//   node scripts/host-thing.mjs <thing-uuid> --moving       writes down that its owner may publish where it goes
// With --dev each of them is about the gateway of development, its lists with -dev in the name and places.json, docs/environments.md.
// It adds the Thing to gateway/hosted.json and writes the upload key of its board into a new file that only you can read. The key
// works once that change is on main and the Worker is deployed. Neither the key nor the master secret is ever shown.
import { existsSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { checkOf, secretOf } from '../gateway/src/keys.ts';
import { HOSTED_DEV_FILE, HOSTED_FILE, LEAD_MS, MOVING_DEV_FILE, MOVING_FILE, UUID, boardSettings, checkKeyFile, checkMaster, folderOf, highestVersion, isOnMain, nextQuarter, nextVersion, readDevSettings, readHosted, readMaster, readMoving, readSettings, writeHosted } from './lib/hosting.mjs';
import { ROOT } from './lib/spec.mjs';
import { complain, say } from './lib/text.mjs';

const usage = 'usage: node scripts/host-thing.mjs <thing-uuid> --master <file> [--key-file <file>] [--new-key] [--known] [--dev], node scripts/host-thing.mjs <thing-uuid> --moving [--dev], or node scripts/host-thing.mjs --check --master <file> [--dev]';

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

// No Thing is on both sides, also not with --known. A factory reset gives a board a new UUID.
const checkSide = (id, dev, other, things) => {
  if (Object.hasOwn(readHosted(other), id)) throw new Error(`this Thing is in the list of ${dev ? 'production' : 'development'}. Reset the board, which gives it a new UUID, see docs/environments.md`);
  if (dev && existsSync(join(things, `${id}.yaml`))) throw new Error('this Thing has an entry in things/, so it is one of production. Reset the board, which gives it a new UUID, see docs/environments.md');
};

export const hostThing = async (id, { master, keyFile, newKey = false, known = false, dev = false }, {
  file = dev ? HOSTED_DEV_FILE : HOSTED_FILE, other = dev ? HOSTED_FILE : HOSTED_DEV_FILE, things = join(ROOT, 'things'),
  settings = dev ? readDevSettings() : readSettings(), fetcher = fetch, now = Date.now(),
  highest = () => highestVersion(id, ROOT, `gateway/${dev ? 'hosted-dev' : 'hosted'}.json`),
} = {}) => {
  if (!UUID.test(id ?? '')) throw new Error('give the UUID of the Thing in lower case');
  const hosted = readHosted(file);
  const old = hosted[id];
  // A Thing of production that gets another key was compared when it came, and a fault in the other list must not hold that up.
  if (dev || !old) checkSide(id, dev, other, things);
  if (old && !newKey) throw new Error('this Thing is hosted already. For a new key, which ends the old one, add --new-key');
  if (!old && newKey) throw new Error('this Thing is not hosted in the list, so it has no old key there');
  checkKeyFile(keyFile);
  const version = nextVersion(Math.max(old ?? 0, highest()), now);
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

// A new key for a Thing of the database. Its line stays there with all that it says, and so does its wait. So it never gets a line in the file, which
// would win over that. An answer that is lost takes the key file away, since a second run makes a newer key.
export const rekeyPlace = async (id, { master, keyFile, dev = false }, {
  settings = dev ? readDevSettings() : readSettings(), place, used, now = Date.now(), isMain = () => dev || isOnMain(),
} = {}) => {
  if (!UUID.test(id ?? '')) throw new Error('give the UUID of the Thing in lower case');
  // A line on main wins over the database. With an old list here the new key would not work, and the old one would go on.
  if (isMain() !== true) throw new Error('nothing was changed, and the old key goes on. This checkout is not main as it is on GitHub, or GitHub did not say so, so its gateway/hosted.json can be old. Run git switch main and git pull, and then the same command again');
  const kind = dev ? 'development' : 'production';
  checkKeyFile(keyFile);
  const text = readMaster(master);
  await checkMaster(text, settings);
  const line = place?.look(id);
  // A line in the file knows no wait. And a database that went back in time can have lost the one that was there, which only a person can say.
  const inFile = `When its files ever had to wait, as after a yes for moving, it must get no line in the list of the repository. Then reset the board, which gives it a new UUID, docs/hosting.md#a-new-key. When you are sure that they never had to, leave --new-key out, which gives it a line in gateway/${dev ? 'hosted-dev' : 'hosted'}.json`;
  if (!line) throw new Error(`this Thing is not hosted in ${kind}, so it has no old key. ${inFile}`);
  // What a deploy ends again, or stops at, gets no key here.
  const why = used.doubts[id] ?? (line.waits === null && used.ended.some(([one]) => one === id) ? 'it had a line in the list of the repository once' : undefined);
  if (why && line.waits === null) throw new Error(`the place of this Thing in the database stays ended, since ${why}. ${inFile}`);
  if (why) throw new Error(`this Thing gets no new key, since ${why}, and its files have to wait, which a line in the file would end. Reset the board, which gives it a new UUID`);
  const version = nextVersion(line.version, now);
  const secret = await secretOf(text, id, version);
  writeFileSync(keyFile, `${secret}\n`, { flag: 'wx', mode: 0o600 });
  try {
    const given = place.give(id, line.version, version);
    if (given?.version !== version) throw new Error('nothing was changed, since the line of this Thing changed at the same moment. Run the same command again');
    return given;
  } catch (e) {
    rmSync(keyFile);
    throw e;
  }
};

// The yes of an owner whose Thing moves. It counts from the first quarter of an hour that is a day away, never for older files, and it needs
// no key.
export const allowMoving = (id, { dev = false } = {}, { hosted = dev ? HOSTED_DEV_FILE : HOSTED_FILE, file = dev ? MOVING_DEV_FILE : MOVING_FILE, now = Date.now() } = {}) => {
  if (!UUID.test(id ?? '')) throw new Error('give the UUID of the Thing in lower case');
  if (!Object.hasOwn(readHosted(hosted), id)) throw new Error(`this Thing is not in the list of ${dev ? 'development' : 'production'}. Give it a key first`);
  const moving = readMoving(file, now);
  if (Object.hasOwn(moving, id)) throw new Error(`this Thing has a yes already, since ${moving[id]}`);
  const since = nextQuarter(now + LEAD_MS);
  writeHosted({ ...moving, [id]: since }, file);
  return since;
};

// The line for the settings of one gateway. The two never have the same master secret, or a key of one would open the other.
export const checkLine = async (master, dev, [own, other] = dev ? [readDevSettings(), readSettings()] : [readSettings(), readDevSettings()]) => {
  if (other.SETTINGS_CHECK && await checkOf(master, other) === other.SETTINGS_CHECK) throw new Error('this is the master secret of the other gateway. Make one for this gateway alone');
  const value = await checkOf(master, own);
  return dev ? `"settings_check": "${value}"` : `SETTINGS_CHECK = "${value}"`;
};

// With links resolved, or a start through one would do nothing and still end well.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { values, positionals } = parseArgs({
      allowPositionals: true,
      options: { master: { type: 'string' }, 'key-file': { type: 'string' }, 'new-key': { type: 'boolean' }, check: { type: 'boolean' }, known: { type: 'boolean' }, moving: { type: 'boolean' }, dev: { type: 'boolean', default: false } },
    });
    const [id] = positionals;
    const { moving, dev, ...others } = values;
    if (positionals.length !== (values.check ? 0 : 1) || (moving ? Object.keys(others).length > 0 : !values.master)) throw new Error(usage);
    if (moving) {
      say(`This Thing may publish files from ${allowMoving(id, { dev })} on, also when it moves.`);
      say(dev ? 'Next commit gateway/moving-dev.json and run npm run deploy:dev in gateway/.' : 'Next open a pull request with gateway/moving.json, merge it and deploy the Worker.');
      say('That change must be on main before that time. After it the yes is refused. Then take the line out and run this again.');
      say('Tell the owner to set the sensor to Moving when the deploy is done and that time is 15 minutes past, not before. A moving file that comes too early is refused for good.');
      process.exit();
    }
    if (values.check) {
      say(await checkLine(readMaster(resolve(values.master)), values.dev));
      process.exit();
    }
    const keyFile = resolve(values['key-file'] ?? join(homedir(), `opensensor-${values.dev ? 'dev-' : ''}${id}.key`));
    if (values['new-key'] && UUID.test(id) && !Object.hasOwn(readHosted(dev ? HOSTED_DEV_FILE : HOSTED_FILE), id)) {
      const { placeIn, readUsed, sideOf } = await import('../gateway/database.mjs');
      const kind = dev ? 'development' : 'production';
      const side = sideOf(kind);
      const line = await rekeyPlace(id, { master: resolve(values.master), keyFile, dev }, { place: side && placeIn(side), used: await readUsed(kind) });
      say(`The key of the board is in ${keyFile}. ${line.is_paused ? 'The old one does not work any more, and this one works after desk:resume, since all Things of the database wait now' : 'It works now, and the old one does not'}. Nothing has to be deployed.`);
      say(`${line.waits === null ? 'It has no yes for moving' : `Its files still wait for a day, and its yes for moving ${line.moves === null ? 'has ended. Who wants it again needs a new one' : 'goes on'}`}${line.stopped === 'hold' ? '. It is still on hold' : ''}.`);
      say('Then give the key to the owner in private and delete the file.');
      process.exit();
    }
    const { settings } = await hostThing(id, { master: resolve(values.master), keyFile, newKey: values['new-key'], known: values.known, dev: values.dev });
    say(`The key of the board is in ${keyFile}, and gateway/${values.dev ? 'hosted-dev' : 'hosted'}.json has the Thing.`);
    say(values.dev ? 'Next commit gateway/hosted-dev.json and run npm run deploy:dev in gateway/. The key works after that.'
      : 'Next open a pull request with gateway/hosted.json, merge it and deploy the Worker. The key works after that.');
    say('Then give the key to the owner in private and delete the file.');
    say('Settings for the board');
    for (const [name, value] of boardSettings(id, settings)) say(`  ${name}=${value}`);
    say('  up.s3.secret is the text in the key file');
    say('  up.source_url is the page of the owner about the Thing when there is one, and the line above when there is none');
    say('  up.create_only stays on auto, since the gateway needs the header If-None-Match that it sends');
    say(`${values.dev ? 'The address of its Collection. A test Thing has no entry' : 'The address to register after the first upload'}, ${folderOf(id, settings)}collection.json`);
  } catch (e) {
    complain(e.message);
    process.exitCode = 1;
  }
}
