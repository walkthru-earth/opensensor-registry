// Who may change an entry in a pull request. The login, the association and the repositories come from the event file
// GitHub writes.
import { readFileSync } from 'node:fs';

// The association GitHub gives an owner of the repository or a member of its organization.
const MAINTAINER = new Set(['OWNER', 'MEMBER']);
const same = (a, b) => a.toLowerCase() === b.toLowerCase();

// bot is the login of the intake bot, from a repository variable. An empty one matches nobody, since a login is never
// empty. The bot counts only for a branch of this repository, since only this repository can start it.
export const authorOf = (eventFile, bot) => {
  if (bot && (!/^[A-Za-z0-9-]+\[bot\]$/.test(bot) || same(bot, 'github-actions[bot]'))) {
    throw new Error('INTAKE_BOT_LOGIN must be the login of a GitHub App made for the intake, as in name[bot]. '
      + 'github-actions[bot] is refused, since every workflow of the repository would then count as the intake');
  }
  const pull = JSON.parse(readFileSync(eventFile, 'utf8')).pull_request;
  if (typeof pull?.user?.login !== 'string' || pull.user.login === '') throw new Error('the event file names no pull request author');
  const { login, type } = pull.user;
  const home = pull.base?.repo?.full_name;
  return {
    login,
    maintainer: MAINTAINER.has(pull.author_association),
    intake: login === bot && type === 'Bot' && Boolean(home) && pull.head?.repo?.full_name === home,
  };
};

// Only maintainers change anything but entries. This check is part of the pull request it judges, since GitHub takes the
// workflow file from there. So the review by code owners is what protects those paths, and this only says so early.
export const pathErrors = ({ maintainer }, paths) => (maintainer ? [] : paths.filter((path) => !path.startsWith('things/')))
  .slice(0, 20).map((path) => `${path} is outside things/, and only a maintainer can change it`);

// Removing and adding in one pull request would be a change, which the intake may not make. Two pull requests can still
// do it, one after the other, and a person reviews each.
export const mixErrors = ({ intake, maintainer }, { added, removed }) => (intake && !maintainer && added.length > 0 && removed.length > 0
  ? ['the intake cannot remove and add entries in one pull request'] : []);

// before is the entry on the base branch, null when it cannot be read, and undefined for a new one. after is the entry
// in the pull request, undefined when it is not valid. removed says that the pull request deletes it.
export const ownershipErrors = ({ login, maintainer, intake }, { before, after, removed = false }) => {
  if (maintainer) return [];
  if (before === undefined) {
    if (after === undefined) return [];
    if (after.contact_private) return intake ? [] : ['only the intake or a maintainer can add an entry with contact_private'];
    if (after.guest) return intake ? [] : ['only the intake or a maintainer can add an entry with guest'];
    if (after.contact.includes('@') || same(after.contact, login)) return [];
    return [`contact is not ${login}, the author of this pull request. Use your own username or an email address`];
  }
  // Not an entry with guest. Nobody has a receipt for one, so the bot has no reason to remove it.
  if (before?.contact_private && removed && intake) return [];
  if (!before?.contact || before.contact.includes('@')) {
    return ['only a maintainer can change or remove this entry, since its contact is not a GitHub user'];
  }
  if (!same(before.contact, login)) return [`only its contact or a maintainer can change or remove this entry, and the author is ${login}`];
  if (after?.guest) return ['only a maintainer can take the contact out of an entry'];
  return after?.contact_private ? ['only a maintainer can make the contact of an entry private'] : [];
};
