#!/usr/bin/env node
// The steps of the intake jobs in daily.yml, docs/intake.md. Only check needs the packages.
//   node scripts/intake.mjs read <queue>       write the waiting registrations to a file, signs in to the Worker
//   node scripts/intake.mjs check <queue> <result>   run the checks on them, signs in nowhere
//   node scripts/intake.mjs publish <result>   open pull requests and report to the Worker
// read and publish take INTAKE_URL and the variables of the runner. publish also takes GH_TOKEN.
import { lstatSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NO_FILE, actionsToken, githubClient, publishQueue, readQueue, readResults, waitingOf, workerClient } from './lib/intake.mjs';
import { ROOT } from './lib/spec.mjs';
import { complain, say } from './lib/text.mjs';

const FILES = { read: 1, check: 2, publish: 1 };
const MAX_FILE = 1024 * 1024;
// What another job handed over. A file that is missing, too large or of a wrong form counts as missing, and the rest of
// the job goes on. The text of the error can repeat the file, so it is not shown.
const handedOver = (file, parse, otherwise) => {
  try {
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.size > MAX_FILE) throw new Error('not a file of a fitting size');
    return parse(JSON.parse(readFileSync(file, 'utf8')));
  } catch {
    say(`the file from the job before is missing or cannot be used, so ${otherwise}`);
    return undefined;
  }
};

export const main = async ([command, ...files], env, { fetcher = fetch, options, things = join(ROOT, 'things'), waitMs } = {}) => {
  if (!Object.hasOwn(FILES, command ?? '') || files.length !== FILES[command]) throw new Error('usage, intake.mjs read|publish <file>, or check <queue> <result>');
  if (command === 'check') {
    const [{ checkQueue }, { loadSpec }] = await Promise.all([import('./lib/intake-check.mjs'), import('./lib/spec.mjs')]);
    const queue = handedOver(files[0], readQueue, 'no Thing is checked') ?? [];
    writeFileSync(files[1], JSON.stringify(await checkQueue({ queue, spec: await loadSpec(), options })));
    return 0;
  }
  const worker = workerClient({ url: env.INTAKE_URL, oidc: actionsToken(env, fetcher), fetcher, waitMs });
  if (command === 'read') {
    const waiting = waitingOf(await worker.rows());
    writeFileSync(files[0], JSON.stringify(waiting));
    say(`${waiting.length} registrations are waiting`);
    return 0;
  }
  if (!env.GH_TOKEN) throw new Error('GH_TOKEN is not set');
  const github = githubClient({ api: env.GITHUB_API_URL, repository: env.GITHUB_REPOSITORY, token: env.GH_TOKEN, fetcher });
  // Without a result the new Things wait for the next run. Removals and reviews must go on.
  const results = handedOver(files[0], readResults, 'new Things wait') ?? new Map();
  const here = (thing) => {
    const path = join(things, `${thing}.yaml`);
    // A folder, or a link that points to itself, in the place of the file makes only its own row wait.
    try {
      const stat = statSync(path, { throwIfNoEntry: false });
      return stat && (stat.isFile() ? readFileSync(path, 'utf8') : NO_FILE);
    } catch (e) {
      if (e.code === 'ELOOP') return NO_FILE;
      throw e;
    }
  };
  const { opened, failed } = await publishQueue({ results, worker, github, here });
  say(`${opened} pull requests opened, ${failed} registrations failed`);
  return failed > 0 ? 1 : 0;
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = await main(process.argv.slice(2), process.env);
  } catch (e) {
    complain(e.message);
    process.exitCode = 1;
  }
}
