// The Things that had a place or an entry, for the database of one side, docs/hosting.md#what-stays-ended. It reads an entry with the packages of the
// top folder, so only gateway/database.mjs loads it, and no job that signs in.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import YAML from 'yaml';
import { parseEntry } from './entry.mjs';
import { UUID, pastOf } from './hosting.mjs';
import { isPlaceOf } from './places.mjs';
import { ROOT } from './spec.mjs';

// Why an entry speaks against a place in the shared store of this side, or undefined. It is read as the check of a pull request reads it.
export const doubtOf = (id, text, side = 'production') => {
  const { entry, errors } = parseEntry(text);
  if (errors.length > 0) return `things/${id}.yaml cannot be read, ${errors[0]}`;
  // The pattern of an entry takes some addresses that are none, such as one with a number above 255.
  if (!URL.canParse(entry.collection)) return `things/${id}.yaml has an address that is none`;
  return isPlaceOf(id, entry.collection, side) ? undefined : `its entry names another store than the one of ${side}`;
};

// `ended` are those that hosted.json has or ever had, each with its highest version. `taken` are all others that have or ever had an entry. They only
// need a line. `listed` are those with a line in the file of this side now. `doubts` says for some of these why their entry speaks against a place here, and then a person decides. Development also knows the
// Things of production.
export const usedThings = (side = 'production', root = ROOT) => {
  const git = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 2 ** 28 });
  const highest = new Map();
  const listed = Object.keys(pastOf(root, `gateway/${side === 'development' ? 'hosted-dev' : 'hosted'}.json`).at(-1)?.list ?? {}).filter((id) => UUID.test(id));
  for (const path of ['gateway/hosted.json', ...(side === 'development' ? ['gateway/hosted-dev.json'] : [])]) {
    for (const { list } of pastOf(root, path)) for (const [id, version] of Object.entries(list)) {
      if (UUID.test(id) && Number.isSafeInteger(version)) highest.set(id, Math.max(version, highest.get(id) ?? 1));
    }
  }
  const idsOf = (lines) => new Set(lines.split('\n').map((line) => /^things\/(.+)\.yaml$/.exec(line)?.[1]).filter((id) => UUID.test(id ?? '') && !highest.has(id)));
  // Each merge is one step here, as in pastOf, so what a merge took out counts too.
  const gone = idsOf(git('log', '--first-parent', '--diff-merges=first-parent', '--diff-filter=D', '--no-renames', '--format=', '--name-only', 'HEAD', '--', 'things'));
  const now = idsOf(git('ls-tree', '--name-only', 'HEAD', 'things/'));
  const doubts = Object.fromEntries([...gone].map((id) => [id, now.has(id) ? 'its entry was taken out once and came back' : 'its entry was taken out']));
  for (const id of now) {
    const doubt = doubtOf(id, git('show', `HEAD:things/${id}.yaml`), side);
    if (doubt) doubts[id] = doubt;
  }
  return { listed, ended: [...highest].sort(), taken: [...new Set([...now, ...gone])].sort(), doubts };
};

// The public forms that ask for a UUID, by the id of a field or by its label. A point to agree to may name the UUID, since its text is no label of a
// field. The desk of production opens only when there is none, docs/desk.md#owner-setup. A form that cannot be read counts as one that asks.
const asksUuid = (text) => {
  try {
    return YAML.parse(text).body.some(({ id, attributes }) => /^(thing|uuid)$/i.test(id) || /\buuid\b/i.test(attributes?.label));
  } catch { return true; }
};
export const formsWithUuid = (folder = join(ROOT, '.github/ISSUE_TEMPLATE')) => (existsSync(folder) ? readdirSync(folder) : [])
  .filter((name) => name.startsWith('hosting') && asksUuid(readFileSync(join(folder, name), 'utf8'))).sort();
