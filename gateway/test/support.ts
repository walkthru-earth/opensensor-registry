// A board and a source.coop for the tests. The signer here is a second one, made with node:crypto from the text of the
// firmware, so that a mistake in src/sigv4.ts cannot hide. Both are compared with the pinned requests of the firmware.
import { createHash, createHmac } from 'node:crypto';
import { createServer, type IncomingHttpHeaders } from 'node:http';
import { handle, type Env } from '../src/index.ts';
import { checkOf, secretOf } from '../src/keys.ts';
import type { Outside } from '../src/outside.ts';

export const THING = '8d5b4f8e-0f6b-4b3e-9c55-2b8d0e7c1a10';
export const OTHER = '7c1e4b9a-3d52-4f86-a0b7-e9d2c5f81a46';
export const HOST = 'upload.example.org';
export const MASTER = 'canary-master-secret-of-the-tests-0123456789abc';
export const SOURCE_KEY = 'canary-source-key-of-the-tests';
export const VERSION = 20261228120000;
export const NOW = Date.UTC(2026, 9, 27, 9, 5, 7);
export const FOLDER = '/walkthru-earth/opensensor-space/dev/';

const hash = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');
const mac = (key: string | Buffer, text: string) => createHmac('sha256', key).update(text).digest();
export const amzDate = (ms: number) => new Date(ms).toISOString().replace(/[-:]|\.\d{3}/g, '');

export type Sig = { path: string; headers: Record<string, string>; id: string; secret: string; region: string; date: string; payload: string; names?: string[] };
// names are the signed ones, in order. A board signs each header once and sorted.
export const sign = ({ path, headers, id, secret, region, date, payload, names = Object.keys(headers).sort() }: Sig) => {
  const scope = `${date.slice(0, 8)}/${region}/s3/aws4_request`;
  const canonical = `PUT\n${path}\n\n${names.map((n) => `${n}:${headers[n]}\n`).join('')}\n${names.join(';')}\n${payload}`;
  const key = [region, 's3', 'aws4_request'].reduce<Buffer>((k, part) => mac(k, part), mac(`AWS4${secret}`, date.slice(0, 8)));
  const signature = mac(key, `AWS4-HMAC-SHA256\n${date}\n${scope}\n${hash(canonical)}`).toString('hex');
  return `AWS4-HMAC-SHA256 Credential=${id}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}`;
};

const DAY = `thing=${THING}/year=2026/month=10/day=26/`;
export const PARQUET = `${DAY}data_2300.parquet`;
export const ITEM = `${DAY}data_2300.json`;
export const COLLECTION = `thing=${THING}/collection.json`;
export const CREATE = `_probe/thing=${THING}/create/0123456789abcdef0123456789abcdef-1.json`;
export const OVERWRITE = CREATE.replace('/create/', '/overwrite/');

// A text in the footer of a Parquet file, its length first.
export const textOf = (text: string) => Buffer.concat([Buffer.from([0x18, ...(Buffer.byteLength(text) > 127 ? [(Buffer.byteLength(text) % 128) + 128, Buffer.byteLength(text) >> 7] : [Buffer.byteLength(text)])]), Buffer.from(text)]);
export const parquet = (mobility = 'fixed', json = `{"thing":{"id":"${THING}","mobility":"${mobility}"}}`, rows = 'rows') => {
  const footer = Buffer.concat([Buffer.from([0x15, 0x04]), textOf('opensensor'), textOf(json), Buffer.from([0])]);
  const length = Buffer.alloc(4);
  length.writeUInt32LE(footer.length);
  return Buffer.concat([Buffer.from(`PAR1${rows}`), footer, length, Buffer.from('PAR1')]);
};
export const item = (more = {}) => ({ type: 'Feature', collection: THING, properties: { 'opensensor:mobility': 'fixed' }, ...more });
export const collection = (platform: string, more = {}) => ({
  type: 'Collection', id: THING, license: 'CC-BY-4.0', 'opensensor:mobility': 'fixed',
  'partition:glob': `s3://walkthru-earth/opensensor-space/dev/thing=${THING}/year=*/month=*/day=*/*.parquet`,
  updated: new Date(NOW).toISOString(), 'storage:schemes': { upload: { type: 'custom-s3', platform, bucket: 'walkthru-earth', region: 'us-west-2' } }, ...more,
});

// The headers of each file as build_s3 of the firmware sets them for a generic store with create only on.
const FINISHED = 'max-age=31536000, immutable';
const shapeOf = (name: string): Record<string, string> => {
  if (name.endsWith('.parquet')) return { 'cache-control': FINISHED, 'content-type': 'application/vnd.apache.parquet', 'if-none-match': '*' };
  if (/data_[0-9_]*\.json$/.test(name)) return { 'cache-control': FINISHED, 'content-type': 'application/geo+json', 'if-none-match': '*' };
  if (name.includes('/create/')) return { 'content-type': 'application/json', 'if-none-match': '*' };
  if (name.includes('/overwrite/')) return { 'content-type': 'application/json' };
  return { 'cache-control': 'no-cache', 'content-type': name.endsWith('.md') ? 'text/markdown; charset=utf-8' : 'application/json' };
};

export type Change = {
  path?: string; body?: Uint8Array | string; key?: string; secret?: string; date?: string; region?: string; url?: string; method?: string; names?: string[];
  // Before the signature, and after it. undefined takes a header away.
  headers?: Record<string, string | undefined>; late?: Record<string, string | undefined>; sent?: Uint8Array | string;
};
const without = (headers: Record<string, string | undefined>) => Object.fromEntries(Object.entries(headers).filter((h): h is [string, string] => h[1] !== undefined));

export const boardPut = async (name: string, change: Change = {}) => {
  const body = Buffer.from(change.body ?? (name.endsWith('.parquet') ? parquet() : 'x'));
  const payload = hash(body);
  const date = change.date ?? amzDate(NOW);
  const path = change.path ?? `${FOLDER}${name.replaceAll('=', '%3D')}`;
  const headers = without({
    ...shapeOf(name), 'content-md5': createHash('md5').update(body).digest('base64'), host: HOST,
    'x-amz-content-sha256': payload, 'x-amz-date': date, ...change.headers,
  });
  const authorization = sign({
    path, headers, date, names: change.names, payload: headers['x-amz-content-sha256'] ?? '', region: change.region ?? 'us-west-2', id: change.key ?? THING,
    secret: change.secret ?? await secretOf(MASTER, change.key ?? THING, VERSION),
  });
  const sent = Buffer.from(change.sent ?? body);
  const method = change.method ?? 'PUT';
  return new Request(change.url ?? `https://${HOST}${path}`, {
    method, headers: without({ ...headers, 'content-length': String(sent.length), authorization, ...change.late }),
    ...(['GET', 'HEAD'].includes(method) ? {} : { body: sent }),
  });
};

type Got = { method: string; path: string; headers: IncomingHttpHeaders; body: Buffer };

// It trades the key for a session, checks the signature of each PUT and keeps the files, as data.source.coop does.
export const startSource = async () => {
  const files = new Map<string, Buffer>();
  const got: Got[] = [];
  // fail has the answers of the next uploads, in place of the usual one. sts is one for each next sign in.
  const state = { sessions: 0, valid: new Set<string>(), minutes: 60, fail: [] as ((path: string) => { status: number; body?: string; headers?: Record<string, string>; hang?: boolean })[], sts: [] as { status: number; body: string; headers?: Record<string, string> }[] };
  const credentials = (id: string, token: string, until: string) => `<?xml version="1.0" encoding="UTF-8"?>\n<AssumeRoleWithWebIdentityResponse><AssumeRoleWithWebIdentityResult><Credentials><AccessKeyId>${id}</AccessKeyId><SecretAccessKey>canary-session-secret</SecretAccessKey><SessionToken>${token}</SessionToken><Expiration>${until}</Expiration></Credentials></AssumeRoleWithWebIdentityResult></AssumeRoleWithWebIdentityResponse>`;
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (c) => chunks.push(c)).on('end', () => {
      const body = Buffer.concat(chunks);
      const path = request.url ?? '';
      got.push({ method: request.method ?? '', path, headers: request.headers, body });
      const answer = (status: number, text = '', headers = {}) => { response.writeHead(status, headers); response.end(text); };
      if (path === '/.sts') {
        const planned = state.sts.shift();
        if (planned) return answer(planned.status, planned.body, planned.headers);
        const form = new URLSearchParams(body.toString());
        if (form.get('WebIdentityToken') !== SOURCE_KEY || form.get('Action') !== 'AssumeRoleWithWebIdentity' || !form.get('RoleArn')?.endsWith(':role/FullAccess')) {
          return answer(400, '<ErrorResponse><Error><Code>InvalidIdentityToken</Code></Error></ErrorResponse>');
        }
        state.sessions += 1;
        const token = `canary-token-${state.sessions}/+=`;
        state.valid.add(token);
        return answer(200, credentials(`STSPRXY${state.sessions}`, token, new Date(NOW + state.minutes * 60_000).toISOString().replace('Z', '123+00:00')));
      }
      const planned = state.fail.shift()?.(path);
      if (planned?.hang) return request.socket.destroy();
      if (planned) return answer(planned.status, planned.body, planned.headers);
      const header = (name: string) => String(request.headers[name] ?? '');
      const authorization = header('authorization');
      const [, id = ''] = /Credential=([^/]+)\//.exec(authorization) ?? [];
      const names = (/SignedHeaders=([^,]+),/.exec(authorization)?.[1] ?? '').split(';');
      const expected = sign({ path, headers: Object.fromEntries(names.map((n) => [n, header(n)])), id, secret: 'canary-session-secret', region: 'us-west-2', date: header('x-amz-date'), payload: header('x-amz-content-sha256') });
      if (request.method !== 'PUT' || authorization !== expected || hash(body) !== header('x-amz-content-sha256')) return answer(403, '<Error><Code>SignatureDoesNotMatch</Code></Error>');
      if (!state.valid.has(header('x-amz-security-token'))) return answer(403, '<Error><Code>ExpiredToken</Code></Error>');
      const name = decodeURIComponent(path);
      const etag = `"${createHash('md5').update(files.get(name) ?? body).digest('hex')}"`;
      if (files.has(name) && header('if-none-match') === '*') return answer(412, '<Error><Code>PreconditionFailed</Code></Error>', { etag });
      files.set(name, body);
      return answer(200, '', { etag });
    });
  });
  await new Promise<void>((ready) => { server.listen(0, '127.0.0.1', ready); });
  const { port } = server.address() as { port: number };
  const env: Env = {
    HOSTNAME: HOST, UPSTREAM: `http://127.0.0.1:${port}`, BUCKET: 'walkthru-earth', PREFIX: 'opensensor-space/dev', REGION: 'us-west-2', SETTINGS_CHECK: '', NEW_FILES: '2000', NEW_MIB: '64', DAY_MIB: '512', NEW_PLACES: '25',
    ROLE_ARN: 'arn:aws:iam::walkthru-earth--gateway:role/FullAccess', MASTER_SECRET: MASTER, SOURCE_KEY,
    LIMITER: { limit: async ({ key }) => { limit.keys.push(key); return { success: limit.success }; } },
  };
  env.SETTINGS_CHECK = await checkOf(MASTER, env);
  const limit = { keys: [] as string[], success: true };
  const clock = { now: NOW };
  // What the Worker hands to fetch, since Node.js adds a cache-control of its own to a request with If-None-Match.
  const handed: Request[] = [];
  const fetcher: typeof fetch = (url, init) => { handed.push(new Request(url as string, init)); return fetch(url, init); };
  const outside: Outside = { fetcher, clock: () => clock.now, memory: {}, hosted: { [THING]: VERSION }, moving: {}, random: () => 0.5 };
  const send = async (name: string, change?: Change) => handle(await boardPut(name, change), env, outside);
  const uploads = () => got.filter(({ path }) => path !== '/.sts');
  const close = () => new Promise<void>((done) => { server.close(() => done()); server.closeAllConnections(); });
  return { env, limit, clock, outside, state, files, got, handed, credentials, uploads, send, close };
};
