// Stops a deploy that is not exactly what is on main. The list of hosted Things is part of the Worker, so an old copy of it
// would give a key back that has ended.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readHosted, readSettings } from '../scripts/lib/hosting.mjs';
import { complain, say } from '../scripts/lib/text.mjs';

const git = (...args) => execFileSync('git', args, { cwd: fileURLToPath(new URL('..', import.meta.url)), encoding: 'utf8' }).trim();
try {
  const count = Object.keys(readHosted()).length;
  const { HOSTNAME, UPSTREAM, BUCKET, PREFIX } = readSettings();
  if (git('status', '--porcelain')) throw new Error('this checkout has changes that are not committed');
  const [main] = git('ls-remote', 'origin', 'refs/heads/main').split(/\s/);
  if (!main || git('rev-parse', 'HEAD') !== main) throw new Error('this checkout is not main as it is on GitHub. Run git switch main and git pull');
  say(`${HOSTNAME} will take files for ${count} Things and write them to ${UPSTREAM}/${BUCKET}/${PREFIX}`);
} catch (e) {
  complain(`not deployed, ${e.message}`);
  process.exitCode = 1;
}
