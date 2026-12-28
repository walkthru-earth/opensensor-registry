// The thread of plan-guard.mjs. It makes the Catalogs of one Thing as the planner of the spec does, with a root that links
// only this Thing, and looks at them with the same checks as the plan itself.
import { Buffer } from 'node:buffer';
import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import { CHECK_LIMITS, sizeError } from './collection.mjs';
import { TITLE_LENGTH } from './facts.mjs';
import { MAX_BYTES, MAX_DOCUMENTS, UPDATED_AHEAD_MS, planErrors } from './plan-guard.mjs';
import { loadScripts } from './spec.mjs';

const problemOf = (at, body, paths, spec) => {
  let collection;
  try {
    collection = JSON.parse(body);
    // What the planner itself refuses, it also reports, for this Thing alone.
    if (collection?.type !== 'Collection' || collection.id !== at.slice('thing='.length)) return undefined;
  } catch {
    return undefined;
  }
  const large = sizeError(collection, CHECK_LIMITS);
  if (large) return large;
  const { title } = collection;
  if (typeof title !== 'string' || title.length > TITLE_LENGTH || !title.isWellFormed()) return `its title is no text of at most ${TITLE_LENGTH} characters`;
  if (Date.parse(collection.updated) > Date.now() + UPDATED_AHEAD_MS) return 'its field updated is more than two days ahead';
  if (spec.validateDocument('collection.json', collection, spec.loadRegistries()).errors.length > 0) return undefined;

  const item = new RegExp(`^year=[0-9]{4}/month=(0[1-9]|1[0-2])/day=(0[1-9]|[12][0-9]|3[01])/${spec.FILE_NAME}\\.json$`);
  const items = paths.map((path) => path.slice(at.length + 1)).filter((path) => item.test(path)).map((path) => ({ path }));
  const catalogs = spec.buildThingCatalogs(collection, items);
  if (catalogs.length * 3 > MAX_DOCUMENTS) return `it needs ${catalogs.length * 3} Catalog documents, and ${MAX_DOCUMENTS} are the limit`;
  const root = spec.buildRootCatalog({ id: 'root', title: 'Root', description: 'Root', updated: collection.updated, things: [{ collection }] });
  const writes = [{ path: 'catalog.json', catalog: root }, ...catalogs].flatMap(({ path, catalog }) => [
    [path, `${JSON.stringify(catalog, null, 2)}\n`], [path.replace('catalog.json', 'README.md'), spec.renderCatalogReadme(catalog)],
    [path.replace('catalog.json', 'AGENTS.md'), spec.renderCatalogAgents(catalog)],
  ].map(([name, text]) => ({ path: name, body: Buffer.from(text) })));
  const big = writes.find((w) => w.body.length > MAX_BYTES);
  if (big) return `${big.path} would have more than ${MAX_BYTES} bytes`;
  return planErrors(spec, writes)[0]?.slice(0, 500);
};

if (!isMainThread && workerData?.planCheck) {
  const { canonical, checks, portolan } = await loadScripts(workerData.planCheck);
  const spec = { ...canonical, ...checks, ...portolan };
  parentPort.on('message', ({ at, body, paths }) => {
    let problem;
    try {
      problem = problemOf(at, Buffer.from(body).toString('utf8'), paths, spec);
    } catch (e) {
      problem = `its Catalogs cannot be made, ${String(e.message).slice(0, 500)}`;
    }
    parentPort.postMessage({ problem });
  });
}
