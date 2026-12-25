#!/usr/bin/env node
// Checks every entry and writes the network site into _site/, or the folder after --out.
// catalog.json, README.md, AGENTS.md, index.json, index.html, and admin/ when the repository has one.
// A Thing that fails its check stays in index.json with its status and errors, and leaves catalog.json after 30 days.
// SITE_URL, when set, is where the site is published. The build reads the last index.json there and names it in catalog.json.
// FORM_SIGN_IN, when true, says that the sign in of admin/ works, and the page then links to it.
// It does not fail the build, since the store of one owner must not stop the network. A Catalog that is not valid does.
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { adminErrors } from './lib/admin.mjs';
import { checkThings, stacErrors } from './lib/collection.mjs';
import { entryNames, readEntry } from './lib/entry.mjs';
import { loadHistory, siteOf } from './lib/history.mjs';
import { buildCatalog, buildIndex, indexText, renderAgents, renderPage, renderReadme } from './lib/network.mjs';
import { ROOT, loadSpec } from './lib/spec.mjs';
import { selfTest } from './lib/store.mjs';
import { complain, printable, say } from './lib/text.mjs';

export const build = async ({ things, out, admin, now, site, form = false, options }) => {
  const hasAdmin = existsSync(admin);
  const changed = hasAdmin ? adminErrors(admin) : [];
  if (changed.length > 0) throw new Error(changed.join(', '));
  const spec = await loadSpec();
  await selfTest(spec);
  const results = await checkThings(entryNames(things).map((name) => readEntry(things, name)), spec, { shuffle: now.slice(0, 10), ...options });
  const history = await loadHistory(site, options);
  const index = buildIndex(results, spec, now, history);
  const catalog = buildCatalog(index, spec, site);
  const errors = await stacErrors(catalog, spec);
  if (errors.length > 0) throw new Error(`the network Catalog is not valid, ${errors.join(', ')}`);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const json = (doc) => `${JSON.stringify(doc, null, 2)}\n`;
  for (const [name, text] of Object.entries({
    'catalog.json': json(catalog),
    'index.json': indexText(index),
    'README.md': renderReadme(catalog, spec.portolan),
    'AGENTS.md': renderAgents(catalog),
    'index.html': renderPage(index, { form: form && hasAdmin }),
  })) writeFileSync(join(out, name), text);
  if (hasAdmin) cpSync(admin, join(out, 'admin'), { recursive: true, filter: (path) => basename(path) !== '.DS_Store' });
  return index;
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { out: { type: 'string' } } });
  const out = values.out ? resolve(process.env.INIT_CWD ?? process.cwd(), values.out) : join(ROOT, '_site');
  // The output folder is deleted first, so it may only be new, empty or an earlier build.
  if (existsSync(out) && !existsSync(join(out, 'index.json'))) {
    complain(`${out} exists and is not an earlier build`);
    process.exit(2);
  }
  const { things, history } = await build({
    things: join(ROOT, 'things'), out, admin: join(ROOT, 'admin'), now: new Date().toISOString(),
    site: siteOf(process.env.SITE_URL), form: process.env.FORM_SIGN_IN === 'true',
  });
  if (history.message) {
    say(`warning, ${history.message}`);
    if (process.env.GITHUB_ACTIONS && history.status !== 'off') console.log(`::warning title=History::${printable(history.message).replaceAll('%', '%25')}`);
  }
  for (const { entry, status, errors, warnings, stale, store_checked: checked, last_checked: now } of things) {
    say(`${status} ${entry}${stale ? ', still linked' : ''}`);
    for (const error of errors) say(`  ${error}`);
    for (const warning of warnings) say(`  warning, ${warning}`);
    if (checked !== now) say(`  store last checked in full, ${checked ?? 'never'}`);
    if (status !== 'valid' && process.env.GITHUB_ACTIONS) {
      console.log(`::warning title=${status} Thing::${printable(entry).replaceAll('%', '%25')} is ${status}, see the log of the build step`);
    }
  }
  const linked = things.filter((t) => t.status === 'valid' || t.stale).length;
  say(`${things.length} Things, ${linked} linked in the Catalog. Written to ${out}`);
}
