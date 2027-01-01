// Stops a deploy that is not exactly what is on main, or that would give a key back that has ended. The list of hosted Things is
// part of the Worker. With --list it looks at the lists and the settings only, for CI. With --dev it is about the gateway of
// development, which may be deployed from any branch, docs/environments.md.
import { execFileSync } from 'node:child_process';
import { ROOT } from '../scripts/lib/spec.mjs';
import { HOSTED_DEV_FILE, HOSTED_FILE, endedVersions, onBothSides, readDevSettings, readHosted, readSettings } from '../scripts/lib/hosting.mjs';
import { complain, say } from '../scripts/lib/text.mjs';

const git = (...args) => execFileSync('git', ['-C', ROOT, ...args], { encoding: 'utf8' }).trim();
const countOf = (file, name) => {
  const count = Object.keys(readHosted(file)).length;
  const ended = endedVersions(ROOT, `gateway/${name}`);
  if (ended.length > 0) throw new Error(`${name} has a version that was used before, for ${ended.join(', ')}. Run host-thing.mjs with --new-key, or take the line out`);
  return count;
};
try {
  const [dev, list] = ['--dev', '--list'].map((option) => process.argv[2] === option);
  const { HOSTNAME, UPSTREAM, BUCKET, PREFIX, SETTINGS_CHECK } = dev ? readDevSettings() : readSettings();
  const count = countOf(HOSTED_FILE, 'hosted.json');
  // A fault in the list of development must not hold up a deploy of production, which can be the end of a key. CI looks at both.
  const tests = dev || list ? countOf(HOSTED_DEV_FILE, 'hosted-dev.json') : 0;
  const both = dev || list ? onBothSides() : [];
  if (both.length > 0) throw new Error(`hosted.json and hosted-dev.json both have ${both.join(', ')}, and no Thing is on both sides`);
  if (list) {
    readDevSettings();
    say(`hosted.json has ${count} Things and hosted-dev.json ${tests}, and each version is a new one`);
  } else {
    if (!SETTINGS_CHECK) throw new Error(`SETTINGS_CHECK ${dev ? 'in places.json is empty, see docs/environments.md' : 'of wrangler.toml is empty, see docs/hosting.md'}`);
    if (git('status', '--porcelain')) throw new Error('this checkout has changes that are not committed');
    if (!dev) {
      const [main] = git('ls-remote', 'origin', 'refs/heads/main').split(/\s/);
      if (!main || git('rev-parse', 'HEAD') !== main) throw new Error('this checkout is not main as it is on GitHub. Run git switch main and git pull');
    }
    say(`${HOSTNAME} will take files for ${dev ? tests : count} Things and write them to ${UPSTREAM}/${BUCKET}/${PREFIX}`);
  }
} catch (e) {
  complain(`not ready, ${e.message}`);
  process.exitCode = 1;
}
