// Reads the Collection a guest names, only to see that it is there and has the id of the Thing. The check Entries of the
// pull request does the whole check, with scripts/lib/fetch.mjs and collection.mjs. The limits follow fetch.mjs, with less
// time, since a person waits. Nothing of what was read leaves this file but one of three words.
const LIMITS = { bytes: 1024 * 1024, ms: 10_000, redirects: 3 };

// A name that can be public, on https and with no user. It is no address of a machine and no name of a home network, so
// the Worker cannot be used to look at one.
export const isPublic = (address: string): boolean => {
  if (!URL.canParse(address)) return false;
  const { protocol, username, password, hostname } = new URL(address);
  // The URL parser writes each form of an IPv4 address as four numbers, and an IPv6 address in brackets.
  const labels = hostname.replace(/\.$/, '').split('.');
  const last = labels.at(-1) ?? '';
  return protocol === 'https:' && username === '' && password === '' && labels.length > 1 && labels.every(Boolean)
    && /^[a-z][a-z0-9-]*$/.test(last) && !['localhost', 'local', 'internal', 'arpa'].includes(last);
};

const read = async (address: string, fetcher: typeof fetch): Promise<string | undefined> => {
  const signal = AbortSignal.timeout(LIMITS.ms);
  let at = address;
  for (let hop = 0; hop <= LIMITS.redirects; hop += 1) {
    if (!isPublic(at)) return undefined;
    const response = await fetcher(at, {
      redirect: 'manual', cache: 'no-store', signal, headers: { accept: 'application/json', 'user-agent': 'opensensor-registry-guest' },
    });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      await response.body?.cancel();
      const location = response.headers.get('location');
      if (!location || !URL.canParse(location, at)) return undefined;
      at = new URL(location, at).href;
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel();
      return undefined;
    }
    // Counted while it arrives, since Content-Length can be missing or wrong. Leaving the loop ends the download.
    const decoder = new TextDecoder();
    let text = '';
    let size = 0;
    for await (const chunk of response.body ?? []) {
      size += chunk.length;
      if (size > LIMITS.bytes) return undefined;
      text += decoder.decode(chunk, { stream: true });
    }
    return text + decoder.decode();
  }
  return undefined;
};

// 'store' says that there was no usable answer, and 'collection' that the document is not the one of this Thing.
export const lookAt = async (thing: string, address: string, fetcher: typeof fetch): Promise<'good' | 'store' | 'collection'> => {
  const text = await read(address, fetcher).catch(() => undefined);
  if (text === undefined) return 'store';
  try {
    const { type, stac_version: version, id } = JSON.parse(text);
    return type === 'Collection' && version === '1.1.0' && id === thing ? 'good' : 'collection';
  } catch {
    return 'collection';
  }
};
