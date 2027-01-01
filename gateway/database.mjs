// Makes the database of one gateway ready before its deploy, docs/hosting.md#the-list-in-the-database. It makes the database when there is none, adds the
// tables that are missing and writes down whose it is. It can run again at any time and takes nothing away.
//   node database.mjs        for production, in "npm run deploy"
// dev.mjs does the same for development, with the settings of that side.
import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readDatabase, readSettings } from '../scripts/lib/hosting.mjs';
import { complain, say } from '../scripts/lib/text.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));

// where is --remote, or --local with its folder for the tests. wrangler asks no question when it has no keyboard, and its answer as JSON has nothing around it.
export const prepareDatabase = ({ name, host, config, env = process.env, where = ['--remote'] }) => {
  const wrangler = (args, isRead = false) => {
    const { status, stdout, error } = spawnSync(join(here, 'node_modules/.bin/wrangler'), ['d1', ...args, '--config', config], { encoding: 'utf8', stdio: ['ignore', isRead ? 'pipe' : 'inherit', 'inherit'], env });
    if (error) throw new Error(`wrangler did not start, ${error.message}. Run npm ci --ignore-scripts in gateway/`);
    if (status !== 0) throw new Error(`the database ${name} is not ready, wrangler d1 ${args[0]} failed. Run npx wrangler login when it asks for a sign in, or set CLOUDFLARE_ACCOUNT_ID when you have more than one account, and then this again`);
    return isRead ? JSON.parse(stdout) : undefined;
  };
  if (!/^[a-z0-9.-]+$/.test(host)) throw new Error('the host name is none');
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
    if (process.argv.length > 2) throw new Error('usage: node database.mjs');
    const database = readDatabase();
    if (database) prepareDatabase({ name: database.database_name, host: readSettings().HOSTNAME, config: join(here, 'wrangler.toml') });
    else say('wrangler.toml names no database, so hosted.json is the whole list');
  } catch (e) {
    complain(e.message);
    process.exitCode = 1;
  }
}
