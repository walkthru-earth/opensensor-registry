// Runs wrangler for the gateway of development, docs/environments.md. The npm scripts start it.
//   node dev.mjs check                 bundles it and sends nothing
//   node dev.mjs deploy                npm run deploy:dev, after ready.mjs --dev. It makes the database ready first, database.mjs
//   node dev.mjs open                  npm run desk:open:dev, the switch of the desk of development, docs/desk.md
//   node dev.mjs close                 npm run desk:close:dev
//   node dev.mjs places <n>            npm run desk:places:dev -- <n>
//   node dev.mjs hold <uuid>           npm run desk:hold:dev -- <uuid>, and free, end, full, moving and moving-end the same way
//   node dev.mjs delete                npm run delete:dev, which asks first
//   node dev.mjs secret <NAME> < file  npm run secret:dev -- <NAME> < file
// Its settings come from places.json each time, and each command names their file, so none of them can reach the Worker of production.
// The package has a name that no Worker has, since wrangler falls back to that one when the settings have none.
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { devConfig } from '../scripts/lib/hosting.mjs';
import { USAGE, needsOf, prepareDatabase, readUsed, setDesk, taskOf } from './database.mjs';
import { complain } from '../scripts/lib/text.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const [task, name, ...rest] = process.argv.slice(2);
const tasks = {
  check: name === undefined && ['deploy', '--dry-run'],
  deploy: name === undefined && ['deploy'],
  open: [],
  close: [],
  places: [],
  hold: [],
  free: [],
  end: [],
  full: [],
  moving: [],
  'moving-end': [],
  delete: name === undefined && ['delete'],
  secret: ['MASTER_SECRET', 'SOURCE_KEY'].includes(name) && ['secret', 'put', name],
};
const args = Object.hasOwn(tasks, task ?? '') && tasks[task];
const change = taskOf(task, name);
if (!args || rest.length > 0 || (args.length === 0 && !change)) {
  complain(`usage: node dev.mjs with check, deploy, delete, secret <MASTER_SECRET or SOURCE_KEY> < file, ${USAGE}`);
  process.exit(2);
}
const config = join(here, '.dev/wrangler.json');
let settings;
try {
  settings = devConfig();
} catch (e) {
  complain(`wrangler was not started, ${e.message}`);
  process.exit(1);
}
mkdirSync(join(here, '.dev'), { recursive: true });
writeFileSync(config, `${JSON.stringify(settings, null, 2)}\n`);
// A variable that names an environment of wrangler has no meaning here, and one that names another Worker would win over the settings.
// wrangler also reads it from a file .env when it is not set or empty, so it gets the right name.
const env = { ...process.env, CLOUDFLARE_ENV: '', WRANGLER_CI_OVERRIDE_NAME: settings.name };
if (task === 'deploy' || change) {
  const side = { name: settings.d1_databases[0].database_name, host: settings.vars.HOSTNAME, config, env, kind: 'development' };
  try {
    if (change) setDesk(change, { ...side, ...await needsOf(change, 'development') });
    else prepareDatabase({ ...side, used: await readUsed('development') });
  } catch (e) {
    for (const line of e.message.split('\n')) complain(line);
    process.exit(1);
  }
  if (change) process.exit(0);
}
const { status, error } = spawnSync(join(here, 'node_modules/.bin/wrangler'), [...args, '--config', config], { stdio: 'inherit', env });
if (error) complain(`wrangler did not start, ${error.message}. Run npm ci --ignore-scripts in gateway/`);
process.exitCode = status ?? 1;
