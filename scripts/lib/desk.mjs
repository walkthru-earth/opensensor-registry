// The settings of the two desks, docs/desk.md. places.json has the names, and the gateway of the same side has the rest, so they cannot differ.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readDevSettings, readSettings } from './hosting.mjs';
import { PLACES, storesOf } from './places.mjs';
import { ROOT } from './spec.mjs';

export const SIDES = ['production', 'development'];
const REGISTRY = 'https://registry.opensensor.space/index.json';
// What is merged counts at once, and not only after the next daily run or the next deploy.
const MAIN = 'https://raw.githubusercontent.com/walkthru-earth/opensensor-registry/main/';
const SETTINGS_FILE = join(ROOT, 'gateway/wrangler.toml');
// Any number that no other Worker of the account uses, docs/hosting.md and docs/environments.md.
const LIMITS = { production: '1004', development: '1005' };

// What desk.mjs hands to wrangler, made at each start and never kept. Each name of development ends in -dev and none of production does. So no
// command for one side reaches the other, and no desk gets the gateway of the other side.
export const deskConfig = (side, places = PLACES, file = SETTINGS_FILE) => {
  if (!SIDES.includes(side)) throw new Error('say production or development');
  const wrong = (what) => { throw new Error(`${side}.desk in places.json ${what}, see docs/desk.md`); };
  const { worker, host, sitekey } = places[side].desk ?? {};
  const toml = readFileSync(file, 'utf8');
  const isDev = side === 'development';
  const gateway = isDev ? { worker: places.development.gateway.worker, host: readDevSettings(places, file).HOSTNAME } : { worker: /^name = "([^"\\\n]+)"$/m.exec(toml)[1], host: readSettings(file).HOSTNAME };
  if (typeof worker !== 'string' || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(worker) || worker.endsWith('-dev') !== isDev) wrong(`has no worker with a plain name that ${isDev ? 'ends' : 'does not end'} in -dev`);
  if (typeof host !== 'string' || !/^[a-z0-9][a-z0-9-]*(\.[a-z0-9-]+)+$/.test(host) || host.split('.')[0].endsWith('-dev') !== isDev) wrong(`has no host in lower case whose first part ${isDev ? 'ends' : 'does not end'} in -dev`);
  if (worker === gateway.worker || host === gateway.host) wrong('has the name or the host of the gateway');
  if (typeof sitekey !== 'string' || !/^(0x[A-Za-z0-9_-]{10,60})?$/.test(sitekey)) wrong('has a sitekey that is not one of Turnstile');
  return {
    name: worker,
    main: '../../src/index.ts',
    compatibility_date: /^compatibility_date = "(\d{4}-\d{2}-\d{2})"$/m.exec(toml)[1],
    workers_dev: false,
    preview_urls: false,
    routes: [{ pattern: host, custom_domain: true }],
    // A Thing of production gets no place in development, so that desk looks at both. Production does not look at tests.
    vars: { HOSTNAME: host, GATEWAY: gateway.host, LISTS: [REGISTRY, `${MAIN}gateway/hosted.json`, ...(isDev ? [`${MAIN}gateway/hosted-dev.json`] : [])], ENTRIES: `${MAIN}things/`, STORES: [...storesOf(side, places), ...(isDev ? storesOf('production', places) : [])] },
    assets: { directory: 'site' },
    // The export Desk of the gateway has no public address. Only a Worker of the same account can name it.
    services: [{ binding: 'DESK', service: gateway.worker, entrypoint: 'Desk' }],
    ratelimits: [{ name: 'LIMITER', namespace_id: LIMITS[side], simple: { limit: 20, period: 10 } }],
    observability: { enabled: false },
  };
};
