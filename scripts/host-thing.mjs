#!/usr/bin/env node
// Gives a Thing with no store a place at source.coop, see docs/hosting.md. A maintainer runs it on their own computer after
// `source-coop auth login`, since no service account can make a product.
//   node scripts/host-thing.mjs <thing-uuid> [--key-file <path>] [--catalog <service account>] [--dry-run]
// It makes the product, a service account that can write to that product only, and an upload key for one year. Then it lets the
// daily job write the Catalogs there. The key goes into a new file that only you can read, and is never shown.
import { execFileSync } from 'node:child_process';
import { existsSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { ACCOUNT, UUID, collectionOf } from './lib/hosting.mjs';
import { complain, say } from './lib/text.mjs';

const CATALOG = `${ACCOUNT}--registry-catalog`;
// The only storage of source.coop itself that its products use, and its API asks for one.
const CONNECTION = 'aws-opendata-us-west-2';

export const stepsOf = (id, { keyFile, catalog = CATALOG }) => {
  const product = `${ACCOUNT}/${id}`;
  return [
    ['product', 'create', product, '--title', `OpenSensor Thing ${id}`, '--visibility', 'unlisted', '--data-connection', CONNECTION,
      '--description', 'Open sensor data of one Thing, uploaded by its owner and hosted by Walkthru.Earth.', '--json'],
    ['service-account', 'create', `${ACCOUNT}--${id}`, '--name', `Board ${id}`, '--access', `${product}=write`,
      '--key', 'board', '--expires', '1y', '--out', keyFile, '--json'],
    ['service-account', 'edit', catalog, '--access', `${product}=write`, '--json'],
  ];
};

// What the owner types in the app. The names are those of the upload target of the board.
export const settingsOf = (id) => [
  ['Provider', 'source.coop'], ['Account', ACCOUNT], ['Product', id], ['Service account', `${ACCOUNT}--${id}`], ['Prefix', 'leave empty'],
  ['Host name', 'Walkthru.Earth'], ['Host URL', 'https://walkthru.earth'], ['Source URL', `https://source.coop/${ACCOUNT}/${id}`],
];

// A command as a maintainer can paste it. None of them holds a secret.
export const commandOf = (args) => ['source-coop', ...args].map((arg) => (/^[\w./:=-]+$/.test(arg) ? arg : `'${arg.replaceAll("'", "'\\''")}'`)).join(' ');

// Looked at before the first step, so that nothing is made when the key has no good place to go.
const checkKeyFile = (file) => {
  if (existsSync(file)) throw new Error(`${file} exists. Look at it first, it can hold a key`);
  const folder = dirname(file);
  if (!statSync(folder, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`the folder ${folder} does not exist`);
  const inside = relative(realpathSync(fileURLToPath(new URL('..', import.meta.url))), realpathSync(folder));
  if (inside !== '..' && !inside.startsWith(`..${sep}`)) throw new Error('the key file is inside this repository. Give a path outside of it');
};

const cli = (args) => execFileSync('source-coop', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, SOURCE_PROMPT_DISABLED: '1' } });

export const host = (id, options, run = cli) => {
  if (!UUID.test(id ?? '')) throw new Error('give the UUID of the Thing in lower case');
  checkKeyFile(options.keyFile);
  const steps = stepsOf(id, options);
  for (const [at, args] of steps.entries()) {
    say(`${options.dryRun ? 'would run' : 'step'} ${at + 1} of ${steps.length}, ${commandOf(args)}`);
    if (options.dryRun) continue;
    try {
      run(args);
    } catch (e) {
      // Nothing is taken back, since a product that was there before can hold data.
      throw new Error(`step ${at + 1} failed, ${String(e.stderr || e.message).trim().slice(0, 500)}\n`
        + `The ${at} steps before it are done, and this one can be half done. Look at what is there, see docs/hosting.md. What is left\n`
        + steps.slice(at).map((left) => `  ${commandOf(left)}`).join('\n'));
    }
  }
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const { values, positionals } = parseArgs({
      allowPositionals: true,
      options: { 'key-file': { type: 'string' }, catalog: { type: 'string' }, 'dry-run': { type: 'boolean', default: false } },
    });
    const [id] = positionals;
    if (positionals.length !== 1) throw new Error('usage: node scripts/host-thing.mjs <thing-uuid> [--key-file <path>] [--catalog <service account>] [--dry-run]');
    const keyFile = resolve(values['key-file'] ?? join(homedir(), `opensensor-${id}.key`));
    host(id, { keyFile, catalog: values.catalog, dryRun: values['dry-run'] });
    say(values['dry-run'] ? 'Dry run, nothing was changed.' : `Done. The key is in ${keyFile}. Give it to the owner in private, then delete the file.`);
    say('Settings for the app');
    for (const [name, value] of settingsOf(id)) say(`  ${name}: ${value}`);
    say(`The address to register after the first upload: ${collectionOf(id)}`);
  } catch (e) {
    e.message.split('\n').forEach(complain);
    process.exitCode = 1;
  }
}
