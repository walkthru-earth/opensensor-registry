// Runs wrangler for the gateway of development, docs/environments.md. The npm scripts start it.
//   node dev.mjs check                 bundles it and sends nothing
//   node dev.mjs deploy                npm run deploy:dev, after ready.mjs --dev
//   node dev.mjs delete                npm run delete:dev, which asks first
//   node dev.mjs secret <NAME> < file  npm run secret:dev -- <NAME> < file
// Its settings come from places.json each time, and each command names their file, so none of them can reach the Worker of production.
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { devConfig } from '../scripts/lib/hosting.mjs';
import { complain } from '../scripts/lib/text.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const [task, name, ...rest] = process.argv.slice(2);
const tasks = {
  check: name === undefined && ['deploy', '--dry-run'],
  deploy: name === undefined && ['deploy'],
  delete: name === undefined && ['delete'],
  secret: ['MASTER_SECRET', 'SOURCE_KEY'].includes(name) && ['secret', 'put', name],
};
const args = Object.hasOwn(tasks, task ?? '') && tasks[task];
if (!args || rest.length > 0) {
  complain('usage: node dev.mjs check, node dev.mjs deploy, node dev.mjs delete, or node dev.mjs secret <MASTER_SECRET or SOURCE_KEY> < file');
  process.exit(2);
}
const config = join(here, '.dev/wrangler.json');
mkdirSync(join(here, '.dev'), { recursive: true });
writeFileSync(config, `${JSON.stringify(devConfig(), null, 2)}\n`);
// A variable that names an environment of wrangler has no meaning here.
const { status, error } = spawnSync(join(here, 'node_modules/.bin/wrangler'), [...args, '--config', config], { stdio: 'inherit', env: { ...process.env, CLOUDFLARE_ENV: '' } });
if (error) complain(`wrangler did not start, ${error.message}. Run npm ci --ignore-scripts in gateway/`);
process.exitCode = status ?? 1;
