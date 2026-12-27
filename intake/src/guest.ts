// The way into the registry for a person with no GitHub account, docs/guest.md. The page guest.html sends
//   POST /v1/guest  { thing, collection, notes?, token }
// and the Worker opens the pull request at once, as the GitHub App. It keeps nothing, and asks for no contact.
// The order is the rate limit in index.ts, the origin, the settings, the shape and size, the proof of a person, then GitHub
// and last the store the guest names. So a script reaches neither GitHub nor a store.
import { isPerson, readJson, reply } from './common.ts';
import { attemptOf, signIn, type App, type Pull } from './github.ts';
import { COLLECTION, EMAIL_IN_NOTES, HIDDEN, HIDDEN_IN_NOTES, PUBLIC_LIMITS, SEEN, UUID } from './rules.ts';
import { isPublic, lookAt } from './store.ts';

export type GuestEnv = {
  TURNSTILE_SECRET: string; HOSTNAME: string; REPOSITORY_ID: string;
  // Without these three the answer is 503, and nothing else changes.
  REPOSITORY?: string; GUEST_APP_CLIENT_ID?: string; GUEST_APP_PRIVATE_KEY?: string;
};
export type GuestEntry = { thing: string; collection: string; notes: string };
// Open pull requests of the bot, on branches that start with guest/ or intake/. Each one costs a maintainer time.
export const MAX_OPEN = 20;
// Seconds. A branch with no pull request and the same values is used again while it is younger than GO_ON, and a new
// attempt starts only when the last one is as old as LEFT_OVER. The clock is read at that decision. All limits on time of one
// request together are below the gap between the two, so a request that goes on with a branch has ended before another
// one gives it up.
export const GO_ON = 300;
export const LEFT_OVER = 600;
// Milliseconds for the body, which has at most 8 KiB.
const BODY_MS = 10_000;
// The same limit as in scripts/lib/entry.mjs.
const MAX_ENTRY_BYTES = 4096;

const FIELDS = ['thing', 'collection', 'notes', 'token'];
const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

// Every value is a JSON text, and that is a YAML text in double quotes too. So a value can never add a line or a field.
export const entryText = ({ collection, notes }: GuestEntry) =>
  `collection: ${JSON.stringify(collection)}\nguest: true\n${notes === '' ? '' : `notes: ${JSON.stringify(notes)}\n`}`;

// Names the bad fields and never repeats a value.
export const checkGuest = (body: unknown): { ok: true; entry: GuestEntry; token: string } | { ok: false; fields: string[] } => {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return { ok: false, fields: ['body'] };
  const b = body as Record<string, unknown>;
  const thing = text(b.thing).toLowerCase();
  const collection = text(b.collection);
  // The field of the CMS can have more than one line. The entry gets one, and the page shows it so.
  // In linear time, since a request can hold thousands of spaces.
  const notes = text(b.notes).split(/[\r\n\t]+/).map((line) => line.trim()).filter(Boolean).join(' ');
  const token = text(b.token);
  const fields: string[] = [];
  if (Object.keys(b).some((key) => !FIELDS.includes(key))) fields.push('body');
  if (!UUID.test(thing)) fields.push('thing');
  if ([...collection].length > PUBLIC_LIMITS.collection || HIDDEN.test(collection) || !COLLECTION.test(collection)
    || !collection.endsWith(`/thing=${thing}/collection.json`) || !isPublic(collection)) fields.push('collection');
  if ((b.notes !== undefined && b.notes !== null && typeof b.notes !== 'string') || [...notes].length > PUBLIC_LIMITS.notes
    || HIDDEN_IN_NOTES.test(notes) || (notes !== '' && !SEEN.test(notes)) || EMAIL_IN_NOTES.test(notes)) fields.push('notes');
  if (token === '' || token.length > PUBLIC_LIMITS.token) fields.push('token');
  const entry = { thing, collection, notes };
  if (fields.length === 0 && new TextEncoder().encode(entryText(entry)).length > MAX_ENTRY_BYTES) fields.push('collection');
  return fields.length > 0 ? { ok: false, fields } : { ok: true, entry, token };
};

const BODY = (thing: string) => `A guest sent Thing \`${thing}\` with the form for people without a GitHub account.

The entry has no contact, so nobody can be asked about it. Look at the host of the address, see "For reviewers, look at the host" in CONTRIBUTING.md. The notes are the text of the guest.

Merge to list the Thing. Close without merging to refuse it. docs/guest.md says more.`;

const propose = async (entry: GuestEntry, app: App, fetcher: typeof fetch, clock: () => number) => {
  const { thing, collection } = entry;
  const urlOf = (number: number) => `https://github.com/${app.repository}/pull/${number}`;
  const github = await signIn(app, fetcher, clock);
  const pending = (number: number) => reply(409, { error: 'pending', pull_url: urlOf(number) });

  const main = await github.main();
  if (await github.isListed(thing, main)) return reply(409, { error: 'listed' });
  const pulls = await github.pulls();
  const mine = (all?: Pull[]) => all?.find(({ branch }) => attemptOf(thing, branch) > 0 || branch === `intake/add-${thing}`);
  const open = mine(pulls);
  if (open) return pending(open.number);
  if (!pulls || pulls.filter(({ branch }) => /^(guest|intake)\//.test(branch)).length >= MAX_OPEN) return reply(503, { error: 'full' });

  // Last, so that a request that opens nothing makes the Worker fetch nothing.
  const found = await lookAt(thing, collection, fetcher);
  if (found !== 'good') return reply(422, { error: found });

  const content = entryText(entry);
  const commit = await github.commit(thing, main, content);
  const last = await github.lastAttempt(thing);
  let attempt = (last?.number ?? 0) + 1;
  if (last) {
    // From a request that runs now, from one that stopped before its pull request, or from a pull request that is closed.
    const { made, text: left } = await github.look(thing, last.commit);
    // Again, since reading the store takes time and another request can be done by now.
    const other = mine(await github.pulls());
    if (other) return pending(other.number);
    const age = clock() - made;
    if (age < GO_ON && left === content) attempt = last.number;
    else if (age < LEFT_OVER) return reply(409, { error: 'busy' });
  }
  // A branch is written once and never again, so a pull request always shows what its own request checked.
  if (attempt !== last?.number && !await github.addBranch(thing, attempt, commit)) {
    // Another request was first, or GitHub refused it for another reason and a repeat in 10 minutes would not help.
    if (((await github.lastAttempt(thing))?.number ?? 0) < attempt) throw new Error('GitHub refused the branch');
    return reply(409, { error: 'busy' });
  }
  const number = await github.openPull(thing, attempt, `Add Thing ${thing}`, BODY(thing));
  if (number) return reply(201, { pull_url: urlOf(number) });
  // Two requests went on with the same branch, and the other one was first.
  const winner = mine(await github.pulls());
  if (!winner) throw new Error('GitHub refused the pull request');
  return pending(winner.number);
};

// A body that does not arrive in time counts as none.
const bodyOf = (request: Request) => Promise.race([readJson(request), new Promise<undefined>((done) => {
  AbortSignal.timeout(BODY_MS).addEventListener('abort', () => done(undefined));
})]);

export const guest = async (request: Request, env: GuestEnv, fetcher: typeof fetch, clock: () => number) => {
  if (request.headers.get('origin') !== `https://${env.HOSTNAME}`) return reply(403, { error: 'origin' });
  const { REPOSITORY: repository, REPOSITORY_ID: repositoryId, GUEST_APP_CLIENT_ID: clientId, GUEST_APP_PRIVATE_KEY: key } = env;
  if (!repository || !repositoryId || !clientId || !key) return reply(503, { error: 'closed' });
  const checked = checkGuest(await bodyOf(request));
  if (!checked.ok) return reply(400, { error: 'input', fields: checked.fields });
  if (!await isPerson(checked.token, env, fetcher)) return reply(403, { error: 'challenge' });
  try {
    return await propose(checked.entry, { repository, repositoryId, clientId, key }, fetcher, clock);
  } catch {
    // The error can hold a part of a key or an answer, so it goes nowhere.
    console.error('guest failed');
    return reply(502, { error: 'github' });
  }
};
