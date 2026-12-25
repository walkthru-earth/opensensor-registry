#!/usr/bin/env node
// The steps of the intake jobs in daily.yml, docs/intake.md. Only check needs the packages.
//   node scripts/intake.mjs read <queue>       write the waiting registrations to a file, signs in to the Worker
//   node scripts/intake.mjs check <queue> <result>   run the checks on them, signs in nowhere
//   node scripts/intake.mjs publish <result>   open pull requests and report to the Worker
// read and publish take INTAKE_URL and the variables of the runner. publish also takes GH_TOKEN.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { actionsToken, githubClient, publishQueue, readResults, waitingOf, workerClient } from './lib/intake.mjs';
import { ROOT } from './lib/spec.mjs';
import { complain, say } from './lib/text.mjs';

const FILES = { read: 1, check: 2, publish: 1 };
const read = (file) => JSON.parse(readFileSync(file, 'utf8'));

const onDisk = (thing) => {
  const path = join(ROOT, 'things', `${thing}.yaml`);
  return existsSync(path) ? readFileSync(path, 'utf8') : undefined;
};

export const main = async ([command, ...files], env, { fetcher = fetch, options, here = onDisk } = {}) => {
  if (!Object.hasOwn(FILES, command ?? '') || files.length !== FILES[command]) throw new Error('usage, intake.mjs read|publish <file>, or check <queue> <result>');
  if (command === 'check') {
    const [{ checkQueue }, { loadSpec }] = await Promise.all([import('./lib/intake-check.mjs'), import('./lib/spec.mjs')]);
    writeFileSync(files[1], JSON.stringify(await checkQueue({ queue: read(files[0]), spec: await loadSpec(), options })));
    return 0;
  }
  const worker = workerClient({ url: env.INTAKE_URL, oidc: actionsToken(env, fetcher), fetcher });
  if (command === 'read') {
    const waiting = waitingOf(await worker.rows());
    writeFileSync(files[0], JSON.stringify(waiting));
    say(`${waiting.length} registrations are waiting`);
    return 0;
  }
  if (!env.GH_TOKEN) throw new Error('GH_TOKEN is not set');
  const github = githubClient({ api: env.GITHUB_API_URL, repository: env.GITHUB_REPOSITORY, token: env.GH_TOKEN, fetcher });
  // Without a result the new Things wait for the next run. Removals and reviews must go on.
  const found = existsSync(files[0]);
  if (!found) say('there is no result of the check, so new Things wait');
  const { opened, failed } = await publishQueue({
    results: found ? readResults(read(files[0])) : new Map(), worker, github, here,
  });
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
