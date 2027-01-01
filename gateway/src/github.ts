// The short token that GitHub signs for one run of a workflow, docs/hosting.md#the-daily-report. It proves which repository, workflow and branch
// the run is from, so the report needs no secret on either side. The keys that check it are public, and GitHub changes them from time to time.
const ISSUER = 'https://token.actions.githubusercontent.com';
const KEYS = `${ISSUER}/.well-known/jwks`;
// GitHub answers in well under a second. Only a report waits for it, never an upload.
const KEYS_MS = 5000;
const KEYS_BYTES = 65_536;
// Keys are kept for an hour. One that is not among them is looked for again, at most once in a minute.
const KEEP_MS = 60 * 60_000;
const AGAIN_MS = 60_000;
// How old a token may be, and how far its clock may be ahead, in seconds.
export const TOKEN_AGE = 300;
const SKEW = 60;
const MAX_TOKEN = 8192;

// What this gateway takes a report from. from is a workflow file and its branch, or the file alone for one of any branch.
export type Reporter = { REPORT_REPOSITORY?: string; REPORT_OWNER?: string; REPORT_FROM?: string };
export type Keys = { list?: Record<string, { n: string; e: string }>; at?: number };
export type Run = { issued: number };

const fromBase64 = (text: string) => Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (ch) => ch.charCodeAt(0));
const objectOf = (part: string) => {
  const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(fromBase64(part)));
  if (typeof value !== 'object' || value === null) throw new Error('no object');
  return value as Record<string, unknown>;
};

const readKeys = async (fetcher: typeof fetch) => {
  const answer = await fetcher(KEYS, { redirect: 'manual', signal: AbortSignal.timeout(KEYS_MS) });
  if (answer.status !== 200 || Number(answer.headers.get('content-length')) > KEYS_BYTES) throw new Error('GitHub gave no keys');
  const text = await answer.text();
  if (text.length > KEYS_BYTES) throw new Error('GitHub gave no keys');
  const { keys } = JSON.parse(text) as { keys: Record<string, unknown>[] };
  return Object.fromEntries(keys.filter(({ kty, kid, n, e }) => kty === 'RSA' && [kid, n, e].every((value) => typeof value === 'string')).map(({ kid, n, e }) => [kid as string, { n: n as string, e: e as string }]));
};

const keyOf = async (kid: string, keys: Keys, fetcher: typeof fetch, now: number) => {
  const age = now - (keys.at ?? -Infinity);
  const has = () => keys.list !== undefined && Object.hasOwn(keys.list, kid);
  if (age >= KEEP_MS || (!has() && age >= AGAIN_MS)) {
    keys.list = await readKeys(fetcher);
    keys.at = now;
  }
  return has() ? keys.list?.[kid] : undefined;
};

// What the token says, looked at before anything is fetched or computed. undefined when it is not one for this gateway and this minute.
const claimsOf = (token: string, host: string, { REPORT_REPOSITORY, REPORT_OWNER, REPORT_FROM }: Reporter, now: number) => {
  const parts = token.length <= MAX_TOKEN ? /^([\w-]+)\.([\w-]+)\.([\w-]+)$/.exec(token) : null;
  if (!parts) return undefined;
  const [, head, body, signature] = parts;
  const { alg, kid } = objectOf(head);
  const claims = objectOf(body);
  const { iat, nbf, exp } = claims;
  const seconds = Math.floor(now / 1000);
  // The name of a repository can change hands and its number cannot. The branch stands behind the last @.
  const [, file, ref] = /^[^/@]+\/[^/@]+\/\.github\/workflows\/([^/@]+)@(.+)$/.exec(typeof claims.workflow_ref === 'string' ? claims.workflow_ref : '') ?? [];
  const isRight = alg === 'RS256' && typeof kid === 'string'
    && claims.iss === ISSUER && claims.aud === `https://${host}`
    && claims.repository_id === REPORT_REPOSITORY && claims.repository_owner_id === REPORT_OWNER
    && file !== undefined && [file, `${file}@${ref}`].includes(REPORT_FROM as string)
    && ['schedule', 'workflow_dispatch'].includes(claims.event_name as string) && claims.runner_environment === 'github-hosted'
    && [iat, nbf, exp].every(Number.isSafeInteger)
    && (iat as number) <= seconds + SKEW && (nbf as number) <= seconds + SKEW && (exp as number) > seconds && seconds - (iat as number) <= TOKEN_AGE;
  return isRight ? { kid: kid as string, signed: `${head}.${body}`, signature, issued: iat as number } : undefined;
};

// The run that a token is from, or undefined when it proves nothing. It throws when the keys of GitHub cannot be read, which says nothing about
// the token.
export const runOf = async (token: string, host: string, reporter: Reporter, keys: Keys, fetcher: typeof fetch, now: number): Promise<Run | undefined> => {
  let claims;
  try { claims = claimsOf(token, host, reporter, now); } catch { return undefined; }
  if (!claims) return undefined;
  const key = await keyOf(claims.kid, keys, fetcher, now);
  if (!key) return undefined;
  const algorithm = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
  const opened = await crypto.subtle.importKey('jwk', { kty: 'RSA', ...key }, algorithm, false, ['verify']);
  const isSigned = await crypto.subtle.verify(algorithm, opened, fromBase64(claims.signature), new TextEncoder().encode(claims.signed));
  return isSigned ? { issued: claims.issued } : undefined;
};
