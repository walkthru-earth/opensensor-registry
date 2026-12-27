#!/usr/bin/env node
// The root, year and month Catalogs of the Things that Walkthru.Earth hosts, see docs/hosting.md.
//   node scripts/hosted-catalogs.mjs plan <folder>     plans each store into <folder>/<uuid>. It changes nothing online
//   node scripts/hosted-catalogs.mjs upload <folder>   uploads those plans with the AWS credentials of the environment
// Both take the stores from things/ of this checkout and never from the folder. One store never stops the others.
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hostedThings, storeOf } from './lib/hosting.mjs';
import { complain, printable, say } from './lib/text.mjs';
import { PLAN_FILE } from './store-catalog.mjs';
import { upload } from './store-upload.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const PARALLEL = 4;
export const PLAN_MS = 3 * 60_000;

// The root Catalog of a new store. One that exists keeps its own.
export const hostOf = (id) => ({
  id: `opensensor-${id}`,
  title: `OpenSensor Thing ${id}`,
  description: 'The data of one OpenSensor Thing. Its owner uploads it, and Walkthru.Earth hosts it.',
});

const planOne = (id, folder, ms) => new Promise((done) => {
  const host = join(folder, `${id}.host.json`);
  writeFileSync(host, JSON.stringify(hostOf(id)));
  const env = { ...process.env };
  delete env.INIT_CWD;
  execFile(process.execPath, [join(HERE, 'store-catalog.mjs'), storeOf(id), '--host', host, '--out', join(folder, id)],
    { env, timeout: ms, killSignal: 'SIGKILL', maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
      rmSync(host, { force: true });
      done({ id, code: error ? error.code ?? 1 : 0, output: `${stdout}${stderr}` });
    });
});

const shuffled = (list) => list.map((value) => [Math.random(), value]).sort(([a], [b]) => a - b).map(([, value]) => value);

// In another order each time, so that a run that ends early does not leave out the same stores each day.
// Exit 3 and 4 of store-catalog.mjs are about single documents, and the rest of such a plan is good.
export const planAll = async (things, folder, { plan = planOne, ms = PLAN_MS } = {}) => {
  mkdirSync(folder, { recursive: true });
  const failed = [];
  const queue = shuffled(hostedThings(things)).values();
  await Promise.all(Array.from({ length: PARALLEL }, async () => {
    for (const id of queue) {
      const { code, output } = await plan(id, folder, ms);
      say(`${id}, plan ended with ${code}`);
      for (const line of output.split('\n').filter(Boolean).slice(0, 200)) say(`  ${line}`);
      if (code === 0) continue;
      failed.push(id);
      if (code !== 3 && code !== 4) rmSync(join(folder, id), { recursive: true, force: true });
    }
  }));
  return failed.sort();
};

export const uploadAll = (things, folder, aws) => hostedThings(things).filter((id) => existsSync(join(folder, id, PLAN_FILE))).filter((id) => {
  try {
    say(`${id}, ${upload(join(folder, id), storeOf(id), aws)} files uploaded`);
    return false;
  } catch (e) {
    complain(`${id}, ${e.message}`);
    return true;
  }
});

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [command, folder, ...rest] = process.argv.slice(2);
  if (!['plan', 'upload'].includes(command) || !folder || rest.length > 0) {
    complain('usage: node scripts/hosted-catalogs.mjs plan|upload <folder>');
    process.exit(2);
  }
  const things = join(HERE, '../things');
  const failed = command === 'plan' ? await planAll(things, resolve(folder)) : uploadAll(things, resolve(folder));
  for (const id of failed) {
    if (process.env.GITHUB_ACTIONS) console.log(`::warning title=Hosted store::The ${command} of ${printable(id)} had a problem, see the log of this step`);
  }
  // A plan with a problem is a warning, since the fault can be that of one board. A failed write is ours.
  process.exitCode = command === 'upload' && failed.length > 0 ? 1 : 0;
}
