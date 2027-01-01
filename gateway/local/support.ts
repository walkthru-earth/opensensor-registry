// The local D1 of wrangler, which is the real one without an account, docs/hosting.md#the-list-in-the-database. npm run test:local starts the tests, after
// npm ci --ignore-scripts in gateway/. Nothing here signs in or leaves this computer.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after } from 'node:test';
import { fileURLToPath } from 'node:url';
import { getPlatformProxy } from 'wrangler';
import { placeIn, prepareDatabase, setDesk, taskOf } from '../database.mjs';
import { devConfig, readDatabase, readSettings } from '../../scripts/lib/hosting.mjs';
import { usedThings } from '../../scripts/lib/used.mjs';

const here = fileURLToPath(new URL('..', import.meta.url));
export const open = (side: 'production' | 'development') => {
  const folder = mkdtempSync(join(tmpdir(), 'gateway-d1-'));
  const ends: (() => unknown)[] = [() => rmSync(folder, { recursive: true, force: true })];
  after(async () => { for (const end of ends.reverse()) await end(); });
  let [config, name, host] = [join(here, 'wrangler.toml'), readDatabase()?.database_name, readSettings().HOSTNAME];
  if (side === 'development') {
    const dev = devConfig();
    config = join(folder, 'wrangler.json');
    [name, host] = [dev.d1_databases[0].database_name, dev.vars.HOSTNAME];
    // dev.mjs writes this file into gateway/.dev/, and the folder of the tables is named from there.
    writeFileSync(config, JSON.stringify({ ...dev, main: join(here, 'src/dev.ts'), d1_databases: [{ ...dev.d1_databases[0], migrations_dir: join(here, '.dev', dev.d1_databases[0].migrations_dir) }] }));
  }
  // The step of a deploy, here with the local database in place of the one of the account.
  const sideOf = (owner: string) => ({ name, host: owner, config, kind: side, where: ['--local', '--persist-to', folder], env: { ...process.env, WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true' } });
  const prepare = (owner = host, used = usedThings(side)) => prepareDatabase({ ...sideOf(owner), used });
  // needs is what the change reads of this repository, for a test with its own Things.
  const turn = (task: string, value?: string | string[], owner = host, needs: object = {}) => setDesk(taskOf(task, ...[value].flat())!, { ...sideOf(owner), ...needs });
  const database = async () => {
    const proxy = await getPlatformProxy<{ THINGS: any }>({ configPath: config, persist: { path: join(folder, 'v3') }, envFiles: [] });
    ends.push(() => proxy.dispose());
    return proxy.env.THINGS;
  };
  const place = (owner = host) => placeIn(sideOf(owner));
  return { host, prepare, turn, place, database };
};
