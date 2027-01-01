// The gateway of development, docs/environments.md. It is the same code as in production with lists of its own, and it writes only into
// the folders for Things that places.json gives to development. So a wrong setting cannot lead it to production or into the archive.
import places from '../../places.json' with { type: 'json' };
import real from '../hosted.json' with { type: 'json' };
import hosted from '../hosted-dev.json' with { type: 'json' };
import moving from '../moving-dev.json' with { type: 'json' };
import { handleDesk } from './desk.ts';
import { handle, type Env } from './index.ts';
import type { Hosted } from './keys.ts';
import type { Outside } from './outside.ts';

export const DEVELOPMENT: Outside = { fetcher: fetch, clock: Date.now, memory: {}, hosted, moving, random: Math.random, github: {} };

const { account, development: { product, folders }, archive } = places;
const mayWrite = ({ BUCKET, PREFIX }: Env) => BUCKET === account && folders.some((folder) => !archive.includes(folder) && PREFIX === `${product}/${folder}`);

// Without its check value the Worker answers 503 to all, as for any other wrong setting, and a board waits.
const safe = (env: Env) => (mayWrite(env) ? env : { ...env, SETTINGS_CHECK: '' });
export const handleDevelopment = (request: Request, env: Env, outside = DEVELOPMENT) => handle(request, safe(env), outside);
// A Thing of production gets no key here.
export const handleDeskOfDevelopment = (request: Request, env: Env, outside = DEVELOPMENT, production: Hosted = real) => handleDesk(request, safe(env), { ...outside, hosted: { ...production, ...outside.hosted } });
