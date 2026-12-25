// Turns the registrations of the intake Worker into pull requests, docs/intake.md. Three jobs of daily.yml run it.
//   read     signs in to the Worker and hands over the waiting rows
//   check    lib/intake-check.mjs, reads documents from outside and cannot sign in anywhere
//   publish  signs in to the Worker and to GitHub, and reads no document from outside
// This file uses no package, since a job that can sign in installs none.
// Every text of a row is hostile. It goes only into the YAML file, never in a title, a branch name or a log line.
import { say } from './text.mjs';

export const MAX_PULLS = 5;
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const fileOf = (thing) => `things/${thing}.yaml`;
const addBranch = (thing) => `intake/add-${thing}`;
const removeBranch = (thing) => `intake/remove-${thing}`;

// Only what the check needs. Anyone with a GitHub account can download an artifact of a public repository.
export const waitingOf = (rows) => rows.filter(({ state }) => state === 'waiting')
  .map(({ thing, version, collection, notes }) => ({ thing, version, collection, notes }));

// The job of the check reads hostile documents, so its result counts as hostile too. It can only say how the check of
// one version of a row ended. The rows themselves come from the Worker again.
export const readResults = (file) => {
  const wrong = () => new Error('the result of the check has a wrong form');
  if (!Array.isArray(file?.results)) throw wrong();
  const results = new Map();
  for (const { thing, version, status, text } of file.results) {
    if (!UUID.test(thing) || results.has(thing) || typeof version !== 'string' || typeof text !== 'string'
      || !['valid', 'invalid', 'unreachable'].includes(status)) throw wrong();
    results.set(thing, { version, status, text });
  }
  return results;
};

const isText = (quoted, value) => {
  try { return typeof value === 'string' && JSON.parse(quoted) === value; } catch { return false; }
};
// Whether a file has exactly the values of a row and no other line.
export const entryIsOf = (text, { collection, notes }) => {
  const [, first, second] = /^collection: (".*")\ncontact_private: true\n(?:notes: (".*")\n)?$/.exec(text) ?? [];
  return isText(first, collection) && (second === undefined ? !notes : isText(second, notes));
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
        if (registrations.length === 0) return all;
        // The row names files and branches below, so its id is checked here again.
        if (registrations.some(({ thing }) => !UUID.test(thing) || thing <= after)) throw new Error('the intake Worker sent a row with a wrong id');
        all.push(...registrations);
        after = registrations.at(-1).thing;
      }
    },
    report: async ({ thing, version }, state, pull) => (await call('', { thing, version, state, ...(pull ? { pull } : {}) })).applied === true,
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
    // The newest pull request of a branch that was made since a time in seconds, open or not.
    pullOf: async (branch, since) => {
      const pulls = await call('GET', `pulls?state=all&head=${encodeURIComponent(`${repository.split('/')[0]}:${branch}`)}`);
      const found = pulls.find(({ head, created_at: made }) => head.ref === branch && head.repo?.full_name === repository && Date.parse(made) >= since * 1000);
      return found && { number: found.number, state: found.state, sha: found.head.sha };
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

Merge to list the Thing. Close without merging to refuse it.`;
const REMOVE = `The owner of this registration asked for the removal, with the receipt or through a maintainer.

Merge to take the Thing out of the registry. The file stays in the git history. Closing without merging keeps the Thing listed.`;

// here says what the checkout has for a Thing, so an unchanged list needs no request.
export const publishQueue = async ({ results, worker, github, here = () => undefined }) => {
  const rows = (await worker.rows()).sort((a, b) => a.changed - b.changed);
  const pulls = await github.openPulls();
  let left = MAX_PULLS;
  let failed = 0;
  // Only an entry this job made can be changed by it. An entry with a public contact belongs to a pull request by hand.
  const isOurs = (text) => /^contact_private: *true *$/m.test(text ?? '');
  const onMain = async (thing) => {
    const found = await github.file(thing, 'main');
    return { exists: Boolean(found), ours: isOurs(found?.text) };
  };
  const closeAdd = async (thing) => {
    const branch = addBranch(thing);
    if (!pulls.has(branch)) return;
    await github.close(pulls.get(branch), branch);
    pulls.delete(branch);
    say(`closed the pull request of ${thing}`);
  };
  const report = async (row, state, pull) => {
    const applied = await worker.report(row, state, pull);
    say(`${applied ? state : 'changed meanwhile'} ${row.thing}${pull ? `, pull request ${pull}` : ''}`);
    return applied;
  };
  // Gives the number of the pull request, or nothing when the run is at its limit.
  const propose = async (change) => {
    if (left === 0) return undefined;
    left -= 1;
    return github.open(change);
  };

  const steps = {
    removing: async (row) => {
      const branch = removeBranch(row.thing);
      await closeAdd(row.thing);
      if (!(await onMain(row.thing)).ours) {
        await github.deleteBranch(branch);
        return report(row, 'removed');
      }
      if (row.pull) {
        const { state } = await github.pull(row.pull);
        if (state !== 'closed') return undefined;
        // A maintainer said no, or the entry came back after a merge. The owner sees the pull request and can ask again.
        await github.deleteBranch(branch);
        return report(row, 'listed', row.pull);
      }
      const number = (await github.pullOf(branch, row.changed))?.number
        ?? await propose({ branch, thing: row.thing, title: `Remove Thing ${row.thing}`, body: REMOVE });
      return number && report(row, 'removing', number);
    },
    review: async (row) => {
      const { merged_at: merged, state } = await github.pull(row.pull);
      if (state !== 'closed') return;
      await report(row, merged ? 'listed' : 'refused', row.pull);
      await github.deleteBranch(addBranch(row.thing));
    },
    // The entry was removed by hand, or now has a public contact. The email address has no more use.
    listed: async (row) => (isOurs(here(row.thing)) || (await onMain(row.thing)).ours ? undefined : report(row, 'removed')),
    waiting: async (row) => {
      const branch = addBranch(row.thing);
      const result = results.get(row.thing);
      // Not checked, or changed since the check. The next run takes it.
      if (!result || result.version !== row.version) return undefined;
      const { status, text } = result;
      if (!entryIsOf(text, row)) throw new Error('the check handed over another text');
      // Left from a run that stopped before its report. A maintainer can have merged or closed it by now.
      const pull = await github.pullOf(branch, row.changed);
      if (pull && (pull.state === 'closed' || status === 'valid') && (await github.file(row.thing, pull.sha))?.text === text) {
        if (!await report(row, 'review', pull.number)) await closeAdd(row.thing);
        return undefined;
      }
      // The store gave no answer. The row stays until it does, or until it is 14 days old.
      if (status === 'unreachable') return undefined;
      if (status !== 'valid' || (await onMain(row.thing)).exists) {
        await closeAdd(row.thing);
        return report(row, 'refused');
      }
      // One with an older text is still open.
      await closeAdd(row.thing);
      const number = await propose({ branch, thing: row.thing, title: `Add Thing ${row.thing}`, body: ADD, text });
      if (!number) return undefined;
      pulls.set(branch, number);
      // The owner took it back or changed it while this ran, so the pull request must not stay.
      if (!await report(row, 'review', number)) await closeAdd(row.thing);
      return undefined;
    },
  };

  // Removals come first, so a full queue cannot hold one back.
  for (const state of ['removing', 'review', 'listed', 'waiting']) {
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
  const known = new Set(rows.map(({ thing }) => addBranch(thing)));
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
