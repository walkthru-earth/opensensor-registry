// What keeps the tests short. No check is left out by it.
import { checkCollection } from '../scripts/lib/collection.mjs';

// Runs work on each item, some at a time, and gives the answers in the order of the items. For cases that share nothing
// and mostly wait for a process of their own.
export const inTurns = async (items, work, size = 4) => {
  const answers = [];
  const queue = items.entries();
  await Promise.all(Array.from({ length: size }, async () => {
    for (const [at, item] of queue) answers[at] = await work(item);
  }));
  return answers;
};

// Many tests read the same good Collection on many days. Its checks compute the same each time and start a thread and a
// process, so this runs the real ones once for each document. An answer with an error and a check that threw are not kept,
// since a limit of time or a passing fault can cause one.
const known = new WeakMap();
export const checkOnce = async (id, url, doc, spec, limits) => {
  if (!known.has(spec)) known.set(spec, new Map());
  const [answers, key] = [known.get(spec), JSON.stringify([id, url, limits, doc])];
  if (!answers.has(key)) answers.set(key, checkCollection(id, url, doc, spec, limits));
  let answer;
  try {
    answer = await answers.get(key);
  } catch (e) {
    answers.delete(key);
    throw e;
  }
  if (answer.errors.length > 0 || answer.factsError) answers.delete(key);
  return structuredClone(answer);
};
