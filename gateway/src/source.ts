// The way to source.coop. It trades the key of the service account for a session at /.sts, as in
// https://docs.source.coop/automated-access, and has one call, a PUT. The session stays in the memory of the Worker.
import type { Kind } from './files.ts';
import { authorizationOf, type Signed } from './sigv4.ts';

export type SourceEnv = { UPSTREAM: string; REGION: string; ROLE_ARN: string; SOURCE_KEY: string };
type Session = { id: string; secret: string; token: string; until: number };
// Only a finished session is kept, never a promise, since a Worker cannot wait for a call that another request started.
export type Memory = { session?: Session };

const MARGIN_MS = 5 * 60_000;
// A board waits 30 seconds for its answer.
const TOTAL_MS = 25_000;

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

export type Upload = { path: string; kind: Kind; body: Uint8Array<ArrayBuffer>; payload: string; md5?: string };

const send = async ({ path, kind, body, payload, md5 }: Upload, session: Session, env: SourceEnv, fetcher: typeof fetch, now: number, signal: AbortSignal) => {
  const signed: Signed = {
    path, payload, region: env.REGION, date: new Date(now).toISOString().replace(/[-:]|\.\d{3}/g, ''), headers: [],
  };
  const headers: Record<string, string | undefined> = {
    'cache-control': kind.cache, 'content-md5': md5, 'content-type': kind.type, host: new URL(env.UPSTREAM).host,
    'if-none-match': kind.once ? '*' : undefined, 'x-amz-content-sha256': payload, 'x-amz-date': signed.date, 'x-amz-security-token': session.token,
  };
  signed.headers = Object.entries(headers).filter((h): h is [string, string] => h[1] !== undefined);
  const authorization = await authorizationOf(signed, session.id, session.secret);
  const answer = await fetcher(`${env.UPSTREAM}${path}`, {
    method: 'PUT', redirect: 'manual', signal, body,
    headers: [...signed.headers.filter(([name]) => name !== 'host'), ['authorization', authorization]],
  });
  // What source.coop says in the body is for nobody but itself.
  await answer.body?.cancel();
  return { status: answer.status, etag: answer.headers.get('etag') };
};

// A session that source.coop refuses is given up, and the same PUT goes once more with a new one.
export const put = async (upload: Upload, env: SourceEnv, fetcher: typeof fetch, clock: () => number, memory: Memory) => {
  const signal = AbortSignal.timeout(TOTAL_MS);
  const known = memory.session && memory.session.until > clock() + MARGIN_MS ? memory.session : undefined;
  if (known) {
    const answer = await send(upload, known, env, fetcher, clock(), signal);
    if (![400, 401, 403].includes(answer.status)) return answer;
  }
  memory.session = undefined;
  const session = await signIn(env, fetcher, clock(), signal);
  const answer = await send(upload, session, env, fetcher, clock(), signal);
  if (![400, 401, 403].includes(answer.status)) memory.session = session;
  return answer;
};
