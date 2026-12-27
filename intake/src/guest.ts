// The way into the registry for a person with no GitHub account, docs/guest.md. The page guest.html sends
//   POST /v1/guest  { thing, collection, notes?, token }
// and the Worker opens the pull request at once, as the GitHub App. It keeps nothing, and asks for no contact.
// The order is the rate limit in index.ts, the origin, the settings, the shape and size, the proof of a person, then GitHub
// and last the store the guest names. So a script reaches neither GitHub nor a store.
import { isPerson, readJson, reply } from './common.ts';
import { branchOf, signIn, type App } from './github.ts';
import { COLLECTION, EMAIL_IN_NOTES, HIDDEN, PUBLIC_LIMITS, UUID } from './rules.ts';
import { isPublic, lookAt } from './store.ts';

export type GuestEnv = {
  TURNSTILE_SECRET: string; HOSTNAME: string; REPOSITORY_ID: string;
  // Without these three the answer is 503, and nothing else changes.
  REPOSITORY?: string; GUEST_APP_CLIENT_ID?: string; GUEST_APP_PRIVATE_KEY?: string;
};
export type GuestEntry = { thing: string; collection: string; notes: string };
// Open pull requests of the bot, those of the old way too. Each one costs a maintainer time.
export const MAX_OPEN = 20;
// A branch that is younger can belong to a request that still runs. No request runs this long.
export const LEFT_OVER = 600;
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
  const notes = text(b.notes).replace(/\s*[\r\n\t]+\s*/g, ' ');
  const token = text(b.token);
  const fields: string[] = [];
  if (Object.keys(b).some((key) => !FIELDS.includes(key))) fields.push('body');
  if (!UUID.test(thing)) fields.push('thing');
  if ([...collection].length > PUBLIC_LIMITS.collection || HIDDEN.test(collection) || !COLLECTION.test(collection)
    || !collection.endsWith(`/thing=${thing}/collection.json`) || !isPublic(collection)) fields.push('collection');
  if ((b.notes !== undefined && b.notes !== null && typeof b.notes !== 'string') || [...notes].length > PUBLIC_LIMITS.notes
    || HIDDEN.test(notes) || EMAIL_IN_NOTES.test(notes)) fields.push('notes');
  if (token === '' || token.length > PUBLIC_LIMITS.token) fields.push('token');
  const entry = { thing, collection, notes };
  if (fields.length === 0 && new TextEncoder().encode(entryText(entry)).length > MAX_ENTRY_BYTES) fields.push('collection');
  return fields.length > 0 ? { ok: false, fields } : { ok: true, entry, token };
};

const BODY = (thing: string) => `A guest sent Thing \`${thing}\` with the form for people without a GitHub account.

The entry has no contact, so nobody can be asked about it. Look at the host of the address, see "For reviewers, look at the host" in CONTRIBUTING.md. The notes are the text of the guest.

Merge to list the Thing. Close without merging to refuse it. docs/guest.md says more.`;

const propose = async (entry: GuestEntry, app: App, fetcher: typeof fetch, now: number) => {
  const { thing, collection } = entry;
  const urlOf = (number: number) => `https://github.com/${app.repository}/pull/${number}`;
  const github = await signIn(app, fetcher, now);
  const pending = (number: number) => reply(409, { error: 'pending', pull_url: urlOf(number) });

  const main = await github.main();
  if (await github.isListed(thing, main)) return reply(409, { error: 'listed' });
  const pulls = await github.pulls();
  const open = pulls?.find(({ branch }) => [branchOf(thing), `intake/add-${thing}`].includes(branch));
  if (open) return pending(open.number);
  if (!pulls || pulls.filter(({ branch }) => /^(guest|intake)\//.test(branch)).length >= MAX_OPEN) return reply(503, { error: 'full' });

  // Last, so that a request that opens nothing makes the Worker fetch nothing.
  const found = await lookAt(thing, collection, fetcher);
  if (found !== 'good') return reply(422, { error: found });

  const content = entryText(entry);
  let commit = await github.commit(thing, main, content);
  if (!await github.addBranch(thing, commit)) {
    // The branch is from a request that runs now, from one that stopped before its pull request, or from a closed one.
    const old = await github.branch(thing);
    if (!(now - old.made < LEFT_OVER)) await github.moveBranch(thing, commit);
    else if (old.text === content) commit = old.commit;
    else return reply(409, { error: 'busy' });
  }
  const pull = await github.openPull(thing, `Add Thing ${thing}`, BODY(thing));
  // Another request can win at each step. Then its pull request is the one, and this answer says so.
  if (pull) return pull.commit === commit ? reply(201, { pull_url: urlOf(pull.number) }) : pending(pull.number);
  const other = (await github.pulls())?.find(({ branch }) => branch === branchOf(thing));
  if (!other) throw new Error('GitHub refused the pull request');
  return pending(other.number);
};

export const guest = async (request: Request, env: GuestEnv, fetcher: typeof fetch, now: number) => {
  if (request.headers.get('origin') !== `https://${env.HOSTNAME}`) return reply(403, { error: 'origin' });
  const { REPOSITORY: repository, REPOSITORY_ID: repositoryId, GUEST_APP_CLIENT_ID: clientId, GUEST_APP_PRIVATE_KEY: key } = env;
  if (!repository || !repositoryId || !clientId || !key) return reply(503, { error: 'closed' });
  const checked = checkGuest(await readJson(request));
  if (!checked.ok) return reply(400, { error: 'input', fields: checked.fields });
  if (!await isPerson(checked.token, 'guest', env, fetcher)) return reply(403, { error: 'challenge' });
  try {
    return await propose(checked.entry, { repository, repositoryId, clientId, key }, fetcher, now);
  } catch {
    // The error can hold a part of a key or an answer, so it goes nowhere.
    console.error('guest failed');
    return reply(502, { error: 'github' });
  }
};
