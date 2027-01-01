// The thread of plan-guard.mjs. It makes the Catalogs of one Thing as the planner of the spec does, with a root that links
// only this Thing, and looks at them with the same checks as the plan itself.
import { Buffer } from 'node:buffer';
import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import { CHECK_LIMITS, sizeError } from './collection.mjs';
import { TITLE_LENGTH } from './facts.mjs';
import { MAX_BYTES, MAX_DOCUMENTS, UPDATED_AHEAD_MS, planErrors } from './plan-guard.mjs';
import { loadScripts } from './spec.mjs';

// Gives { why, detail, isRefused } or undefined. why has words and numbers of ours only. detail can repeat a text of the document. isRefused says that the
// planner leaves this one out by itself and prints its own line, with the detail in it.
const problemOf = (at, body, paths, spec) => {
  const refused = (why) => ({ why, isRefused: true });
  let collection;
  try {
    collection = JSON.parse(body);
  } catch {
    return refused('it is no JSON');
  }
  if (collection?.type !== 'Collection') return refused('it is not a Collection');
  if (collection.id !== at.slice('thing='.length)) return refused('its id is not the one of its folder');
  const large = sizeError(collection, CHECK_LIMITS);
  if (large) return { why: large };
  const { title } = collection;
  if (typeof title !== 'string' || title.length > TITLE_LENGTH || !title.isWellFormed()) return { why: `its title is no text of at most ${TITLE_LENGTH} characters` };
  if (Date.parse(collection.updated) > Date.now() + UPDATED_AHEAD_MS) return { why: 'its field updated is more than two days ahead' };
  const { errors } = spec.validateDocument('collection.json', collection, spec.loadRegistries());
  if (errors.length > 0) return refused(`it does not follow the profile in ${errors.length} points`);

  const item = new RegExp(`^year=[0-9]{4}/month=(0[1-9]|1[0-2])/day=(0[1-9]|[12][0-9]|3[01])/${spec.FILE_NAME}\\.json$`);
  const items = paths.map((path) => path.slice(at.length + 1)).filter((path) => item.test(path)).map((path) => ({ path }));
  const catalogs = spec.buildThingCatalogs(collection, items);
  if (catalogs.length * 3 > MAX_DOCUMENTS) return { why: `it needs ${catalogs.length * 3} Catalog documents, and ${MAX_DOCUMENTS} are the limit` };
  const root = spec.buildRootCatalog({ id: 'root', title: 'Root', description: 'Root', updated: collection.updated, things: [{ collection }] });
  const writes = [{ path: 'catalog.json', catalog: root }, ...catalogs].flatMap(({ path, catalog }) => [
    [path, `${JSON.stringify(catalog, null, 2)}\n`], [path.replace('catalog.json', 'README.md'), spec.renderCatalogReadme(catalog)],
    [path.replace('catalog.json', 'AGENTS.md'), spec.renderCatalogAgents(catalog)],
  ].map(([name, text]) => ({ path: name, body: Buffer.from(text) })));
  const big = writes.find((w) => w.body.length > MAX_BYTES);
  if (big) return { why: `${big.path} would have more than ${MAX_BYTES} bytes` };
  const [detail] = planErrors(spec, writes);
  return detail && { why: 'its Catalogs would not follow the profile', detail: detail.slice(0, 500) };
};

if (!isMainThread && workerData?.planCheck) {
  const { canonical, checks, portolan } = await loadScripts(workerData.planCheck);
  const spec = { ...canonical, ...checks, ...portolan };
  parentPort.on('message', ({ at, body, paths }) => {
    let problem;
    try {
      problem = problemOf(at, Buffer.from(body).toString('utf8'), paths, spec);
    } catch (e) {
      problem = { why: 'its Catalogs cannot be made', detail: String(e.message).slice(0, 500) };
    }
    parentPort.postMessage({ problem });
  });
}
