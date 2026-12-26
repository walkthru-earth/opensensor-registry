// Checks the store of one Thing with opensensor-validator, at the commit in spec.json. It reads the documents of the
// Thing, its newest File Items and the footers of their Parquet files. The rules live in the validator, see its RULES.md.
// Only what a rule means for a Thing of this network is set here.
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// A Thing is marked only for what its board wrote wrongly, or when what the board wrote could not be read.
//   error         the board wrote it wrongly. It marks the Thing as invalid
//   unreachable   a document of the board could not be read. It marks the Thing like a store that does not answer, but
//                 only when no File Item was read together with its Parquet file. Otherwise it is a warning
//   warning       it is shown and never marks the Thing
//   info          it is not shown
// A rule that is not here keeps the severity of the validator.
export const POLICY = {
  'OST-FIL-001': 'warning', // No thumbnail in the store. The catalog host draws it, and it is optional
  'OST-LNK-001': 'warning', // A Catalog links a document that is gone. The host has not written it since, or not yet
  'OST-LNK-002': 'warning', // The month Catalog does not link a File Item. The host has not written it since the upload
  'OST-LNK-004': 'warning', // The root Catalog does not link a Thing. The host writes the root
  'OST-CRL-001': 'unreachable', // A read failed, such as by an HTTP 403, 429 or 500. Some stores say 403 for a deleted file
  'OST-CRL-002': 'warning', // A limit of ours stopped the run. A good store that grows can meet it
  'OST-CRL-008': 'warning', // Something is beyond a limit of the validator, which says nothing bad about it
  'OST-CRL-009': 'warning', // No data file was found. A new Thing, or no Catalog and no listing yet
  'OST-CRL-010': 'warning', // The validator met a value it does not expect, which is a gap in the validator
  'OST-CRL-011': 'warning', // A symbolic link or a special file, only in a local folder
  'OST-PQT-015': 'info', // A file names another board template than the Collection, which is right after an update
};
const SEVERITIES = ['error', 'warning', 'info'];

// Who writes the document a finding is about, by its path. PROFILE.md of the spec has the table. Only a finding about a
// document of the board can mark a Thing. All others are a warning at most, whatever the rule.
//   board       collection.json with its README.md and AGENTS.md, the File Items and the Parquet files
//   host        the root, year and month Catalogs with their README.md and AGENTS.md, and items.parquet
//   thumbnail   the picture that the Collection names, which the host draws. The owner writes that name, so only a plain
//               image name in the folder of the Thing counts, which can never be the path of another document
//   store       no document, such as the listing or the whole run
const HOST = /^(catalog\.json|items\.parquet|year=\d{4}\/(month=\d{2}\/)?(catalog\.json|README\.md|AGENTS\.md))$/;
const PICTURE_LENGTH = 200;
const PICTURE = /^\.\/[A-Za-z0-9_-][A-Za-z0-9._-]*\.(png|jpg|jpeg|webp)$/;
const WRITERS = ['board', 'host', 'thumbnail', 'store'];
export const writerOf = (path, thumbnail) => {
  if (path === '' || path.startsWith('https://')) return 'store';
  if (HOST.test(path)) return 'host';
  return typeof thumbnail === 'string' && PICTURE.test(thumbnail) && thumbnail === `./${path}` ? 'thumbnail' : 'board';
};

// The validator starts no read after totalMs, and one that runs then ends within its own 20 seconds. So only a check
// that hangs is still there after graceMs and is killed. A listing of more than listNames names is given up after about
// 20 seconds, and the links of the Catalogs then lead to the newest files.
export const STORE_LIMITS = { maxFiles: 24, totalMs: 60_000, graceMs: 30_000, totalBytes: 64 * 1024 * 1024, concurrency: 4, listNames: 20_000 };
const [MAX_LINES, MAX_TEXT] = [20, 400];

// The rules that say something was not read. OST-LNK-005 says without a listing how far the Catalogs are behind. The host
// writes once a day, so more than two days mean that the newest files were not seen. Without a listing the validator asks
// only for the newest File Items, so one that is gone was not checked, nor was its Parquet file.
export const NOT_READ = ['OST-CRL-001', 'OST-CRL-002', 'OST-CRL-008', 'OST-CRL-009', 'OST-CRL-010', 'OST-CRL-011'];
const BEHIND_MS = 2 * 86_400_000;
const missed = ({ rule, path, expected, actual }, { thumbnail, listing }) => {
  if (rule === 'OST-LNK-001') return listing !== true && writerOf(path) === 'board';
  if (rule === 'OST-LNK-005') return !(Date.parse(expected) - Date.parse(actual) <= BEHIND_MS);
  if (rule === 'OST-CRL-008' && path === '') return false;
  return NOT_READ.includes(rule) && writerOf(path, thumbnail) !== 'thumbnail';
};

// Whether a finding keeps a mark that is already there. A mark ends when a check ran to its end and all that the board
// wrote and the check asked for was read and is good. So these keep it, and no other rule does.
//   OST-CRL-002        the check did not run to its end
//   OST-CRL-001, 008   a document of the board was not read, or not in full. One of the host, the picture or a listing is
//                      not from the board
//   OST-CRL-010        a check of what the board wrote stopped halfway, also one over all files, which has no path
//   OST-CRL-011        only in a local folder, like 001
// OST-CRL-009 says that there is no data, OST-LNK-001 that a Catalog of the host links what is gone, and OST-LNK-005 that
// the host is behind. None of them is about something the board wrote wrongly.
const keepsMark = ({ rule, path }, thumbnail) => {
  if (rule === 'OST-CRL-002') return true;
  const writer = writerOf(path, thumbnail);
  return rule === 'OST-CRL-010' ? ['board', 'store'].includes(writer) : writer === 'board' && ['OST-CRL-001', 'OST-CRL-008', 'OST-CRL-011'].includes(rule);
};
// A mark about data files ends only when the check could look for them. Without a listing the Catalogs of the host are the
// only way to them, so one that is gone or unread leaves it open whether there are any. A pair that was read settles it.
const isAboutFiles = ({ rule, path }) => path.includes('/day=') || (path === 'collection.json' && rule.startsWith('OST-COL-'));
const NO_WAY = ['OST-CRL-001', 'OST-CRL-008', 'OST-CRL-010', 'OST-DOC-001', 'OST-LNK-001'];
const isLostCatalog = ({ rule, path }) => NO_WAY.includes(rule) && writerOf(path) === 'host' && path.endsWith('/catalog.json');

// How many File Items were read together with their Parquet file. The report counts the Parquet files that were read, so
// those with no File Item that was read are taken off.
const NO_ITEM = { json: ['OST-CRL-001', 'OST-CRL-008', 'OST-DOC-001'], parquet: ['OST-PAR-002', 'OST-PAR-003'] };
const NO_DATA = ['OST-CRL-001', 'OST-CRL-008'];
const pairsOf = (findings, counts) => {
  const stems = (end, rules) => new Set(findings.filter(({ rule, path }) => rules.includes(rule) && path.endsWith(`.${end}`) && writerOf(path) === 'board')
    .map(({ path }) => path.slice(0, -end.length - 1)));
  const alone = stems('json', NO_ITEM.json).union(stems('parquet', NO_ITEM.parquet)).difference(stems('parquet', NO_DATA));
  return counts.data_files - alone.size;
};

// A report of the validator in a few entries, one for each rule and writer, with how often and the first place.
// The report leaves findings out above 1000 of one rule, and those count for the first entry of the rule.
export const summaryOf = ({ findings, findings_left_out: more = {}, counts, listing }, RULES, thumbnail) => {
  const rules = new Map();
  for (const { rule, severity, path, message } of findings) {
    const writer = writerOf(path, thumbnail);
    const key = `${rule} ${writer}`;
    const known = rules.get(key);
    const files = isAboutFiles({ rule, path });
    if (known) {
      known.count += 1;
      known.files ||= files;
    } else rules.set(key, { rule, writer, severity, title: RULES.get(rule)?.title, count: 1, path, message, files });
  }
  for (const [rule, count] of Object.entries(more)) [...rules.values()].find((r) => r.rule === rule).count += count;
  const pairs = pairsOf(findings, counts);
  return {
    rules: [...rules.values()], pairs, complete: counts.data_files > 0 && !findings.some((f) => missed(f, { thumbnail, listing })),
    settled: !findings.some((f) => keepsMark(f, thumbnail)), sought: listing === true || pairs > 0 || !findings.some(isLostCatalog),
  };
};

const levelOf = ({ rule, severity, writer }, pairs) => {
  if (!SEVERITIES.includes(severity) || !WRITERS.includes(writer)) throw new Error('an entry of the report has an unknown form');
  const level = Object.hasOwn(POLICY, rule) ? POLICY[rule] : severity;
  if (level === 'unreachable' && pairs > 0) return 'warning';
  return writer !== 'board' && ['error', 'unreachable'].includes(level) ? 'warning' : level;
};

// complete says that the newest files were found and read, whatever is wrong with them. The others are for the mark of a
// Thing, see carry in history.mjs.
//   read      a File Item was read together with its Parquet file
//   settled   the check ran to its end and read all that it asked for of what the board wrote
//   sought    it could look for data files
//   files     what marks the Thing is about data files
//   missed    the run had no time for the check, or could not start it
//   reported  the validator gave a report
export const verdictOf = ({ rules, pairs, complete, settled, sought }) => {
  if (typeof complete !== 'boolean') throw new Error('the report does not say whether it is complete');
  const levels = rules.map((r) => ({ ...r, level: levelOf(r, pairs) }));
  const lines = (level) => levels.filter((f) => f.level === level)
    .map(({ rule, title, count, path, message }) => `${rule} ${title}, ${count} found, first ${path || 'the store'}, ${message}`.slice(0, MAX_TEXT));
  const [broken, unread] = [lines('error'), lines('unreachable')];
  return {
    status: broken.length > 0 ? 'invalid' : unread.length > 0 ? 'unreachable' : 'valid',
    errors: [...broken, ...unread].slice(0, MAX_LINES),
    // First, so that a cut never takes it away.
    warnings: [...(complete ? [] : ['the store was not checked in full']), ...lines('warning')].slice(0, MAX_LINES),
    complete, read: pairs > 0, settled: settled === true, sought: sought === true, missed: false, reported: true,
    files: levels.some((f) => f.files && ['error', 'unreachable'].includes(f.level)),
  };
};

// The check gave no result. It never marks a Thing, and it never clears a mark, see carry in history.mjs. missed says
// that the run had no time for the check or could not start it. No document can cause that, since checkStore bounds what
// the process gets. A check that started and then failed or ran out of the time for one Thing is not missed.
const NOTHING = { complete: false, read: false, settled: false, sought: false, files: false, missed: false, reported: false };
export const notChecked = (why, missed = false) => ({
  ...NOTHING, status: 'valid', errors: [], warnings: [`the store was not checked, ${why}`.slice(0, MAX_TEXT)], missed,
});

// Runs the validator in a process of its own, with no variable of this one but PATH and a working folder of its own. So a
// throw, a hang or a document that fills the memory ends that process only. It never throws.
export const checkStore = async (target, spec, { deadline = Infinity, limits = {}, thumbnail } = {}) => {
  const { graceMs, maxFiles, ...given } = { ...STORE_LIMITS, ...limits };
  const totalMs = Math.min(given.totalMs, Math.ceil(deadline - Date.now()));
  if (totalMs <= 0) return notChecked('the time for this run was used up', true);
  // The end of the run comes before the end of the time that one Thing has.
  const cut = totalMs < given.totalMs;
  const start = Date.now();
  let folder;
  let started = false;
  try {
    folder = mkdtempSync(join(tmpdir(), 'opensensor-store-'));
    // The only value from a document. Any name that is not short and plain is left out, since writerOf would not take it.
    const picture = typeof thumbnail === 'string' && thumbnail.length <= PICTURE_LENGTH && PICTURE.test(thumbnail) ? thumbnail : undefined;
    const input = JSON.stringify({ thumbnail: picture, options: { maxFiles, limits: { ...given, totalMs } } });
    const { error, stdout } = await new Promise((done) => {
      execFile(process.execPath, ['--max-old-space-size=512', fileURLToPath(import.meta.url), spec.validator, target, input], {
        cwd: folder, timeout: totalMs + graceMs, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024, env: { PATH: process.env.PATH },
      }, (e, out) => done({ error: e, stdout: out }));
    });
    started = !error?.syscall?.startsWith('spawn');
    if (error) return notChecked(`the validator stopped with ${error.code ?? error.signal}`, !started || (cut && error.killed === true));
    const { report, unread, thrown } = JSON.parse(stdout);
    if (thrown !== undefined) return notChecked(`the validator failed, ${thrown}`);
    if (unread !== undefined) return { ...NOTHING, status: 'unreachable', errors: [`the store could not be read, ${unread}`.slice(0, MAX_TEXT)], warnings: [], reported: true };
    const verdict = verdictOf(report);
    // The end of the run stopped it, and no other limit, which comes sooner. What it could not read by then says nothing.
    const stopped = cut && Date.now() - start >= totalMs && report.rules.some(({ rule }) => rule === 'OST-CRL-002');
    if (!stopped || verdict.status === 'invalid') return verdict;
    return { ...verdict, status: 'valid', errors: [], warnings: [...verdict.warnings, ...verdict.errors].slice(0, MAX_LINES), files: false, missed: true };
  } catch (e) {
    return notChecked(`the validator gave no usable report, ${e.name}`, !started);
  } finally {
    if (folder) rmSync(folder, { recursive: true, force: true });
  }
};

// Runs the pinned validator once on a good store of one file, which is in its own tests. When that fails the fault is
// ours, and the run stops before it reads a Thing.
const FIXTURE = 'test/fixtures/store/thing=6875c9dc-b5ba-4461-9154-ea2770be9879';
export const selfTest = async (spec) => {
  const { status, errors, warnings, complete } = await checkStore(join(spec.validator, FIXTURE), spec);
  const wrong = [...errors, ...warnings];
  if (status === 'valid' && complete && wrong.length === 0) return;
  throw new Error(`opensensor-validator does not work here, so no Thing was read. ${wrong.join(', ')}`);
};

// The process of its own. It prints one line of JSON, short even when a rule has very many findings.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [folder, target, input] = process.argv.slice(2);
  const { thumbnail, options } = JSON.parse(input);
  const { EntryError, RULES, validate } = await import(pathToFileURL(join(folder, 'src/index.mjs')));
  let answer;
  try {
    answer = { report: summaryOf(await validate(target, options), RULES, thumbnail) };
  } catch (e) {
    answer = { [e instanceof EntryError ? 'unread' : 'thrown']: String(e?.message) };
  }
  process.stdout.write(JSON.stringify(answer));
}
