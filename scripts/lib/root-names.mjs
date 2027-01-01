// The names in the root Catalog of our shared store and in its README.md, docs/store-catalogs.md#the-names-in-the-root. A Thing has its own title there
// once a maintainer merged its entry, and before that the neutral one of the public list. It reads entries with packages, so store-catalog.mjs loads it
// only for a plan, and no job that signs in.
import { join } from 'node:path';
import { entryNames, readEntry } from './entry.mjs';
import { UUID } from './hosting.mjs';
import { neutralTitle } from './listed.mjs';
import { isPlaceOf } from './places.mjs';
import { ROOT } from './spec.mjs';

const COLLECTION = /^(?:\.\/)?thing=([^/]+)\/collection\.json$/;
const jsonIn = ({ body }) => JSON.parse(body.toString('utf8'));
// Only a UUID is a Thing for the planner. Any other child is a dataset of somebody else, and its name is not ours to change.
const idIn = (path) => [COLLECTION.exec(path)?.[1]].find((id) => UUID.test(id ?? ''));
const thingOf = (link) => (link?.rel === 'child' ? idIn(link.href) : undefined);

// The Things whose entry is here and names a folder of production. Each of these folders counts, so an accepted Thing keeps its name while the files move from
// one to the other. An entry that went or that names any other store accepts nothing here.
export const acceptedIn = (things = join(ROOT, 'things')) => new Set(entryNames(things).map((name) => readEntry(things, name))
  .filter(({ id, entry, errors }) => errors.length === 0 && URL.canParse(entry.collection) && isPlaceOf(id, entry.collection)).map(({ id }) => id));

// The plan of the spec, with the neutral name for each Thing that is not accepted. The planner takes a title from the Collection and has no other way in.
// So it runs a second time for the three root files alone, on the same answers of the store and with those titles changed. A Thing that is accepted goes
// through as it is, and with no other one there is no second run. The Catalogs of the years and months stay those of the first run.
export const planWithNames = async (spec, store, host, options, accepted) => {
  const answers = new Map();
  const once = (key, ask) => {
    if (!answers.has(key)) answers.set(key, ask());
    return answers.get(key);
  };
  const known = { ...store, top: () => once('', () => store.top()), read: (path) => once(path, () => store.read(path)) };
  const plan = await spec.planOf(known, host, options);
  const isRoot = ({ path }) => !path.includes('/');
  const root = plan.writes.find(({ path }) => path === 'catalog.json') ?? await known.read('catalog.json');
  // Only what the first run links. So a Collection that it refused never gets in by another title.
  const neutral = new Set((root ? jsonIn(root).links : []).map(thingOf).filter((id) => id && !accepted.has(id)));
  if (neutral.size === 0) return plan;
  const withDoc = (page, doc) => ({ ...page, body: Buffer.from(JSON.stringify(doc)) });
  // A link that is kept without its Collection has the title that is published. The member more makes the planner see a change, and it writes links of its own.
  const inRoot = (link) => {
    const title = neutral.has(thingOf(link)) ? neutralTitle(thingOf(link)) : link?.title;
    return title === link?.title ? link : { ...link, title, changed: true };
  };
  const second = await spec.planOf({
    ...known,
    filesOf: async (folder) => new Map([[`${folder}/collection.json`, undefined]]),
    read: async (path) => {
      const id = idIn(path);
      if (!id && !isRoot({ path })) return undefined;
      const page = await known.read(path);
      if (!page || (path !== 'catalog.json' && !neutral.has(id))) return page;
      let doc;
      // The first run has read the root, and a Collection that is no JSON is for the planner to refuse again.
      try { doc = jsonIn(page); } catch { return page; }
      if (!id) return doc.links.some((link) => inRoot(link) !== link) ? withDoc(page, { ...doc, links: doc.links.map(inRoot) }) : page;
      return typeof doc?.title === 'string' ? withDoc(page, { ...doc, title: neutralTitle(id) }) : page;
    },
  }, host, options);
  const [before, after] = [plan, second].map(({ writes }) => writes.filter(isRoot));
  return { ...plan, writes: [...plan.writes.filter((write) => !isRoot(write)), ...after], unchanged: plan.unchanged + before.length - after.length };
};
