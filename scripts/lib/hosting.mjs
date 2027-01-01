// The Things in the shared place at Source Cooperative, docs/hosting.md. gateway/hosted.json lists them with the version of their key, and
// gateway/wrangler.toml says where their files go. The Worker in gateway/ uses the same two files. The gateway of development has a list
// of its own, gateway/hosted-dev.json, and its settings are in places.json, docs/environments.md. gateway/moving.json and
// gateway/moving-dev.json say since when a Thing of the same side may publish files from a time when it moves.
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, sep } from 'node:path';
import { QUARTER_MS, movingSince } from '../../gateway/src/files.ts';
import { UUID, checkOf, versionOf } from '../../gateway/src/keys.ts';
import { PLACES, storesOf } from './places.mjs';
import { ROOT } from './spec.mjs';

export { UUID };
export const HOSTED_FILE = join(ROOT, 'gateway/hosted.json');
export const HOSTED_DEV_FILE = join(ROOT, 'gateway/hosted-dev.json');
export const MOVING_FILE = join(ROOT, 'gateway/moving.json');
export const MOVING_DEV_FILE = join(ROOT, 'gateway/moving-dev.json');
const SETTINGS_FILE = join(ROOT, 'gateway/wrangler.toml');

export const textOf = (hosted) => `${JSON.stringify(Object.fromEntries(Object.entries(hosted).sort(([a], [b]) => (a < b ? -1 : 1))), null, 2)}\n`;

// One line for each Thing in the order of the UUIDs, so a pull request shows exactly what it changes.
const readList = (file, isRight, what) => {
  const text = readFileSync(file, 'utf8');
  const list = JSON.parse(text);
  if (typeof list !== 'object' || list === null || Array.isArray(list)) throw new Error(`${basename(file)} is not an object`);
  for (const id of Object.keys(list)) if (!UUID.test(id) || !isRight(list, id)) throw new Error(`${basename(file)} has a line that is no UUID with ${what}, ${id}`);
  if (textOf(list) !== text) throw new Error(`${basename(file)} is not written as host-thing.mjs writes it, or names a Thing twice`);
  return list;
};
export const readHosted = (file = HOSTED_FILE) => readList(file, versionOf, 'a version');

export const timeText = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
// The time in the form of moving.json. A yes counts from the start of a quarter of an hour, where the window of a file starts too. So no file
// from before it goes in, and each file from then on does.
export const nextQuarter = (now) => timeText(Math.ceil(now / QUARTER_MS) * QUARTER_MS);
// A new yes counts from a day later, so that its pull request can be merged before that time. lateYeses refuses it after that, and so no
// yes ever reaches back to a trip that is on a card already.
export const LEAD_MS = 24 * 60 * 60_000;
// The Worker reads the time with the same function. One that is further in the future is a mistake, and no earlier one could follow it, see
// endedVersions.
export const readMoving = (file = MOVING_FILE, now = Date.now()) => readList(file, (moving, id) => {
  let since;
  try { since = movingSince(moving, id); } catch { return false; }
  return since < now + LEAD_MS + QUARTER_MS && timeText(since) === moving[id];
}, 'the time of a yes, a quarter of an hour that is at most a day ahead');

// Both lists of one side. A yes on one side never counts on the other.
export const listsOf = (side = 'production') => (side === 'development'
  ? { hosted: readHosted(HOSTED_DEV_FILE), moving: readMoving(MOVING_DEV_FILE) } : { hosted: readHosted(), moving: readMoving() });
// The Things with a yes that are not hosted, so that the end of a key ends the yes too.
export const strangersOf = ({ hosted, moving }) => Object.keys(moving).filter((id) => !Object.hasOwn(hosted, id));

// Why a hosted Thing may not be shown, or undefined. It is a rule about the shared place and not about the data, so it is here and not in
// the validator. A Thing in the store of its owner is no matter of this.
export const movingError = (id, collection, { hosted, moving }) => (
  collection['opensensor:mobility'] === 'moving' && Object.hasOwn(hosted, id) && !Object.hasOwn(moving, id)
    ? 'the Thing moves, and the shared place has no yes of its owner for that, see docs/hosting.md#a-sensor-that-moves' : undefined);

// Writes any of the four lists.
export const writeHosted = (hosted, file = HOSTED_FILE) => {
  writeFileSync(`${file}.new`, textOf(hosted), { flag: 'wx' });
  renameSync(`${file}.new`, file);
};

// The time as YYYYMMDDHHMMSS. It is higher than each version before it, also when the line was gone for a while, so a key
// that has ended never works again.
export const nextVersion = (old = 0, now = Date.now()) => Math.max(Number(new Date(now).toISOString().replace(/\D/g, '').slice(0, 14)), old + 1);

// The list as each commit left it, with the time of the commit, the oldest first. The past is the one of the branch, with one step for
// each merge, so on main the time is the one of the merge. A commit that took the file away, or that broke it, has no line in use.
const pastOf = (root, path, ref = 'HEAD') => {
  const git = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  if (git('rev-parse', '--is-shallow-repository').trim() !== 'false') throw new Error('this checkout has no full history, so the versions cannot be compared');
  return git('log', '--first-parent', '--reverse', '--format=%H %ct', ref, '--', path).split('\n').filter(Boolean).map((line) => {
    const [commit, seconds] = line.split(' ');
    let list = {};
    try { list = JSON.parse(git('show', `${commit}:${path}`)); } catch { /* none */ }
    return { at: Number(seconds) * 1000, list };
  });
};

// The Things whose version in the list is not a new one. A line may come or change only with a version above each one the
// Thing had before, or an ended key would work again, as after a pull request is taken back. The time of a yes follows the same
// rule, so files from before a yes was taken back cannot come in later.
export const endedVersions = (root, path = 'gateway/hosted.json') => {
  const [highest, ended] = [new Map(), new Set()];
  const rankOf = (version) => (typeof version === 'string' ? Date.parse(version) : version);
  let last = {};
  for (const { list: hosted } of pastOf(root, path)) {
    for (const id of Object.keys(last)) if (!Object.hasOwn(hosted, id)) ended.delete(id);
    for (const [id, version] of Object.entries(hosted)) {
      if (Object.hasOwn(last, id) && last[id] === version) continue;
      const [rank, before] = [rankOf(version), highest.get(id) ?? 0];
      if (rank > before) ended.delete(id);
      else ended.add(id);
      highest.set(id, Math.max(rank, before));
    }
    last = hosted;
  }
  return [...ended].sort();
};

// The Things that ever had a version from a time that is still to come. The desk makes its versions from the time, so it could give an ended one again.
export const futureVersions = (root, path = 'gateway/hosted.json', now = Date.now()) => (
  [...new Set(pastOf(root, path).flatMap(({ list }) => Object.keys(list).filter((id) => list[id] > nextVersion(0, now))))].sort());

// The address in an entry, read with no package, since a deploy installs those of gateway/ only. A test compares it with parseEntry for each entry.
export const collectionOf = (text) => /^(?:collection|"collection"|'collection'):[ \t]+(["']?)([^\s"']+)\1[ \t]*(?:#.*)?\r?$/m.exec(text)?.[2];

// The Things that had a place or an entry, for the database of one side, docs/hosting.md#what-stays-ended. `ended` are those that hosted.json has or
// ever had, those whose entry was ever taken out, also when it came back, and those whose entry names another store than the shared one of this side.
// Each has its highest version. `taken` have an entry in the shared store now. One of these can have its place from the desk, so its line only has to
// be there. Development also knows those of production.
export const usedThings = (side = 'production', root = ROOT) => {
  const git = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 2 ** 28 }).split('\n');
  const highest = new Map();
  const add = (id, version) => highest.set(id, Math.max(version, highest.get(id) ?? 1));
  for (const path of ['gateway/hosted.json', ...(side === 'development' ? ['gateway/hosted-dev.json'] : [])]) {
    for (const { list } of pastOf(root, path)) for (const [id, version] of Object.entries(list)) if (UUID.test(id) && Number.isSafeInteger(version)) add(id, version);
  }
  const idsOf = (lines) => new Set(lines.map((line) => /^things\/(.+)\.yaml$/.exec(line)?.[1]).filter((id) => UUID.test(id ?? '')));
  // Each merge is one step here, as in pastOf, so what a merge took out counts too.
  for (const id of idsOf(git('log', '--first-parent', '--diff-merges=first-parent', '--diff-filter=D', '--no-renames', '--format=', '--name-only', 'HEAD', '--', 'things'))) add(id, 1);
  const now = [...idsOf(git('ls-tree', '--name-only', 'HEAD', 'things/'))];
  for (const id of now) if (!storesOf(side).some((store) => collectionOf(git('show', `HEAD:things/${id}.yaml`).join('\n')) === `${store}/thing=${id}/collection.json`)) add(id, 1);
  return { ended: [...highest].sort(), taken: now.filter((id) => !highest.has(id)).sort() };
};

// The Things whose yes counts from before the commit that brought it, or from before now when it is in no commit yet. Such a yes would let in
// the trips that a card has already, and nobody can take them back. A line of main that a branch got by a merge has a later commit there, so
// what counts for it is its own commit on main. Never move or rename the file without a change here, or each line counts as a new one.
export const lateYeses = (root, path = 'gateway/moving.json', now = Date.now()) => {
  const lateIn = (past) => {
    const late = new Set();
    let last = {};
    for (const { at, list } of past) {
      for (const id of Object.keys(last)) if (!Object.hasOwn(list, id)) late.delete(id);
      for (const [id, time] of Object.entries(list)) {
        if (Object.hasOwn(last, id) && last[id] === time) continue;
        if (Date.parse(time) >= at) late.delete(id);
        else late.add(id);
      }
      last = list;
    }
    return { late, last };
  };
  const { late, last } = lateIn([...pastOf(root, path), { at: now, list: JSON.parse(readFileSync(join(root, path), 'utf8')) }]);
  if (late.size === 0) return [];
  let main = { late: new Set(), last: {} };
  try { main = lateIn(pastOf(root, path, 'origin/main')); } catch { /* A checkout with no origin has nothing to compare with. */ }
  return [...late].filter((id) => main.last[id] !== last[id] || main.late.has(id)).sort();
};

// How much a Thing of the database may send, docs/hosting.md#the-four-states. Both sides have the same numbers, so a test there says something.
const ALLOWANCE = ['NEW_FILES', 'NEW_MIB', 'DAY_MIB'];

// The [vars] of the Worker, which are plain texts.
export const readSettings = (file = SETTINGS_FILE) => {
  const text = readFileSync(file, 'utf8');
  const [, vars = ''] = /^\[vars\]\n([^]*?)(?=^\[)/m.exec(text) ?? [];
  const settings = Object.fromEntries([...vars.matchAll(/^([A-Z_]+) = "([^"\\\n]+)"$/gm)].map(([, name, value]) => [name, value]));
  for (const name of ['HOSTNAME', 'UPSTREAM', 'BUCKET', 'PREFIX', 'REGION', 'ROLE_ARN']) if (!settings[name]) throw new Error(`wrangler.toml has no ${name}`);
  for (const name of ALLOWANCE) if (!/^[1-9]\d{0,8}$/.test(settings[name] ?? '')) throw new Error(`${name} of wrangler.toml is not a whole number above 0 in quotes`);
  if (!/^https:\/\/[a-z0-9.-]+$/.test(settings.UPSTREAM)) throw new Error('UPSTREAM of wrangler.toml is not an https address with nothing after the host');
  // Cloudflare and the Worker compare the bare name, in lower case.
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(settings.HOSTNAME)) throw new Error('HOSTNAME of wrangler.toml is not a host name in lower case with nothing around it');
  // The address that Cloudflare gives the Worker must be the one that boards get, and the only one.
  if ([...text.matchAll(/^\s*(?:\[+\s*routes?\b|routes?\s*=|pattern\s*=)/gm)].length > 2) throw new Error('wrangler.toml has more than one route');
  const [, route] = /^\[\[routes\]\]\npattern = "([^"\n]+)"\ncustom_domain = true$/m.exec(text) ?? [];
  const isDev = /^workers_dev = true$/m.test(text);
  if (isDev === Boolean(route) || (route ? route !== settings.HOSTNAME : !settings.HOSTNAME.endsWith('.workers.dev'))) {
    throw new Error('HOSTNAME of wrangler.toml is not the address the Worker gets, by its route or by workers_dev');
  }
  return settings;
};

// The name of the Worker of production.
const workerOf = (text) => /^name = "([^"\\\n]+)"$/m.exec(text)?.[1];

// A database has the name of its Worker. So the two sides can only share one when they share the Worker, which checkGateway refuses.
const databaseFor = (worker, folder) => ({ binding: 'THINGS', database_name: worker, migrations_dir: folder });
// The one of production, or undefined when its settings have none.
export const readDatabase = (file = SETTINGS_FILE) => {
  const text = readFileSync(file, 'utf8');
  if (!/^[^#\n]*(?:d1_databases|database_(?:name|id)|preview_database)/m.test(text)) return undefined;
  const right = databaseFor(workerOf(text), 'migrations');
  const block = `[[d1_databases]]\n${Object.entries(right).map(([name, value]) => `${name} = "${value}"\n`).join('')}`;
  if (!text.includes(`\n${block}\n`) || text.match(/d1_databases|database_name =|database_id|preview_database/g).length !== 2) {
    throw new Error('the database in wrangler.toml is not the one block with the name of its Worker, see docs/hosting.md#the-list-in-the-database');
  }
  return right;
};

// Every command for the gateway of development gets its settings here, so this is the one place that keeps it away from production.
// wrangler finds a name of its own for a Worker that has none, and takes a host away from the Worker that had it. The end -dev also
// keeps out each other Worker and host that this network has. Nothing of production reads this, so a fault here cannot stop it.
const checkGateway = ({ development: { folders, gateway } }, { name, host }) => {
  const wrong = (what) => { throw new Error(`development.gateway in places.json ${what}, see docs/environments.md`); };
  const { worker, host: own, folder, settings_check: check } = gateway ?? {};
  if (!name || !host) throw new Error('wrangler.toml does not say the name and the host of production, so nothing can be compared with them');
  if (worker === name) wrong('names the Worker of production');
  if (own === host) wrong('names the host of production');
  if (typeof worker !== 'string' || !/^[a-z0-9][a-z0-9-]{0,58}-dev$/.test(worker)) wrong('has no worker with a plain name that ends in -dev');
  if (typeof own !== 'string' || !/^[a-z0-9][a-z0-9-]*-dev(\.[a-z0-9-]+)+$/.test(own)) wrong('has no host in lower case whose first part ends in -dev');
  if (!folders.includes(folder)) wrong('writes into no folder of development');
  if (typeof check !== 'string' || !/^([0-9a-f]{16})?$/.test(check)) wrong('has a settings_check that is not the one of host-thing.mjs --check');
};

// The settings of the gateway of development. The service and its region are the ones of production.
export const readDevSettings = (places = PLACES, file = SETTINGS_FILE) => {
  const settings = readSettings(file);
  const { UPSTREAM, REGION, HOSTNAME } = settings;
  checkGateway(places, { name: workerOf(readFileSync(file, 'utf8')), host: HOSTNAME });
  const { account, development: { product, gateway } } = places;
  return {
    HOSTNAME: gateway.host, UPSTREAM, BUCKET: account, PREFIX: `${product}/${gateway.folder}`, REGION,
    ROLE_ARN: `arn:aws:iam::${account}--${gateway.worker}:role/FullAccess`, SETTINGS_CHECK: gateway.settings_check,
    ...Object.fromEntries(ALLOWANCE.map((name) => [name, settings[name]])),
  };
};

// What dev.mjs hands to wrangler. It is made at each start and never kept, so it cannot differ from places.json, and the date is the one of
// production, so that a test there says something about it. The limit is lower, since both Workers share the requests of a day.
export const devConfig = (places = PLACES, file = SETTINGS_FILE) => {
  const vars = readDevSettings(places, file);
  return {
    name: places.development.gateway.worker,
    main: '../src/dev.ts',
    compatibility_date: /^compatibility_date = "(\d{4}-\d{2}-\d{2})"$/m.exec(readFileSync(file, 'utf8'))[1],
    workers_dev: false,
    preview_urls: false,
    routes: [{ pattern: vars.HOSTNAME, custom_domain: true }],
    vars,
    ratelimits: [{ name: 'LIMITER', namespace_id: '1003', simple: { limit: 10, period: 60 } }],
    d1_databases: [databaseFor(places.development.gateway.worker, '../migrations')],
    observability: { enabled: false },
  };
};

// No Thing is ever on both sides, so its data of a test cannot be taken for real.
export const onBothSides = (hosted = readHosted(), dev = readHosted(HOSTED_DEV_FILE)) => Object.keys(hosted).filter((id) => Object.hasOwn(dev, id));

// The master secret must be the one the Worker has, or the key that comes out would not work.
export const checkMaster = async (master, settings) => {
  if (!settings.SETTINGS_CHECK) throw new Error('the SETTINGS_CHECK of this gateway is empty. The owner sets it once, see docs/hosting.md and docs/environments.md');
  if (await checkOf(master, settings) !== settings.SETTINGS_CHECK) throw new Error('this is not the master secret of the Worker, or a setting changed. See docs/hosting.md');
};

export const folderOf = (id, { UPSTREAM, BUCKET, PREFIX }) => `${UPSTREAM}/${BUCKET}/${PREFIX}/thing=${id}/`;

// The upload target of the board, by the names of its settings. The secret is not one of these lines.
const DEV_PAGE = 'https://github.com/walkthru-earth/opensensor-registry/blob/main/docs/environments.md';
export const boardSettings = (id, { HOSTNAME, UPSTREAM, BUCKET, PREFIX, REGION }) => [
  ['up.kind', 's3'], ['up.s3.flavor', 'generic'], ['up.endpoint', `https://${HOSTNAME}`], ['up.s3.style', 'path'], ['up.s3.region', REGION],
  ['up.s3.bucket', BUCKET], ['up.prefix', PREFIX], ['up.public_endpoint', UPSTREAM], ['up.s3.key_id', id],
  ['up.host_name', 'Source Cooperative'], ['up.host_url', `https://source.coop/${BUCKET}/${PREFIX.split('/')[0]}`],
  // A Thing of a test has no row in the registry.
  ['up.source_url', PREFIX.startsWith(`${PLACES.development.product}/`) ? DEV_PAGE : `https://registry.opensensor.space/#${id}`],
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
