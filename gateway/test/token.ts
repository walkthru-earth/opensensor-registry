// A GitHub for the tests that signs the token of a run. The key is made here and is no key of anybody.
import { generateKeyPairSync, sign } from 'node:crypto';
import { HOST } from './support.ts';

const pair = () => generateKeyPairSync('rsa', { modulusLength: 2048 });
const base64 = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
export const KEYS_URL = 'https://token.actions.githubusercontent.com/.well-known/jwks';
export const REPORTER = { REPORT_REPOSITORY: '1511599126', REPORT_OWNER: '230347109', REPORT_FROM: 'daily.yml@refs/heads/main' };
export const WORKFLOW = 'walkthru-earth/opensensor-registry/.github/workflows/daily.yml@refs/heads/main';

export const startGitHub = () => {
  const keys = new Map([['first', pair()]]);
  const asked: string[] = [];
  const state: { answer?: () => Promise<Response> } = {};
  const fetcher = (async (url: string) => {
    asked.push(url);
    if (state.answer) return state.answer();
    return Response.json({ keys: [...keys].map(([kid, { publicKey }]) => ({ ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' })) });
  }) as typeof fetch;
  // issued is in ms. claims and head change what a right token says, and undefined takes a field away.
  const token = (issued: number, { claims = {}, head = {}, kid = 'first', by = kid }: { claims?: object; head?: object; kid?: string; by?: string } = {}) => {
    const at = Math.floor(issued / 1000);
    const text = `${base64({ alg: 'RS256', typ: 'JWT', kid, ...head })}.${base64({
      iss: 'https://token.actions.githubusercontent.com', aud: `https://${HOST}`, iat: at, nbf: at - 300, exp: at + 300, repository_id: REPORTER.REPORT_REPOSITORY, repository_owner_id: REPORTER.REPORT_OWNER,
      workflow_ref: WORKFLOW, event_name: 'schedule', runner_environment: 'github-hosted', jti: 'x', ...claims,
    })}`;
    return `${text}.${sign('sha256', Buffer.from(text), keys.get(by)!.privateKey).toString('base64url')}`;
  };
  return { keys, asked, state, fetcher, token, add: (kid: string) => keys.set(kid, pair()) };
};
