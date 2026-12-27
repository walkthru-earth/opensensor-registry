// The page for a person with no GitHub account, docs/guest.md. The form of the registry or the app opens it with the values
// behind #. The person looks at them and sends them. It talks only to its own Worker, and Turnstile runs in a frame of Cloudflare.
const at = (id) => document.getElementById(id);
const API = '/v1/guest';
// The rules of src/rules.ts, a test compares them. The Worker decides, these only say it before the person sends.
const COLLECTION = /^https:\/\/[A-Za-z0-9.-]+(:[0-9]+)?\/([^\s?#@\\<>"]+\/)?collection\.json$/;
const EMAIL_IN_NOTES = /[^\s@]@[^\s@]/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HIDDEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;
const HIDDEN_IN_NOTES = /(?![\u200c-\u200f]|\p{Variation_Selector})[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u;
const SEEN = /(?!\p{Default_Ignorable_Code_Point})\S/u;
// The English of each message, as in lang/en.json. The rest of the English is in guest.html.
const MESSAGES = {
  say_wait: 'One moment. We read your collection.json and open the pull request.',
  say_sent: 'Done. Your pull request is open, and a maintainer looks at it. Keep this link.',
  say_bad_link: 'These values cannot be sent. Go back to the form, correct them and open this page again.',
  say_empty: 'This page needs the values of the form. Fill in the form of the registry first, and it opens this page.',
  say_no_challenge: 'The check against robots did not load. Allow {host} and open this page again.',
  wrong_thing: 'This is not a Thing id.',
  wrong_collection: 'Use an https address that ends in {path}, with no ? # or {at}. Its host must be a public name.',
  wrong_notes: 'Use at most 280 characters, with no email address and no hidden characters.',
  wrong_token: 'If the check against robots shows a box, tick it. If not, wait a moment. Then send again.',
  error_origin: 'This page was opened from a wrong address. Open it again from the form.',
  error_closed: 'Sending without a GitHub account is switched off here. Nothing was sent.',
  error_challenge: 'The check against robots did not pass. Please try it again.',
  error_slow: 'Too many requests from your network. Wait a minute, then try again.',
  error_listed: 'This Thing is in the registry already. Nothing was sent.',
  error_pending: 'A pull request for this Thing is open already. It can have other values than yours. Look at it on GitHub.',
  error_busy: 'This Thing was sent a few minutes ago, and that is not done yet. Try again in 10 minutes.',
  error_full: 'Too many Things are waiting for a maintainer. Please send it again in a day or two.',
  error_store: 'We could not read your collection.json. It must open for everyone at this address, in 10 seconds and with at most 1 MiB. Then send again.',
  error_collection: 'The file at this address is not the STAC 1.1.0 Collection of this Thing. Its {id} must be the Thing id.',
  error_github: 'GitHub did not take it. Please send it again in a few minutes, that is safe.',
  error_other: 'It did not work. Please try again later.',
  error_no_answer: 'No answer. Please send it again, that is safe.',
};

// The part after # stays in the browser until the person sends it. It stays in the address too, so a reload keeps the values.
const given = new URLSearchParams(location.hash.slice(1));
// The form can open another Thing in the same tab, and then only this part changes.
window.addEventListener('hashchange', () => location.reload());
const entry = {
  thing: (given.get('thing') ?? '').trim().toLowerCase(),
  collection: (given.get('collection') ?? '').trim(),
  // One line, as the Worker writes it.
  notes: (given.get('notes') ?? '').trim().split(/[\r\n\t]+/).map((line) => line.trim()).filter(Boolean).join(' '),
};
// The same as isPublic in src/store.ts, a host with a public name. A test compares them.
const isPublic = (address) => {
  if (!URL.canParse(address)) return false;
  const labels = new URL(address).hostname.replace(/\.$/, '').split('.');
  const last = labels.at(-1);
  return labels.length > 1 && labels.every(Boolean) && /^[a-z][a-z0-9-]*$/.test(last) && !['localhost', 'local', 'internal', 'arpa'].includes(last);
};
// The size of the entry as the Worker writes it, which may have 4096 bytes.
const bytes = new TextEncoder().encode(`collection: ${JSON.stringify(entry.collection)}\nguest: true\n${entry.notes === '' ? '' : `notes: ${JSON.stringify(entry.notes)}\n`}`).length;
const isEmpty = entry.thing === '' && entry.collection === '';
const bad = [
  !UUID.test(entry.thing) && 'thing',
  ([...entry.collection].length > 1000 || HIDDEN.test(entry.collection) || !COLLECTION.test(entry.collection)
    || !entry.collection.endsWith(`/thing=${entry.thing}/collection.json`) || !isPublic(entry.collection) || bytes > 4096) && 'collection',
  ([...entry.notes].length > 280 || HIDDEN_IN_NOTES.test(entry.notes) || (entry.notes !== '' && !SEEN.test(entry.notes)) || EMAIL_IN_NOTES.test(entry.notes)) && 'notes',
].filter(Boolean);
// Anyone can make a link to this page. So a value is text only, not too long, counted in characters as the limits above, and a hidden character is one the person sees.
for (const name of ['thing', 'collection', 'notes']) {
  at(name).textContent = [...entry[name]].slice(0, 1200).join('').replace(new RegExp((name === 'notes' ? HIDDEN_IN_NOTES : HIDDEN).source, 'gu'), '\ufffd');
}
at('no-notes').hidden = entry.notes !== '';
at('guest').hidden = isEmpty;
at('look').hidden = bad.includes('collection');
if (!bad.includes('collection')) at('look').href = entry.collection;
at('send').hidden = bad.length > 0;

// The language on screen. `texts` has its own texts, by group and key, and is empty for English.
let shown = 'en';
let texts = {};
const ENGLISH = Object.fromEntries(Object.entries(MESSAGES).map(([key, text]) => [`guest.${key}`, text]));
// 'a {b} c' gives ['a ', 'b', ' c'].
const partsOf = (text) => text.split(/\{([a-z_]+)\}/);
const slotsOf = (text) => partsOf(text).filter((_, i) => i % 2 === 1).sort().join();

// The page itself is the English text. An element with data-slot stands at a placeholder, and each language keeps it.
const places = [...document.querySelectorAll('[data-text]')].map((element) => {
  const slots = {};
  const key = element.dataset.text;
  ENGLISH[key] = [...element.childNodes].map((node) => {
    if (node.nodeType === 3) return node.data;
    slots[node.dataset.slot] = node;
    return `{${node.dataset.slot}}`;
  }).join('').trim();
  return { element, key, slots };
});
// Text goes in as text nodes only, never as HTML.
const put = (element, key, slots = {}) => {
  const own = Object.hasOwn(texts, key);
  element.replaceChildren(...partsOf(own ? texts[key] : ENGLISH[key]).map((part, i) => (i % 2 === 1 ? slots[part] : part)));
  // English in a page of another language says so.
  for (const [name, value] of [['lang', 'en'], ['dir', 'ltr']]) {
    if (own || shown === 'en') element.removeAttribute(name);
    else element.setAttribute(name, value);
  }
};
const code = (text) => {
  const element = document.createElement('code');
  element.dir = 'ltr';
  element.textContent = text;
  return element;
};
const putMessage = (element, key) => put(element, `guest.${key}`, {
  path: code(`/thing=${UUID.test(entry.thing) ? entry.thing : 'id'}/collection.json`), at: code('@'), host: code('challenges.cloudflare.com'), id: code('id'),
});

const FIELDS = ['thing', 'collection', 'notes'];
// What is on screen, as keys, so that another language can show it again.
let said;
let wrong = [];
let token = '';
let widget;
const say = (key, pull) => {
  said = key;
  putMessage(at('message'), key);
  // Only an address on GitHub becomes a link.
  const link = typeof pull === 'string' && pull.startsWith('https://github.com/');
  at('pull').hidden = !link;
  if (link) at('pull').href = pull;
  at('message').scrollIntoView({ block: 'nearest' });
};
const showWrong = () => {
  for (const name of FIELDS) {
    if (wrong.includes(name)) putMessage(at(`${name}-error`), `wrong_${name}`);
    else at(`${name}-error`).textContent = '';
  }
};
const mark = (names) => {
  wrong = names;
  showWrong();
};

const showChallenge = () => {
  token = '';
  if (widget !== undefined) window.turnstile.remove(widget);
  widget = window.turnstile.render('#challenge', {
    // Turnstile shows English for a language it does not know.
    sitekey: at('challenge').dataset.sitekey, action: 'guest', size: 'flexible', 'response-field': false, language: shown.toLowerCase(),
    callback: (value) => { token = value; },
    'expired-callback': () => { token = ''; },
    'error-callback': () => { token = ''; },
  });
};
if (isEmpty) say('say_empty');
else if (bad.length > 0) {
  mark(bad);
  say('say_bad_link');
} else {
  window.addEventListener('load', () => {
    if (window.turnstile) showChallenge();
    else say('say_no_challenge');
  });
}

at('guest').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (bad.length > 0) return;
  mark([]);
  // In the message, since a screen reader reads that one out. An empty error of a field is not on the page, so it would not.
  if (token === '') return void say('wrong_token');
  at('send').disabled = true;
  say('say_wait');
  try {
    const response = await fetch(API, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...entry, token }),
    });
    const answer = await response.json();
    const error = `error_${answer.error}`;
    if (response.ok) {
      at('guest').hidden = true;
      say('say_sent', answer.pull_url);
      // The button that had the focus is gone.
      at(at('pull').hidden ? 'message' : 'pull').focus();
    } else if (answer.error === 'input') {
      mark(FIELDS.filter((name) => Array.isArray(answer.fields) && answer.fields.includes(name)));
      say(answer.fields?.join?.() === 'token' ? 'error_challenge' : 'say_bad_link');
    } else say(Object.hasOwn(MESSAGES, error) ? error : 'error_other', answer.pull_url);
  } catch {
    say('error_no_answer');
  } finally {
    at('send').disabled = false;
  }
  // A token works once.
  token = '';
  window.turnstile?.reset(widget);
});

// The language, docs/languages.md. The choice is not stored, and nothing of it gets into an address but a tag of the list.
const load = async (path) => {
  const response = await fetch(path, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error('no file');
  return response.json();
};
// Takes a text only when it translates the English of this page. Each other text is in English.
const read = (file) => {
  const own = {};
  for (const [key, en] of Object.entries(ENGLISH)) {
    const [group, name] = key.split('.');
    const pair = file?.[group]?.[name];
    if (pair?.en === en && typeof pair.text === 'string' && pair.text.trim() !== '' && slotsOf(pair.text) === slotsOf(en)) own[key] = pair.text;
  }
  if (Object.keys(own).length === 0) throw new Error('no texts');
  return own;
};
let turn = 0;
const choose = async ({ tag, dir }, byPerson) => {
  turn += 1;
  const mine = turn;
  at('language-error').textContent = '';
  if (tag === shown) return;
  let next = {};
  try {
    if (tag !== 'en') next = read(await load(`/lang/${tag}.json`));
  } catch {
    if (mine !== turn) return;
    at('language').value = shown;
    if (byPerson) putMessage(at('language-error'), 'error_other');
    return;
  }
  // A newer choice was made while this one loaded.
  if (mine !== turn) return;
  shown = tag;
  texts = next;
  document.documentElement.lang = tag;
  document.documentElement.dir = dir;
  at('language').value = tag;
  for (const { element, key, slots } of places) put(element, key, slots);
  if (said !== undefined) putMessage(at('message'), said);
  showWrong();
  if (widget !== undefined) showChallenge();
};

// The whole tag first, then the language alone. So ar and ar-SA find ar-EG, and pt-BR finds pt.
const find = (list, wanted) => {
  // Some phones write ar_EG.
  const full = wanted.toLowerCase().replaceAll('_', '-');
  const [short] = full.split('-');
  const by = (test) => list.find(({ tag }) => test(tag.toLowerCase()));
  return by((tag) => tag === full) ?? by((tag) => tag === short) ?? by((tag) => tag.split('-')[0] === short);
};
const start = async () => {
  const list = (await load('/lang/index.json')).filter((l) => /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(l?.tag) && typeof l.name === 'string' && ['ltr', 'rtl'].includes(l.dir));
  const english = list.find(({ tag }) => tag === 'en');
  if (!english || list.length < 2) return;
  at('language').replaceChildren(...list.map(({ tag, name, dir }) => {
    const option = document.createElement('option');
    Object.assign(option, { value: tag, textContent: name, lang: tag, dir });
    return option;
  }));
  at('language').value = shown;
  at('language').addEventListener('change', () => choose(list.find(({ tag }) => tag === at('language').value), true));
  at('languages').hidden = false;
  // A language in the link counts alone. It is compared with the list and never shown.
  const wanted = given.has('lang') ? [given.get('lang')] : navigator.languages;
  await choose(wanted.map((tag) => find(list, tag)).find(Boolean) ?? english, false);
};
// Without the list the page stays in English.
start().catch(() => {});
