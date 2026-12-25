// What the last published index.json knew. It is the only memory of the build, since no job can write to the repository.
import { Unreachable, fetchDocument } from './fetch.mjs';

export const GRACE_DAYS = 30;
export const HISTORY_BYTES = 32 * 1024 * 1024;
const DAY_MS = 86_400_000;
const KNOWN = ['title', 'mobility', 'bbox', 'grid_code', 'temporal', 'updated'];
const isTime = (text) => typeof text === 'string' && /^[0-9]{4}-[0-9]{2}-[0-9]{2}T/.test(text) && !Number.isNaN(Date.parse(text));

// SITE_URL is the https address of the published site. It gives the address without a slash at the end, or undefined.
export const siteOf = (text) => {
  if (!text) return undefined;
  if (!/^https:\/\/[^\s?#@<>"\\]+$/.test(text) || !URL.canParse(text)) throw new Error('SITE_URL is not an https address without user, query or fragment');
  return text.replace(/\/+$/, '');
};

// Gives { status, message, things }. It never throws, since a lost history must not stop the run, and the message goes
// into the log and into the new index.json, so the loss is never silent.
export const loadHistory = async (site, options) => {
  const none = (status, message) => ({ status, message, things: new Map() });
  if (!site) return none('off', 'SITE_URL is not set, so no earlier index was read');
  try {
    const doc = JSON.parse((await fetchDocument(`${site}/index.json`, { ...options, limits: { bytes: HISTORY_BYTES, ms: 60_000, redirects: 3 } })).toString('utf8'));
    if (!Array.isArray(doc?.things)) throw new Error('it has no list of things');
    return { status: 'loaded', message: null, things: new Map(doc.things.filter((t) => typeof t?.id === 'string').map((t) => [t.id, t])) };
  } catch (e) {
    if (e instanceof Unreachable && e.message === 'HTTP 404') {
      return none('missing', 'the site has no index.json. This is normal on the first run, and later it means the history is lost');
    }
    return none('unavailable', `the last index.json could not be read, ${e.message}. Failing Things start a new count and lose their last known data`);
  }
};

// The fields a run carries over for one Thing. A failing Thing keeps invalid_since and unreachable_since until it is
// valid again, so a store that goes back and forth between both does not restart the count. store_checked is when the
// newest files of its store were last all read, or null, so a store that is never checked shows.
export const carry = ({ id, url, status, storeChecked }, history, now) => {
  const old = history.things.get(id);
  const isPast = (time) => isTime(time) && Date.parse(time) <= Date.parse(now);
  const before = url && old?.collection === url && isPast(old.store_checked) ? new Date(old.store_checked).toISOString() : null;
  const since = { invalid_since: null, unreachable_since: null, store_checked: storeChecked ? now : before };
  if (status === 'valid') return { ...since, stale: false, known: undefined };
  for (const key of ['invalid_since', 'unreachable_since']) {
    if (isPast(old?.[key])) since[key] = old[key];
  }
  since[`${status}_since`] ??= now;
  const first = Math.min(...[since.invalid_since, since.unreachable_since].filter(Boolean).map((t) => Date.parse(t)));
  // Another address is another document, so what the old one said no longer counts.
  const known = typeof old?.title === 'string' && old.title && url && old.collection === url;
  const stale = Boolean(known) && Date.parse(now) - first < GRACE_DAYS * DAY_MS;
  return { ...since, stale, known: stale ? Object.fromEntries(KNOWN.map((key) => [key, old[key] ?? null])) : undefined };
};
