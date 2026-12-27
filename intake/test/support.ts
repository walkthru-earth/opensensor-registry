// The settings of the Worker for the tests, with a stand in for the rate limit.
import type { Env } from '../src/index.ts';

export const HOST = 'guest.example.org';
export const SECRET = 'turnstile-secret-canary';

export const setup = () => {
  // The keys the Worker asked the rate limit about, and the answer it gets.
  const limit = { keys: [] as string[], success: true };
  const env: Env = {
    LIMITER: { limit: async ({ key }) => { limit.keys.push(key); return { success: limit.success }; } },
    TURNSTILE_SECRET: SECRET, HOSTNAME: HOST, REPOSITORY_ID: '42',
  };
  return { env, limit };
};
