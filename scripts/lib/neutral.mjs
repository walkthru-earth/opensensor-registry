// What may be said in public about a Thing that nobody looked at. The line of a finding ends with the message of the validator, and that repeats what the
// document says, such as a title, an id or the name of a field. Nothing is imported here, since a job that signs in reads it too.
// A line that has the number alone is one that went through ruleOf before, as the last index has it.
const RULE = /^OST-[A-Z]{3}-[0-9]{3}(?= |$)/;
// The line as verdictOf in store.mjs writes it, up to the path. The title is from the table of the validator. The path counts only when it is one of the
// layout, since each other name can be a text of the owner.
const FINDING = /^(OST-[A-Z]{3}-[0-9]{3} [^,]+(?:, [^,]+)*?, [0-9]+ found), first (.*)$/su;
const PATH = /^(?:the store|collection\.json|thumbnail\.png|(?:year=[0-9]{4}\/(?:month=[0-9]{2}\/(?:day=[0-9]{2}\/data_[0-9]{4}(?:_[0-9]{2})?\.(?:json|parquet)|day=[0-9]{2})?)?)?(?:catalog\.json|README\.md|AGENTS\.md|items\.parquet)?)(?=, )/;
// The texts of our own code that say why nothing is known. What comes after them can be the text of an error.
const OURS = ['the store was not checked in full', 'the store was not checked', 'the store could not be read'];

// What the registry itself finds in a Collection or in the read of it, which the validator does not know. Each is the whole line, with no word of the document.
const ABOUT_COLLECTION = new RegExp(`^(?:${[
  'the Thing moves, and the shared place has no yes of its owner for that, see docs/hosting\\.md#a-sensor-that-moves',
  'a list or an object of the document has more than [0-9]+ items', 'the document has more than [0-9]+ values', 'the checks of the document took longer than [0-9.]+ seconds',
  'the document is not a STAC Collection', 'a Collection has no (?:collections|features)', 'stac_version is not 1\\.1\\.0',
  'HTTP [0-9]{3}', '(?:no answer|the answer stopped early), [A-Za-z_]+', 'not read, the time for this run was used up', 'it is larger than [0-9]+ bytes',
  'it redirects more than [0-9]+ times', 'it redirects to no valid address', 'it is not https, or redirects to an address that is not',
].join('|')})$`);
// A read that fails has the address before the reason.
const ADDRESS = /^https:\/\/[^\s,]+\/collection\.json, /;

// For a file of the network, the number of the rule and no more.
export const ruleOf = (line) => RULE.exec(line)?.[0] ?? 'OST-...';

// For the log, the rule, its title, how often and the first place. A line with no rule is about the Collection, when it is not one of OURS.
export const plainLine = (line) => {
  const [, start, rest] = FINDING.exec(line) ?? [];
  if (start) return `${start}, first ${PATH.exec(rest)?.[0] || 'another path'}`;
  const ours = OURS.find((text) => line === text || line.startsWith(`${text}, `));
  if (ours) return ours;
  const cause = line.replace(ADDRESS, '');
  if (ABOUT_COLLECTION.test(cause)) return `collection.json, ${cause}`;
  return `${RULE.exec(line)?.[0] ?? 'collection.json'}, with no more in this log`;
};
