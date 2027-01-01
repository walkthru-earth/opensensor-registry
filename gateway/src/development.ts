// The gateway of development, docs/environments.md. It is the same code as in production with lists of its own, and it writes only into
// the folders for Things that places.json gives to development. So a wrong setting cannot lead it to production or into the archive.
import places from '../../places.json' with { type: 'json' };
import hosted from '../hosted-dev.json' with { type: 'json' };
import moving from '../moving-dev.json' with { type: 'json' };
import { handle, type Env } from './index.ts';
import type { Outside } from './outside.ts';

export const DEVELOPMENT: Outside = { fetcher: fetch, clock: Date.now, memory: {}, hosted, moving, random: Math.random };

const { account, development: { product, folders }, archive } = places;
const mayWrite = ({ BUCKET, PREFIX }: Env) => BUCKET === account && folders.some((folder) => !archive.includes(folder) && PREFIX === `${product}/${folder}`);

// Without its check value the Worker answers 503 to all, as for any other wrong setting, and a board waits.
export const handleDevelopment = (request: Request, env: Env, outside = DEVELOPMENT) => handle(request, mayWrite(env) ? env : { ...env, SETTINGS_CHECK: '' }, outside);
