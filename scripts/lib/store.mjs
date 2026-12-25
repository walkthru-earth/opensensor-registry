// Checks the store of one Thing with opensensor-validator, at the commit in spec.json. It reads the documents of the
// Thing, its newest File Items and the footers of their Parquet files. The rules live in the validator, see its RULES.md.
// Only what a rule means for a Thing of this network is set here.
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// What a rule does to a Thing when it is not what the validator says by itself.
//   warning       it is shown and never marks the Thing
//   unreachable   the store could not be read in full. It marks the Thing like a store that does not answer
// A rule that is not here keeps its severity. An error marks the Thing as invalid, a warning is shown, an info is not.
export const POLICY = {
  'OST-FIL-001': 'warning', // The thumbnail that the Collection names is not in the store
  'OST-LNK-002': 'warning', // A File Item is not linked by its month Catalog
  'OST-CRL-001': 'unreachable', // A document or a file could not be read, so the run is not complete
  'OST-CRL-002': 'unreachable', // A limit stopped the run before the end, so the run is not complete
};

// With 24 files one Thing costs about 60 requests, see README.md. The validator stops by itself after totalMs. A check
// that hangs is killed GRACE_MS later.
export const MAX_FILES = 24;
const LIMITS = { totalMs: 60_000, totalBytes: 64 * 1024 * 1024, concurrency: 4 };
const GRACE_MS = 5000;
const [MAX_LINES, MAX_TEXT] = [20, 400];

// findings has one entry for each rule, with the number of times and the first place.
export const verdictOf = (findings) => {
  const levelOf = ({ rule, severity }) => (Object.hasOwn(POLICY, rule) ? POLICY[rule] : severity);
  const lines = (level) => findings.filter((f) => levelOf(f) === level)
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
export const checkStore = async (target, spec, { deadline = Infinity, limits = {}, script = fileURLToPath(import.meta.url) } = {}) => {
  const failed = (status, message) => ({ status, errors: [`the check of the store ${message}`.slice(0, MAX_TEXT)], warnings: [] });
  const totalMs = Math.min(limits.totalMs ?? LIMITS.totalMs, Math.ceil(deadline - Date.now()));
  if (totalMs <= 0) return failed('unreachable', 'did not start, the time for this run was used up');
  const options = { maxFiles: MAX_FILES, limits: { ...LIMITS, ...limits, totalMs } };
  const { error, stdout } = await new Promise((done) => {
    execFile(process.execPath, ['--max-old-space-size=512', script, spec.validator, target, JSON.stringify(options)], {
      timeout: totalMs + GRACE_MS, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024, env: { PATH: process.env.PATH },
    }, (e, out) => done({ error: e, stdout: out }));
  });
  if (error?.killed && error.code !== 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return failed('unreachable', 'took too long and was stopped');
  if (error) return failed('invalid', `stopped with ${error.code ?? error.signal}`);
  try {
    const { findings, unread, thrown } = JSON.parse(stdout);
    if (unread !== undefined) return failed('unreachable', `could not start, ${unread}`);
    if (thrown !== undefined) return failed('invalid', `failed on this Thing, ${thrown}`);
    return verdictOf(findings);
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
    const { findings } = await validate(target, JSON.parse(options));
    const rules = new Map();
    for (const { rule, severity, path, message } of findings) {
      const known = rules.get(rule);
      if (known) known.count += 1;
      else rules.set(rule, { rule, severity, title: RULES.get(rule).title, count: 1, path, message });
    }
    answer = { findings: [...rules.values()] };
  } catch (e) {
    answer = { [e instanceof EntryError ? 'unread' : 'thrown']: String(e?.message).slice(0, MAX_TEXT) };
  }
  process.stdout.write(JSON.stringify(answer));
}
