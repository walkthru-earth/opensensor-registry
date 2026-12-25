// Checks the store of one Thing with opensensor-validator, at the commit in spec.json. It reads the documents of the
// Thing, its newest File Items and the footers of their Parquet files. The rules live in the validator, see its RULES.md.
// Only what a rule means for a Thing of this network is set here.
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// What a rule does to a Thing when the validator does not say it by itself. A rule that is not here keeps its severity.
//   error         a rule is broken. It marks the Thing as invalid
//   unreachable   nobody knows whether the store is good. It marks the Thing like a store that does not answer
//   warning       it is shown and never marks the Thing
//   info          it is not shown
// Each rule that says a run is not complete has its line here, and a test looks for a new one.
export const POLICY = {
  'OST-FIL-001': 'warning', // The thumbnail that the Collection names is not in the store
  'OST-LNK-002': 'warning', // A File Item is not linked by its month Catalog
  'OST-CRL-001': 'unreachable', // A document or a file could not be read, such as by an HTTP 403, 429 or 500
  'OST-CRL-002': 'warning', // A limit of ours stopped the run before the end. A good store that grows can meet it
  'OST-CRL-008': 'warning', // A document or a file is beyond a limit of the validator, which says nothing bad about it
  'OST-CRL-009': 'warning', // No data file to check. A new Thing, or one with no month Catalog and no listing
  'OST-CRL-010': 'unreachable', // A check stopped on a value it did not expect
  'OST-CRL-011': 'unreachable', // A symbolic link or a special file, only in a local folder
  'OST-PQT-015': 'info', // A file names another board template than the Collection, which is right after an update
};

// With 24 files one Thing costs about 60 requests, see README.md. The validator starts no read after totalMs, and one
// that runs then ends within its own 20 seconds. So only a check that hangs is still there after graceMs and is killed.
export const STORE_LIMITS = { maxFiles: 24, totalMs: 60_000, graceMs: 30_000, totalBytes: 64 * 1024 * 1024, concurrency: 4 };
const [MAX_LINES, MAX_TEXT] = [20, 400];

// One entry for each rule of a report, with how often it was found and the first place.
export const rulesOf = ({ findings, summary }, RULES) => [...new Map(findings.toReversed().map((f) => [f.rule, f])).values()].toReversed()
  .map(({ rule, severity, path, message }) => ({ rule, severity, title: RULES.get(rule).title, count: summary.by_rule[rule], path, message }));

export const verdictOf = (rules) => {
  const levelOf = ({ rule, severity }) => (Object.hasOwn(POLICY, rule) ? POLICY[rule] : severity);
  const lines = (level) => rules.filter((f) => levelOf(f) === level)
    .map(({ rule, title, count, path, message }) => `${rule} ${title}, ${count} found, first ${path}, ${message}`.slice(0, MAX_TEXT));
  const [broken, unread] = [lines('error'), lines('unreachable')];
  return {
    status: broken.length > 0 ? 'invalid' : unread.length > 0 ? 'unreachable' : 'valid',
    errors: [...broken, ...unread].slice(0, MAX_LINES),
    warnings: lines('warning').slice(0, MAX_LINES),
  };
};

// Runs the validator in a process of its own, with no variable of this one but PATH. So a throw, a hang or a document
// that fills the memory ends that process and marks this Thing only. It never throws.
export const checkStore = async (target, spec, { deadline = Infinity, limits = {} } = {}) => {
  const { graceMs, maxFiles, ...given } = { ...STORE_LIMITS, ...limits };
  const totalMs = Math.min(given.totalMs, Math.ceil(deadline - Date.now()));
  // The Collection is good and only our own time is used up, so this does not mark the Thing.
  if (totalMs <= 0) return { status: 'valid', errors: [], warnings: ['the store was not checked, the time for this run was used up'] };
  const failed = (status, message) => ({ status, errors: [`the check of the store ${message}`.slice(0, MAX_TEXT)], warnings: [] });
  const { error, stdout } = await new Promise((done) => {
    execFile(process.execPath, ['--max-old-space-size=512', fileURLToPath(import.meta.url), spec.validator, target, JSON.stringify({ maxFiles, limits: { ...given, totalMs } })], {
      timeout: totalMs + graceMs, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024, env: { PATH: process.env.PATH },
    }, (e, out) => done({ error: e, stdout: out }));
  });
  if (error?.killed && error.code !== 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return failed('unreachable', 'took too long and was stopped');
  if (error) return failed('invalid', `stopped with ${error.code ?? error.signal}`);
  try {
    const { rules, unread, thrown } = JSON.parse(stdout);
    if (unread !== undefined) return failed('unreachable', `could not start, ${unread}`);
    if (thrown !== undefined) return failed('invalid', `failed on this Thing, ${thrown}`);
    return verdictOf(rules);
  } catch {
    return failed('invalid', 'gave no report');
  }
};

// The process of its own. It prints one line of JSON, short even when a rule has very many findings.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [folder, target, options] = process.argv.slice(2);
  const { EntryError, RULES, validate } = await import(pathToFileURL(join(folder, 'src/index.mjs')));
  let answer;
  try {
    answer = { rules: rulesOf(await validate(target, JSON.parse(options)), RULES) };
  } catch (e) {
    answer = { [e instanceof EntryError ? 'unread' : 'thrown']: String(e?.message).slice(0, MAX_TEXT) };
  }
  process.stdout.write(JSON.stringify(answer));
}
