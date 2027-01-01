// Runs wrangler for the desk of one side, docs/desk.md. The npm scripts start it.
//   node desk.mjs production check          bundles it and sends nothing
//   node desk.mjs production deploy         npm run deploy, from main only
//   node desk.mjs production secret < file  npm run secret < file, the secret key of Turnstile
// The same with development. That one can be deployed from any branch, and only that one has delete.
// The settings and the page are made from places.json and the texts each time, and each command names their file.
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deskConfig } from '../scripts/lib/desk.mjs';
import { readLanguages } from '../scripts/lib/languages.mjs';
import { PLACES } from '../scripts/lib/places.mjs';
import { ROOT } from '../scripts/lib/spec.mjs';
import { complain, say } from '../scripts/lib/text.mjs';
import { renderDesk } from './page.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
// Each file of the page that is not made here, by its place in the repository.
const FILES = {
  '_headers': 'desk/public/_headers', 'desk.js': 'desk/public/desk.js', 'form.css': 'intake/public/form.css', 'favicon.ico': 'brand/favicon.ico',
  ...Object.fromEntries(['apple-touch-icon.png', 'cairo.LICENSE.txt', 'cairo.woff2', 'favicon.png', 'logo.webp', 'quicksand.LICENSE.txt', 'quicksand.woff2', 'walkthru-earth.svg'].map((name) => [`brand/${name}`, `brand/${name}`])),
};

// The side with the page for trips. Production gets it only by a change here, and not before what docs/desk.md#before-production says is done.
const WITH_TRIPS = ['development'];

// Writes the settings and the pages of one side, and gives the path of the settings.
export const prepareDesk = (side, folder = join(here, '.run', side), settings = deskConfig(side), { sitekey } = PLACES[side].desk) => {
  rmSync(folder, { recursive: true, force: true });
  const code = readFileSync(join(here, 'src/notice.ts'), 'utf8');
  const [notice, tripsNotice] = ['NOTICE', 'TRIPS_NOTICE'].map((name) => Number(new RegExp(`^export const ${name} = (\\d+);$`, 'm').exec(code)[1]));
  for (const [path, from] of Object.entries(FILES)) cpSync(join(ROOT, from), join(folder, 'site', path));
  for (const [path, html] of Object.entries(renderDesk(readLanguages(), { sitekey, notice, tripsNotice: WITH_TRIPS.includes(side) ? tripsNotice : undefined }))) {
    mkdirSync(dirname(join(folder, 'site', path)), { recursive: true });
    writeFileSync(join(folder, 'site', path), html);
  }
  writeFileSync(join(folder, 'wrangler.json'), `${JSON.stringify(settings, null, 2)}\n`);
  return { config: join(folder, 'wrangler.json'), settings };
};

const git = (...args) => execFileSync('git', ['-C', ROOT, ...args], { encoding: 'utf8' }).trim();
const checkDeploy = (side) => {
  if (!PLACES[side].desk.sitekey) throw new Error(`the sitekey of ${side}.desk in places.json is empty, see docs/desk.md`);
  if (git('status', '--porcelain')) throw new Error('this checkout has changes that are not committed');
  if (side !== 'production') return;
  const [main] = git('ls-remote', 'origin', 'refs/heads/main').split(/\s/);
  if (!main || git('rev-parse', 'HEAD') !== main) throw new Error('this checkout is not main as it is on GitHub. Run git switch main and git pull');
};

const run = (side, task, more) => {
  const tasks = { check: ['deploy', '--dry-run'], deploy: ['deploy'], secret: ['secret', 'put', 'TURNSTILE_SECRET'], ...(side === 'development' ? { delete: ['delete'] } : {}) };
  if (!['production', 'development'].includes(side) || !Object.hasOwn(tasks, task ?? '') || more.length > 0) throw new Error('usage: node desk.mjs <production or development> <check, deploy or secret>, or node desk.mjs development delete');
  if (task === 'deploy') checkDeploy(side);
  const { config, settings } = prepareDesk(side);
  if (task === 'deploy') say(`${settings.vars.HOSTNAME} will give places for ${settings.vars.GATEWAY}, as soon as its switch is open`);
  // A variable that names another Worker or an environment would win over the settings. wrangler also reads them from a file .env.
  const env = { ...process.env, CLOUDFLARE_ENV: '', WRANGLER_CI_OVERRIDE_NAME: settings.name };
  const { status, error } = spawnSync(join(here, 'node_modules/.bin/wrangler'), [...tasks[task], '--config', config], { stdio: 'inherit', env });
  if (error) throw new Error(`wrangler did not start, ${error.message}. Run npm ci --ignore-scripts in desk/`);
  return status ?? 1;
};

// With links resolved, or a start through one would do nothing and still end well.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [side, task, ...more] = process.argv.slice(2);
  try {
    process.exitCode = run(side, task, more);
  } catch (e) {
    complain(`nothing was sent, ${e.message}`);
    process.exitCode = 1;
  }
}
