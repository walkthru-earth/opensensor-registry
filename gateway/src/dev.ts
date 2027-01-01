// The start of the Worker of development. It is apart from development.ts, since Cloudflare looks at each export of this file.
import { handleDeskOfDevelopment, handleDevelopment } from './development.ts';
import type { Env } from './index.ts';

export default { fetch: (request: Request, env: Env) => handleDevelopment(request, env) };
export const Desk = { fetch: (request: Request, env: Env) => handleDeskOfDevelopment(request, env) };
