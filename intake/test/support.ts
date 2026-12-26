// Stand ins for D1, Turnstile and the token issuer of GitHub. The registry tests use them too.
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { Keys } from '../src/oidc.ts';
import type { Env } from '../src/index.ts';

export const HOST = 'register.example.org';
export const REF = 'walkthru-earth/opensensor-registry/.github/workflows/daily.yml@refs/heads/main';
export const SECRET = 'turnstile-secret-canary';

// Real SQL on SQLite, the engine under D1, behind the few D1 calls the Worker makes.
export const setup = () => {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
  // Each SQL text that reached the database, and a hook that runs after a read, as another request could.
  const asked: string[] = [];
  const hook: { afterRead?: () => void } = {};
  const statement = (sql: string, values: any[] = []): any => ({
    bind: (...v: any[]) => statement(sql, v),
    run: async () => {
      asked.push(sql);
      return { meta: { changes: Number(db.prepare(sql).run(...values).changes) } };
    },
    all: async () => {
      asked.push(sql);
      const results = db.prepare(sql).all(...values).map((row) => ({ ...row }));
      hook.afterRead?.();
      return { results };
    },
  });
  // The keys the Worker asked the rate limit about, and the answer it gets.
  const limit = { keys: [] as string[], success: true };
  const env: Env = {
    LIMITER: { limit: async ({ key }) => { limit.keys.push(key); return { success: limit.success }; } },
    DB: { prepare: (sql) => statement(sql) }, TURNSTILE_SECRET: SECRET, HOSTNAME: HOST, REPOSITORY_ID: '42', WORKFLOW_REF: REF, ENVIRONMENT: 'intake', READ_ENVIRONMENT: 'intake-read',
  };
  return { db, env, asked, hook, limit, count: () => (db.prepare('SELECT COUNT(*) AS n FROM registration').get() as any).n };
};

const algorithm = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) };
const { publicKey, privateKey } = await crypto.subtle.generateKey(algorithm, true, ['sign', 'verify']);
export const jwk = { ...await crypto.subtle.exportKey('jwk', publicKey), kid: 'k1' };
const b64 = (v: any) => Buffer.from(v instanceof ArrayBuffer ? new Uint8Array(v) : JSON.stringify(v)).toString('base64url');
export const sign = async (now: number, change: object = {}, header: object = {}) => {
  const claims = {
    iss: 'https://token.actions.githubusercontent.com', aud: `https://${HOST}`, repository_id: '42', workflow_ref: REF, ref: 'refs/heads/main',
    environment: 'intake', event_name: 'schedule', exp: now + 300, nbf: now - 10,
  };
  const body = `${b64({ alg: 'RS256', kid: 'k1', ...header })}.${b64({ ...claims, ...change })}`;
  return `${body}.${b64(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', privateKey, new TextEncoder().encode(body)))}`;
};

export const noKeys = (): Keys => ({ list: [], at: 0, tried: 0 });
export const PASS = { success: true, hostname: HOST, action: 'register' };
export const net = (challenge: any = PASS, keys: any[] = [jwk]) => {
  const calls: { url: string; body: any; redirect?: string }[] = [];
  const fetcher = (async (url: any, init: any) => {
    calls.push({ url: String(url), body: init?.body && JSON.parse(init.body), redirect: init?.redirect });
    return Response.json(String(url).includes('siteverify') ? challenge : { keys });
  }) as typeof fetch;
  return { calls, fetcher };
};
