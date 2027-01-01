// Whether a Thing is public already, so that nobody gets a key for the UUID of somebody else. The gateway looks into its own lists, and this looks at
// what everybody can read, the list of the registry and the folders of the stores. All questions are asked each time, so the time says little.
type Places = { REGISTRY: string; STORES: string[] };
const MAX_LIST = 8 * 1024 * 1024;

const read = async (url: string, limit: number, fetcher: typeof fetch) => {
  // A redirect is an answer of its own, and that one is not 200.
  const answer = await fetcher(url, { redirect: 'manual', signal: AbortSignal.timeout(8000) });
  if (answer.status !== 200) throw new Error('no list');
  const [parts, decoder] = [[] as string[], new TextDecoder()];
  let size = 0;
  for await (const chunk of answer.body ?? []) {
    size += chunk.length;
    if (size > limit) throw new Error('the list is too long');
    parts.push(decoder.decode(chunk, { stream: true }));
  }
  return parts.join('');
};

// It throws when one of them does not say, and then nobody gets a key. A text is searched and not read as JSON, since it can only find too much.
export const isKnown = async (thing: string, { REGISTRY, STORES }: Places, fetcher: typeof fetch) => {
  const registry = read(REGISTRY, MAX_LIST, fetcher).then((text) => {
    if (!text.startsWith('{') || !text.includes('"things"') || !text.trimEnd().endsWith('}')) throw new Error('not the list');
    return text.includes(thing);
  });
  const stores = STORES.map(async (store) => {
    const { origin, pathname } = new URL(store);
    const [, bucket, ...folder] = pathname.split('/');
    const text = await read(`${origin}/${bucket}?list-type=2&max-keys=1&prefix=${encodeURIComponent(`${folder.join('/')}/thing=${thing}/`)}`, 65_536, fetcher);
    if (!text.includes('<ListBucketResult') || !text.includes('</ListBucketResult>')) throw new Error('not a listing');
    return text.includes('<Key>');
  });
  return (await Promise.all([registry, ...stores])).includes(true);
};
