// The files a board writes for its own Thing, and what each one must be. The names are those of admit_object and probe_key in
// firmware/common/upload/ of opensensor-space-firmware, and FILE_NAME of stac-opensensor. A test compares them with the spec.
const DAY = 'year=20[2-9][0-9]/month=(?:0[1-9]|1[0-2])/day=(?:0[1-9]|[12][0-9]|3[01])';
const FILE = 'data_(?:[01][0-9]|2[0-3])(?:00|15|30|45)(?:_(?:0[2-9]|[1-9][0-9]))?';
const PROBE = '[0-9a-f]{32}-[1-9][0-9]{0,9}\\.json';
const KIB = 1024;

// What a file says wrong about itself, as the code of the answer. The board shows it, so it is one of these words.
export type Fault = 'DateInFuture' | 'InvalidItem' | 'InvalidCollection' | 'LicenseNotAllowed' | 'MovingThing' | 'PublicEndpointWrong';
// The Thing, where people read its files, and the time.
export type Place = { thing: string; platform: string; bucket: string; prefix: string; now: number };

export type Kind = {
  pattern: string;
  // The largest a board can write, from the firmware at b750dc4e. docs/hosting.md says how each one is found.
  bytes: number;
  type: string;
  // Written once. The board must send If-None-Match, so no key can replace a finished file.
  once: boolean;
  cache?: string;
  faultOf?: (body: Uint8Array, place: Place) => Fault | undefined;
};

const parse = (body: Uint8Array): any => {
  // A byte order mark stays in the text and is then no JSON, as for each reader after this one.
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(body)); } catch { return undefined; }
};

// One day ahead is the most for the day in a file name. All Things share the root Catalog, and it takes the latest date. A Collection
// has the end of its last file as its time, so it may be one day further, or the last file goes in and its Collection never does.
const DAY_MS = 24 * 60 * 60_000;
export const isAhead = (name: string, now: number) => {
  const [, year, month, day] = /year=(\d{4})\/month=(\d{2})\/day=(\d{2})\//.exec(name) ?? [];
  return year !== undefined && Date.UTC(Number(year), Number(month) - 1, Number(day)) > now + DAY_MS;
};

// A hosted place is for a Thing that stays where it is, since the files of a moving one show where a person was. Each File
// Item and the Collection say which it is. The Parquet file goes first, and its footer holds the same word as plain text in
// the JSON of the key "opensensor". So the text of the footer is searched, with no Parquet reader. A file with no footer
// passes here, since one damaged file must not stop a board. Its File Item is still looked at.
const parquetFault = (body: Uint8Array): Fault | undefined => {
  if (body.length < 12) return undefined;
  const length = new DataView(body.buffer, body.byteOffset).getUint32(body.length - 8, true);
  if (length > body.length - 12) return undefined;
  const footer = new TextDecoder('latin1').decode(body.subarray(body.length - 8 - length, body.length - 8));
  return /"mobility"\s*:\s*"moving"/.test(footer) ? 'MovingThing' : undefined;
};

const itemFault = (body: Uint8Array, { thing }: Place): Fault | undefined => {
  const item = parse(body);
  if (item?.type !== 'Feature' || item.collection !== thing) return 'InvalidItem';
  const mobility = item.properties?.['opensensor:mobility'];
  return mobility === 'fixed' ? undefined : mobility === 'moving' ? 'MovingThing' : 'InvalidItem';
};

const collectionFault = (body: Uint8Array, { thing, platform, bucket, prefix, now }: Place): Fault | undefined => {
  const collection = parse(body);
  if (collection?.type !== 'Collection' || collection.id !== thing) return 'InvalidCollection';
  if (collection.license !== 'CC-BY-4.0') return 'LicenseNotAllowed';
  const mobility = collection['opensensor:mobility'];
  if (mobility !== 'fixed') return mobility === 'moving' ? 'MovingThing' : 'InvalidCollection';
  const updated = typeof collection.updated === 'string' ? Date.parse(collection.updated) : Number.NaN;
  if (Number.isNaN(updated)) return 'InvalidCollection';
  if (updated > now + 2 * DAY_MS) return 'DateInFuture';
  // A board that does not know the public address names this Worker, where nobody can read. The glob and the store lead readers
  // to the data, so both must be the place this Worker writes to.
  const stores = Object.values(collection['storage:schemes'] ?? {}) as any[];
  const right = collection['partition:glob'] === `s3://${bucket}/${prefix}/thing=${thing}/year=*/month=*/day=*/*.parquet`
    && stores.length > 0 && stores.every((store) => store?.platform === platform && store.bucket === bucket);
  return right ? undefined : 'PublicEndpointWrong';
};

// The root and the year and month folders have a catalog.json, a README.md and an AGENTS.md of the catalog host. No pattern
// here takes one of those.
const KINDS: Kind[] = [
  { pattern: `thing=<id>/${DAY}/${FILE}\\.parquet`, bytes: 256 * KIB, type: 'application/vnd.apache.parquet', once: true, faultOf: parquetFault },
  { pattern: `thing=<id>/${DAY}/${FILE}\\.json`, bytes: 40 * KIB, type: 'application/geo+json', once: true, faultOf: itemFault },
  { pattern: 'thing=<id>/collection\\.json', bytes: 96 * KIB, type: 'application/json', once: false, cache: 'no-cache', faultOf: collectionFault },
  { pattern: 'thing=<id>/(?:README|AGENTS)\\.md', bytes: 24 * KIB, type: 'text/markdown; charset=utf-8', once: false, cache: 'no-cache' },
  { pattern: `_probe/thing=<id>/create/${PROBE}`, bytes: 256, type: 'application/json', once: true },
  { pattern: `_probe/thing=<id>/overwrite/${PROBE}`, bytes: 256, type: 'application/json', once: false },
];

// thing is a UUID that was checked, so it holds nothing a pattern reads.
export const kindOf = (thing: string, name: string) => KINDS.find(({ pattern }) => new RegExp(`^${pattern.replace('<id>', thing)}$`).test(name));

// The one spelling of a name in a path. A name has no other character that a board encodes.
export const encoded = (name: string) => name.replaceAll('=', '%3D');
