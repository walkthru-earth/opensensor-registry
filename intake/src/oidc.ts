// Accepts only the token GitHub signs for the environments of one workflow file on main of one repository.
// So the Worker and the daily job share no key. Everything that is not proven is refused.
const ISSUER = 'https://token.actions.githubusercontent.com';
const MAX_TOKEN = 8192;
export type Trust = { audience: string; repositoryId: string; workflowRef: string; environments: string[] };
type Jwk = JsonWebKey & { kid?: string };
// list has the last keys GitHub gave and at the time of that answer.
export type Keys = { list: Jwk[]; at: number };
const KEEP_KEYS = 600;
// A key id that is not in the list asks GitHub again, but not more often than this, since anyone can send any key id.
const ASK_AGAIN = 30;

const bytes = (part: string) => Uint8Array.from(atob(part.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
const json = (part: string) => JSON.parse(new TextDecoder().decode(bytes(part)));

const keyOf = async (kid: string, fetcher: typeof fetch, now: number, keys: Keys): Promise<Jwk | undefined> => {
  const known = () => keys.list.find((k) => k.kid === kid && k.kty === 'RSA');
  const age = now - keys.at;
  if (keys.list.length > 0 && age < KEEP_KEYS && (known() || age < ASK_AGAIN)) return known();
  // A redirect is not followed, so only GitHub itself can name a key.
  const answer = await fetcher(`${ISSUER}/.well-known/jwks`, { redirect: 'manual', signal: AbortSignal.timeout(10_000) });
  if (answer.status !== 200) return undefined;
  keys.list = (await answer.json() as { keys: Jwk[] }).keys;
  keys.at = now;
  return known();
};

export const isDailyJob = async (header: string | null, trust: Trust, fetcher: typeof fetch, now: number, keys: Keys): Promise<boolean> => {
  try {
    if (!header || header.length > MAX_TOKEN) return false;
    const [head, claims, signature, extra] = (/^Bearer (\S+)$/.exec(header)?.[1] ?? '').split('.');
    if (!head || !claims || !signature || extra !== undefined) return false;
    const { alg, kid } = json(head);
    if (alg !== 'RS256' || typeof kid !== 'string') return false;
    const c = json(claims);
    // The cheap checks come first, so a random caller causes no request to GitHub.
    if (c.iss !== ISSUER) return false;
    if (c.aud !== trust.audience) return false;
    if (c.repository_id !== trust.repositoryId) return false;
    if (c.workflow_ref !== trust.workflowRef) return false;
    if (c.ref !== 'refs/heads/main') return false;
    if (!trust.environments.includes(c.environment)) return false;
    if (!['schedule', 'workflow_dispatch'].includes(c.event_name)) return false;
    if (!(typeof c.exp === 'number' && c.exp > now)) return false;
    if (!(typeof c.nbf === 'number' && c.nbf <= now + 60)) return false;
    const jwk = await keyOf(kid, fetcher, now, keys);
    if (!jwk) return false;
    const algorithm = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
    const key = await crypto.subtle.importKey('jwk', { kty: 'RSA', n: jwk.n, e: jwk.e }, algorithm, false, ['verify']);
    return await crypto.subtle.verify(algorithm, key, bytes(signature), new TextEncoder().encode(`${head}.${claims}`));
  } catch {
    return false;
  }
};
