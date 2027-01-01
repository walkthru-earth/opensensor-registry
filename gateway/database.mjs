// Makes the database of one gateway ready before its deploy, docs/hosting.md#the-list-in-the-database. It makes the database when there is none, adds the
// tables that are missing, writes down whose it is and which Things stay ended. It can run again at any time and takes nothing away.
//   node database.mjs             for production, in "npm run deploy"
//   node database.mjs open        npm run desk:open, lets new Things in by the desk, docs/desk.md
//   node database.mjs close       npm run desk:close
//   node database.mjs places <n>  npm run desk:places -- <n>, how many Things the desk lets in on one day
//   node database.mjs hold <uuid> npm run desk:hold -- <uuid>, and free, end and full the same way, docs/hosting.md#hold-free-and-end-a-thing
//   node database.mjs moving <uuid>      npm run desk:moving -- <uuid>, writes the yes of a Thing that moves down
//   node database.mjs moving-end <uuid>  npm run desk:moving-end -- <uuid>, docs/hosting.md#the-yes-of-a-thing-in-the-database
//   node dev.mjs trips-open      npm run desk:trips-open:dev, lets the page for trips take a yes, docs/desk.md#a-sensor-that-moves, and trips-close ends it. Development only
//   node database.mjs pause       npm run desk:pause, lets each Thing of the database wait and closes the desk, and resume ends the wait
//   node database.mjs moving-back <uuid> <waits> [<moves>]  npm run desk:moving-back, docs/hosting.md#when-the-database-goes-back-in-time
// dev.mjs does the same for development, with the settings of that side.
import { spawnSync } from 'node:child_process';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HOSTED_DEV_FILE, HOSTED_FILE, UUID, devConfig, isOnMain, readDatabase, readHosted, readSettings } from '../scripts/lib/hosting.mjs';
import { complain, say } from '../scripts/lib/text.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
// It reads the entries as the check of a pull request does, and the public forms, so it needs the same packages.
const loadUsed = async () => {
  try {
    return await import('../scripts/lib/used.mjs');
  } catch (e) {
    if (e.code !== 'ERR_MODULE_NOT_FOUND') throw e;
    throw new Error('the packages that read the entries are missing. Run npm ci --ignore-scripts in the top folder of this repository, and then this again');
  }
};
// What docs/hosting.md#what-stays-ended needs of this repository.
export const readUsed = async (side) => (await loadUsed()).usedThings(side);

// where is --remote, or --local with its folder for the tests. wrangler asks no question when it has no keyboard, and its answer as JSON has nothing around it.
const startWrangler = ({ name, host, config, env = process.env }) => {
  if (!/^[a-z0-9.-]+$/.test(host)) throw new Error('the host name is none');
  return (args, isRead = false) => {
    const { status, stdout, error } = spawnSync(join(here, 'node_modules/.bin/wrangler'), ['d1', ...args, '--config', config], { encoding: 'utf8', stdio: ['ignore', isRead ? 'pipe' : 'inherit', 'inherit'], env });
    if (error) throw Object.assign(new Error(`wrangler did not start, ${error.message}. Run npm ci --ignore-scripts in gateway/`), { isUnsent: true });
    const fail = () => new Error(`the database ${name} is not ready, wrangler d1 ${args[0]} failed. Run npx wrangler login when it asks for a sign in, or set CLOUDFLARE_ACCOUNT_ID when you have more than one account, and then this again`);
    if (status !== 0) throw fail();
    if (!isRead) return undefined;
    try { return JSON.parse(stdout); } catch { throw fail(); }
  };
};
// One change with a question at its end, and maybe one at its start. An answer that is lost or cut says nothing about the change, and each of these
// commands can run twice.
const change = (side, where, command, hint = '') => {
  let answers;
  try {
    answers = startWrangler(side)(['execute', side.name, ...where, '--json', '--command', command], true);
    if (![answers.at(0), answers.at(-1)].every((answer) => Array.isArray(answer?.results))) throw new Error('no answer');
  } catch (e) {
    if (e.isUnsent) throw e;
    throw new Error(`the database ${side.name} gave no right answer, so it is not known if the change was made. Run the same command again, that is safe. When wrangler asks for a sign in, run npx wrangler login first${hint}`);
  }
  const line = answers.at(-1).results[0];
  if (!line) throw new Error(`nothing was changed, since the database ${side.name} is not ready. Deploy the gateway first`);
  if (line.host !== side.host) throw new Error(`the database ${side.name} belongs to ${line.host}, and not to ${side.host}. Nothing was changed`);
  return { before: answers.at(0).results[0], line };
};

// The two fields of the desk, and the states of one Thing. They are in the database, so a change counts with the next request and needs no deploy.
const TASKS = {
  open: { field: 'is_open', value: 1 }, close: { field: 'is_open', value: 0 },
  // A switch that went back in time can be open, so the pause closes it in the same change.
  pause: { field: 'is_paused', value: 1, also: ', is_open = 0' }, resume: { field: 'is_paused', value: 0 },
  // Production has neither of them until the owner says so.
  'trips-open': { field: 'is_trips_open', value: 1, isDev: true }, 'trips-close': { field: 'is_trips_open', value: 0, isDev: true },
};
// What each one writes, for which lines, and whether a line is so. full is what the daily report does after a good check.
const isState = (state) => ({ stopped }) => stopped === state;
// The next quarter of an hour, by the clock of the database. So no window of a file is partly before the yes, and nobody can name an earlier time.
const QUARTER = '(unixepoch() / 900 + 1) * 900';
const STATES = {
  hold: { set: "stopped = 'hold'", from: 'stopped IS NULL', isDone: isState('hold') },
  free: { set: 'stopped = NULL', from: "stopped = 'hold'", isDone: isState(null) },
  end: { set: "stopped = 'ended'", from: "stopped IS NOT 'ended'", isDone: isState('ended') },
  full: { set: 'valid = 1', from: "valid = 0 AND stopped IS NOT 'ended'", isDone: ({ stopped, valid }) => valid === 1 && stopped !== 'ended' },
  // isYes says that these ask for the fields of a yes too. The others do not, so they work with a database from before them.
  moving: { set: `waits = coalesce(waits, ${QUARTER}), moves = ${QUARTER}, moves_notice = NULL`, from: "moves IS NULL AND stopped IS NOT 'ended'", isYes: true, isDone: ({ stopped, moves }) => Number.isSafeInteger(moves) && stopped !== 'ended' },
  'moving-end': { set: 'moves = NULL, moves_notice = NULL', from: 'moves IS NOT NULL', isYes: true, isDone: ({ moves }) => moves === null },
};
export const USAGE = 'open, close, pause, resume, trips-open, trips-close, places <0 to 1000>, hold <uuid>, free <uuid>, end <uuid>, full <uuid>, moving <uuid>, moving-end <uuid> or moving-back <uuid> <waits> [<moves>]';
// A time as the docs write it down, in seconds. Only the start of a quarter of an hour is one.
const secondsOf = (text) => {
  const ms = /^\d{4}-\d{2}-\d{2}T\d{2}:(?:00|15|30|45):00Z$/.test(text ?? '') ? Date.parse(text) : Number.NaN;
  return ms > 0 && timeOf(ms / 1000) === text ? ms / 1000 : undefined;
};
const timeOf = (seconds) => new Date(seconds * 1000).toISOString().replace('.000Z', 'Z');
export const taskOf = (task, value, ...more) => {
  if (task === 'moving-back') {
    const [waits, moves] = more.map(secondsOf);
    const isRight = UUID.test(value ?? '') && waits !== undefined && (more.length === 1 || (more.length === 2 && moves !== undefined && moves >= waits));
    return isRight ? { task, id: value, waits, moves: moves ?? null } : undefined;
  }
  if (more.length > 0) return undefined;
  if (Object.hasOwn(TASKS, task ?? '') && value === undefined) return TASKS[task];
  if (Object.hasOwn(STATES, task ?? '') && UUID.test(value ?? '')) return { task, id: value };
  return task === 'places' && /^(?:0|[1-9]\d{0,2}|1000)$/.test(value ?? '') ? { field: 'places', value: Number(value) } : undefined;
};

const SUFFIX = { production: '', development: ':dev' };
const OTHER = { production: 'development', development: 'production' };
const WORDS = { hold: ['is on hold now and waits', 'was on hold already'], free: ['may send files again', 'was not on hold'], end: ['has ended and stays so', 'had ended already'], full: ['is full now', 'was full already'], moving: ['has a yes for moving now', 'had a yes for moving already'], 'moving-end': ['has no yes for moving any more', 'had no yes for moving'] };
// A change of one place that is there. The list of the other side never refuses it, since a place that is there has to end at once, and it only adds to the
// words. It never makes a line, so a UUID that is wrong or of the other side is not taken for done. Only a deploy writes a
// line for a Thing with no place. Each text in the questions is a UUID, a host name of our settings or a word from here.
const OLD_GATEWAY = '. When it still says this, the gateway on this side is from before this command. Then deploy it first';
const setState = ({ task, id, ...times }, { where = ['--remote'], kind = 'production', hosted, others, past = [], ...side }) => {
  const at = `${side.host}, which is ${kind}`;
  const nothing = 'nothing was changed and no board was stopped';
  const also = Object.hasOwn(others, id) ? `${id} is in the list of ${OTHER[kind]}, and this command did nothing there` : '';
  if (Object.hasOwn(hosted, id)) throw new Error(`${nothing}, since ${id} is in the list of the repository for ${at}, and a state does nothing for it. ${!Object.hasOwn(STATES, task) || STATES[task].isYes ? 'Its yes stands there too, docs/hosting.md#the-yes-of-a-thing-that-moves' : 'End its key as in docs/hosting.md#end-the-key-of-one-thing'}`);
  // A deploy ends the place of one that had a line in the file, and a first wait would stop that. One that has its wait had no key by the file, see keepWaits.
  const isPast = past.includes(id);
  const pastError = new Error(`${nothing}, since ${id} had a line in the list of the repository once, and its place here stays ended, docs/hosting.md#what-stays-ended`);
  if (task === 'moving-back') return bringBack({ id, ...times }, { where, at, nothing, isPast, pastError, ...side });
  const { set, from, isYes, isDone } = STATES[task];
  const look = `SELECT gateway.host, things.id, things.stopped, things.valid${isYes ? ', things.moves, things.waits' : ''} FROM gateway LEFT JOIN things ON things.id = '${id}'`;
  const { before, line } = change(side, where, `${look}; UPDATE things SET ${set} WHERE id = '${id}' AND ${from}${isPast ? ' AND waits IS NOT NULL' : ''} AND EXISTS (SELECT 1 FROM gateway WHERE host = '${side.host}'); ${look}`, isYes && OLD_GATEWAY);
  if (line.id !== id) throw new Error(`${nothing}. There is no such place on this side. The database of ${at}, does not have ${id}. Look at each digit, and at the side${also && `. ${also}`}`);
  if (isPast && line.waits === null) throw pastError;
  if (!isDone(line)) throw new Error(`nothing was changed, since ${id} has ended at ${at}, and that stays so. Only a new key goes on, docs/hosting.md#a-new-key${also && `. ${also}`}`);
  const when = task === 'moving' ? `for files from ${timeOf(line.moves)} on` : 'from the next file on';
  say(isDone(before) ? `Nothing was changed. ${id} ${WORDS[task][1]} at ${at}${task === 'moving' ? `, ${when}` : ''}` : `${id} ${WORDS[task][0]} at ${at}, ${when}`);
  if (task === 'moving') say(`Tell its owner to set the sensor to Moving at ${timeOf(line.moves + 900)} or later, and not before. That leaves room for a clock of the board that is behind, and a file of a trip from before the yes is refused for good. All its files wait for a day from then on`);
  if (task === 'moving-end' && line.waits !== null) say('Files of a trip that are not public yet are refused when their time comes. Its fixed files go on waiting for a day');
  // The list is made from the folders in the store and never asks here.
  if (kind === 'production' && ['hold', 'end'].includes(task)) say('Its files stay, and so does its place in the public list when it has one. To take it out of the list, docs/hosting.md#the-public-list');
  if (['full', 'moving'].includes(task) && line.stopped === 'hold') complain(`warning, ${id} is still on hold, so its board waits until it is free`);
  if (also) complain(`warning, ${also}`);
};

// A yes as it was before the database went back in time, by the two times that were written down then. Only while all Things wait, so that no file goes in
// by a time that is half right. The tables keep a wait that is there, so this never takes one away.
const bringBack = ({ id, waits, moves }, { where, at, nothing, isPast, pastError, ...side }) => {
  const look = `SELECT gateway.host, gateway.is_paused, things.id, things.stopped, things.waits, things.moves FROM gateway LEFT JOIN things ON things.id = '${id}'`;
  const may = `id = '${id}' AND stopped IS NOT 'ended' AND (${isPast ? '' : 'waits IS NULL OR '}waits = ${waits}) AND ${Math.max(waits, moves ?? 0)} <= unixepoch() + 900 AND EXISTS (SELECT 1 FROM gateway WHERE host = '${side.host}' AND is_paused = 1)`;
  const { line } = change(side, where, `${look}; UPDATE things SET moves = NULL WHERE ${may} AND moves IS NOT ${moves}; UPDATE things SET waits = ${waits}, moves = ${moves} WHERE ${may}; ${look}`, OLD_GATEWAY);
  if (line.id !== id) throw new Error(`${nothing}. There is no such place on this side. The database of ${at}, does not have ${id}. Look at each digit, and at the side`);
  if (line.is_paused !== 1) throw new Error(`${nothing}, since this works only while all Things of the database wait, after desk:pause, docs/hosting.md#when-the-database-goes-back-in-time`);
  if (isPast && line.waits === null) throw pastError;
  if (line.waits !== waits || line.moves !== moves || line.stopped === 'ended') throw new Error(`${nothing}. ${id} has ended, or its line has another wait, or a time is still to come. Look at what was written down before the database went back`);
  say(`${id} has its wait from ${timeOf(waits)} on and ${moves === null ? 'no yes for moving' : `its yes for moving for files from ${timeOf(moves)} on`} at ${at}`);
};

// What setDesk needs of this repository for a change. A fault in the list of the other side does not hold up this one.
export const needsOf = async (task, kind) => {
  if (task === TASKS.open) return { used: await readUsed(kind) };
  if (!task.id) return {};
  const files = { production: HOSTED_FILE, development: HOSTED_DEV_FILE };
  let others = {};
  try { others = readHosted(files[OTHER[kind]]); } catch { /* the tests of each push look at it */ }
  const isYes = ['moving', 'moving-back'].includes(task.task);
  return { hosted: readHosted(files[kind]), others, ...(isYes ? { past: (await readUsed(kind)).ended.map(([id]) => id) } : {}) };
};
// After a command for one Thing of production. It is only a warning, since an end has to work at once.
export const warnOfOldList = (isMain = isOnMain()) => {
  if (isMain === true) return;
  complain(`warning, ${isMain === false ? 'this checkout is not main as it is on GitHub' : 'GitHub did not say if this checkout is main'}, so its gateway/hosted.json can be old. A Thing that has a line there on main goes on, whatever this command says. Run git switch main and git pull, and then the same command again`);
};

// The places that are in use although their entry speaks against it. Only a person ends one of these.
export const openDoubts = (wrangler, { name, host, kind = 'production' }, where, doubts, what) => {
  const ids = Object.keys(doubts);
  const found = [];
  for (let i = 0; i < ids.length; i += 400) {
    const answer = wrangler(['execute', name, ...where, '--json', '--command', `SELECT things.id, things.stopped FROM json_each('${JSON.stringify(ids.slice(i, i + 400))}') AS used JOIN things ON things.id = used.value WHERE things.stopped IS NOT 'ended'`], true).at(-1)?.results;
    if (!Array.isArray(answer)) throw new Error(`the database ${name} gave no right answer. ${what}`);
    found.push(...answer);
  }
  for (const { id } of found.filter(({ stopped }) => stopped === 'hold')) say(`${id} stays on hold at ${host}, since ${doubts[id]}`);
  const active = found.filter(({ stopped }) => stopped === null);
  if (active.length === 0) return;
  const run = (task) => `npm run desk:${task}${SUFFIX[kind]} -- <uuid>`;
  throw new Error([`${what} No place was ended. These Things have a place in use at ${host}, and their entry speaks against it`,
    ...active.map(({ id }) => `  ${id}, ${doubts[id]}`),
    'Do one of these for each of them in gateway/, and then run this again',
    '  When the entry is wrong, correct it in a pull request, merge it and pull main. That does not help for one that was taken out once',
    `  When the place has to end for good, ${run('end')}`,
    `  When you are not sure, or when this deploy has to end another key now, ${run('hold')}. Its board waits and loses nothing, and the deploy goes on. Later ${run('free')}`].join('\n'));
};

// Nothing else says it for days, since a board that waits looks as in a fault of the network.
const remindOfPause = ({ is_paused: isPaused }, host) => { if (isPaused === 1) complain(`warning, the Things in the database of ${host} all wait until desk:resume, docs/hosting.md#when-the-database-goes-back-in-time`); };

// The desk opens only when what stays ended is in the database, as after a deploy.
export const setDesk = ({ field, value, also = '', isDev = false, ...one }, { used, hosted, others, ...given }) => {
  if (one.id) return setState(one, { hosted, others, ...given });
  if (isDev && given.kind !== 'development') throw new Error('nothing was changed. The page for trips is for development only until the owner says so, docs/desk.md#a-sensor-that-moves');
  const { where = ['--remote'], ...side } = given;
  const { name, host } = side;
  if (used) {
    const stays = 'The desk stays as it is.';
    openDoubts(startWrangler(side), side, where, used.doubts, stays);
    if (isMissing(startWrangler(side), name, where, partsOf(used).map(({ missing }) => missing))) throw new Error(`${stays} The database ${name} does not have each Thing that stays ended. Deploy the gateway first, and then open it again`);
  }
  const isPause = field === 'is_paused';
  const isTrips = field === 'is_trips_open';
  // The desk opens only after a deploy, so that one can ask for it too. The same for its page for trips.
  const asksPause = isPause || isTrips || used !== undefined;
  const { line } = change(side, where, `UPDATE gateway SET ${field} = ${value}${also} WHERE host = '${host}'; SELECT host, is_open, places${asksPause ? ', is_paused' : ''}${isTrips ? ', is_trips_open' : ''} FROM gateway`, asksPause && OLD_GATEWAY);
  if (line[field] !== value) throw new Error('nothing was changed');
  if (isPause) say(`The Things in the database of ${host} ${value ? 'all wait now and lose nothing, until desk:resume' : 'go on as their lines say'}`);
  if (isTrips) say(`The page for trips of ${host} is ${value ? 'open, as long as the desk is' : 'closed'}`);
  say(`The desk of ${host} is ${line.is_open ? 'open' : 'closed'}, for ${line.places} Things a day`);
  if (!isPause) remindOfPause(line, host);
};

// The lines of the Things that had a key or an entry, as questions to the database. One that had a key ends, and one that had none gets an ended line
// only when it has no line. Each text in them is a UUID or a number. They change only what is not right yet. A Thing with a wait never had a key that
// worked by the file, see keepWaits, so its place goes on.
const partsOf = ({ ended, taken }) => {
  const all = [...ended.map(([id, version]) => [id, version, 1]), ...taken.map((id) => [id, 1, 0])];
  return Array.from({ length: Math.ceil(all.length / 400) }, (_, i) => {
    const list = `json_each('${JSON.stringify(all.slice(i * 400, (i + 1) * 400))}') AS used`;
    const write = `INSERT INTO things (id, version, stopped) SELECT used.value ->> 0, used.value ->> 1, 'ended' FROM ${list} WHERE NOT EXISTS (SELECT 1 FROM things WHERE things.id = used.value ->> 0);
UPDATE things SET stopped = 'ended' WHERE stopped IS NOT 'ended' AND waits IS NULL AND id IN (SELECT used.value ->> 0 FROM ${list} WHERE used.value ->> 2 = 1)`;
    const missing = `SELECT count(*) AS missing FROM ${list} LEFT JOIN things ON things.id = used.value ->> 0 WHERE things.id IS NULL OR (used.value ->> 2 = 1 AND things.stopped IS NOT 'ended' AND things.waits IS NULL)`;
    return { write, missing };
  });
};
export const linesOf = (used) => partsOf(used).map(({ write, missing }) => `${write};\n${missing}`);
// The last answer to each of these questions is how many lines are not right.
const isMissing = (wrangler, name, where, commands) => commands.some((command) => wrangler(['execute', name, ...where, '--json', '--command', command], true).at(-1)?.results?.[0]?.missing !== 0);

// A Thing with a line in the file never asks the database, so one that has to wait must not get one. Its key stays in the database.
const keepWaits = (wrangler, { name }, where, listed) => {
  const answer = listed.length === 0 ? [] : wrangler(['execute', name, ...where, '--json', '--command', `SELECT things.id FROM json_each('${JSON.stringify(listed)}') AS used JOIN things ON things.id = used.value WHERE things.waits IS NOT NULL`], true).at(-1)?.results;
  if (!Array.isArray(answer)) throw new Error(`the database ${name} gave no right answer. Nothing is deployed`);
  if (answer.length > 0) throw new Error(`Nothing is deployed. The list of the repository has ${answer.map(({ id }) => id).join(', ')}, whose files wait by the database. Take the line out of the list. A new key comes from node scripts/host-thing.mjs with --new-key after that, docs/hosting.md#a-new-key`);
};

// The line of one Thing for a new key, for host-thing.mjs. look gives it or undefined. give changes its version and nothing that it may do, but an
// ended one goes on. That one loses its yes, since the end was a word against it, and trips from the time between would go in at once. Its wait stays. It is in use from then on and for good, so the desk gives it to no other phone.
export const placeIn = ({ where = ['--remote'], ...side }) => {
  const look = (id) => `SELECT gateway.host, gateway.is_paused, things.id, things.version, things.stopped, things.waits, things.moves FROM gateway LEFT JOIN things ON things.id = '${id}'`;
  const found = ({ line }, id) => (line.id === id ? line : undefined);
  return {
    look: (id) => found(change(side, where, look(id), OLD_GATEWAY), id),
    give: (id, old, version) => found(change(side, where, `${look(id)}; UPDATE things SET version = ${version}, moves = CASE stopped WHEN 'ended' THEN NULL ELSE moves END, moves_notice = CASE stopped WHEN 'ended' THEN NULL ELSE moves_notice END, stopped = CASE stopped WHEN 'ended' THEN NULL ELSE stopped END, tried = 1, tried_at = NULL WHERE id = '${id}' AND version = ${old} AND EXISTS (SELECT 1 FROM gateway WHERE host = '${side.host}'); ${look(id)}`, OLD_GATEWAY), id),
  };
};

// The database of one side with what wrangler needs for it. undefined when production names none.
export const sideOf = (kind) => {
  if (kind === 'production') {
    const database = readDatabase();
    return database && { name: database.database_name, host: readSettings().HOSTNAME, config: join(here, 'wrangler.toml'), kind };
  }
  const settings = devConfig();
  const config = join(here, '.dev/wrangler.json');
  mkdirSync(join(here, '.dev'), { recursive: true });
  writeFileSync(config, `${JSON.stringify(settings, null, 2)}\n`);
  // A variable that names an environment of wrangler has no meaning here, and one that names another Worker would win over the settings.
  // wrangler also reads it from a file .env when it is not set or empty, so it gets the right name.
  const env = { ...process.env, CLOUDFLARE_ENV: '', WRANGLER_CI_OVERRIDE_NAME: settings.name };
  return { name: settings.d1_databases[0].database_name, host: settings.vars.HOSTNAME, config, env, kind };
};

// used comes from usedThings of the same side.
export const prepareDatabase = ({ where = ['--remote'], used, ...side }) => {
  const { name, host } = side;
  const wrangler = startWrangler(side);
  if (where[0] === '--remote' && !wrangler(['list', '--json'], true).some((database) => database.name === name)) wrangler(['create', name, '--update-config=false']);
  wrangler(['migrations', 'apply', name, ...where]);
  const answers = wrangler(['execute', name, ...where, '--json', '--command', `INSERT INTO gateway (one, host) VALUES (1, '${host}') ON CONFLICT DO NOTHING; SELECT host, is_paused FROM gateway`], true);
  const line = answers.at(-1)?.results?.[0];
  const owner = line?.host;
  if (owner !== host) throw new Error(`the database ${name} belongs to ${owner}, and not to ${host}. Nothing is deployed`);
  keepWaits(wrangler, side, where, used.listed ?? []);
  openDoubts(wrangler, side, where, used.doubts, 'Nothing is deployed.');
  if (isMissing(wrangler, name, where, linesOf(used))) throw new Error(`the database ${name} did not take the Things that stay ended. Nothing is deployed`);
  say(`The database ${name} is ready for ${host}`);
  remindOfPause(line, host);
};

// With links resolved, or a start through one would do nothing and still end well.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [name, value, ...more] = process.argv.slice(2);
    const task = taskOf(name, value, ...more);
    if (name !== undefined && !task) throw new Error(`usage: node database.mjs, or with ${USAGE}`);
    const forms = name === 'open' ? (await loadUsed()).formsWithUuid() : [];
    if (forms.length > 0) throw new Error(`the desk stays as it is, since ${forms.join(' and ')} in .github/ISSUE_TEMPLATE still ask for a UUID in public, see docs/desk.md#owner-setup`);
    // npm run desk:open looks at it too. This is for a start without npm.
    if (name === 'open' && isOnMain() !== true) throw new Error('the desk stays as it is, since this checkout is not main as it is on GitHub, or GitHub did not say so. Run git switch main and git pull');
    const side = sideOf('production');
    if (!side) say('wrangler.toml names no database, so hosted.json is the whole list');
    else if (!task) prepareDatabase({ ...side, used: await readUsed('production') });
    else try { setDesk(task, { ...side, ...await needsOf(task, 'production') }); } finally { if (task.id) warnOfOldList(); }
  } catch (e) {
    for (const line of e.message.split('\n')) complain(line);
    process.exitCode = 1;
  }
}
