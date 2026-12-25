// Turns the registrations of the intake Worker into pull requests, docs/intake.md. Three jobs of daily.yml run it.
//   read     signs in to the Worker and hands over the waiting rows
//   check    lib/intake-check.mjs, reads documents from outside and cannot sign in anywhere
//   publish  signs in to the Worker and to GitHub, and reads no document from outside
// This file uses no package, since a job that can sign in installs none.
// Every text of a row is hostile. It goes only into the YAML file, never in a title, a branch name or a log line.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './spec.mjs';
import { say } from './text.mjs';

export const MAX_PULLS = 5;
// Seconds. A waiting row is refused when its store gave no answer for this long. Each good check starts the time again,
// so a good row that only waits for its turn has no end. A refused row is deleted after this long.
export const KEEP = { waiting: 14 * 86_400, refused: 14 * 86_400 };
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const STATES = ['removing', 'review', 'refused', 'listed', 'waiting'];
const MAX_PULL = 1_000_000_000;
const HIDDEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;
const { collection: ADDRESS, notes: NOTES } = JSON.parse(readFileSync(join(ROOT, 'schema/entry.schema.json'), 'utf8')).properties;
const isAddress = new RegExp(ADDRESS.pattern);
const isEmail = new RegExp(NOTES.not.pattern);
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
    created: isTime(row.created),
    changed: isTime(row.changed),
    collection: typeof row.collection === 'string' && row.collection.length <= ADDRESS.maxLength && !HIDDEN.test(row.collection)
      && isAddress.test(row.collection) && row.collection.endsWith(`/thing=${row.thing}/collection.json`),
    notes: row.notes === null || (typeof row.notes === 'string' && row.notes !== '' && row.notes.length <= NOTES.maxLength
      && !HIDDEN.test(row.notes) && !isEmail.test(row.notes)),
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

// The job of the check reads hostile documents, so its result counts as hostile too. It can only say how the check of
// one version of a row ended. The rows themselves come from the Worker again.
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
export const workerClient = ({ url, oidc, fetcher = fetch }) => {
  const { origin, protocol, href } = new URL(url);
  if (protocol !== 'https:' || href !== `${origin}/`) throw new Error('INTAKE_URL is not an https address without a path');
  const call = async (path, body) => {
    const response = await fetcher(`${origin}/v1/job${path}`, {
      method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(30_000),
      headers: { authorization: `Bearer ${await oidc(origin)}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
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
    report: async ({ thing, version }, state, pull, listed) => (await call('', {
      thing, version, state, ...(pull ? { pull } : {}), ...(listed ? { listed_pull: listed } : {}),
    })).applied === true,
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
    return found && { sha: found.sha, text: Buffer.from(found.content, 'base64').toString('utf8') };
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
    open: async ({ branch, thing, title, body, text }) => {
      await deleteBranch(branch);
      const { object } = await call('GET', 'git/ref/heads/main');
      await call('POST', 'git/refs', { ref: `refs/heads/${branch}`, sha: object.sha });
      if (text === undefined) await call('DELETE', `contents/${fileOf(thing)}`, { message: title, branch, sha: (await file(thing, branch)).sha });
      else await call('PUT', `contents/${fileOf(thing)}`, { message: title, branch, content: Buffer.from(text).toString('base64') });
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
// here says what the checkout has for a Thing, so an unchanged row needs no request.
export const publishQueue = async ({ results, worker, github, here = () => undefined, now = Math.floor(Date.now() / 1000) }) => {
  const all = await worker.rows();
  const pulls = await github.openPulls();
  let left = MAX_PULLS;
  let failed = 0;
  // An entry with a public contact belongs to a pull request by hand.
  const isPrivate = (text) => /^contact_private: *true *$/m.test(text ?? '');
  const onMain = async (thing) => {
    const found = await github.file(thing, 'main');
    return { exists: Boolean(found), hidden: isPrivate(found?.text) };
  };
  const closeAdd = async (thing) => {
    const branch = addBranch(thing);
    if (!pulls.has(branch)) return;
    await github.close(pulls.get(branch), branch);
    pulls.delete(branch);
    say(`closed the pull request of ${thing}`);
  };
  const report = async (row, state, pull, listed) => {
    const applied = await worker.report(row, state, pull, listed);
    say(`${applied ? state : 'changed meanwhile'} ${row.thing}${pull ? `, pull request ${pull}` : ''}`);
    return applied;
  };
  // Gives the number of the pull request, or nothing when the run is at its limit.
  const propose = async (change) => {
    if (left === 0) return undefined;
    left -= 1;
    return github.open(change);
  };

  // The pull requests that add the Thing of this row. While a row exists no other receipt can send its Thing, so all that
  // were made since the row was created are its own.
  const addsOf = (row) => github.pullsOf(addBranch(row.thing), row.created);
  // Lists a row whose pull request is merged and whose entry is on main, whatever the row says.
  const listIfMerged = async (row, adds) => {
    const merged = adds.find((pull) => pull.merged);
    if (!merged || !(await onMain(row.thing)).hidden) return false;
    await report(row, 'listed', merged.number, merged.number);
    return true;
  };

  const steps = {
    removing: async (row) => {
      const branch = removeBranch(row.thing);
      await closeAdd(row.thing);
      // Only an entry that a pull request of this row listed. A person can have added one with contact_private by hand,
      // and the row then ends without a change of that entry.
      const listed = (await onMain(row.thing)).hidden
        && (row.listed_pull ?? (await addsOf(row)).find((pull) => pull.merged)?.number);
      if (!listed) {
        await github.deleteBranch(branch);
        return report(row, 'removed');
      }
      if (row.pull) {
        const { state } = await github.pull(row.pull);
        if (state !== 'closed') return undefined;
        // A maintainer said no, or the entry came back after a merge. The owner sees the pull request and can ask again.
        await github.deleteBranch(branch);
        return report(row, 'listed', row.pull, listed);
      }
      const number = (await github.pullsOf(branch, row.changed))[0]?.number
        ?? await propose({ branch, thing: row.thing, title: `Remove Thing ${row.thing}`, body: REMOVE });
      return number && report(row, 'removing', number, listed);
    },
    review: async (row) => {
      const { merged_at: merged, state } = await github.pull(row.pull);
      if (state !== 'closed') return;
      if (merged) await report(row, 'listed', row.pull, row.pull);
      else await report(row, 'refused', row.pull);
      await github.deleteBranch(addBranch(row.thing));
    },
    // A maintainer can reopen the pull request, and merge it.
    refused: async (row) => {
      const old = now - row.changed > KEEP.refused;
      if (!old && !pulls.has(addBranch(row.thing)) && !isPrivate(here(row.thing))) return undefined;
      const adds = await addsOf(row);
      if (await listIfMerged(row, adds)) return undefined;
      const open = adds.find(({ state }) => state === 'open');
      if (open) return report(row, 'review', open.number);
      return old ? report(row, 'removed') : undefined;
    },
    // The entry was removed by hand, or now has a public contact. The email address has no more use.
    listed: async (row) => (isPrivate(here(row.thing)) || (await onMain(row.thing)).hidden ? undefined : report(row, 'removed')),
    waiting: async (row) => {
      const branch = addBranch(row.thing);
      const adds = await addsOf(row);
      if (await listIfMerged(row, adds)) return undefined;
      const result = results.get(row.thing);
      // Not checked, or changed since the check. The next run takes it.
      if (!result || result.version !== row.version) return undefined;
      const { status } = result;
      const text = entryText(row);
      // Left from a run that stopped before its report. A closed one counts only for what was sent before it was made.
      const pull = adds.find(({ state, made }) => state === 'open' || made >= row.changed);
      const known = pull && (await github.file(row.thing, pull.sha))?.text === text;
      if (known && pull.state === 'closed') return report(row, 'refused', pull.number);
      // The store gave no answer. The row stays until it does, or until it was silent for too long.
      if (status === 'unreachable' && now - row.changed <= KEEP.waiting) return undefined;
      if (status !== 'valid' || (await onMain(row.thing)).exists) {
        await closeAdd(row.thing);
        return report(row, 'refused');
      }
      let number = known ? pull.number : undefined;
      if (!number) {
        // One with an older text is still open.
        await closeAdd(row.thing);
        number = await propose({ branch, thing: row.thing, title: `Add Thing ${row.thing}`, body: ADD, text });
        // No room in this run. The report says that the store answered, so the row does not grow old while it waits.
        if (!number) return report(row, 'waiting');
        pulls.set(branch, number);
      }
      // The owner took it back or changed it while this ran, so the pull request must not stay.
      if (!await report(row, 'review', number)) await closeAdd(row.thing);
      return undefined;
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
  // Removals come first, so a full queue cannot hold one back.
  for (const state of STATES) {
    for (const row of rows.filter((r) => r.state === state)) {
      try {
        await steps[state](row);
      } catch (e) {
        failed += 1;
        say(`failed ${row.thing}, ${e.message}`);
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
