// What the Worker takes from outside of itself. The tests give their own. It is not in index.ts, since Cloudflare looks at each
// export of that file.
import hosted from '../hosted.json' with { type: 'json' };
import moving from '../moving.json' with { type: 'json' };
import type { Moving } from './files.ts';
import type { Keys } from './github.ts';
import type { Hosted } from './keys.ts';
import type { Memory } from './source.ts';

export type Outside = { fetcher: typeof fetch; clock: () => number; memory: Memory; hosted: Hosted; moving: Moving; random: () => number; github: Keys };
export const OUTSIDE: Outside = { fetcher: fetch, clock: Date.now, memory: {}, hosted, moving, random: Math.random, github: {} };
