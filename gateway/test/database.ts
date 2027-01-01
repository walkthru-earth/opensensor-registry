// A database for the tests, with the SQLite of Node.js and the real tables. local/ has the same with the D1 of wrangler.
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { Database } from '../src/list.ts';

const folder = new URL('../migrations/', import.meta.url);
export const startDatabase = (host: string | undefined) => {
  const sqlite = new DatabaseSync(':memory:');
  for (const file of readdirSync(folder).sort()) sqlite.exec(readFileSync(new URL(file, folder), 'utf8'));
  if (host) sqlite.prepare('INSERT INTO gateway (one, host) VALUES (1, ?)').run(host);
  const asked: string[] = [];
  const database: Database = {
    prepare: (query) => ({ bind: (...values) => ({ first: async () => { asked.push(query); return sqlite.prepare(query).get(...values as SQLInputValue[]) ?? null; } }) }),
  };
  return { sqlite, database, asked };
};
// One that answers each question with this.
export const answering = (first: () => Promise<Record<string, unknown> | null>): Database => ({ prepare: () => ({ bind: () => ({ first }) }) });
