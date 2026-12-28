// The way to source.coop. It trades the key of the service account for a session at /.sts, as in
// https://docs.source.coop/automated-access, and has one call, a PUT. The session stays in the memory of the Worker.
import type { Kind } from './files.ts';
import { authorizationOf, type Signed } from './sigv4.ts';

export type SourceEnv = { UPSTREAM: string; REGION: string; ROLE_ARN: string; SOURCE_KEY: string };
type Session = { id: string; secret: string; token: string; until: number };
// Only a finished session is kept, never a promise, since a Worker cannot wait for a call that another request started.
// notBefore is the earliest time for the next sign in, after one that failed or that a refused session asked for.
export type Memory = { session?: Session; notBefore?: number };

const MARGIN_MS = 5 * 60_000;
// A board waits 30 seconds for its answer.
const TOTAL_MS = 25_000;
const PAUSE_MS = 10_000;
// The part of an error answer that is read for its code. S3 writes the code near the start.
const CODE_BYTES = 4096;

const field = (xml: string, name: string) => {
  const value = new RegExp(`<${name}>([\\x21-\\x7e]{1,4096})</${name}>`).exec(xml)?.[1];
  if (!value || /[<&]/.test(value)) throw new Error('no usable session');
  return value;
};

const signIn = async (env: SourceEnv, fetcher: typeof fetch, now: number, signal: AbortSignal): Promise<Session> => {
  // The key goes into the body, never into the address.
  const answer = await fetcher(`${env.UPSTREAM}/.sts`, {
    method: 'POST', redirect: 'manual', signal, headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      Action: 'AssumeRoleWithWebIdentity', Version: '2011-06-15', DurationSeconds: '3600',
      RoleArn: env.ROLE_ARN, RoleSessionName: 'opensensor-gateway', WebIdentityToken: env.SOURCE_KEY.trim(),
    }).toString(),
  });
  const xml = await answer.text();
  if (answer.status !== 200) throw new Error('no session');
  const until = Date.parse(field(xml, 'Expiration'));
  if (!(until > now + MARGIN_MS)) throw new Error('the session has ended');
  return { id: field(xml, 'AccessKeyId'), secret: field(xml, 'SecretAccessKey'), token: field(xml, 'SessionToken'), until };
};

// A session that has ended can be a 400 too, with the code ExpiredToken as at AWS. Only this yes or no leaves here, never the text.
// A body that breaks off, or has the code later than this, is no such answer.
const saysExpired = async (answer: Response) => {
  const reader = answer.body?.getReader();
  if (!reader) return false;
  const decoder = new TextDecoder();
  let text = '';
  try {
    for (let size = 0; size < CODE_BYTES;) {
      const { done, value } = await reader.read();
      if (done) break;
      text += decoder.decode(value.subarray(0, CODE_BYTES - size), { stream: true });
      size += value.length;
    }
    return /<Code>([^<]*)<\/Code>/.exec(text)?.[1] === 'ExpiredToken';
  } catch {
    return false;
  } finally {
    await reader.cancel().catch(() => {});
  }
};

export type Upload = { path: string; kind: Kind; body: Uint8Array<ArrayBuffer>; payload: string };

const send = async ({ path, kind, body, payload }: Upload, session: Session, env: SourceEnv, fetcher: typeof fetch, now: number, signal: AbortSignal) => {
  const signed: Signed = {
    path, payload, region: env.REGION, date: new Date(now).toISOString().replace(/[-:]|\.\d{3}/g, ''), headers: [],
  };
  const headers: Record<string, string | undefined> = {
    'cache-control': kind.cache, 'content-type': kind.type, host: new URL(env.UPSTREAM).host,
    'if-none-match': kind.once ? '*' : undefined, 'x-amz-content-sha256': payload, 'x-amz-date': signed.date, 'x-amz-security-token': session.token,
  };
  signed.headers = Object.entries(headers).filter((h): h is [string, string] => h[1] !== undefined);
  const authorization = await authorizationOf(signed, session.id, session.secret);
  const answer = await fetcher(`${env.UPSTREAM}${path}`, {
    method: 'PUT', redirect: 'manual', signal, body,
    headers: [...signed.headers.filter(([name]) => name !== 'host'), ['authorization', authorization]],
  });
  // 401, 403 and a 400 with the code ExpiredToken are about the session or the account, since each file goes to the same product
  // under an exact name. Any other answer, also any other 400, is about one file, and that must not cost the other Things their session.
  const { status } = answer;
  const refused = status === 401 || status === 403 || (status === 400 && await saysExpired(answer));
  // What source.coop says in the body is for nobody but itself.
  if (!answer.body?.locked) await answer.body?.cancel();
  return { status, refused, etag: answer.headers.get('etag') };
};

export const put = async (upload: Upload, env: SourceEnv, fetcher: typeof fetch, clock: () => number, memory: Memory) => {
  const signal = AbortSignal.timeout(TOTAL_MS);
  const usable = (session?: Session) => (session && session.until > clock() + MARGIN_MS ? session : undefined);
  const known = usable(memory.session);
  if (known) {
    const answer = await send(upload, known, env, fetcher, clock(), signal);
    if (!answer.refused) return answer;
  }
  // The same PUT goes once more, with the session another request got in the meantime or with a new one.
  let session = memory.session === known ? undefined : usable(memory.session);
  if (!session) {
    memory.session = undefined;
    if (clock() < (memory.notBefore ?? 0)) throw new Error('signed in a moment ago');
    if (known) memory.notBefore = clock() + PAUSE_MS;
    try {
      session = await signIn(env, fetcher, clock(), signal);
    } catch (e) {
      memory.notBefore = clock() + PAUSE_MS;
      throw e;
    }
    memory.session = session;
  }
  const answer = await send(upload, session, env, fetcher, clock(), signal);
  if (answer.refused) {
    if (memory.session === session) memory.session = undefined;
    memory.notBefore = clock() + PAUSE_MS;
  }
  return answer;
};
