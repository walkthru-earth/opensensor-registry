// The Things in the public list that have no entry, docs/hosting.md#the-public-list. They got their place in the shared store from the desk, and nobody
// looked at the texts that their owner typed. So nothing of those texts goes into a file of the network, only numbers, dates, cells and ids.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pastTime } from './history.mjs';
import { UUID } from './hosting.mjs';
import { ruleOf } from './neutral.mjs';
import { ROOT } from './spec.mjs';

export const UNLISTED_FILE = join(ROOT, 'gateway/unlisted.json');
const THING = /^thing=(.{36})$/;

// The Things that a maintainer took out of the list, or that asked for it. One UUID in each line in their order, so a pull request shows what it changes.
export const unlistedText = (ids) => `${JSON.stringify([...new Set(ids)].sort(), null, 2)}\n`;
export const readUnlisted = (file = UNLISTED_FILE) => {
  const text = readFileSync(file, 'utf8');
  const ids = JSON.parse(text);
  if (!Array.isArray(ids) || !ids.every((id) => typeof id === 'string' && UUID.test(id)) || unlistedText(ids) !== text) {
    throw new Error('gateway/unlisted.json is not a list of UUIDs in their order, one in each line');
  }
  return ids;
};

// The entries for the build, one for each folder of the shared store that is a Thing of the desk. A Thing that has or ever had an entry or a line in
// hosted.json is none. One with an entry is in the list by that, and one whose entry or line went was taken out by a person. used is what usedThings of
// used.mjs says. Nobody types such an entry, so it has no name of a file.
export const deskEntries = ({ folders, store, used, unlisted }) => {
  const others = new Set([...used.ended.map(([id]) => id), ...used.taken, ...unlisted]);
  return [...new Set(folders.map((name) => THING.exec(name)?.[1]).filter((id) => UUID.test(id ?? '') && !others.has(id)))].sort()
    .map((id) => ({ name: null, id, entry: { collection: `${store}/thing=${id}/collection.json` }, errors: [] }));
};

// The same from the last index, for a run in which the store gave no listing. It still leaves out whom a person took out since.
export const foldersOfIndex = (history, store) => [...history.things.values()]
  .filter((t) => t.entry === null && t.collection === `${store}/thing=${t.id}/collection.json`).map((t) => `thing=${t.id}`);

// The Thing that a link of a root Catalog of the store names. Only a UUID is one. Any other child is a dataset of somebody else.
export const thingOf = (link) => (link?.rel === 'child' ? [/^(?:\.\/)?thing=([^/]+)\/collection\.json$/.exec(link.href)?.[1]].find((id) => UUID.test(id ?? '')) : undefined);

// The same from the root Catalog, for a run on a site that has no last index. The planner keeps each link there, so a listing that lacks a Thing does not hide it
// then. It is checked as a new one, so one whose data is gone does not come in.
export const foldersOfRoot = (page) => {
  const { links } = JSON.parse(page?.body.toString('utf8') ?? '{}');
  return (Array.isArray(links) ? links : []).map(thingOf).filter(Boolean).map((id) => `thing=${id}`);
};

// A store can answer with a listing that lacks everything, and then no Thing was taken down. So one that has none of our own Things, which are those in
// hosted.json and those with an entry in this store, is no listing. Neither is one with no Thing at all while the last index has some of the desk.
export const isListing = ({ folders, store, hosted, entries, history }) => {
  const there = new Set(folders.map((name) => THING.exec(name)?.[1]).filter(Boolean));
  const ours = [...Object.keys(hosted), ...entries.filter(({ id, entry }) => entry?.collection === `${store}/thing=${id}/collection.json`).map(({ id }) => id)];
  return there.size > 0 ? ours.length === 0 || ours.some((id) => there.has(id)) : ours.length === 0 && foldersOfIndex(history, store).length === 0;
};

// Whether the data of a Thing was deleted, from what leftIn of store-catalog.mjs says about its folder. No data file may be there, and what the store says
// must agree, its listing of the folder with the direct read of the Collection and with the listing of the whole store. Anything else can be an answer
// that lacks a part, and then the Thing stays. With an entry the Collection has to be gone too, since a Thing can have one before its first data.
export const isDeleted = ({ hasData, files, isListed, isThere }, { isFolder, hasEntry }) => hasData === false && isListed === isThere && (files > 0) === isFolder && !(hasEntry && isThere);

// The name in every file of the network, in English as all of them. The page has it in its own language.
export const startOf = (id) => id.slice(0, 8);
export const neutralTitle = (id) => `New sensor ${startOf(id)}`;

// A line about a fault can repeat a text of the owner, so only the number of the rule stays. The log of the build is made from this and has no more.
// What the list shows of such a Thing, or undefined when it is not in it. It comes in with its first check that was good and complete, and leaves when it
// was wrong for 30 days. Before that it is in no file, so an owner sees no fault of a sensor that is only being set up.
export const shownOf = (thing) => {
  if (thing.entry !== null) return thing;
  if (!(thing.status === 'valid' || thing.stale) || !pastTime(thing.store_checked, '9999-12-31T00:00:00Z')) return undefined;
  const lines = (texts) => [...new Set(texts.map(ruleOf))];
  return { ...thing, title: neutralTitle(thing.id), errors: lines(thing.errors), warnings: lines(thing.warnings), store_mark: thing.store_mark && { ...thing.store_mark, errors: lines(thing.store_mark.errors) } };
};
