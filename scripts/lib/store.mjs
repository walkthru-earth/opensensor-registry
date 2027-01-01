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
  'OST-CRL-002': 'warning', // A limit of ours stopped the run. A good store that answers slowly can meet it
  'OST-CRL-003': 'info', // Older files were left out, as maxFiles asks
  'OST-CRL-008': 'warning', // Something is beyond a limit of the validator, which says nothing bad about it
  'OST-CRL-009': 'warning', // No data file was found. A new Thing, or no Catalog and no listing yet
  'OST-CRL-010': 'warning', // The validator met a value it does not expect, which is a gap in the validator
  'OST-CRL-011': 'warning', // A symbolic link or a special file, only in a local folder
  'OST-CRL-012': 'info', // Older months were left out, as maxMonths asks, or a year Catalog links a name that is no month
  'OST-NAM-004': 'warning', // Files that start more than one day after the check are not read. The clock of a board can be ahead
  'OST-PQT-015': 'info', // A file names another board template than the Collection, which is right after an update
};
const SEVERITIES = ['error', 'warning', 'info'];

// Who writes the document a finding is about, by its path. PROFILE.md of the spec has the table. Only a finding about a
// document of the board can mark a Thing. All others are a warning at most, whatever the rule.
//   board       collection.json with its README.md and AGENTS.md, the File Items and the Parquet files
//   host        the root, year and month Catalogs with their README.md and AGENTS.md, and items.parquet
//   thumbnail   the picture that the Collection names, which the host draws. The owner writes that name, so only a plain
//               image name in the folder of the Thing counts, which can never be the path of another document
//   store       no document, such as the listing, the whole run or a folder that is no part of the layout
const HOST = /^(catalog\.json|items\.parquet|year=\d{4}\/(month=\d{2}\/)?(catalog\.json|README\.md|AGENTS\.md))$/;
const PICTURE_LENGTH = 200;
const PICTURE = /^\.\/[A-Za-z0-9_-][A-Za-z0-9._-]*\.(png|jpg|jpeg|webp)$/;
const WRITERS = ['board', 'host', 'thumbnail', 'store'];
export const writerOf = (path, thumbnail) => {
  if (path === '' || path.endsWith('/') || path.startsWith('https://')) return 'store';
  if (HOST.test(path)) return 'host';
  return typeof thumbnail === 'string' && PICTURE.test(thumbnail) && thumbnail === `./${path}` ? 'thumbnail' : 'board';
};

// The validator starts no read after totalMs, and one that runs then ends within its own 20 seconds. So only a check
// that hangs is still there after graceMs and is killed. A listing of more than listNames names in one month is given up,
// and the links of the Catalogs then lead to the newest files.
// maxFiles is two full days of 96 files, one for each 15 minutes, and 8 more for further files of a window. A board sends its
// oldest file first, so what came since the last run is the newest by name too. 200 of them are enough for up
// to about 50 hours between two runs, so for one skipped run, and for a board that was offline for about a day.
// A store that needs 1.6 seconds for each answer has all 200 files read within totalMs with this concurrency. A test counts it.
// maxMonths has to reach the newest maxFiles files. They are of about two days, so they lie in at most two months. The third
// is for a month that has only a few, such as after a board was off. Each month costs about 4 reads more, also when its
// files are not needed, so the number is small.
export const STORE_LIMITS = { maxFiles: 200, maxMonths: 3, totalMs: 120_000, graceMs: 30_000, totalBytes: 64 * 1024 * 1024, concurrency: 8, listNames: 20_000 };
const [MAX_LINES, MAX_TEXT] = [20, 400];

// The rules that say something was not read. OST-LNK-005 says without a listing how far the Catalogs are behind. The host
// writes once a day, so more than two days mean that the newest files were not seen. Without a listing the validator asks
// only for the newest File Items, so one that is gone was not checked, nor was its Parquet file.
// OST-CRL-003 and OST-CRL-012 are not here. They name what the check was not asked to read, so all it was asked for can
// still have been read. OST-CRL-008 with no path or with a folder is about more names than the validator looks at, and none
// of these is a newest file that it found.
// OST-NAM-004 names files that start after the check. They are the newest ones by their names and were left out, so it counts
// also with a listing. It can also name a folder that has only Catalogs left, when the validator could not tell that.
// With listed false a full listing does not have the document. For a Catalog of the host that is a dead link, and the listing
// has led to the files without it. tried has the documents of the host whose own read failed. OST-CRL-008 can also name the
// first of many links that nobody looked at, and there may be File Items among those, so that one counts. A File Item
// counts too, since it can have come after the listing.
export const NOT_READ = ['OST-CRL-001', 'OST-CRL-002', 'OST-CRL-008', 'OST-CRL-009', 'OST-CRL-010', 'OST-CRL-011'];
const BEHIND_MS = 2 * 86_400_000;
const triedOf = (findings) => new Set(findings.filter(({ rule, path }) => rule === 'OST-CRL-001' && writerOf(path) === 'host').map(({ path }) => path));
const missed = ({ rule, path, expected, actual, listed }, { thumbnail, listing, tried }) => {
  if (rule === 'OST-NAM-004') return true;
  if (['OST-CRL-001', 'OST-CRL-008'].includes(rule) && listed === false && tried.has(path)) return false;
  if (rule === 'OST-LNK-001') return listing !== true && writerOf(path) === 'board';
  if (rule === 'OST-LNK-005') return !(Date.parse(expected) - Date.parse(actual) <= BEHIND_MS);
  if (rule === 'OST-CRL-008' && writerOf(path) === 'store') return false;
  return NOT_READ.includes(rule) && writerOf(path, thumbnail) !== 'thumbnail';
};

// Whether a finding keeps a mark that is already there. A mark ends when a check ran to its end and all that the board
// wrote and the check asked for was read and is good. So these keep it, and no other rule does.
//   OST-CRL-002        the check did not run to its end
//   OST-LNK-001        on collection.json, which was gone when the check read it, so what it says was not checked
//   OST-CRL-001, 008   a document of the board was not read, or not in full. One of the host, the picture or a listing is
//                      not from the board
//   OST-CRL-010        a check of what the board wrote stopped halfway, also one over all files, which has no path
//   OST-CRL-011        only in a local folder, like 001
// OST-CRL-009 says that there is no data, OST-LNK-001 on any other document that a Catalog of the host links what is
// gone, and OST-LNK-005 that the host is behind. None of them is about something the board wrote wrongly.
const keepsMark = ({ rule, path }, writer) => {
  if (rule === 'OST-CRL-002') return true;
  if (rule === 'OST-LNK-001') return path === 'collection.json';
  return rule === 'OST-CRL-010' ? ['board', 'store'].includes(writer) : writer === 'board' && ['OST-CRL-001', 'OST-CRL-008', 'OST-CRL-011'].includes(rule);
};

// Whether a check found no data file since a Catalog or the listing that leads to them could not be read, while it says
// that there is more which it did not look at. That says nothing about the files, so it keeps a mark too. A full listing
// shows by itself that the months hold no file, and so does a Catalog that was read. Then the host decides nothing.
// When all files start after the check, nothing that the board wrote in them was read, with a listing too.
const LEFT_OUT = ['OST-CRL-003', 'OST-CRL-012'];
const sawNothing = (findings, counts, listing) => counts.data_files === 0 && (findings.some(({ rule }) => rule === 'OST-NAM-004') || (listing !== true
  && findings.some(({ rule, path }) => LEFT_OUT.includes(rule) || (rule === 'OST-CRL-008' && path === ''))
  && findings.some(({ rule, path }) => ['OST-CRL-001', 'OST-CRL-008'].includes(rule) && (path === '' || (HOST.test(path) && path.endsWith('/catalog.json'))))));

// How many File Items were read together with their Parquet file. The report does not count these, so there are two ways,
// and the larger one is taken. In a rare race one counts a pair where there is none. That can only miss or end
// unreachable, never set or end invalid, and the store still counts as not checked in full.
//   byData    the Parquet files that were read, less those with no File Item that was read. A dead link that was not
//             looked at with its Parquet file is taken off too, although nothing was counted for it
//   byItems   the File Items that were read, less those whose Parquet file was not. A Parquet file that has no File Item
//             and was not read is taken off too. When the time ends between the two reads no finding says so, so it is
//             never more than the Parquet files that have a File Item
const NO_ITEM = ['OST-CRL-001', 'OST-CRL-008', 'OST-DOC-001'];
const NO_DATA = ['OST-CRL-001', 'OST-CRL-008', 'OST-PQT-001'];
const pairsOf = (findings, counts) => {
  const stems = (end, rules) => new Set(findings.filter(({ rule, path }) => rules.includes(rule) && path.endsWith(`.${end}`) && writerOf(path) === 'board')
    .map(({ path }) => path.slice(0, -end.length - 1)));
  const [noItem, noData, single] = [stems('json', NO_ITEM), stems('parquet', NO_DATA), stems('parquet', ['OST-PAR-002', 'OST-PAR-003'])];
  const byData = counts.data_files - noItem.union(single).difference(noData).size;
  const byItems = counts.items - stems('json', ['OST-PAR-001']).union(noData).difference(noItem).size;
  return Math.max(byData, Math.min(byItems, counts.data_files - single.size));
};

// What a run on the folder of a Thing found, which may have no Collection yet. This is the only place that reads the member thing of a report.
//   good    files is good, and the Collection is right or not there yet
//   faults  files is fault, or the Collection is wrong beside files that were all checked
//   open    everything else. A gap says that something was not checked, so it changes nothing. A report that lacks a word never makes a Thing good
export const FOLDER_WORDS = { collection: ['missing', 'pass', 'fail', 'incomplete'], files: ['good', 'fault', 'gap', 'none'] };
const FOLDER_RESULTS = ['good', 'faults', 'open'];
export const folderOf = ({ collection, files }) => {
  const isFault = files === 'fault' || (collection === 'fail' && ['good', 'none'].includes(files));
  const isGood = files === 'good' && ['missing', 'pass'].includes(collection);
  return { isMissing: collection === 'missing', files: FOLDER_WORDS.files.includes(files) ? files : undefined, result: isFault ? 'faults' : isGood ? 'good' : 'open' };
};

// A report of the validator in a few entries, one for each rule and writer, with how often and the first place.
// The report leaves findings out above a limit for each rule and kind of document, and those count for the entry of that writer.
// Its kind board is also the one of a finding that is about no document, so such a rule can have no entry of the board.
// cell and cellEnd are those of the last stay of a fixed Thing, from the File Items that were read. The run is on one Thing,
// so it has one place at most. placeOf says whether it is where the Thing is now. noFile says that nothing failed on the way
// to the files, so when there is no cell no file has one. A dead link to a File Item is no failed read, its file is gone.
export const summaryOf = ({ findings, findings_left_out: more = {}, counts, listing, places = [], thing }, RULES, thumbnail) => {
  // A full listing with no data file, or only with some that start after the check. Then only a Catalog of the host names a
  // File Item that the validator asks for.
  // Some stores answer 403 for one that its owner deleted, which is no failed read of a document of the board. All other
  // rules stay with the board, such as those on a wrong name or on a File Item that came after the listing.
  const isEmpty = listing === true && findings.some(({ rule }) => rule === 'OST-CRL-009');
  // The same for a File Item that starts after the check and that the listing does not have. Only a Catalog left over by the
  // host names it, and the check would not read it if it was there.
  const ahead = findings.filter(({ rule }) => rule === 'OST-NAM-004').map(({ path }) => path.replace(/\.parquet$/, ''));
  const isLeftover = ({ path, listed }) => listed === false && ahead.some((start) => path.startsWith(start));
  const writerIn = (f) => (['OST-CRL-001', 'OST-CRL-008'].includes(f.rule) && f.path.includes('/day=') && (isEmpty || isLeftover(f)) ? 'host' : writerOf(f.path, thumbnail));
  const tried = triedOf(findings);
  const settled = !sawNothing(findings, counts, listing) && !findings.some((f) => keepsMark(f, writerIn(f)));
  const isHeld = (f) => !['OST-CRL-009', 'OST-LNK-001'].includes(f.rule) && missed(f, { thumbnail, listing, tried });
  const rules = new Map();
  for (const finding of findings) {
    const { rule, severity, path, message } = finding;
    const writer = writerIn(finding);
    const key = `${rule} ${writer}`;
    const known = rules.get(key);
    if (known) known.count += 1;
    else rules.set(key, { rule, writer, severity, title: RULES.get(rule)?.title, count: 1, path, message });
  }
  for (const [rule, kinds] of Object.entries(more)) {
    for (const [kind, count] of Object.entries(kinds)) (rules.get(`${rule} ${kind}`) ?? [...rules.values()].find((r) => r.rule === rule)).count += count;
  }
  return {
    rules: [...rules.values()], pairs: pairsOf(findings, counts), complete: counts.data_files > 0 && !findings.some((f) => missed(f, { thumbnail, listing, tried })),
    settled, noFile: settled && (isEmpty || !findings.some(isHeld)),
    cell: places[0]?.stays.at(-1)?.grid_code, cellEnd: places[0]?.stays.at(-1)?.end,
    ...(thing ? { folder: folderOf(thing) } : {}),
  };
};

const levelOf = ({ rule, severity, writer }, pairs) => {
  if (!SEVERITIES.includes(severity) || !WRITERS.includes(writer)) throw new Error('an entry of the report has an unknown form');
  const level = Object.hasOwn(POLICY, rule) ? POLICY[rule] : severity;
  if (level === 'unreachable' && pairs > 0) return 'warning';
  return writer !== 'board' && ['error', 'unreachable'].includes(level) ? 'warning' : level;
};

// A board sends a data file, then its File Item and then the Collection. So a check that meets an upload finds the first without the second, or a
// Collection that is behind. Both are right some seconds later. onItsWay names that file when nothing else is wrong, and checkThings looks again.
const onItsWayOf = (levels) => {
  const broken = levels.filter(({ level }) => level === 'error');
  const [only] = broken;
  if (broken.length === 1 && only.rule === 'OST-PAR-002' && only.count === 1) return only.path;
  return broken.length === 0 && levels.some(({ rule, path }) => rule === 'OST-CRL-008' && path === 'collection.json') ? 'collection.json' : null;
};
// The time in which a board tries again by itself, from the end of the window of a file. The validator gives a Collection the same time. It holds in both
// directions, since a file whose name lies hours ahead is no new one either.
const YOUNG_MS = 30 * 60_000;
const WINDOW_MS = 15 * 60_000;
const isYoung = (path, now) => {
  const [, ...parts] = /^year=(\d{4})\/month=(\d{2})\/day=(\d{2})\/data_(\d{2})(\d{2})/.exec(path) ?? [];
  const [year, month, day, hour, minute] = parts.map(Number);
  return parts.length > 0 && Math.abs(now - Date.UTC(year, month - 1, day, hour, minute) - WINDOW_MS) < YOUNG_MS;
};
// A data file with no File Item marks its Thing only when the look before, in seen, found the same one and the board had its time. A board that
// catches up sends one pair after the other, so another file in the second look is none that was left alone. Until then it is a warning. It sets no
// mark, ends none and is no good check.
export const unlessOnItsWay = (verdict, { seen, now = Date.now() } = {}) => {
  const { onItsWay: path, status, errors, warnings, folder } = verdict;
  if (!path || status !== 'invalid' || (path === seen && !isYoung(path, now))) return verdict;
  return {
    ...verdict, status: 'valid', errors: [], warnings: ['the board was sending its newest file', ...errors, ...warnings].slice(0, MAX_LINES),
    complete: false, settled: false, ...(folder ? { folder: { ...folder, result: 'open' } } : {}),
  };
};

// complete says that the newest files were found and read, whatever is wrong with them. The others are for the mark of a
// Thing, see carry in history.mjs.
//   read      a File Item was read together with its Parquet file
//   settled   the check ran to its end and read all that it asked for of what the board wrote. What it was not asked to
//             read, such as older months, does not count, see sawNothing
//   missed    the run had no time for the check, or could not start it
//   reported  the validator gave a report
// cell, cellEnd and noFile are those of summaryOf. folder is there only for a run on a folder, see folderOf.
export const verdictOf = ({ rules, pairs, complete, settled, cell, cellEnd, noFile, folder }) => {
  if (typeof complete !== 'boolean') throw new Error('the report does not say whether it is complete');
  if (folder && !FOLDER_RESULTS.includes(folder.result)) throw new Error('the report says nothing usable about the folder');
  const levels = rules.map((r) => ({ ...r, level: levelOf(r, pairs) }));
  const lines = (level) => levels.filter((f) => f.level === level)
    .map(({ rule, title, count, path, message }) => `${rule} ${title}, ${count} found, first ${path || 'the store'}, ${message}`.slice(0, MAX_TEXT));
  const [broken, unread] = [lines('error'), lines('unreachable')];
  return {
    status: broken.length > 0 ? 'invalid' : unread.length > 0 ? 'unreachable' : 'valid',
    errors: [...broken, ...unread].slice(0, MAX_LINES),
    // First, so that a cut never takes it away.
    warnings: [...(complete ? [] : ['the store was not checked in full']), ...lines('warning')].slice(0, MAX_LINES),
    complete, read: pairs > 0, settled: settled === true, missed: false, reported: true, cell: cell ?? null, cellEnd: cellEnd ?? null, noFile: noFile === true, onItsWay: onItsWayOf(levels), ...(folder ? { folder } : {}),
  };
};

// Where a fixed Thing is now, as { known, cell }. updated is that of its Collection, the end of the last file that the board
// sent. When the newest files were not read, the last stay can be an old place. So its cell counts only when the check
// found and read them, or when the stay goes on to updated. With known false the check does not say where the Thing is. No
// cell with known true means that no file names one, such as when the owner deleted them. A store with no listing is complete
// too while its Catalogs are up to BEHIND_MS late, so there a new cell can come that much later.
export const placeOf = ({ complete, noFile, cell, cellEnd }, updated, { canonical }) => {
  if (!cell) return { known: noFile === true, cell: null };
  const known = complete === true || canonical.microsOf(cellEnd) >= canonical.microsOf(updated);
  return { known, cell: known ? cell : null };
};

// The check gave no result. It never marks a Thing, and it never clears a mark, see carry in history.mjs. missed says
// that the run had no time for the check or could not start it. No document can cause that, since checkStore bounds what
// the process gets. A check that started and then failed or ran out of the time for one Thing is not missed.
const NOTHING = { complete: false, read: false, settled: false, missed: false, reported: false, cell: null, cellEnd: null, noFile: false };
export const notChecked = (why, missed = false) => ({
  ...NOTHING, status: 'valid', errors: [], warnings: [`the store was not checked, ${why}`.slice(0, MAX_TEXT)], missed,
});

// Runs the validator in a process of its own, with no variable of this one but PATH and a working folder of its own. So a
// throw, a hang or a document that fills the memory ends that process only. It never throws.
// bucket is the address of the bucket, for the folder of a Thing that may have no Collection yet. A pinned validator that does not know such a folder
// checks it as any other. mode is that of the validator, and deep reads the rows too. Without one it reads the footers only.
export const checkStore = async (target, spec, { deadline = Infinity, limits = {}, thumbnail, bucket, mode } = {}) => {
  const { graceMs, maxFiles, maxMonths, ...given } = { ...STORE_LIMITS, ...limits };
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
    const input = JSON.stringify({ thumbnail: picture, bucket, options: { mode, maxFiles, maxMonths, limits: { ...given, totalMs } } });
    const { error, stdout } = await new Promise((done) => {
      execFile(process.execPath, ['--max-old-space-size=512', fileURLToPath(import.meta.url), spec.validator, target, input], {
        cwd: folder, timeout: totalMs + graceMs, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024, env: { PATH: process.env.PATH },
      }, (e, out) => done({ error: e, stdout: out }));
    });
    started = !error?.syscall?.startsWith('spawn');
    if (error) return notChecked(`the validator stopped with ${error.code ?? error.signal}`, !started || (cut && error.killed === true));
    const { report, unread, thrown } = JSON.parse(stdout);
    if (thrown !== undefined) return notChecked(`the validator failed, ${thrown}`);
    // Whether the end of the run stopped it. Any other limit comes sooner.
    const late = cut && Date.now() - start >= totalMs;
    if (unread !== undefined && late) return notChecked('the time for this run was used up', true);
    if (unread !== undefined) return { ...NOTHING, status: 'unreachable', errors: [`the store could not be read, ${unread}`.slice(0, MAX_TEXT)], warnings: [], reported: true };
    const verdict = verdictOf(report);
    // What it could not read by the end of the run says nothing.
    const stopped = late && report.rules.some(({ rule }) => rule === 'OST-CRL-002');
    if (!stopped || verdict.status === 'invalid') return verdict;
    return { ...verdict, status: 'valid', errors: [], warnings: [...verdict.warnings, ...verdict.errors].slice(0, MAX_LINES), missed: true };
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
  const { thumbnail, bucket, options } = JSON.parse(input);
  const { EntryError, RULES, validate } = await import(pathToFileURL(join(folder, 'src/index.mjs')));
  let answer;
  try {
    // The rule for a Collection that is not there yet came together with the two options.
    const folderOptions = bucket && RULES.has('OST-COL-010') ? { thing: true, bucket } : {};
    answer = { report: summaryOf(await validate(target, { ...options, ...folderOptions }), RULES, thumbnail) };
  } catch (e) {
    answer = { [e instanceof EntryError ? 'unread' : 'thrown']: String(e?.message) };
  }
  process.stdout.write(JSON.stringify(answer));
}
