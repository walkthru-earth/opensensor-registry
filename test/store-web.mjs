// A web store for tests, made from a folder. It has the place of fetch, also in the process of a store check.
//   root      the folder that https://data.example.org/walkthru-earth/opensensor-space/dev/ shows
//   busy      the HTTP status of a path that cannot be read now, or of every path with the key *
//   missing   the HTTP status of a missing object, 403 for a store that lets nobody list it
//   listing   false when nobody may list it
//   more      { folder, count }, so many names of a folder of the Thing that only the listing has
//   hidden    the start of paths of the Thing that came after the listing, so it does not have them
//   uploaded  when each path of the Thing was sent, in ms, or one time for all. Without it the store does not say
//   delay     how long each answer takes, in ms
//   asked     a list that gets each path that is read
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const BUCKET = 'https://data.example.org/walkthru-earth';
const PREFIX = 'opensensor-space/dev/';
export const BASE = `${BUCKET}/${PREFIX}`;

const PAGE = 1000;
export const webFetcher = ({ root, busy = {}, missing = 404, listing = true, more, hidden = [], uploaded, delay = 0, asked = [] }) => {
  const sentAt = (path) => (typeof uploaded === 'object' ? uploaded[path] : uploaded);
  // The names of a listing in pieces, so that a very long one is never built in full.
  const namesOf = (prefix) => {
    const thing = prefix.slice(PREFIX.length).split('/')[0];
    const names = readdirSync(join(root, thing), { recursive: true }).filter((name) => lstatSync(join(root, thing, name)).isFile()).map((name) => `${PREFIX}${thing}/${name}`);
    return { names: names.filter((name) => name.startsWith(prefix) && !hidden.some((start) => name.startsWith(`${PREFIX}${thing}/${start}`))).sort(), extra: more && `${PREFIX}${thing}/${more.folder}/` };
  };
  const page = (query) => {
    const prefix = query.get('prefix');
    const { names, extra } = namesOf(prefix);
    const count = extra?.startsWith(prefix) ? more.count : 0;
    const size = (key) => lstatSync(join(root, key.slice(PREFIX.length))).size;
    const entry = (key, bytes) => {
      const at = sentAt(key.slice(PREFIX.length).replace(/^[^/]*\//, ''));
      return `<Contents><Key>${key}</Key>${at === undefined ? '' : `<LastModified>${new Date(at).toISOString()}</LastModified>`}<Size>${bytes}</Size></Contents>`;
    };
    if (query.has('delimiter')) {
      const inside = [...names, ...(count > 0 ? [`${extra}x`] : [])].map((name) => name.slice(prefix.length));
      const folders = new Set(inside.filter((name) => name.includes('/')).map((name) => name.split('/')[0]));
      return `<ListBucketResult><IsTruncated>false</IsTruncated>${inside.filter((name) => !name.includes('/')).map((name) => entry(prefix + name, size(prefix + name))).join('')}${[...folders].map((name) => `<CommonPrefixes><Prefix>${prefix}${name}/</Prefix></CommonPrefixes>`).join('')}</ListBucketResult>`;
    }
    const from = Number(query.get('continuation-token') ?? 0);
    const to = Math.min(from + PAGE, names.length + count);
    const lines = Array.from({ length: to - from }, (_, n) => (from + n < count ? entry(`${extra}data_0000_${from + n + 1}.json`, 1) : entry(names[from + n - count], size(names[from + n - count]))));
    const isCut = to < names.length + count;
    return `<ListBucketResult><IsTruncated>${isCut}</IsTruncated>${isCut ? `<NextContinuationToken>${to}</NextContinuationToken>` : ''}${lines.join('')}</ListBucketResult>`;
  };
  return async (url, { headers = {} } = {}) => {
    const isListing = url.startsWith(`${BUCKET}?`);
    const path = isListing ? 'listing' : url.slice(BASE.length);
    asked.push(path);
    if (delay > 0) await new Promise((done) => { setTimeout(done, delay); });
    const status = busy[path.replace(/^thing=[^/]*\//, '')] ?? busy['*'];
    if (status) return new Response('busy', { status });
    if (isListing) return listing === false ? new Response('no', { status: 403 }) : new Response(page(new URL(url).searchParams));
    if (!existsSync(join(root, path))) return new Response('', { status: missing });
    const bytes = readFileSync(join(root, path));
    const last = Number(/^bytes=-(\d+)$/.exec(headers.range ?? '')?.[1]);
    if (!last) return new Response(bytes);
    const from = Math.max(0, bytes.length - last);
    return new Response(bytes.subarray(from), { status: 206, headers: { 'content-range': `bytes ${from}-${bytes.length - 1}/${bytes.length}` } });
  };
};
