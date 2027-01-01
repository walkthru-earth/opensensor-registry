// Whether a Thing is public already, so that nobody gets a key for the UUID of somebody else and no Thing is on both sides. The gateway looks into its own
// lists, and this looks at what everybody can read, which are the list of the registry, the entries and the hosted Things on main, and the folders of the
// stores, all of them of production and of development. All questions are asked each time, so the time says little.
type Places = { LISTS: string[]; ENTRIES: string; STORES: string[] };
const MAX_LIST = 8 * 1024 * 1024;

const read = async (url: string, limit: number, fetcher: typeof fetch, answers = [200]) => {
  // A redirect is an answer of its own, and that one is none of these.
  const answer = await fetcher(url, { redirect: 'manual', signal: AbortSignal.timeout(8000) });
  if (!answers.includes(answer.status)) throw new Error('no list');
  const [parts, decoder] = [[] as string[], new TextDecoder()];
  let size = 0;
  for await (const chunk of answer.body ?? []) {
    size += chunk.length;
    if (size > limit) throw new Error('the list is too long');
    parts.push(decoder.decode(chunk, { stream: true }));
  }
  return { status: answer.status, text: parts.join('') };
};

// It throws when one of them does not say, and then nobody gets a key. A text is searched and not read as JSON, since it can only find too much.
export const isKnown = async (thing: string, { LISTS, ENTRIES, STORES }: Places, fetcher: typeof fetch) => {
  const lists = LISTS.map(async (list) => {
    const { text } = await read(list, MAX_LIST, fetcher);
    if (!/^\s*\{/.test(text) || !text.trimEnd().endsWith('}')) throw new Error('not a list');
    return text.includes(thing);
  });
  const entry = read(`${ENTRIES}${thing}.yaml`, 65_536, fetcher, [200, 404]).then(({ status }) => status === 200);
  const stores = STORES.map(async (store) => {
    const { origin, pathname } = new URL(store);
    const [, bucket, ...folder] = pathname.split('/');
    const { text } = await read(`${origin}/${bucket}?list-type=2&max-keys=1&prefix=${encodeURIComponent(`${folder.join('/')}/thing=${thing}/`)}`, 65_536, fetcher);
    if (!text.includes('<ListBucketResult') || !text.includes('</ListBucketResult>')) throw new Error('not a listing');
    return text.includes('<Key>');
  });
  return (await Promise.all([...lists, entry, ...stores])).includes(true);
};
