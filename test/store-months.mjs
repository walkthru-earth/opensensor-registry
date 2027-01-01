// A good store of one Thing with files in many months, written to a folder. Its Catalogs and guides are those that the
// code of the spec writes. Each data file is one of a board with other times and another boot id in its footer and in its
// File Item, so all that the check of a store reads fits. The rows are not changed, and that check does not read them.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const FILE = 'year=2026/month=12/day=23/data_0315';
const SLOT = Date.UTC(2026, 11, 23, 3, 15);
const pad = (n) => String(n).padStart(2, '0');
const long = (value) => {
  const bytes = Buffer.alloc(8);
  bytes.writeBigUInt64LE(BigInt(value));
  return bytes;
};
// Every place of a value gets one of the same length, so no offset in the file changes.
const swap = (bytes, from, to) => {
  let count = 0;
  for (let at = bytes.indexOf(from); at >= 0; at = bytes.indexOf(from, at + 1), count += 1) to.copy(bytes, at);
  if (count === 0 || from.length !== to.length) throw new Error('the data file of the fixture does not have the value that is to change');
};

// The newest month first, back from December 2026, as [folder, year, month].
export const monthsBack = (count) => Array.from({ length: count }, (_, n) => {
  const date = new Date(Date.UTC(2026, 11 - n, 1));
  return [`year=${date.getUTCFullYear()}/month=${pad(date.getUTCMonth() + 1)}`, date.getUTCFullYear(), date.getUTCMonth()];
});
// The path of file n of a month, without its ending. One for each 15 minutes from midnight of day 20 on, 96 in a day.
export const fileOf = (folder, n) => `${folder}/day=${20 + Math.floor(n / 96)}/data_${pad(Math.floor(n / 4) % 24)}${pad((n % 4) * 15)}`;

// source is the folder of the Thing in the fixtures. counts is a list with the number of files of each month, the newest first.
// The rows of the files that late names, by their path, are 15 minutes later than their name says. All else of them fits.
export const writeMonths = (at, source, { portolan }, counts, late = []) => {
  const read = (path) => readFileSync(join(source, path));
  const write = (path, value) => {
    mkdirSync(dirname(join(at, path)), { recursive: true });
    writeFileSync(join(at, path), typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value));
  };
  const data = read(`${FILE}.parquet`);
  const text = read(`${FILE}.json`).toString();
  const { start_datetime: start, end_datetime: end, 'opensensor:boot_id': boot } = JSON.parse(text).properties;
  const micros = (time) => BigInt(Date.parse(time)) * 1000n + BigInt(time.slice(23, 26));
  const items = [];
  for (const [m, [folder, year, month]] of monthsBack(counts.length).entries()) {
    for (let n = 0; n < counts[m]; n += 1) {
      const path = fileOf(folder, n);
      const slot = Date.UTC(year, month, 20, 0, (n + (late.includes(path) ? 1 : 0)) * 15);
      const moved = (time) => new Date(Date.parse(time) + slot - SLOT).toISOString().replace('Z', `${time.slice(23, 26)}Z`);
      const own = (0xab00000000000000n + BigInt(m * 1000 + n)).toString(16) + boot.slice(16);
      const bytes = Buffer.from(data);
      for (const time of [start, end]) swap(bytes, long(micros(time)), long(micros(moved(time))));
      swap(bytes, Buffer.from(boot), Buffer.from(own));
      swap(bytes, long(`0x${boot.slice(0, 16)}`), long(`0x${own.slice(0, 16)}`));
      const name = path.split('/').at(-1);
      const item = JSON.parse(text.replaceAll(start, moved(start)).replaceAll(end, moved(end)).replaceAll(boot, own)
        .replaceAll('2026-12-23_data_0315', `${year}-${pad(month + 1)}-${path.slice(-12, -10)}_${name}`).replaceAll('data_0315', name));
      write(`${path}.parquet`, bytes);
      write(`${path}.json`, item);
      items.push({ path: `${path}.json`, item });
    }
  }
  const times = items.map(({ item }) => item.properties);
  const collection = JSON.parse(read('collection.json').toString().replaceAll('https://data.source.coop', 'https://data.example.org'));
  collection.extent.temporal.interval[0][0] = times.map((t) => t.start_datetime).sort()[0];
  collection.updated = times.map((t) => t.end_datetime).sort().at(-1);
  const years = [...new Set(monthsBack(counts.length).map(([, year]) => year))].sort();
  collection.links = [...collection.links.filter((l) => l.rel !== 'child'),
    ...years.map((year) => ({ rel: 'child', href: `./year=${year}/catalog.json`, type: 'application/json', title: `Files of ${year}` }))];
  write('collection.json', collection);
  write('README.md', portolan.renderCollectionReadme(collection));
  write('AGENTS.md', portolan.renderCollectionAgents(collection));
  write('thumbnail.png', read('thumbnail.png'));
  for (const { path, catalog } of portolan.buildThingCatalogs(collection, items)) {
    write(path, catalog);
    write(path.replace('catalog.json', 'README.md'), portolan.renderCatalogReadme(catalog));
    write(path.replace('catalog.json', 'AGENTS.md'), portolan.renderCatalogAgents(catalog));
  }
};
