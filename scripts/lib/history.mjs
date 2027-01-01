// What the last published index.json knew. It is the only memory of the build, since no job can write to the repository.
import { isInside } from './facts.mjs';
import { Unreachable, fetchDocument } from './fetch.mjs';
import { isLateCatalog } from './store.mjs';

export const GRACE_DAYS = 30;
export const HISTORY_BYTES = 32 * 1024 * 1024;
const DAY_MS = 86_400_000;
const KNOWN = ['title', 'mobility', 'bbox', 'grid_code', 'temporal', 'updated'];
// Date.parse takes February 30 for March 2, so the day is compared too.
const isTime = (text) => typeof text === 'string' && /^[0-9]{4}-[0-9]{2}-[0-9]{2}T/.test(text) && !Number.isNaN(Date.parse(text))
  && new Date(text.slice(0, 10)).getUTCDate() === Number(text.slice(8, 10));

// SITE_URL is the https address of the published site. It gives the address without a slash at the end, or undefined.
export const siteOf = (text) => {
  if (!text) return undefined;
  if (!/^https:\/\/[^\s?#@<>"\\]+$/.test(text) || !URL.canParse(text)) throw new Error('SITE_URL is not an https address without user, query or fragment');
  return text.replace(/\/+$/, '');
};

// The last index may be there and was not read. A new one without it would forget for good what only the last one knows.
export class HistoryUnread extends Error {}

const readIndex = async (site, options) => {
  const text = (await fetchDocument(`${site}/index.json`, { ...options, tries: 1, limits: { bytes: HISTORY_BYTES, ms: 60_000, redirects: 3 } })).toString('utf8');
  let doc;
  try {
    doc = JSON.parse(text);
  } catch {
    throw new Error('it is not JSON');
  }
  if (!Array.isArray(doc?.things)) throw new Error('it has no list of things');
  return doc;
};

// Gives { status, message, generated, things }. Only a site that says 404 in each try has no last index, and the run goes on. The message goes into the
// log and into the new index.json, so that is never silent. Any other fault is tried again too, also an answer that is no index, and then it
// throws HistoryUnread, so the run stops and the published site stays. With mayLose a person said that the run goes on all the same. An index that can be
// read is used then too, so that never takes away more than it must.
export const loadHistory = async (site, { mayLose = false, ...options } = {}) => {
  const none = (status, message) => ({ status, message, things: new Map() });
  if (!site) return none('off', 'SITE_URL is not set, so no earlier index was read');
  const { tries = 3, waitMs = 2000 } = options;
  let fault;
  for (let left = tries - 1; left >= 0; left -= 1) {
    try {
      const { generated, things } = await readIndex(site, options);
      return { status: 'loaded', message: null, generated, things: new Map(things.filter((t) => typeof t?.id === 'string').map((t) => [t.id, t])) };
    } catch (e) {
      if (!(e instanceof Unreachable && e.message === 'HTTP 404')) fault = e.message;
    }
    if (left > 0) await new Promise((done) => { setTimeout(done, waitMs); });
  }
  if (fault === undefined) return none('missing', 'the site has no index.json. This is normal on the first run, and later it means the history is lost');
  const what = `the last index.json could not be read in ${tries} tries, ${fault}`;
  if (mayLose) return none('unavailable', `${what}. This run was started to go on without it, so what only that file knew is lost`);
  throw new HistoryUnread(`${what}. The build stops here, so what is published stays as it is. Start the run again when the site answers. When it does not get better, see docs/output.md#when-the-last-index-cannot-be-read`);
};

// A time of the last index that is not after limit, written again in the short form, or null.
export const pastTime = (time, limit) => (isTime(time) && Date.parse(time) <= Date.parse(limit) ? new Date(time).toISOString() : null);

// How and when the Thing was last read, or undefined when the last index does not say it in full. Another address is
// another document, so its entry does not count.
const lastOf = ({ id, url }, history, now) => {
  const old = history.things.get(id);
  const read = pastTime(old?.last_checked, now);
  if (!url || old?.collection !== url || !read || !['valid', 'invalid', 'unreachable'].includes(old.status)) return undefined;
  if (old.status !== 'valid' && !pastTime(old[`${old.status}_since`], read)) return undefined;
  return { status: old.status, read };
};

// When the Thing of an entry was last read, in ms, or 0. A run starts with the lowest, see checkThings. One whose store
// still waits for its check comes just before those that had their turn when the wait began.
export const lastRead = ({ id, entry }, history, now) => {
  const last = lastOf({ id, url: entry?.collection }, history, now);
  if (!last) return 0;
  const waiting = pastTime(history.things.get(id).store_waiting_since, last.read);
  return waiting ? Date.parse(waiting) - 1 : Date.parse(last.read);
};

// The cell that the last index has for a good Thing when this run does not say where it is, see placeOf, or null. Without
// it the cell of a Thing that moved would be gone for a day whenever the time runs out. A cell outside the bbox of today is
// from another life of the Thing, such as before its owner deleted all files and began again.
export const lastCell = ({ id, url, placeKnown, facts }, history, spec) => {
  const old = history.things.get(id);
  return placeKnown === false && url && old?.collection === url && old.mobility === 'fixed' && isInside(old.grid_code, facts?.bbox, spec) ? old.grid_code : null;
};

const knownOf = (old) => Object.fromEntries(KNOWN.map((key) => [key, old[key] ?? null]));

// How much of the time since first, the first failure, does not count to the 30 days, in ms. The last index knows it up
// to its own last read. When its run did not read the Thing, the time from that read to that run is added. When this run
// missed the check of a store that has a mark, all the time from that read to now is.
// An unread run asks as of the last read, before that index was made, so it adds nothing and the entry stays as it is.
const unreadSince = (first, old, history, now, missed) => {
  const read = Date.parse(pastTime(old.last_checked, now) ?? now);
  const generated = Date.parse(missed ? now : pastTime(history.generated, now) ?? new Date(read).toISOString());
  const before = Number.isSafeInteger(old.unread_ms) && old.unread_ms >= 0 && old.unread_ms <= read - first ? old.unread_ms : 0;
  return before + Math.max(0, generated - Math.max(read, first));
};

// Whether the 30 days of a Thing that fails can be over in this run, by the last index.
export const isOverdue = ({ id, url }, history, now) => {
  const old = history.things.get(id);
  return old?.collection === url && ['invalid_since', 'unreachable_since'].some((key) => Date.parse(now) - Date.parse(pastTime(old[key], now) ?? now) >= GRACE_DAYS * DAY_MS);
};

// stays says that the 30 days do not end for this Thing, since its board sends nothing any more and its data is public. It fails as before.
// A failing Thing keeps invalid_since, unreachable_since and unread_ms until it is valid again or has another address, so
// a store that goes back and forth between both does not restart the count. store_checked is when the newest files of its
// store were last all read, or null, so a store that is never checked shows.
const stateOf = ({ id, url, status, storeChecked, store, stays }, history, now) => {
  const old = history.things.get(id);
  // Another address is another document, so what the old one said no longer counts.
  const same = Boolean(url) && old?.collection === url;
  const before = same ? pastTime(old.store_checked, now) : null;
  const since = { invalid_since: null, unreachable_since: null, store_checked: storeChecked ? now : before, unread_ms: 0 };
  // A Thing with no usable result has no count either.
  if (status === 'valid' || status === 'unread') return { ...since, stale: false, known: undefined };
  for (const key of ['invalid_since', 'unreachable_since']) since[key] = same ? pastTime(old[key], now) : null;
  since[`${status}_since`] ??= now;
  const first = Math.min(...[since.invalid_since, since.unreachable_since].filter(Boolean).map((t) => Date.parse(t)));
  if (same) since.unread_ms = unreadSince(first, old, history, now, store?.missed);
  const stale = same && typeof old.title === 'string' && old.title !== '' && (stays === true || Date.parse(now) - first - since.unread_ms < GRACE_DAYS * DAY_MS);
  return { ...since, stale, known: stale ? knownOf(old) : undefined };
};

const textsOf = (texts) => (Array.isArray(texts) ? texts : []).slice(0, 5).filter((t) => typeof t === 'string').map((t) => t.slice(0, 1500));

// The mark that a check of the store set, or null. It is apart from status and errors, since a Collection that fails in
// between replaces those. A mark without its date, or on a valid Thing, is not one of this build.
const markOf = (old, now) => {
  const { status, errors } = old?.store_mark ?? {};
  if (!['invalid', 'unreachable'].includes(status) || old.status === 'valid' || !pastTime(old[`${status}_since`], now)) return null;
  return { status, errors: textsOf(errors) };
};

// The mark after this run. A check that ran to its end and read all it asked for of what the board wrote clears it.
// What the host wrote and a Thing with no data keep no mark. The mark unreachable says only that no data could be read, so
// it ends too when a File Item was read with its Parquet file. It never takes the place of invalid, which would then end
// too early.
const nextMark = (mark, { status, errors = [], store }) => {
  if (!store) return mark;
  if (status === 'unreachable' && mark?.status === 'invalid') return mark;
  if (status !== 'valid') return { status, errors };
  return store.settled || (store.read && mark?.status === 'unreachable') ? null : mark;
};

// What the Catalogs of the shared store lacked. This run writes them after its check, so it only notes that, and what was so in the last run already is a
// warning. Without the last index nobody knows, and then each one is. isOurs says that this run writes the Catalogs of the Thing. A run that did not see
// the store knows nothing new.
const lateOf = ({ isOurs, store }, old, history) => {
  if (!isOurs) return { late: null, hidden: [] };
  const before = Array.isArray(old?.catalogs_late) ? old.catalogs_late.filter(isLateCatalog).slice(0, 3) : [];
  if (!store?.reported) return { late: before, hidden: [] };
  const late = store.late ?? [];
  return { late: late.map(({ what }) => what), hidden: history.status === 'loaded' ? late.filter(({ what }) => !before.includes(what)).map(({ line }) => line) : [] };
};

// What the new index says about a Thing, apart from its facts. known has the last known facts when they are to be shown,
// and they still need checkedFacts.
// A Thing that this run did not read in time keeps what the last index said. Its state is worked out as of the time it
// was last read, so its 30 days stand still. With no usable entry it is unread, and last_checked is null.
export const carry = (result, history, now) => {
  const { id, url, warnings = [] } = result;
  const old = url && history.things.get(id)?.collection === url ? history.things.get(id) : undefined;
  const last = lastOf(result, history, now);
  const { late, hidden } = lateOf(result, old, history);
  if (result.status !== 'unread') {
    const mark = nextMark(markOf(old, now), result);
    // The Collection is good, but the store still has its mark.
    const { status, errors = [] } = result.status === 'valid' && mark ? mark : result;
    // Since when the store waits for a check. It is the last time the Thing had its turn, or now for a new one.
    const waiting = result.store?.missed ? pastTime(old?.store_waiting_since, now) ?? last?.read ?? now : null;
    return { status, errors, warnings: warnings.filter((line) => !hidden.includes(line)), last_checked: now, ...stateOf({ ...result, status }, history, now), store_mark: mark, store_waiting_since: waiting, catalogs_late: late };
  }
  if (!last) return { status: 'unread', errors: [], warnings: [], last_checked: null, ...stateOf(result, history, now), store_mark: null, store_waiting_since: null, catalogs_late: late };
  const state = stateOf({ ...result, status: last.status }, history, last.read);
  return {
    status: last.status, errors: textsOf(old.errors), warnings: textsOf(old.warnings), last_checked: last.read,
    ...state, store_mark: markOf(old, last.read), store_waiting_since: pastTime(old.store_waiting_since, last.read), catalogs_late: late,
    known: last.status === 'valid' ? knownOf(old) : state.known,
  };
};
