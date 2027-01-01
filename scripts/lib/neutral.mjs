// What may be said in public about a Thing that nobody looked at. The line of a finding ends with the message of the validator, and that repeats what the
// document says, such as a title, an id or the name of a field. Nothing is imported here, since a job that signs in reads it too.
const RULE = /^OST-[A-Z]{3}-[0-9]{3}(?= )/;
// The line as verdictOf in store.mjs writes it, up to the path. The title is from the table of the validator. The path counts only when it is one of the
// layout, since each other name can be a text of the owner.
const FINDING = /^(OST-[A-Z]{3}-[0-9]{3} [^,]+(?:, [^,]+)*?, [0-9]+ found), first (.*)$/su;
const PATH = /^(?:the store|collection\.json|thumbnail\.png|(?:year=[0-9]{4}\/(?:month=[0-9]{2}\/(?:day=[0-9]{2}\/data_[0-9]{4}(?:_[0-9]{2})?\.(?:json|parquet)|day=[0-9]{2})?)?)?(?:catalog\.json|README\.md|AGENTS\.md|items\.parquet)?)(?=, )/;
// The texts of our own code that say why nothing is known. What comes after them can be the text of an error.
const OURS = ['the board was sending its newest file', 'the store was not checked in full', 'the store was not checked', 'the store could not be read'];

// For a file of the network, the number of the rule and no more.
export const ruleOf = (line) => RULE.exec(line)?.[0] ?? 'OST-...';

// For the log, the rule, its title, how often and the first place.
export const plainLine = (line) => {
  const [, start, rest] = FINDING.exec(line) ?? [];
  if (start) return `${start}, first ${PATH.exec(rest)?.[0] || 'another path'}`;
  return OURS.find((text) => line === text || line.startsWith(`${text}, `)) ?? (/^HTTP [0-9]{3}$/.test(line) ? line : `${ruleOf(line)}, with no more in this log`);
};
