// Makes the database of one gateway ready before its deploy, docs/hosting.md#the-list-in-the-database. It makes the database when there is none, adds the
// tables that are missing, writes down whose it is and which Things stay ended. It can run again at any time and takes nothing away.
//   node database.mjs             for production, in "npm run deploy"
//   node database.mjs open        npm run desk:open, lets new Things in by the desk, docs/desk.md
//   node database.mjs close       npm run desk:close
//   node database.mjs places <n>  npm run desk:places -- <n>, how many Things the desk lets in on one day
// dev.mjs does the same for development, with the settings of that side.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readDatabase, readSettings, usedThings } from '../scripts/lib/hosting.mjs';
import { ROOT } from '../scripts/lib/spec.mjs';
import { complain, say } from '../scripts/lib/text.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));

// where is --remote, or --local with its folder for the tests. wrangler asks no question when it has no keyboard, and its answer as JSON has nothing around it.
const startWrangler = ({ name, host, config, env = process.env }) => {
  if (!/^[a-z0-9.-]+$/.test(host)) throw new Error('the host name is none');
  return (args, isRead = false) => {
    const { status, stdout, error } = spawnSync(join(here, 'node_modules/.bin/wrangler'), ['d1', ...args, '--config', config], { encoding: 'utf8', stdio: ['ignore', isRead ? 'pipe' : 'inherit', 'inherit'], env });
    if (error) throw new Error(`wrangler did not start, ${error.message}. Run npm ci --ignore-scripts in gateway/`);
    if (status !== 0) throw new Error(`the database ${name} is not ready, wrangler d1 ${args[0]} failed. Run npx wrangler login when it asks for a sign in, or set CLOUDFLARE_ACCOUNT_ID when you have more than one account, and then this again`);
    return isRead ? JSON.parse(stdout) : undefined;
  };
};

// The two fields of the desk. They are in the database, so a change counts with the next request and needs no deploy.
const TASKS = { open: { field: 'is_open', value: 1 }, close: { field: 'is_open', value: 0 } };
export const taskOf = (task, number) => {
  if (Object.hasOwn(TASKS, task ?? '') && number === undefined) return TASKS[task];
  return task === 'places' && /^(?:0|[1-9]\d{0,2}|1000)$/.test(number ?? '') ? { field: 'places', value: Number(number) } : undefined;
};
export const setDesk = ({ field, value }, { where = ['--remote'], ...side }) => {
  const { name, host } = side;
  const answers = startWrangler(side)(['execute', name, ...where, '--json', '--command', `UPDATE gateway SET ${field} = ${value} WHERE host = '${host}'; SELECT host, is_open, places FROM gateway`], true);
  const line = answers.at(-1)?.results?.[0];
  if (line?.host !== host) throw new Error(`the database ${name} belongs to ${line?.host}, and not to ${host}. Nothing was changed`);
  if (line[field] !== value) throw new Error('nothing was changed');
  say(`The desk of ${host} is ${line.is_open ? 'open' : 'closed'}, for ${line.places} Things a day`);
};

// The public forms that ask for a UUID. The desk of production opens only when there is none, docs/desk.md#owner-setup.
export const formsWithUuid = (folder = join(ROOT, '.github/ISSUE_TEMPLATE')) => (existsSync(folder) ? readdirSync(folder) : [])
  .filter((name) => name.startsWith('hosting') && /^\s*id: thing\s*$/m.test(readFileSync(join(folder, name), 'utf8'))).sort();

// The lines of the Things that stay ended, as questions to the database. Each text in them is a UUID or a number. They change only what is not right yet.
export const linesOf = ({ ended, taken }) => {
  const all = [...ended.map(([id, version]) => [id, version, 1]), ...taken.map((id) => [id, 1, 0])];
  return Array.from({ length: Math.ceil(all.length / 400) }, (_, i) => {
    const list = `json_each('${JSON.stringify(all.slice(i * 400, (i + 1) * 400))}') AS used`;
    return `INSERT INTO things (id, version, stopped) SELECT used.value ->> 0, used.value ->> 1, 'ended' FROM ${list} WHERE NOT EXISTS (SELECT 1 FROM things WHERE things.id = used.value ->> 0);
UPDATE things SET stopped = 'ended' WHERE stopped IS NOT 'ended' AND id IN (SELECT used.value ->> 0 FROM ${list} WHERE used.value ->> 2 = 1);
SELECT count(*) AS missing FROM ${list} LEFT JOIN things ON things.id = used.value ->> 0 WHERE things.id IS NULL OR (used.value ->> 2 = 1 AND things.stopped IS NOT 'ended')`;
  });
};

// used comes from usedThings of the same side.
export const prepareDatabase = ({ where = ['--remote'], used, ...side }) => {
  const { name, host } = side;
  const wrangler = startWrangler(side);
  if (where[0] === '--remote' && !wrangler(['list', '--json'], true).some((database) => database.name === name)) wrangler(['create', name, '--update-config=false']);
  wrangler(['migrations', 'apply', name, ...where]);
  const answers = wrangler(['execute', name, ...where, '--json', '--command', `INSERT INTO gateway (one, host) VALUES (1, '${host}') ON CONFLICT DO NOTHING; SELECT host FROM gateway`], true);
  const owner = answers.at(-1)?.results?.[0]?.host;
  if (owner !== host) throw new Error(`the database ${name} belongs to ${owner}, and not to ${host}. Nothing is deployed`);
  for (const command of linesOf(used)) {
    if (wrangler(['execute', name, ...where, '--json', '--command', command], true).at(-1)?.results?.[0]?.missing !== 0) throw new Error(`the database ${name} did not take the Things that stay ended. Nothing is deployed`);
  }
  say(`The database ${name} is ready for ${host}`);
};

// With links resolved, or a start through one would do nothing and still end well.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [task, number, ...more] = process.argv.slice(2);
    const change = taskOf(task, number);
    if (more.length > 0 || (task !== undefined && !change)) throw new Error('usage: node database.mjs, or with open, close or places <0 to 1000>');
    const forms = task === 'open' ? formsWithUuid() : [];
    if (forms.length > 0) throw new Error(`the desk stays as it is, since ${forms.join(' and ')} in .github/ISSUE_TEMPLATE still ask for a UUID in public, see docs/desk.md#owner-setup`);
    const database = readDatabase();
    const side = { name: database?.database_name, host: readSettings().HOSTNAME, config: join(here, 'wrangler.toml') };
    if (database && change) setDesk(change, side);
    else if (database) prepareDatabase({ ...side, used: usedThings('production') });
    else say('wrangler.toml names no database, so hosted.json is the whole list');
  } catch (e) {
    complain(e.message);
    process.exitCode = 1;
  }
}
