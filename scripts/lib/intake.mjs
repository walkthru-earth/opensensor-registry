// Turns the registrations of the intake Worker into pull requests, docs/intake.md. Three jobs of daily.yml run it.
//   read     signs in to the Worker and hands over the waiting rows
//   check    lib/intake-check.mjs, reads documents from outside and cannot sign in anywhere. All that publish takes from
//            it is one word about the check of a waiting row
//   publish  signs in to the Worker and to GitHub, and reads no document from outside
// This file uses no package, since a job that can sign in installs none.
// Every text of a row is hostile. It goes only into the YAML file, never in a title, a branch name or a log line.
import { isAddress, isNotes, readSimpleEntry } from './entry-reader.mjs';
import { say } from './text.mjs';

export const MAX_PULLS = 5;
// A waiting row is refused when its store gave no answer on this many days in a row. Only a day on which the check ran
// counts, and a good answer starts it again. So neither a full queue nor a gap in the daily runs can end a row.
export const SILENT_DAYS = 14;
// Seconds until a refused row is deleted.
export const KEEP_REFUSED = 14 * 86_400;
// The text of an entry that is there and is no file, for example a folder. The reader knows no empty entry either, so the
// row waits.
export const NO_FILE = '';
const dayOf = (seconds) => Math.floor(seconds / 86_400);
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const STATES = ['removing', 'review', 'refused', 'listed', 'outdated', 'replaced', 'waiting'];
const MAX_PULL = 1_000_000_000;
// The same limit as in intake/src/index.ts.
const MAX_DAY = 1_000_000;
const fileOf = (thing) => `things/${thing}.yaml`;
const addBranch = (thing) => `intake/add-${thing}`;
const removeBranch = (thing) => `intake/remove-${thing}`;

// Every value is checked against its pattern before the job uses it. The answer names the field, never the value.
export const wrongValue = (row) => {
  const isPull = (value) => value === null || (Number.isSafeInteger(value) && value > 0 && value <= MAX_PULL);
  const isTime = (value) => Number.isSafeInteger(value) && value > 0;
  const good = {
    thing: typeof row.thing === 'string' && UUID.test(row.thing),
    version: typeof row.version === 'string' && /^[0-9a-f]{16}$/.test(row.version),
    state: STATES.includes(row.state),
    pull: isPull(row.pull) && (row.state !== 'review' || row.pull !== null),
    listed_pull: isPull(row.listed_pull),
    listed_collection: row.listed_collection === null || isAddress(row.listed_collection),
    silent: Number.isSafeInteger(row.silent) && row.silent >= 0,
    invalid_day: Number.isSafeInteger(row.invalid_day) && row.invalid_day >= 0 && row.invalid_day <= MAX_DAY,
    created: isTime(row.created),
    sent: isTime(row.sent),
    changed: isTime(row.changed),
    collection: isAddress(row.collection) && row.collection.endsWith(`/thing=${row.thing}/collection.json`),
    notes: row.notes === null || (row.notes !== '' && isNotes(row.notes)),
  };
  return Object.keys(good).find((name) => !good[name]);
};

// The file of an entry, for values that passed wrongValue. JSON quotes are YAML quotes, so a text can never become a key
// and no package is needed.
export const entryText = ({ collection, notes }) =>
  `collection: ${JSON.stringify(collection)}\ncontact_private: true\n${notes ? `notes: ${JSON.stringify(notes)}\n` : ''}`;

// Only what the check needs. Anyone can read an artifact of a public repository, so the notes stay out.
export const waitingOf = (rows) => rows.filter((row) => row.state === 'waiting' && !wrongValue(row))
  .map(({ thing, version, collection }) => ({ thing, version, collection }));

export const readQueue = (rows) => {
  const seen = new Set();
  if (!Array.isArray(rows) || rows.some(({ thing, version, collection }) => typeof thing !== 'string' || !UUID.test(thing) || seen.size === seen.add(thing).size
    || typeof version !== 'string' || !isAddress(collection))) throw new Error('the queue has a wrong form');
  return rows;
};

// The job of the check reads hostile documents, so its result counts as hostile too. It can only say how the check of
// one version of a waiting row ended. The rows themselves come from the Worker again. False words on two days can refuse a
// good row, and one can open a pull request that the check Entries looks at again, and nothing else.
export const readResults = (file) => {
  const wrong = () => new Error('the result of the check has a wrong form');
  if (!Array.isArray(file?.results)) throw wrong();
  const results = new Map();
  for (const { thing, version, status } of file.results) {
    if (typeof thing !== 'string' || !UUID.test(thing) || results.has(thing) || typeof version !== 'string'
      || !['valid', 'invalid', 'unreachable'].includes(status)) throw wrong();
    results.set(thing, { version, status });
  }
  return results;
};

// Asks GitHub for a new token before each call, since one lives for minutes and the checks can take longer.
export const workerClient = ({ url, oidc, fetcher = fetch, waitMs = 35_000 }) => {
  const { origin, protocol, href } = new URL(url);
  if (protocol !== 'https:' || href !== `${origin}/`) throw new Error('INTAKE_URL is not an https address without a path');
  // The Worker asks GitHub for its keys at most every 30 seconds, so after a 401 it is asked once more. The number of
  // waits in one run has a limit, so the job ends in its time.
  let waits = 5;
  const call = async (path, body, again = true) => {
    const response = await fetcher(`${origin}/v1/job${path}`, {
      method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(30_000),
      headers: { authorization: `Bearer ${await oidc(origin)}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (response.status === 401 && again && waits > 0) {
      waits -= 1;
      await new Promise((done) => { setTimeout(done, waitMs); });
      return call(path, body, false);
    }
    if (!response.ok) throw new Error(`the intake Worker answered HTTP ${response.status}`);
    return response.json();
  };
  return {
    rows: async () => {
      const all = [];
      for (let after = ''; ;) {
        const { registrations } = await call(after ? `?after=${after}` : '');
        if (!Array.isArray(registrations)) throw new Error('the intake Worker sent no list of rows');
        if (registrations.length === 0) return all;
        // The row names files and branches below, so its id is checked here. The order proves that no row is left out.
        for (const row of registrations) {
          if (typeof row?.thing !== 'string' || !UUID.test(row.thing) || row.thing <= after) throw new Error('the intake Worker sent a row with a wrong id or in a wrong order');
          all.push(row);
          after = row.thing;
        }
      }
    },
    // more can have listed_pull, listed_collection, silent and invalid_day. The Worker sets the last two to 0 without it.
    report: async ({ thing, version }, state, pull, more = {}) => (await call('', { thing, version, state, ...(pull ? { pull } : {}), ...more })).applied === true,
  };
};

// The token GitHub signs for this job. The address and the request token come from the runner.
export const actionsToken = (env, fetcher = fetch) => async (audience) => {
  if (!env.ACTIONS_ID_TOKEN_REQUEST_URL || !env.ACTIONS_ID_TOKEN_REQUEST_TOKEN) throw new Error('the job has no id-token permission');
  const url = new URL(env.ACTIONS_ID_TOKEN_REQUEST_URL);
  url.searchParams.set('audience', audience);
  const response = await fetcher(url.href, { headers: { authorization: `Bearer ${env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}` }, signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`GitHub gave no token for the job, HTTP ${response.status}`);
  return (await response.json()).value;
};

export const githubClient = ({ api, repository, token, fetcher = fetch }) => {
  const call = async (method, path, body, allowed = []) => {
    const response = await fetcher(`${api}/repos/${repository}/${path}`, {
      method, redirect: 'error', signal: AbortSignal.timeout(30_000),
      headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${token}`, 'user-agent': 'opensensor-registry-intake', 'x-github-api-version': '2022-11-28' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (allowed.includes(response.status)) return undefined;
    // The answer can repeat what was sent, so only the status is shown.
    if (!response.ok) throw new Error(`GitHub answered HTTP ${response.status} to ${method} ${path.split('?')[0]}`);
    return response.status === 204 ? undefined : response.json();
  };
  const file = async (thing, ref) => {
    const found = await call('GET', `contents/${fileOf(thing)}?ref=${encodeURIComponent(ref)}`, undefined, [404]);
    if (found === undefined) return undefined;
    if (typeof found?.content === 'string') return { sha: found.sha, text: Buffer.from(found.content, 'base64').toString('utf8') };
    // GitHub answers with a list for a folder, and names a link to one and a submodule. Any other answer is a fault.
    if (Array.isArray(found) || ['symlink', 'submodule'].includes(found?.type)) return { text: NO_FILE };
    throw new Error('GitHub gave an answer about the entry that this job does not know');
  };
  const deleteBranch = (branch) => call('DELETE', `git/refs/heads/${branch}`, undefined, [404, 422]);
  return {
    file,
    deleteBranch,
    pull: (number) => call('GET', `pulls/${number}`),
    // The pull requests of a branch that were made since a time in seconds, open or not, the newest first.
    pullsOf: async (branch, since) => {
      const pulls = await call('GET', `pulls?state=all&per_page=100&head=${encodeURIComponent(`${repository.split('/')[0]}:${branch}`)}`);
      return pulls.filter(({ head, created_at: made }) => head.ref === branch && head.repo?.full_name === repository && Date.parse(made) >= since * 1000)
        .map(({ number, state, merged_at: merged, created_at: made, head }) => ({ number, state, merged: Boolean(merged), made: Date.parse(made) / 1000, sha: head.sha }));
    },
    openPulls: async () => {
      const mine = new Map();
      for (let page = 1; ; page += 1) {
        const pulls = await call('GET', `pulls?state=open&per_page=100&page=${page}`);
        // A fork can use the same branch name, so the repository of the head counts too.
        for (const { number, head } of pulls) if (head.repo?.full_name === repository) mine.set(head.ref, number);
        if (pulls.length < 100) return mine;
      }
    },
    // A branch that is left from a run that stopped is made new.
    // was is the text of the file to remove. When main has another one by now, nothing is opened.
    open: async ({ branch, thing, title, body, text, was }) => {
      await deleteBranch(branch);
      const { object } = await call('GET', 'git/ref/heads/main');
      await call('POST', 'git/refs', { ref: `refs/heads/${branch}`, sha: object.sha });
      if (text === undefined) {
        const found = await file(thing, branch);
        if (!found || found.text !== was) {
          await deleteBranch(branch);
          throw new Error('the entry changed during this run');
        }
        await call('DELETE', `contents/${fileOf(thing)}`, { message: title, branch, sha: found.sha });
      } else await call('PUT', `contents/${fileOf(thing)}`, { message: title, branch, content: Buffer.from(text).toString('base64') });
      return (await call('POST', 'pulls', { title, body, head: branch, base: 'main', maintainer_can_modify: false })).number;
    },
    close: async (number, branch) => {
      await call('PATCH', `pulls/${number}`, { state: 'closed' });
      await deleteBranch(branch);
    },
  };
};

const ADD = `A person sent this Thing with the registration form. The daily job checked the Collection and it passed.

The contact is private and is not in this pull request. A maintainer can look it up, see "Look up a contact" in docs/intake.md.

Look at the host of the address, see "For reviewers, look at the host" in CONTRIBUTING.md.

Merge to list the Thing. Close without merging to refuse it. The person can then send it again, so do not reopen it.`;
const REMOVE = `The owner of this registration asked for the removal, with the receipt or through a maintainer.

Merge to take the Thing out of the registry. The file stays in the git history. Closing without merging keeps the Thing listed.`;

// The rows follow what is on main. A report can be lost or come late, and a person can merge a pull request that was
// refused, so each run compares the rows with the entries on main and with the pull requests of the job.
// Every entry is read here, from main itself. here gives the file of a Thing in the checkout of main, so an unchanged row
// needs no request.
export const publishQueue = async ({ results, worker, github, here = () => undefined, now = Math.floor(Date.now() / 1000) }) => {
  const all = await worker.rows();
  let pulls;
  let left = MAX_PULLS;
  let failed = 0;
  // entry is undefined when the file has a form that the reader does not know. Then the row waits and nothing changes.
  const onMain = async (thing) => {
    const text = (await github.file(thing, 'main'))?.text;
    const entry = text === undefined ? undefined : readSimpleEntry(text);
    if (text !== undefined && !entry) say(`the entry of ${thing} on main ${text === NO_FILE ? 'is a folder or empty. It ' : ''}has a form this job does not read, so its row waits`);
    return { exists: text !== undefined, text, entry };
  };
  const close = async (thing, branch) => {
    if (!pulls.has(branch)) return;
    await github.close(pulls.get(branch), branch);
    pulls.delete(branch);
    say(`closed the pull request of ${thing}`);
  };
  const closeAdd = (thing) => close(thing, addBranch(thing));
  const report = async (row, state, pull, more) => {
    const applied = await worker.report(row, state, pull, more);
    say(`${applied ? state : 'changed meanwhile'} ${row.thing}${pull ? `, pull request ${pull}` : ''}`);
    return applied;
  };
  // A good check clears what was counted against a waiting row, also when nothing else can be done for it in this run.
  const clear = async (row) => {
    const { version, status } = results.get(row.thing) ?? {};
    if (row.state !== 'waiting' || version !== row.version || status !== 'valid' || (row.silent === 0 && row.invalid_day === 0)) return;
    await report(row, 'waiting');
  };
  const clearAfterError = (row) => clear(row).catch((e) => say(`failed ${row.thing}, ${e.message}`));
  // Gives the number of the pull request, or nothing when the run is at its limit.
  const propose = async (change) => {
    if (left === 0) return undefined;
    left -= 1;
    return github.open(change);
  };

  // The pull requests that add the Thing of this row. While a row exists no other receipt can send its Thing, so all that
  // were made since the row was created are its own.
  const addsOf = (row) => github.pullsOf(addBranch(row.thing), row.created);
  // Whether the entry on main is the one that was listed. Its address says whose Thing it is, so other notes change nothing.
  // An entry with a public contact belongs to that person, who can remove it on GitHub.
  const isOwn = ({ entry }, listed) => entry.hidden && listed !== null && listed.listed_collection === entry.collection;
  // What the row knows about its listing, or a merged pull request of the row with the address on main. null means that
  // there is none, and undefined that a merged pull request has a form this job does not read.
  const listingOf = async (row, main, adds) => {
    if (row.listed_pull && row.listed_collection) return { listed_pull: row.listed_pull, listed_collection: row.listed_collection };
    let unread = false;
    for (const { number, sha, merged } of adds ?? await addsOf(row)) {
      if (!merged) continue;
      const text = (await github.file(row.thing, sha))?.text;
      const entry = text === undefined ? undefined : readSimpleEntry(text);
      if (text !== undefined && !entry) unread = true;
      const listed = entry && { listed_pull: number, listed_collection: entry.collection };
      if (listed && isOwn(main, listed)) return listed;
    }
    return unread ? undefined : null;
  };
  // The owner can send a new address while an older pull request is merged. Then the older one is on main, and listed
  // alone would hide that.
  const listedState = (row, { listed_collection: address }) => (address === row.collection ? 'listed' : 'outdated');
  // Lists a row whose pull request is merged and whose entry is on main, whatever the row says. True when the row is done.
  const listIfMerged = async (row, adds) => {
    if (!adds.some(({ merged }) => merged)) return false;
    const main = await onMain(row.thing);
    if (!main.exists) return false;
    const listed = main.entry && await listingOf(row, main, adds);
    // The entry on main or the one of the pull request has a form this job does not read, so the row waits.
    if (listed === undefined) {
      await clear(row);
      return true;
    }
    if (!listed || !isOwn(main, listed)) return false;
    // New notes that the owner sent after that pull request was made are not on main either. Notes that differ for
    // another reason come from a maintainer, and the row is listed.
    const late = row.state === 'waiting' && (main.entry.notes ?? null) !== row.notes
      && adds.some(({ number, made }) => number === listed.listed_pull && made < row.sent);
    await report(row, late ? 'outdated' : listedState(row, listed), listed.listed_pull, listed);
    return true;
  };
  // A row whose entry was on main. The comparison with the checkout needs no request.
  const follow = async (row) => {
    const text = here(row.thing);
    const near = text === undefined ? undefined : readSimpleEntry(text);
    if (row.state !== 'replaced' && row.listed_pull && near?.hidden && near.collection === row.listed_collection) return undefined;
    const main = await onMain(row.thing);
    if (!main.exists) return report(row, 'removed');
    if (!main.entry) return undefined;
    const listed = await listingOf(row, main);
    if (listed === undefined) return undefined;
    if (!isOwn(main, listed)) return row.state === 'replaced' ? undefined : report(row, 'replaced');
    // Back from replaced, or a row that did not know what it listed.
    if (row.state !== 'replaced' && row.listed_collection) return undefined;
    return report(row, row.state === 'outdated' ? 'outdated' : listedState(row, listed), undefined, listed);
  };

  const steps = {
    removing: async (row) => {
      const branch = removeBranch(row.thing);
      await closeAdd(row.thing);
      const main = await onMain(row.thing);
      if (!main.exists) {
        await github.deleteBranch(branch);
        return report(row, 'removed');
      }
      if (!main.entry) return undefined;
      // Only the entry that a pull request of this row put there. A maintainer can have changed its address, or added
      // another one by hand, and the owner of this row did not ask to remove that.
      const listed = await listingOf(row, main);
      if (listed === undefined) return undefined;
      if (!isOwn(main, listed)) {
        await close(row.thing, branch);
        return report(row, 'replaced');
      }
      if (row.pull) {
        const { state } = await github.pull(row.pull);
        if (state !== 'closed') return undefined;
        // A maintainer said no, or the entry came back after a merge. The owner sees the pull request and can ask again.
        await github.deleteBranch(branch);
        return report(row, listedState(row, listed), row.pull, listed);
      }
      const number = (await github.pullsOf(branch, row.changed))[0]?.number
        ?? await propose({ branch, thing: row.thing, title: `Remove Thing ${row.thing}`, body: REMOVE, was: main.text });
      return number && report(row, 'removing', number, listed);
    },
    review: async (row) => {
      const { merged_at: merged, state, head } = await github.pull(row.pull);
      if (state !== 'closed') return;
      if (!merged) await report(row, 'refused', row.pull);
      else {
        const main = await onMain(row.thing);
        if (main.exists && !main.entry) return;
        // When the entry is gone again already, the next run ends the row.
        if (!main.exists) await report(row, 'listed', row.pull, { listed_pull: row.pull });
        else {
          const listed = await listingOf(row, main, [{ number: row.pull, sha: head.sha, merged }]);
          if (listed === undefined) return;
          const own = isOwn(main, listed);
          await report(row, own ? listedState(row, listed) : 'replaced', row.pull, own ? listed : {});
        }
      }
      await github.deleteBranch(addBranch(row.thing));
    },
    // A maintainer can reopen the pull request, and merge it.
    refused: async (row) => {
      const old = now - row.changed > KEEP_REFUSED;
      if (!old && !pulls.has(addBranch(row.thing)) && here(row.thing) === undefined) return undefined;
      const adds = await addsOf(row);
      if (await listIfMerged(row, adds)) return undefined;
      const open = adds.find(({ state }) => state === 'open');
      if (open) return report(row, 'review', open.number);
      return old ? report(row, 'removed') : undefined;
    },
    listed: follow,
    outdated: follow,
    replaced: follow,
    waiting: async (row) => {
      const branch = addBranch(row.thing);
      const adds = await addsOf(row);
      if (await listIfMerged(row, adds)) return undefined;
      const text = entryText(row);
      // Left from a run that stopped before its report. A closed one counts only for what was sent before it was made.
      // sent is the time the owner sent the row. No report moves it, so the no of a maintainer is always heard.
      const pull = adds.find(({ state, made }) => state === 'open' || made >= row.sent);
      const known = pull && (await github.file(row.thing, pull.sha))?.text === text;
      // One with older values must not be merged any more.
      if (!known) await closeAdd(row.thing);
      if (known && pull.state === 'closed') return report(row, 'refused', pull.number);
      const result = results.get(row.thing);
      // Not checked, or changed since the check. The next run takes it.
      if (!result || result.version !== row.version) return undefined;
      const { status } = result;
      const today = dayOf(now);
      // Its pull request passed a check before, so a store that is silent today does not hold it back. After a failed check
      // it does, since only a good check may clear that one.
      if (status === 'unreachable' && (!known || row.invalid_day > 0)) {
        // A second run on the same day does not count, so it cannot refuse the row either.
        if (row.silent > 0 && dayOf(row.changed) === today) return undefined;
        const silent = row.silent + 1;
        if (silent < SILENT_DAYS) return report(row, 'waiting', undefined, { silent, invalid_day: row.invalid_day });
        await closeAdd(row.thing);
        return report(row, 'refused');
      }
      if (status === 'invalid') {
        // One verdict can be wrong, so only a second one on a later day refuses the row. The row keeps the day of the
        // first, since changed also moves on a day when the store is silent.
        // A pull request that was made on that day or later shows a good check whose report was lost, so this is a first one.
        const passedSince = known && dayOf(pull.made) >= row.invalid_day;
        const first = (!passedSince && row.invalid_day) || today;
        // Until then an open pull request stays open. If the job closed it, that would look like the no of a maintainer.
        if (first >= today) return report(row, 'waiting', undefined, { invalid_day: first });
        await closeAdd(row.thing);
        return report(row, 'refused');
      }
      const main = await onMain(row.thing);
      if (main.exists && !main.entry) return clear(row);
      if (main.exists) {
        await closeAdd(row.thing);
        return report(row, 'refused');
      }
      let number = known ? pull.number : undefined;
      if (!number) {
        number = await propose({ branch, thing: row.thing, title: `Add Thing ${row.thing}`, body: ADD, text });
        // No room in this run. The report says that the check passed, so the silent days and the day of a failed check go.
        if (!number) return report(row, 'waiting');
        pulls.set(branch, number);
      }
      if (await report(row, 'review', number)) return undefined;
      // The owner took it back or sent it again while this ran. With other values the pull request must not stay. With the
      // same ones it does, since the next run would take a close by the job for the no of a maintainer. For the same reason
      // it stays when the row cannot be read now. The next run then compares the values.
      const again = (await worker.rows()).find(({ thing }) => thing === row.thing);
      const wrong = again && wrongValue(again);
      if (wrong) throw new Error(`the Worker sent a wrong ${wrong}`);
      if (again?.state === 'waiting' && entryText(again) === text) return report(again, 'review', number);
      return closeAdd(row.thing);
    },
  };

  // Those sent first come first. changed cannot say that, since a good check moves it.
  const rows = [];
  for (const row of [...all].sort((a, b) => a.created - b.created)) {
    const wrong = wrongValue(row);
    if (!wrong) rows.push(row);
    else {
      failed += 1;
      say(`failed ${row.thing}, the Worker sent a wrong ${wrong}`);
    }
  }
  try {
    pulls = await github.openPulls();
  } catch (e) {
    for (const row of rows) await clearAfterError(row);
    throw e;
  }
  // Removals come first, so a full queue cannot hold one back.
  for (const state of STATES) {
    for (const row of rows.filter((r) => r.state === state)) {
      try {
        await steps[state](row);
      } catch (e) {
        failed += 1;
        say(`failed ${row.thing}, ${e.message}`);
        await clearAfterError(row);
      }
    }
  }
  // A pull request without a row was taken back by its owner after a run that stopped early.
  const known = new Set(all.map(({ thing }) => addBranch(thing)));
  for (const branch of [...pulls.keys()]) {
    const thing = branch.slice('intake/add-'.length);
    if (!branch.startsWith('intake/add-') || known.has(branch) || !UUID.test(thing)) continue;
    try {
      await closeAdd(thing);
    } catch (e) {
      failed += 1;
      say(`failed ${thing}, ${e.message}`);
    }
  }
  return { opened: MAX_PULLS - left, failed };
};
