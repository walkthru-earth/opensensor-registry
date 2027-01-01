// One Thing of a shared store must never stop the plan for all the others. The planner of the spec already leaves out a
// Collection that is not valid. This looks at the rest first, a Collection that is valid and still breaks a Catalog, takes
// too long or makes a file that store-upload.mjs refuses, and a folder with more files than a run can list.
// It needs no npm package, since store-upload.mjs imports it too.
import { dirname, join } from 'node:path';
import { Worker } from 'node:worker_threads';

// The largest document that store-upload.mjs sends, and the time one Collection may take.
export const MAX_BYTES = 8 * 1024 * 1024;
// The Catalogs of one Thing, about ten full years. The upload sends one file after the other, and a Collection may name each
// year since the Middle Ages.
export const MAX_DOCUMENTS = 400;
export const GUARD_MS = 10_000;
// The root Catalog of all Things takes the latest date, so the day of a file may be no further ahead. A Collection has the end of its
// last file as its time, so it gets one day more. The gateway has the same two limits.
export const AHEAD_MS = 24 * 60 * 60_000;
export const UPDATED_AHEAD_MS = 2 * AHEAD_MS;
const isAhead = (path) => {
  const [, year, month, day] = /\/year=(\d{4})\/month=(\d{2})\/day=(\d{2})\//.exec(path) ?? [];
  return year !== undefined && Date.UTC(year, month - 1, day) > Date.now() + AHEAD_MS;
};
// One Thing gets a seventh of the time for all listings.
const SHARE = 7;
// What one Thing may hold in a shared store. A board writes about 70,000 files a year with less than 1 GiB, so this is nearly three
// years. More than that needs a look by a person, docs/hosting.md#a-thing-with-too-much-data.
export const MAX_FILES = 200_000;
export const MAX_STORED = 4 * 1024 ** 3;

// The name of a file for a note. In a shared store only one that a board writes, since each other name can be a text of its owner.
const DATA_FILE = /^year=[0-9]{4}\/month=[0-9]{2}\/day=[0-9]{2}\/data_[0-9]{4}(?:_[0-9]{2})?\.(?:json|parquet)$/;
export const placeOf = (path, isShared) => (isShared && !DATA_FILE.test(path) ? 'one with a name that is not shown' : path);

// What the spec's validators say about the documents of a plan. A joined root belongs to someone else, so the planner
// only notes what is wrong with it.
export const planErrors = (spec, writes, joined) => {
  const regs = spec.loadRegistries();
  const errors = [];
  for (const { path, body } of writes) {
    if (!path.endsWith('catalog.json') || (joined && path === 'catalog.json')) continue;
    const doc = JSON.parse(body.toString('utf8'));
    errors.push(...spec.validateDocument(path, doc, regs).errors.map((e) => `${path}, ${e}`));
    for (const [name, kind] of [['README.md', 'catalogReadme'], ['AGENTS.md', 'catalogAgents']]) {
      const page = writes.find((w) => w.path === join(dirname(path), name));
      if (page) errors.push(...spec.markdownErrors(kind, page.body.toString('utf8'), doc).map((e) => `${page.path}, ${e}`));
    }
  }
  return errors;
};

// plan-check.mjs in a thread that is used for one Thing after the other, and replaced when it had to be stopped.
const checker = (folder) => {
  let worker;
  const stop = async () => {
    const old = worker;
    worker = undefined;
    await old?.terminate();
  };
  const ask = async (question, ms) => {
    if (!worker) {
      worker = new Worker(new URL('./plan-check.mjs', import.meta.url), { workerData: { planCheck: folder }, resourceLimits: { maxOldGenerationSizeMb: 512 } });
      // It ends with the event exit too. An error that nobody listens to would end this process.
      worker.on('error', () => {});
    }
    const now = worker;
    let timer;
    let failed;
    try {
      return await new Promise((done) => {
        failed = () => done({ why: 'its check ended with no answer' });
        timer = setTimeout(() => done({ why: `its check took longer than ${ms / 1000} seconds` }), ms);
        now.once('message', (answer) => done(answer.problem)).once('exit', failed);
        now.postMessage(question);
      });
    } finally {
      clearTimeout(timer);
      now.removeAllListeners('message');
      now.off('exit', failed);
    }
  };
  return { ask, stop };
};

// The store as the planner sees it. A Thing with a problem gets an empty document in place of its Collection, so the planner
// leaves it out, keeps its published link and says so, as with any other Collection that is not valid.
// minutes is the time for the listings of all Things. A listing that is cut counts as empty, and then the planner keeps each
// link that is published. listed.cut tells the caller, since such a listing still runs and the process has to be ended.
// minutes also says that the Things share the store, so each one has a limit on its files and bytes. listed.full tells the caller
// that one is above it, since the planner has no problem with a folder that has no Collection. And their owners are people that nobody looked at, and the
// log of the run is public. So then no text of a document is in a note, and the planner never sees a Collection whose text it would print.
export const guardedStore = (folder, store, notes, { minutes, ms = GUARD_MS } = {}) => {
  const check = checker(folder);
  const listings = new Map();
  const listed = { cut: false, full: false };
  const full = new Set();
  let left = minutes === undefined ? Infinity : minutes * 60_000;
  const one = left / SHARE;
  const isShared = minutes !== undefined;
  const guarded = {
    ...store,
    filesOf: async (at) => {
      const start = Date.now();
      let timer;
      const limit = Math.min(one, left);
      const files = await (limit === Infinity ? store.filesOf(at) : Promise.race([
        // A listing that fails after its time was over is nobody's concern.
        store.filesOf(at).catch((e) => { if (Date.now() - start < limit) throw e; }),
        new Promise((done) => { timer = setTimeout(done, limit); }),
        // Also after an error, or the process would wait for the timer before it ends.
      ]).finally(() => clearTimeout(timer)));
      left = Math.max(0, left - (Date.now() - start));
      if (!files) {
        listed.cut = true;
        notes.push(`${at} was not listed to its end in ${Math.round(limit / 1000)} seconds. Its published links stay and new files are not linked`);
      }
      // The listing of a store counts all it saw, also when it was cut and before pairedStore leaves files out.
      const { files: number, bytes } = store.totals?.get(at) ?? { files: files?.size ?? 0, bytes: 0 };
      if (isShared && (number > MAX_FILES || bytes > MAX_STORED)) {
        full.add(at);
        listed.full = true;
        notes.push(`${at} has ${number} files with ${(bytes / 1024 ** 3).toFixed(1)} GiB, and ${MAX_FILES} files or ${MAX_STORED / 1024 ** 3} GiB are the limit. `
          + 'Its published links stay and new files are not linked. See docs/hosting.md');
      }
      const later = [...(files ?? new Map()).keys()].filter(isAhead);
      for (const path of later) files.delete(path);
      if (later.length > 0) notes.push(`${at} has ${later.length} files more than one day ahead, first ${placeOf(later[0].slice(at.length + 1), isShared)}. They are not linked`);
      listings.set(at, files ?? new Map());
      return listings.get(at);
    },
    read: async (path) => {
      const page = await store.read(path);
      const at = dirname(path);
      if (!page || path !== `${at}/collection.json` || !at.startsWith('thing=')) return page;
      if (full.has(at)) return { ...page, body: Buffer.from('{}') };
      const problem = await check.ask({ at, body: page.body, paths: [...(listings.get(at) ?? new Map()).keys()] }, ms);
      if (!problem || (problem.isRefused && !isShared)) return page;
      const { why, detail, isRefused } = problem;
      if (!isRefused) await check.stop();
      notes.push(`${at} ${isRefused ? 'has a collection.json that is not valid' : 'would stop the plan for all'}, ${why}${detail && !isShared ? `, ${detail}` : ''}`);
      return { ...page, body: Buffer.from('{}') };
    },
  };
  return { store: guarded, listed, stop: check.stop };
};
