// Stops a deploy that is not exactly what is on main, or that would give a key back that has ended. The list of hosted Things is
// part of the Worker, and so is the one of those that may move. With --list it looks at the lists and the settings only, for CI. With --dev it is about the gateway of
// development, which may be deployed from any branch, docs/environments.md.
import { execFileSync } from 'node:child_process';
import { ROOT } from '../scripts/lib/spec.mjs';
import { endedVersions, futureVersions, lateYeses, listsOf, onBothSides, readDatabase, readDevSettings, readSettings, strangersOf } from '../scripts/lib/hosting.mjs';
import { complain, say } from '../scripts/lib/text.mjs';

const git = (...args) => execFileSync('git', ['-C', ROOT, ...args], { encoding: 'utf8' }).trim();
const countOf = (side) => {
  const [hosted, moving] = ['hosted', 'moving'].map((name) => `${name}${side === 'development' ? '-dev' : ''}.json`);
  const lists = listsOf(side);
  const ended = endedVersions(ROOT, `gateway/${hosted}`);
  if (ended.length > 0) throw new Error(`${hosted} has a version that was used before, for ${ended.join(', ')}. Run host-thing.mjs with --new-key, or take the line out`);
  const future = futureVersions(ROOT, `gateway/${hosted}`);
  if (future.length > 0) throw new Error(`${hosted} has a version from a time that is still to come, for ${future.join(', ')}. Run host-thing.mjs with --new-key and give the owner the new key, or take the line out, which ends the key. Merge that, pull main and deploy again`);
  const strangers = strangersOf(lists);
  if (strangers.length > 0) throw new Error(`${moving} has ${strangers.join(', ')}, which ${hosted} does not have. Take the line out`);
  const old = endedVersions(ROOT, `gateway/${moving}`);
  if (old.length > 0) throw new Error(`${moving} has a time that is not later than each one before, for ${old.join(', ')}. Take the line out and run host-thing.mjs with --moving`);
  const late = lateYeses(ROOT, `gateway/${moving}`);
  if (late.length > 0) throw new Error(`${moving} has a time from before the change that brought it, for ${late.join(', ')}. Take the line out and run host-thing.mjs with --moving, and merge it before the new time`);
  return { count: Object.keys(lists.hosted).length, moving: Object.keys(lists.moving).length };
};
try {
  const [dev, list] = ['--dev', '--list'].map((option) => process.argv[2] === option);
  const { HOSTNAME, UPSTREAM, BUCKET, PREFIX, SETTINGS_CHECK, MOVING_WAIT } = dev ? readDevSettings() : readSettings();
  if (!dev) readDatabase();
  const { count, moving } = countOf('production');
  // A fault in the list of development must not hold up a deploy of production, which can be the end of a key. CI looks at both.
  const tests = dev || list ? countOf('development') : undefined;
  const both = dev || list ? onBothSides() : [];
  if (both.length > 0) throw new Error(`hosted.json and hosted-dev.json both have ${both.join(', ')}, and no Thing is on both sides`);
  if (list) {
    readDevSettings();
    say(`hosted.json has ${count} Things and hosted-dev.json ${tests.count}, and each version is a new one`);
  } else {
    if (!SETTINGS_CHECK) throw new Error(`SETTINGS_CHECK ${dev ? 'in places.json is empty, see docs/environments.md' : 'of wrangler.toml is empty, see docs/hosting.md'}`);
    if (git('status', '--porcelain')) throw new Error('this checkout has changes that are not committed');
    if (!dev) {
      const [main] = git('ls-remote', 'origin', 'refs/heads/main').split(/\s/);
      if (!main || git('rev-parse', 'HEAD') !== main) throw new Error('this checkout is not main as it is on GitHub. Run git switch main and git pull');
    }
    say(`${HOSTNAME} will take files for ${dev ? tests.count : count} Things and write them to ${UPSTREAM}/${BUCKET}/${PREFIX}`);
    say(`${dev ? tests.moving : moving} of them may send files from a time when they move, and the files of these ${MOVING_WAIT ? 'wait for 24 hours after the end of their day' : 'do not wait'}`);
  }
} catch (e) {
  complain(`not ready, ${e.message}`);
  process.exitCode = 1;
}
