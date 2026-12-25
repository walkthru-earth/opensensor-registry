// Accepts only the token GitHub signs for one environment of one workflow file on main of one repository.
// So the Worker and the daily job share no key. Everything that is not proven is refused.
const ISSUER = 'https://token.actions.githubusercontent.com';
const MAX_TOKEN = 8192;
export type Trust = { audience: string; repositoryId: string; workflowRef: string; environment: string };

const bytes = (part: string) => Uint8Array.from(atob(part.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
const json = (part: string) => JSON.parse(new TextDecoder().decode(bytes(part)));

export const isDailyJob = async (header: string | null, trust: Trust, fetcher: typeof fetch, now: number): Promise<boolean> => {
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
    if (typeof c.repository_id !== 'string' || c.repository_id !== trust.repositoryId) return false;
    if (c.workflow_ref !== trust.workflowRef) return false;
    if (c.ref !== 'refs/heads/main') return false;
    if (c.environment !== trust.environment) return false;
    if (!['schedule', 'workflow_dispatch'].includes(c.event_name)) return false;
    if (!(typeof c.exp === 'number' && c.exp > now)) return false;
    if (!(typeof c.nbf === 'number' && c.nbf <= now + 60)) return false;
    const answer = await fetcher(`${ISSUER}/.well-known/jwks`, { redirect: 'manual', signal: AbortSignal.timeout(10_000) });
    if (answer.status !== 200) return false;
    const { keys } = await answer.json() as { keys: (JsonWebKey & { kid?: string })[] };
    const jwk = keys.find((k) => k.kid === kid && k.kty === 'RSA');
    if (!jwk) return false;
    const algorithm = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
    const key = await crypto.subtle.importKey('jwk', { kty: 'RSA', n: jwk.n, e: jwk.e }, algorithm, false, ['verify']);
    return await crypto.subtle.verify(algorithm, key, bytes(signature), new TextEncoder().encode(`${head}.${claims}`));
  } catch {
    return false;
  }
};
