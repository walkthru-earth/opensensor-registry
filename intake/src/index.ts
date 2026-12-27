// The Worker behind the page guest.html, docs/guest.md. The files in public/ are served first, and only a path that is not
// one of them comes here.
//   GET  /          leads to the form of the registry
//   POST /v1/guest  open a pull request at once, guest.ts
// Each other path is 404. The Worker keeps nothing and logs only fixed words.
import { clientOf, reply } from './common.ts';
import { guest, type GuestEnv } from './guest.ts';

export type Env = GuestEnv & { LIMITER: { limit(options: { key: string }): Promise<{ success: boolean }> } };
const FORM = 'https://registry.opensensor.space/admin/';

const seconds = () => Math.floor(Date.now() / 1000);

export const handle = async (request: Request, env: Env, fetcher: typeof fetch = fetch, clock = seconds) => {
  const { pathname } = new URL(request.url);
  if (pathname === '/' && ['GET', 'HEAD'].includes(request.method)) return Response.redirect(FORM, 302);
  if (pathname !== '/v1/guest') return reply(404, { error: 'not found' });
  try {
    // Cloudflare sets the address, a client cannot. It goes to the limit and nowhere else. Without the binding this throws
    // and the answer is 503, so the way for guests never runs without a limit.
    if (!(await env.LIMITER.limit({ key: clientOf(request.headers.get('cf-connecting-ip')) })).success) return reply(429, { error: 'slow' });
    if (request.method !== 'POST') return reply(404, { error: 'not found' });
    return await guest(request, env, fetcher, clock);
  } catch {
    // The error text can hold a request body or a key, so it goes nowhere.
    console.error('intake failed');
    return reply(503, { error: 'try again later' });
  }
};

export default { fetch: (request: Request, env: Env) => handle(request, env) };
