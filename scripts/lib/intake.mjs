// Turns the registrations of the intake Worker into pull requests, docs/intake.md. Three jobs of daily.yml run it.
//   read     signs in to the Worker and hands over the waiting rows
//   check    lib/intake-check.mjs, reads documents from outside and cannot sign in anywhere
//   publish  signs in to the Worker and to GitHub, and reads no document from outside
// This file uses no package, since a job that can sign in installs none.
// Every text of a row is hostile. It goes only into the YAML file, never in a title, a branch name or a log line.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './spec.mjs';
import { say } from './text.mjs';

export const MAX_PULLS = 5;
// A waiting row is refused when its store gave no answer on this many days in a row. Only a day on which the check ran
// counts, and a good answer starts it again. So neither a full queue nor a gap in the daily runs can end a row.
export const SILENT_DAYS = 14;
// Seconds until a refused row is deleted.
export const KEEP_REFUSED = 14 * 86_400;
const dayOf = (seconds) => Math.floor(seconds / 86_400);
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const STATES = ['removing', 'review', 'refused', 'listed', 'outdated', 'replaced', 'waiting'];
const MAX_PULL = 1_000_000_000;
const SHA256 = /^[0-9a-f]{64}$/;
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
    listed_hash: row.listed_hash === null || (typeof row.listed_hash === 'string' && SHA256.test(row.listed_hash)),
    silent: Number.isSafeInteger(row.silent) && row.silent >= 0,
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

export const sha256 = (text) => createHash('sha256').update(text).digest('hex');
// Two entries are the same when their values are, whatever their comments and quotes. This hash stands for the values.
export const entryHash = (entry) => sha256(entryText(entry));
// A file that entryText wrote needs no parser. Every other one gives undefined here.
const ownHash = (text) => {
  const [, collection, notes] = /^collection: (".*")\ncontact_private: true\n(?:notes: (".*")\n)?$/.exec(text) ?? [];
  try {
    return entryText({ collection: JSON.parse(collection), notes: notes && JSON.parse(notes) }) === text ? sha256(text) : undefined;
  } catch { return undefined; }
};

// What intake-check read in the entries on main with the parser of the entry check, since a job that can sign in has no
// parser. file is the hash of the whole file, entry the one of its values, or null for an entry with a public contact.
export const readEntries = (list) => {
  const wrong = () => new Error('the list of the entries has a wrong form');
  if (!Array.isArray(list?.entries)) throw wrong();
  const entries = new Map();
  for (const { thing, file, entry } of list.entries) {
    if (typeof thing !== 'string' || !UUID.test(thing) || entries.has(thing) || typeof file !== 'string' || !SHA256.test(file)
      || !(entry === null || (typeof entry === 'string' && SHA256.test(entry)))) throw wrong();
    entries.set(thing, { file, entry });
  }
  return entries;
};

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
export const workerClient = ({ url, oidc, fetcher = fetch, waitMs = 35_000 }) => {
  const { origin, protocol, href } = new URL(url);
  if (protocol !== 'https:' || href !== `${origin}/`) throw new Error('INTAKE_URL is not an https address without a path');
  const call = async (path, body) => {
    const response = await fetcher(`${origin}/v1/job${path}`, {
      method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(30_000),
      headers: { authorization: `Bearer ${await oidc(origin)}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!response.ok) throw Object.assign(new Error(`the intake Worker answered HTTP ${response.status}`), { status: response.status });
    return response.json();
  };
  return {
    rows: async () => {
      const all = [];
      for (let after = ''; ;) {
        const page = () => call(after ? `?after=${after}` : '');
        // The Worker asks GitHub for its keys at most every 30 seconds, so one that just failed to get them is asked again.
        const { registrations } = await page().catch(async (e) => {
          if (after || e.status !== 401) throw e;
          await new Promise((done) => { setTimeout(done, waitMs); });
          return page();
        });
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
    // more can have listed_pull, listed_hash and silent.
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
// entries is the answer of readEntries. here gives the file of a Thing in the checkout, so an unchanged row needs no
// request.
export const publishQueue = async ({ results, entries = new Map(), worker, github, here = () => undefined, now = Math.floor(Date.now() / 1000) }) => {
  const all = await worker.rows();
  const pulls = await github.openPulls();
  let left = MAX_PULLS;
  let failed = 0;
  // The hash of the values of an entry, null when its contact is public, and undefined when nobody has read this text.
  // Then the file is new, or cannot be read, and the row waits for the next run.
  const hashOf = (thing, text) => {
    const known = entries.get(thing);
    return ownHash(text) ?? (known?.file === sha256(text) ? known.entry : undefined);
  };
  const onMain = async (thing) => {
    const text = (await github.file(thing, 'main'))?.text;
    const main = { exists: text !== undefined, text, hash: text === undefined ? undefined : hashOf(thing, text) };
    if (main.exists && main.hash === undefined) say(`${thing} has an entry on main that was not read yet, so its row waits`);
    return main;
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
  // Gives the number of the pull request, or nothing when the run is at its limit.
  const propose = async (change) => {
    if (left === 0) return undefined;
    left -= 1;
    return github.open(change);
  };

  // The pull requests that add the Thing of this row. While a row exists no other receipt can send its Thing, so all that
  // were made since the row was created are its own.
  const addsOf = (row) => github.pullsOf(addBranch(row.thing), row.created);
  // The merged pull request that put exactly the entry on main that is there now, or nothing.
  const listedBy = async (row, adds, main) => {
    for (const { number, sha, merged } of adds) {
      if (!merged) continue;
      const text = (await github.file(row.thing, sha))?.text ?? '';
      const hash = text === main.text ? main.hash : hashOf(row.thing, text);
      if (hash && hash === main.hash) return { listed_pull: number, listed_hash: hash };
    }
    return undefined;
  };
  // The owner can send new values while an older pull request is merged. Then the older ones are on main, and listed
  // alone would hide that.
  const listedState = (row, hash) => (hash === entryHash(row) ? 'listed' : 'outdated');
  // Lists a row whose pull request is merged and whose entry is on main, whatever the row says. True when the row is done.
  const listIfMerged = async (row, adds) => {
    if (!adds.some(({ merged }) => merged)) return false;
    const main = await onMain(row.thing);
    if (!main.exists) return false;
    if (main.hash === undefined) return true;
    const proof = await listedBy(row, adds, main);
    if (!proof) return false;
    await report(row, listedState(row, proof.listed_hash), proof.listed_pull, proof);
    return true;
  };
  // A row whose entry was on main. The comparison with the checkout needs no request.
  const follow = async (row) => {
    const text = here(row.thing);
    if (row.state !== 'replaced' && row.listed_hash && text !== undefined && hashOf(row.thing, text) === row.listed_hash) return undefined;
    const main = await onMain(row.thing);
    // The email address has no more use.
    if (!main.exists) return report(row, 'removed');
    if (main.hash === undefined) return undefined;
    const same = main.hash !== null && main.hash === row.listed_hash;
    if (row.state === 'replaced') return same ? report(row, listedState(row, main.hash)) : undefined;
    return same ? undefined : report(row, 'replaced');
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
      if (main.hash === undefined) return undefined;
      // Only the very entry that a pull request of this row put there. A maintainer can have corrected it, or added
      // another one by hand, and the owner of this row did not ask to remove that.
      const proof = row.listed_pull && row.listed_hash ? { listed_pull: row.listed_pull, listed_hash: row.listed_hash } : await listedBy(row, await addsOf(row), main);
      if (!proof || proof.listed_hash !== main.hash) {
        await close(row.thing, branch);
        return report(row, 'replaced');
      }
      if (row.pull) {
        const { state } = await github.pull(row.pull);
        if (state !== 'closed') return undefined;
        // A maintainer said no, or the entry came back after a merge. The owner sees the pull request and can ask again.
        await github.deleteBranch(branch);
        return report(row, listedState(row, main.hash), row.pull, proof);
      }
      const number = (await github.pullsOf(branch, row.changed))[0]?.number
        ?? await propose({ branch, thing: row.thing, title: `Remove Thing ${row.thing}`, body: REMOVE, was: main.text });
      return number && report(row, 'removing', number, proof);
    },
    review: async (row) => {
      const { merged_at: merged, state, head } = await github.pull(row.pull);
      if (state !== 'closed') return;
      if (!merged) await report(row, 'refused', row.pull);
      else {
        const main = await onMain(row.thing);
        if (main.exists && main.hash === undefined) return;
        const text = (await github.file(row.thing, head.sha))?.text ?? '';
        const proof = (main.exists && await listedBy(row, [{ number: row.pull, sha: head.sha, merged }], main))
          || { listed_pull: row.pull, listed_hash: hashOf(row.thing, text) ?? sha256(text) };
        // When the entry is gone again already, the next run ends the row.
        const same = !main.exists || proof.listed_hash === main.hash;
        await report(row, same ? listedState(row, proof.listed_hash) : 'replaced', row.pull, proof);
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
      const pull = adds.find(({ state, made }) => state === 'open' || made >= row.changed);
      const known = pull && (await github.file(row.thing, pull.sha))?.text === text;
      // One with older values must not be merged any more.
      if (!known) await closeAdd(row.thing);
      if (known && pull.state === 'closed') return report(row, 'refused', pull.number);
      const result = results.get(row.thing);
      // Not checked, or changed since the check. The next run takes it.
      if (!result || result.version !== row.version) return undefined;
      const { status } = result;
      // Its pull request passed a check before, so a store that is silent today does not hold it back.
      if (status === 'unreachable' && !known) {
        const silent = row.silent + 1;
        if (silent >= SILENT_DAYS) return report(row, 'refused');
        // A second run on the same day does not count.
        return row.silent > 0 && dayOf(row.changed) === dayOf(now) ? undefined : report(row, 'waiting', undefined, { silent });
      }
      if (status === 'invalid' || (await onMain(row.thing)).exists) {
        await closeAdd(row.thing);
        return report(row, 'refused');
      }
      let number = known ? pull.number : undefined;
      if (!number) {
        number = await propose({ branch, thing: row.thing, title: `Add Thing ${row.thing}`, body: ADD, text });
        // No room in this run. The report says that the store answered, so its silent days start again.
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
