#!/usr/bin/env node
// Sends what scripts/check-hosted.mjs found to the gateway, docs/hosting.md#the-daily-report. Its job installs nothing and reads no document of a Thing.
//   node scripts/report-hosted.mjs <file> [--dev]
import { lstatSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readDevSettings, readSettings } from './lib/hosting.mjs';
import { reportOf, sendReport } from './lib/hosted.mjs';
import { complain, say } from './lib/text.mjs';

const MAX_BYTES = 8 * 1024 * 1024;
const WORDS = {
  taken: 'The gateway took the report',
  paused: 'The gateway took the report. It is paused, so each Thing of its database waits until desk:resume, docs/hosting.md#when-the-database-goes-back-in-time',
  old: 'The gateway has a report that is as new or newer, so this one changed nothing',
  unknown: 'This gateway takes no report yet. Deploy it, docs/hosting.md#its-deploy-and-its-limits',
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [file, side, ...more] = process.argv.slice(2);
  if (!file || ![undefined, '--dev'].includes(side) || more.length > 0) {
    complain('usage: node scripts/report-hosted.mjs <file> [--dev]');
    process.exit(2);
  }
  try {
    const about = lstatSync(file);
    if (!about.isFile() || about.size > MAX_BYTES) throw new Error('the file of the check is not a file, or too large');
    const report = reportOf(readFileSync(file, 'utf8'));
    const { HOSTNAME } = side ? readDevSettings() : readSettings();
    const what = WORDS[await sendReport(report, HOSTNAME)];
    say(`${what}. It has ${report.things.length} Things`);
    if (process.env.GITHUB_ACTIONS && what === WORDS.paused) console.log(`::warning title=The gateway is paused::${what}`);
    if (process.env.GITHUB_ACTIONS && what === WORDS.unknown) console.log(`::notice title=Report not taken::${what}`);
  } catch (e) {
    complain(e.message);
    process.exitCode = 1;
  }
}
