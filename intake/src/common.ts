// What both ways into the registry share, the old one in index.ts and the one for guests in guest.ts.
const MAX_BODY = 8192;

export const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
});

// Counted while it arrives, since Content-Length can be missing or wrong. One that is too large saves the read.
export const readJson = async (request: Request): Promise<unknown> => {
  if (Number(request.headers.get('content-length')) > MAX_BODY) return undefined;
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of request.body ?? []) {
    size += chunk.length;
    if (size > MAX_BODY) return undefined;
    chunks.push(chunk);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) { all.set(chunk, at); at += chunk.length; }
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(all)); } catch { return undefined; }
};

// Whom the rate limit counts. One IPv4 address counts as one client, and so does one IPv6 /64. The URL parser checks the
// address and gives each IPv6 address one short form. All requests with no usable address count as one client together.
export const clientOf = (address: string | null) => {
  // The longest address has 45 characters. The cap keeps the work small.
  if (!address || address.length > 45 || !/^[\da-f:.]*[:.][\da-f:.]*$/i.test(address)) return 'none';
  const url = `http://[${address.includes(':') ? address : `::ffff:${address}`}]/`;
  if (!URL.canParse(url)) return 'none';
  const [head, tail] = new URL(url).hostname.slice(1, -1).split('::').map((part) => part.split(':').filter(Boolean));
  const groups = [...head, ...Array(8 - head.length - (tail?.length ?? 0)).fill('0'), ...(tail ?? [])];
  if (groups.slice(0, 6).join() !== '0,0,0,0,0,ffff') return `${groups.slice(0, 4).join(':')}::/64`;
  return groups.slice(6).flatMap((group) => [parseInt(group, 16) >> 8, parseInt(group, 16) & 255]).join('.');
};

// Each page has an action of its own, so a token of one page does not count for the other.
export const isPerson = async (token: string, action: 'register' | 'guest', env: { TURNSTILE_SECRET: string; HOSTNAME: string }, fetcher: typeof fetch) => {
  const answer = await fetcher('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(10_000),
    body: JSON.stringify({ secret: env.TURNSTILE_SECRET, response: token }),
  });
  const result = await answer.json() as { success?: boolean; hostname?: string; action?: string };
  return result.success === true && result.hostname === env.HOSTNAME && result.action === action;
};
