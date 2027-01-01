// The files a board writes for its own Thing, and what each one must be. The names are those of admit_object and probe_key in
// firmware/common/upload/ of opensensor-space-firmware, and FILE_NAME of stac-opensensor. A test compares them with the spec.
const DAY = 'year=20[2-9][0-9]/month=(?:0[1-9]|1[0-2])/day=(?:0[1-9]|[12][0-9]|3[01])';
const FILE = 'data_(?:[01][0-9]|2[0-3])(?:00|15|30|45)(?:_(?:0[2-9]|[1-9][0-9]))?';
const PROBE = '[0-9a-f]{32}-[1-9][0-9]{0,9}\\.json';
const KIB = 1024;

// What is wrong with a file, as the code of the answer. The board shows it, so it is one of these words, and stops there.
export type Fault = 'DateInFuture' | 'EntityTooLarge' | 'InvalidCollection' | 'InvalidFile' | 'InvalidItem' | 'LicenseNotAllowed' | 'MovingThing' | 'PublicEndpointWrong';
// The answer in place of that for a file that this place never takes, "Refused files" in PROFILE.md of stac-opensensor. A board that knows
// it goes on with its next file and does not offer this one again by itself. A board that does not know it stops, as at any other 400.
// passedOver of a Kind says for which faults. The Item of a refused data file is not sent, so an Item with a wrong date or mobility does not
// fit a file that was taken, and a person has to look at that. A Collection has none, so that no fault of a setting is passed over.
export const answerOf = (fault: Fault, { passedOver }: Kind) => {
  if (passedOver?.includes(fault)) return { status: 400, code: 'ObjectNotAccepted' };
  return { status: fault === 'EntityTooLarge' ? 413 : 400, code: fault };
};
// The Thing, where people read its files, the time, the start of the window in the name, and if the Thing may move at a time. Times are in ms.
export type Place = { thing: string; platform: string; bucket: string; prefix: string; now: number; start?: number; mayMove: (time?: number) => boolean };

export type Kind = {
  pattern: string;
  // The largest a board can write, from the firmware at b750dc4e. docs/hosting.md says how each one is found.
  bytes: number;
  type: string;
  // Written once. The board must send If-None-Match, so no key can replace a finished file.
  once: boolean;
  cache?: string;
  passedOver?: Fault[];
  faultOf?: (body: Uint8Array, place: Place) => Fault | undefined;
};

const parse = (body: Uint8Array): any => {
  // A byte order mark stays in the text and is then no JSON, as for each reader after this one.
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(body)); } catch { return undefined; }
};

// The start of the 15 minutes of a data file or its File Item. No row in it is older.
export const startOf = (name: string) => {
  const [, ...parts] = /year=(\d{4})\/month=(\d{2})\/day=(\d{2})\/data_(\d{2})(\d{2})/.exec(name) ?? [];
  const [year, month, day, hour, minute] = parts.map(Number);
  return parts.length > 0 ? Date.UTC(year, month - 1, day, hour, minute) : undefined;
};

// What a data file and its File Item share in their names. null for any other file, such as one that tests the place.
export const pairOf = (name: string) => (startOf(name) === undefined ? null : name.slice(name.indexOf('/') + 1, name.lastIndexOf('.')));

// One day ahead is the most for the day in a file name. So a file is refused only when it is a whole day ahead or more, and never for a
// clock that is some minutes off, also around midnight. That matters, since a board does not offer a refused file again by itself. All Things share
// the root Catalog, and it takes the latest date. A Collection has the end of its last file as its time, so it may be one day further, or
// the last file goes in and its Collection never does.
const DAY_MS = 24 * 60 * 60_000;
export const isAhead = (name: string, now: number) => {
  const start = startOf(name);
  return start !== undefined && start - (start % DAY_MS) > now + DAY_MS;
};

// From the time of a yes on, all files of that Thing wait, also the fixed ones, docs/hosting.md#files-that-come-too-early. The files of a day in UTC may
// come 24 hours after that day has ended. So this is the same moment for each of them and never earlier for a later file, and a board can leave out all
// that follow. undefined for a file that may come now. time is the start in the name of a file, or the end of the last file of a Collection.
export const waitsUntil = (time: number, since: number, now: number) => {
  const until = time - (time % DAY_MS) + 2 * DAY_MS;
  return time >= since && now < until ? until : undefined;
};
// The end of the last file that a Collection knows. It is asked only for one that was checked.
export const updatedOf = (body: Uint8Array) => Date.parse(parse(body).updated);

// The files of a moving Thing show where a person was. So they need the yes of its owner, which is one line in moving.json with the time
// from which it counts, docs/hosting.md. That is the start of a quarter of an hour, as for each window, so no file is partly before it.
export type Moving = Record<string, string>;
export const QUARTER_MS = 15 * 60_000;
// undefined when there is no yes. A list that is no object or a line that is not a right time is a fault of ours. It throws, which is a 503 and
// never a refusal for good.
export const movingSince = (moving: Moving, thing: string) => {
  if (Object.prototype.toString.call(moving) !== '[object Object]') throw new Error('moving.json is not an object');
  if (!Object.hasOwn(moving, thing)) return undefined;
  const since = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00Z$/.test(moving[thing]) ? Date.parse(moving[thing]) : Number.NaN;
  if (since % QUARTER_MS !== 0) throw new Error('moving.json has a line that is no quarter of an hour');
  return since;
};
export const mayMoveBy = (moving: Moving, thing: string) => (time?: number) => {
  const since = movingSince(moving, thing);
  return time !== undefined && since !== undefined && time >= since;
};

// The JSON that a board writes into the footer of each data file under the key "opensensor". It is searched by its bytes, with no Parquet
// reader. In front of the key and of its value are the mark of a text and its length, 7 bits in a byte with the lowest first.
const KEY = '\x18\x0aopensensor\x18';
const footerOf = (body: Uint8Array): any => {
  const text = new TextDecoder('latin1').decode(body);
  if (body.length < 12 || !text.startsWith('PAR1') || !text.endsWith('PAR1')) return undefined;
  const end = body.length - 8;
  const start = end - new DataView(body.buffer, body.byteOffset).getUint32(end, true);
  const at = start < 4 ? -1 : text.indexOf(KEY, start);
  if (at < 0) return undefined;
  let [from, length, unit] = [at + KEY.length, 0, 1];
  for (; body[from] > 127; from += 1, unit *= 128) length += (body[from] - 128) * unit;
  length += body[from] * unit;
  // A length that is wrong gives a text that is no JSON.
  return parse(body.subarray(from + 1, from + 1 + length));
};

// The Parquet file goes first, so it is the one that decides if a file of a moving Thing gets in. Each data file of a board says fixed or
// moving. One that says neither, or has no footer that can be read, is damaged and could be from a trip, so it stays out. So does one that
// names another Thing, since it would be public before its File Item is refused.
const parquetFault = (body: Uint8Array, { thing, start, mayMove }: Place): Fault | undefined => {
  const { id, mobility } = footerOf(body)?.thing ?? {};
  if (id !== thing) return 'InvalidFile';
  if (mobility === 'moving') return mayMove(start) ? undefined : 'MovingThing';
  return mobility === 'fixed' ? undefined : 'InvalidFile';
};

const itemFault = (body: Uint8Array, { thing, start, mayMove }: Place): Fault | undefined => {
  const item = parse(body);
  if (item?.type !== 'Feature' || item.collection !== thing) return 'InvalidItem';
  const mobility = item.properties?.['opensensor:mobility'];
  if (mobility === 'moving') return mayMove(start) ? undefined : 'MovingThing';
  return mobility === 'fixed' ? undefined : 'InvalidItem';
};

const collectionFault = (body: Uint8Array, { thing, platform, bucket, prefix, now, mayMove }: Place): Fault | undefined => {
  const collection = parse(body);
  if (collection?.type !== 'Collection' || collection.id !== thing) return 'InvalidCollection';
  if (collection.license !== 'CC-BY-4.0') return 'LicenseNotAllowed';
  const mobility = collection['opensensor:mobility'];
  // The time of its last file is not compared. A board can say moving before its first file of a trip, and a refusal here would stop it.
  if (mobility === 'moving' && !mayMove(now)) return 'MovingThing';
  if (mobility !== 'fixed' && mobility !== 'moving') return 'InvalidCollection';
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
  { pattern: `thing=<id>/${DAY}/${FILE}\\.parquet`, bytes: 256 * KIB, type: 'application/vnd.apache.parquet', once: true, passedOver: ['DateInFuture', 'EntityTooLarge', 'InvalidFile', 'MovingThing'], faultOf: parquetFault },
  { pattern: `thing=<id>/${DAY}/${FILE}\\.json`, bytes: 40 * KIB, type: 'application/geo+json', once: true, passedOver: ['EntityTooLarge'], faultOf: itemFault },
  { pattern: 'thing=<id>/collection\\.json', bytes: 96 * KIB, type: 'application/json', once: false, cache: 'no-cache', faultOf: collectionFault },
  { pattern: 'thing=<id>/(?:README|AGENTS)\\.md', bytes: 24 * KIB, type: 'text/markdown; charset=utf-8', once: false, cache: 'no-cache' },
  { pattern: `_probe/thing=<id>/create/${PROBE}`, bytes: 256, type: 'application/json', once: true },
  { pattern: `_probe/thing=<id>/overwrite/${PROBE}`, bytes: 256, type: 'application/json', once: false },
];

// A board reads an answer only after it has sent the whole file. When the connection ends before that, it takes it for a fault of the network
// and sends the same file again for ever. So a file that is refused by its name or its size is read first, up to this many bytes. The firmware
// can write no data file of more than about 600 kB and no File Item of more than 435,024 bytes, also with all 128 columns, docs/hosting.md.
export const DROPPED_BYTES = 1024 * KIB;

// thing is a UUID that was checked, so it holds nothing a pattern reads.
export const kindOf = (thing: string, name: string) => KINDS.find(({ pattern }) => new RegExp(`^${pattern.replace('<id>', thing)}$`).test(name));

// The one spelling of a name in a path. A name has no other character that a board encodes.
export const encoded = (name: string) => name.replaceAll('=', '%3D');
