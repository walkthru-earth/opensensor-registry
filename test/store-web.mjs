// A web store for tests, made from a folder. It has the place of fetch, also in the process of a store check.
//   root      the folder that https://data.example.org/walkthru-earth/opensensor-space/dev/ shows
//   busy      the HTTP status of a path that cannot be read now, or of every path with the key *
//   missing   the HTTP status of a missing object, 403 for a store that lets nobody list it
//   listing   false when nobody may list it, or the number of names of an old and very long listing
//   asked     a list that gets each path that is read
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const BUCKET = 'https://data.example.org/walkthru-earth';
const PREFIX = 'opensensor-space/dev/';
export const BASE = `${BUCKET}/${PREFIX}`;

export const webFetcher = ({ root, busy = {}, missing = 404, listing = true, asked = [] }) => {
  const page = (query) => {
    const prefix = query.get('prefix');
    const entry = (key, size) => `<Contents><Key>${key}</Key><Size>${size}</Size></Contents>`;
    if (typeof listing === 'number') {
      const from = Number(query.get('continuation-token') ?? 0);
      const names = Array.from({ length: Math.min(1000, listing - from) }, (_, n) => entry(`${prefix}year=2020/month=01/day=01/data_0000_${from + n}.json`, 1));
      const more = from + 1000 < listing;
      return `<ListBucketResult><IsTruncated>${more}</IsTruncated>${more ? `<NextContinuationToken>${from + 1000}</NextContinuationToken>` : ''}${names.join('')}</ListBucketResult>`;
    }
    const at = join(root, prefix.slice(PREFIX.length));
    const names = readdirSync(at, { recursive: true }).filter((name) => lstatSync(join(at, name)).isFile());
    return `<ListBucketResult><IsTruncated>false</IsTruncated>${names.map((name) => entry(prefix + name, lstatSync(join(at, name)).size)).join('')}</ListBucketResult>`;
  };
  return async (url, { headers = {} } = {}) => {
    const isListing = url.startsWith(`${BUCKET}?`);
    const path = isListing ? 'listing' : url.slice(BASE.length);
    asked.push(path);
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
