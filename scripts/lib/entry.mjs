// Reads the entry files of things/. A file can come from a pull request, so it is only ever data here.
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import Ajv from 'ajv/dist/2020.js';
import { parseDocument } from 'yaml';
import { ROOT } from './spec.mjs';

const MAX_ENTRY_BYTES = 4096;
const NAME = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.yaml$/;
const ajv = new Ajv({ allErrors: true });
const validate = ajv.compile(JSON.parse(readFileSync(join(ROOT, 'schema/entry.schema.json'), 'utf8')));

export const parseEntry = (text) => {
  // An anchor, a tag or a duplicate key has no place in an entry. This parser runs no code for any tag.
  const doc = parseDocument(text, { uniqueKeys: true, strict: true });
  const problems = [...doc.errors, ...doc.warnings];
  if (problems.length > 0) return { errors: problems.map((e) => `not valid YAML, ${e.message.split('\n')[0]}`) };
  let entry;
  try {
    entry = doc.toJS({ maxAliasCount: 0 });
  } catch (e) {
    return { errors: [`not valid YAML, ${e.message}`] };
  }
  if (validate(entry)) return { entry, errors: [] };
  // The value is left out, since it can be an email address or a signed URL.
  // The branches of oneOf give an error each, and one line says it better.
  return { errors: validate.errors.filter((e) => !e.schemaPath.startsWith('#/oneOf/')).map((e) => {
    if (e.keyword === 'oneOf') return 'the entry needs one of contact, contact_private and guest, and not more than one';
    const extra = e.params.additionalProperty === undefined ? '' : ` ${JSON.stringify(e.params.additionalProperty)}`;
    return `${e.instancePath.slice(1) || 'the entry'} ${e.message}${extra}`;
  }) };
};

// Returns { name, id, entry, errors }. A link is refused before it is read, since it could point anywhere on the runner.
export const readEntry = (folder, name) => {
  const id = NAME.exec(name)?.[1];
  const result = { name, id, entry: undefined, errors: [] };
  if (!id) result.errors.push('the file name is not a lower case UUID with .yaml');
  const stat = lstatSync(join(folder, name));
  if (!stat.isFile()) result.errors.push('it is not a regular file');
  else if (stat.size > MAX_ENTRY_BYTES) result.errors.push(`it is larger than ${MAX_ENTRY_BYTES} bytes`);
  if (result.errors.length > 0) return result;
  return { ...result, ...parseEntry(readFileSync(join(folder, name), 'utf8')) };
};

const isFolder = (path) => lstatSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;
// A folder that is missing has no entries, since git keeps no empty folder.
export const entryNames = (folder) => {
  if (!lstatSync(folder, { throwIfNoEntry: false })) return [];
  if (!isFolder(folder)) throw new Error(`${folder} is not a folder`);
  return readdirSync(folder).sort();
};

// What a pull request changes in things/, from two checkouts and without git or a shell.
export const changedNames = (base, head) => {
  const [before, after] = [entryNames(base), entryNames(head)];
  const same = (name) => {
    const [a, b] = [join(base, name), join(head, name)];
    return lstatSync(a).isFile() && lstatSync(b).isFile() && readFileSync(a).equals(readFileSync(b));
  };
  return {
    changed: after.filter((name) => !before.includes(name) || !same(name)),
    removed: before.filter((name) => !after.includes(name)),
  };
};
