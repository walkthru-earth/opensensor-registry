// No text that an owner typed stands in the public log of the hosted check. The findings are those of the pinned validator on a store with a marker word.
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { checkThing } from '../scripts/lib/collection.mjs';
import { linesOf } from '../scripts/lib/hosted.mjs';
import { plainLine, ruleOf } from '../scripts/lib/neutral.mjs';
import { loadSpec } from '../scripts/lib/spec.mjs';
import { NOT_READ, STORE_LIMITS, notChecked, summaryOf, verdictOf } from '../scripts/lib/store.mjs';
import { readerOf } from '../scripts/previews.mjs';
import { BASE, webFetcher } from './store-web.mjs';

const spec = await loadSpec();
const real = await import(join(spec.validator, 'src/index.mjs'));
const THING = 'thing=c89980f8-6bf1-4f99-b7ac-3ba7d46b85b0';
const MONTH = 'year=2026/month=12';
const WORD = 'Badword';
const scratch = mkdtempSync(join(tmpdir(), 'registry-neutral-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

const reportOf = async () => {
  const at = join(scratch, THING);
  cpSync(join(spec.validator, 'test/fixtures/store', THING), at, { recursive: true });
  const change = (name, edit) => writeFileSync(join(at, name), edit(readFileSync(join(at, name), 'utf8')));
  const json = (name, edit) => change(name, (text) => { const doc = JSON.parse(text); edit(doc); return JSON.stringify(doc); });
  json(`${MONTH}/day=23/data_0315.json`, (d) => { d.id = `${WORD}, 1 found, first ${WORD}`; d[WORD] = 1; d.assets[WORD] = { href: `./${WORD}` }; });
  json(`${MONTH}/day=23/data_0300.json`, (d) => { d.properties[WORD] = WORD; });
  json('collection.json', (d) => { d.title = WORD; d[WORD] = WORD; d.links.push({ rel: 'item', href: `./${WORD}.json`, title: WORD }); });
  json(`${MONTH}/catalog.json`, (d) => { d.title = WORD; d.links.push({ rel: 'item', href: `./${WORD}.json` }); });
  change(`${MONTH}/README.md`, (text) => `# ${WORD}\n${text}`);
  writeFileSync(join(at, MONTH, `${WORD}.json`), '{}');
  const { maxFiles, maxMonths, graceMs, ...limits } = STORE_LIMITS;
  return real.validate(`${BASE}${THING}/collection.json`, { maxFiles, maxMonths, mode: 'deep', now: '2026-12-26T02:50:00.000Z', limits: { ...limits, waitMs: 1 }, fetcher: webFetcher({ root: scratch }) });
};

test('the log has the rule, its title, how often and the file, and no text of the owner', async () => {
  const { errors, warnings } = verdictOf(summaryOf(await reportOf(), real.RULES, './thumbnail.png'));
  // The findings do repeat the word, so the test would see it.
  const count = (lines) => lines.filter((line) => line.includes(WORD)).length;
  assert.ok(count(errors) >= 2 && count(warnings) >= 1, [...errors, ...warnings].join('\n'));
  for (const result of [undefined, 'faults']) {
    const lines = linesOf({ id: THING.slice(6), status: 'invalid', errors, warnings, result, late: false, isWaiting: false });
    assert.equal(lines.length, 1 + errors.length + (result ? 0 : warnings.length));
    assert.doesNotMatch(lines.join('\n'), new RegExp(WORD, 'i'));
    assert.match(lines.join('\n'), /^ {2}invalid, OST-ITM-\d{3} [A-Z][^\n]+, \d+ found, first year=2026\/month=12\/day=23\/data_03(00|15)\.json$/m);
  }
});

test('each rule keeps its title, and a path counts only when it is one of the layout', () => {
  assert.ok(real.RULES.size > 50 && NOT_READ.length > 0);
  for (const [rule, { title }] of real.RULES) {
    const start = `${rule} ${title}, 12 found, first `;
    assert.equal(plainLine(`${start}collection.json, ${WORD}`), `${start}collection.json`);
    assert.equal(ruleOf(`${start}x, y`), rule);
    assert.equal(ruleOf(rule), rule);
  }
  const start = 'OST-ITM-002 A title, with a comma, 3 found, first ';
  for (const path of ['the store', 'collection.json', 'README.md', 'items.parquet', 'thumbnail.png', 'year=2026/catalog.json', 'year=2026/month=12/', 'year=2026/month=12/AGENTS.md', 'year=2026/month=12/day=23', 'year=2026/month=12/day=23/data_0315_02.parquet']) {
    assert.equal(plainLine(`${start}${path}, ${WORD}, 1 found, first ${WORD}, x`), `${start}${path}`);
  }
  for (const path of [WORD, `${WORD}.json`, `year=2026/${WORD}/catalog.json`, `year=2026/month=12/day=23/${WORD}.json`, `collection.json${WORD}`, `https://${WORD}.example/collection.json`, '']) assert.equal(plainLine(`${start}${path}, x`), `${start}another path`);
  // A line that was cut keeps its rule.
  assert.equal(plainLine(`OST-ITM-002 A title, 3 fou`), 'OST-ITM-002, with no more in this log');
});

test('a text of our own stays without what comes after it, and each other one goes', () => {
  assert.equal(plainLine('the store was not checked in full'), 'the store was not checked in full');
  assert.equal(plainLine(notChecked(`the validator failed, ${WORD}`).warnings[0]), 'the store was not checked');
  assert.equal(plainLine(`the store could not be read, ${WORD}`), 'the store could not be read');
  for (const line of [WORD, `/title ${WORD}`, `HTTP 404 ${WORD}`, `${WORD}, HTTP 404`, `https://data.example.org/${WORD} x/collection.json, HTTP 404`, `no answer, ${WORD} x`, `the document has more than 5 values ${WORD}`, `the store was not checked ${WORD}`, `x\nOST-ITM-002 ${WORD}`]) assert.equal(plainLine(line), 'collection.json, with no more in this log');
});

test('a cause that the registry finds itself is in the log, and the address and the texts of the owner are not', async () => {
  const MOVING = '7c1e4b9a-3d52-4f86-a0b7-e9d2c5f81a46';
  const doc = { ...JSON.parse(readFileSync(join(spec.folder, 'examples', `thing=${MOVING}`, 'collection.json'), 'utf8')), title: WORD };
  const url = `https://data.source.coop/walkthru-earth/opensensor-space/dev/thing=${MOVING}/collection.json`;
  const logOf = async (answer, more) => {
    const { status, errors, warnings } = await checkThing({ name: null, id: MOVING, entry: { collection: url }, errors: [] }, spec, {
      tries: 1, lists: { hosted: { [MOVING]: 1 }, moving: {} }, store: async () => assert.fail('no check of the store'), fetcher: async () => (answer instanceof Response ? answer : Response.json(answer)), ...more,
    });
    const [, ...lines] = linesOf({ id: MOVING, status, errors, warnings, result: undefined, late: false, isWaiting: false });
    assert.doesNotMatch(lines.join('\n'), new RegExp(WORD, 'i'));
    return lines.join('\n');
  };
  const free = { lists: { hosted: {}, moving: {} } };
  for (const [want, answer, more] of [
    ['invalid, collection.json, the Thing moves, and the shared place has no yes of its owner for that, see docs/hosting.md#a-sensor-that-moves', doc],
    ['invalid, collection.json, a list or an object of the document has more than 1000 items', { ...doc, keywords: Array(1001).fill(WORD) }],
    ['invalid, collection.json, the document has more than 20 values', doc, { checkLimits: { values: 20 } }],
    ['invalid, collection.json, the checks of the document took longer than 0.001 seconds', doc, { ...free, checkLimits: { ms: 1 } }],
    ['invalid, collection.json, the document is not a STAC Collection', { type: WORD }],
    ['invalid, collection.json, a Collection has no features', { ...doc, features: [WORD] }],
    ['invalid, collection.json, stac_version is not 1.1.0', { ...doc, stac_version: WORD }],
    ['unreachable, collection.json, HTTP 503', new Response(WORD, { status: 503 })],
    ['unreachable, collection.json, no answer, ECONNRESET', undefined, { fetcher: async () => { throw Object.assign(new TypeError(WORD), { cause: { code: 'ECONNRESET' } }); } }],
    ['invalid, collection.json, it is larger than 1048576 bytes', new Response(WORD.repeat(200_000))],
    ['invalid, collection.json, it redirects to no valid address', new Response('', { status: 302 })],
    ['unread, collection.json, not read, the time for this run was used up', doc, { deadline: 0 }],
    // The text of a parser and of a schema can have words of the document.
    ['invalid, collection.json, with no more in this log', new Response(`${WORD} {`)],
    ['invalid, collection.json, with no more in this log', { ...doc, stac_extensions: [`https://${WORD}.example`] }, free],
  ]) assert.match(await logOf(answer, more), new RegExp(`^ {2}${want.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'm'), want);
});

test('a document that is no JSON is not repeated in a note about a map preview', async () => {
  const read = readerOf('https://data.example.org/net', scratch, { waitMs: 1, fetcher: async () => new Response(`${WORD} {`) });
  await assert.rejects(read('x/collection.json'), (e) => e.message === 'a document is no JSON');
});
