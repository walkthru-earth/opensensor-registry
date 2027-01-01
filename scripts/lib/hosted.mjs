// The daily check of the Things that have their place from us, docs/hosting.md#the-daily-report. It has no package, since the job that sends the
// report installs nothing.
import { createHash } from 'node:crypto';
import { LEAST } from '../../gateway/src/list.ts';
import { MAX_THINGS, REPORT_PATH } from '../../gateway/src/report.ts';
import { UUID } from './hosting.mjs';
import { plainLine } from './neutral.mjs';

// What one run looks at, and how long. A Thing that was left out waits longest the next time. The time of one Thing keeps a slow or a large folder
// from using up that of the others.
export const LIMITS = { things: 150, budgetMs: 10 * 60_000, thingMs: 90_000, graceMs: 10_000, sizesMs: 60_000 };
const THING = /^thing=(.{36})$/;

// The Things of this place. The names of the folders are public, and a Thing of the database with no file has no folder and nothing to look at. What
// is in hosted.json and has an entry too is left to the build, which checks it each day.
export const thingsOf = ({ folders, hosted, entries }) => {
  const ids = folders.map((name) => THING.exec(name)?.[1]).filter((id) => UUID.test(id ?? ''));
  const isChecked = (id) => Object.hasOwn(hosted, id) && entries.includes(id);
  return {
    things: [...new Set(ids)].filter((id) => !isChecked(id)).sort(),
    empty: Object.keys(hosted).filter((id) => !ids.includes(id)).sort(),
  };
};

// The ones that waited longest, and among those that waited as long another order on each run. turns is from the run before, and says for each Thing
// since when it waits. That is its last turn, or for one with no turn yet the run that saw it first. So a new folder comes after all that had a turn
// before, and many new ones take no time from those. Each one still has its turn, since it waits longer with each run.
const turnIn = (turns, id) => (Object.hasOwn(turns, id) ? turns[id] : Number.MAX_SAFE_INTEGER);
export const nextOf = (things, turns, seed, most = LIMITS.things) => {
  const rank = new Map(things.map((id) => [id, createHash('sha256').update(`${seed} ${id}`).digest('hex')]));
  return [...things].sort((a, b) => turnIn(turns, a) - turnIn(turns, b) || (rank.get(a) < rank.get(b) ? -1 : 1)).slice(0, most);
};

// The turns for the next run. One that had no time keeps its place in the line. Each other one goes to its end, also when the check said nothing, or it
// would take a place each day. One that was seen only now is before those of this run.
export const turnsAfter = (things, turns, had, at) => Object.fromEntries(things.map((id) => [id, had.includes(id) ? at : Math.min(turnIn(turns, id), at - 1)]));

// good, faults, or undefined when the check says neither, such as for a store that gave no answer or a run that left a gap. folderOf in store.mjs
// says it. Without its word, such as for a Collection that was wrong before its files had their turn, the status of the check decides.
export const resultOf = ({ status, store }) => {
  if (store?.folder) return store.folder.result === 'open' ? undefined : store.folder.result;
  if (status === 'invalid') return 'faults';
  return status === 'valid' && store?.reported === true && store.read === true && store.complete === true && store.missed !== true ? 'good' : undefined;
};

// What the log says about a Thing. One that is not decided says why, and its reason can be a warning. The log is public and these have
// no entry, so no message of a finding is in it, see neutral.mjs.
export const linesOf = ({ id, status, errors, warnings, result, late, isWaiting }) => [
  `${result ?? (late ? 'no time' : 'not checked yet')} thing=${id}${isWaiting ? ', with no Collection yet' : ''}`,
  ...(result === 'good' ? [] : errors.map((error) => `  ${status}, ${plainLine(error)}`)),
  ...(result ? [] : warnings.map((warning) => `  ${plainLine(warning)}`)),
];

// The Things that move and have no line in hosted.json of their side. The yes of such a one is in the database of the gateway, which the run never asks.
export const movesOf = (results, hosted) => results.filter(({ id, moves, late }) => moves && !late && !Object.hasOwn(hosted, id)).map(({ id }) => id);

// Whether a folder is about as full as the first allowance of a new Thing lets it be, docs/hosting.md#the-four-states. The run does not ask the gateway
// which Things are new. But a new one never has more files than that, and its last File Item, its Collection and its two guides. sizes has the bytes of
// each file, and one is counted as the gateway does.
const NEAR = 0.9;
const MORE = 4;
export const isAtFirstLimit = (sizes, { NEW_FILES, NEW_MIB }) => sizes.length <= Number(NEW_FILES) + MORE && (sizes.length >= NEAR * Number(NEW_FILES)
  || sizes.reduce((sum, size) => sum + Math.max(size, LEAST), 0) >= NEAR * Number(NEW_MIB) * 1024 * 1024);
// The Things of the database that may wait there for good, since their newest files never change and were not good. Only a person gets such a one out.
// Each name that this cannot tell in its time is in unknown. It never throws.
export const waitingOf = async (results, hosted, { sizesOf, settings, ms = LIMITS.sizesMs, parallel = 4 }) => {
  const asked = results.filter(({ id, result, late }) => result !== 'good' && !late && !Object.hasOwn(hosted, id));
  const found = new Map();
  let timer;
  const end = new Promise((done) => { timer = setTimeout(done, ms, 'end'); });
  const queue = asked.values();
  await Promise.all(Array.from({ length: parallel }, async () => {
    for (const { id } of queue) {
      const sizes = await Promise.race([end, sizesOf(`thing=${id}`, Number(settings.NEW_FILES) + MORE).catch(() => undefined)]);
      if (sizes === 'end') return;
      if (sizes) found.set(id, sizes);
    }
  }));
  clearTimeout(timer);
  return {
    waiting: asked.filter(({ id }) => found.has(id) && isAtFirstLimit(found.get(id), settings)).map(({ id, files, status }) => ({ id, count: found.get(id).length, word: files ?? status })),
    unknown: asked.filter(({ id }) => !found.has(id)).map(({ id }) => id),
  };
};

// A file of another job or of an earlier run, so nothing in it is taken as it is. The turns of one that cannot be read are lost, and then each Thing
// has waited as long.
export const turnsOf = (text) => {
  try {
    const { turns } = JSON.parse(text);
    return Object.fromEntries(Object.entries(turns).filter(([id, at]) => UUID.test(id) && Number.isSafeInteger(at) && at > 0));
  } catch { return {}; }
};
export const reportOf = (text) => {
  const { at, things } = JSON.parse(text);
  const isRight = Number.isSafeInteger(at) && at > 0 && Array.isArray(things) && things.length <= MAX_THINGS
    && things.every((line) => Array.isArray(line) && line.length === 2 && UUID.test(line[0]) && ['good', 'faults'].includes(line[1]));
  if (!isRight) throw new Error('the file of the check is not a report');
  return { at, things };
};

const MS = 20_000;
// The token of this run, made for this gateway alone. GitHub gives both variables only to a job with id-token: write.
const tokenFor = async (host, env, fetcher) => {
  const { ACTIONS_ID_TOKEN_REQUEST_URL: url, ACTIONS_ID_TOKEN_REQUEST_TOKEN: key } = env;
  if (!url || !key) throw new Error('this is no job that may ask GitHub for a token');
  const answer = await fetcher(`${url}&audience=${encodeURIComponent(`https://${host}`)}`, { redirect: 'error', signal: AbortSignal.timeout(MS), headers: { authorization: `Bearer ${key}` } });
  const { value } = answer.ok ? await answer.json() : {};
  if (typeof value !== 'string') throw new Error('GitHub gave no token');
  return value;
};

// Sends it, up to three times, each time with a new token since one counts once. It gives what happened and throws when the gateway did not take it.
const pausedOf = async (answer) => {
  const parts = [];
  let size = 0;
  try {
    for await (const part of answer.body ?? []) {
      size += part.length;
      if (size > 1024) return false;
      parts.push(part);
    }
    return JSON.parse(Buffer.concat(parts).toString('utf8')).paused === true;
  } catch { return false; }
};
export const sendReport = async (report, host, { env = process.env, fetcher = fetch, wait = (ms) => new Promise((done) => { setTimeout(done, ms); }) } = {}) => {
  let why;
  for (const pause of [0, 20_000, 60_000]) {
    await wait(pause);
    const token = await tokenFor(host, env, fetcher);
    let status;
    let isPaused = false;
    try {
      const answer = await fetcher(`https://${host}${REPORT_PATH}`, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(MS), headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(report) });
      ({ status } = answer);
      // Only this one word is read of it, and an answer that is long or none at all says nothing.
      if (status === 200) isPaused = await pausedOf(answer);
      else await answer.body?.cancel();
    } catch { status = 0; }
    if (status === 200) return isPaused ? 'paused' : 'taken';
    // A gateway from before the report, which is no fault of the run.
    if (status === 405) return 'unknown';
    // A newer report was there first, or an answer got lost and the one before it was taken.
    if (status === 409) return 'old';
    why = status === 0 ? 'no answer' : `HTTP ${status}`;
    if (status !== 0 && status !== 429 && status < 500) break;
  }
  throw new Error(`the gateway did not take the report, ${why}`);
};
