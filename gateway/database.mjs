// Makes the database of one gateway ready before its deploy, docs/hosting.md#the-list-in-the-database. It makes the database when there is none, adds the
// tables that are missing and writes down whose it is. It can run again at any time and takes nothing away.
//   node database.mjs        for production, in "npm run deploy"
//   node database.mjs open   npm run desk:open, lets new Things in by the desk, docs/desk.md
//   node database.mjs close  npm run desk:close
// dev.mjs does the same for development, with the settings of that side.
import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readDatabase, readSettings } from '../scripts/lib/hosting.mjs';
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

// The switch of the desk. It is in the database, so it counts with the next request and needs no deploy.
export const switchDesk = (isOpen, { where = ['--remote'], ...side }) => {
  const { name, host } = side;
  const answers = startWrangler(side)(['execute', name, ...where, '--json', '--command', `UPDATE gateway SET is_open = ${isOpen ? 1 : 0} WHERE host = '${host}'; SELECT host, is_open FROM gateway`], true);
  const line = answers.at(-1)?.results?.[0];
  if (line?.host !== host) throw new Error(`the database ${name} belongs to ${line?.host}, and not to ${host}. Nothing was changed`);
  if (line.is_open !== (isOpen ? 1 : 0)) throw new Error('the switch did not move');
  say(`The desk of ${host} is ${isOpen ? 'open' : 'closed'}`);
};

export const prepareDatabase = ({ where = ['--remote'], ...side }) => {
  const { name, host } = side;
  const wrangler = startWrangler(side);
  if (where[0] === '--remote' && !wrangler(['list', '--json'], true).some((database) => database.name === name)) wrangler(['create', name, '--update-config=false']);
  wrangler(['migrations', 'apply', name, ...where]);
  const answers = wrangler(['execute', name, ...where, '--json', '--command', `INSERT INTO gateway (one, host) VALUES (1, '${host}') ON CONFLICT DO NOTHING; SELECT host FROM gateway`], true);
  const owner = answers.at(-1)?.results?.[0]?.host;
  if (owner !== host) throw new Error(`the database ${name} belongs to ${owner}, and not to ${host}. Nothing is deployed`);
  say(`The database ${name} is ready for ${host}`);
};

// With links resolved, or a start through one would do nothing and still end well.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const task = process.argv[2];
    if (process.argv.length > 3 || ![undefined, 'open', 'close'].includes(task)) throw new Error('usage: node database.mjs, node database.mjs open, or node database.mjs close');
    const database = readDatabase();
    const side = { name: database?.database_name, host: readSettings().HOSTNAME, config: join(here, 'wrangler.toml') };
    if (database && task) switchDesk(task === 'open', side);
    else if (database) prepareDatabase(side);
    else say('wrangler.toml names no database, so hosted.json is the whole list');
  } catch (e) {
    complain(e.message);
    process.exitCode = 1;
  }
}
