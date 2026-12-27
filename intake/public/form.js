// The form page of the intake Worker. It talks only to its own Worker, and Turnstile runs in a frame of Cloudflare.
const at = (id) => document.getElementById(id);
const API = '/v1/registrations';
const RECEIPT = /^osr_[A-Za-z0-9_-]{43}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// The English of each message, as in lang/en.json. The rest of the English is in index.html.
const MESSAGES = {
  state_waiting: 'Received. The daily job checks your Thing within about a day. If your store does not answer on 14 days in a row, it is refused and you can send it again.',
  state_review: 'Your Thing passed the check. A maintainer looks at it now.',
  state_listed: 'Your Thing is listed. A new one is on the network page after the next daily run.',
  state_outdated: 'Your Thing is listed, but not with what you sent last. Remove it and send it again if you want to change it.',
  state_replaced: 'The Thing is listed with an entry that is not the one of this registration, so your receipt cannot remove it. Ask a maintainer at the address above.',
  state_refused: 'Not accepted, and your email address is deleted. The collection.json did not pass the check on two days, or your store did not answer on 14 days, or a maintainer said no, or the Thing is already listed. You can correct it and send it again.',
  state_removing: 'You asked for removal, and your email address is deleted. The daily job ends your registration. If the Thing is listed, a maintainer takes it out first.',
  state_second_look: 'Received, but the check of your Thing failed. It is checked again on another day, and refused if it fails again. Until then you can correct the collection.json.',
  error_origin: 'This page was opened from a wrong address. Open it again from the registry.',
  error_challenge: 'The check against robots did not pass. Please try it again.',
  error_not_found: 'No registration has this Thing id and receipt. If you asked for removal, your registration is deleted.',
  error_registered: 'This Thing was registered with another receipt. Use that receipt. If you do not have it, ask a maintainer at the address above.',
  error_in_review: 'We have this Thing already, in review, listed or being removed, and nothing was changed. Look at its state below.',
  error_slow: 'Too many requests from your network. Wait a minute, then try again.',
  error_full: 'Too many Things are waiting. Please send it again in a day or two.',
  error_other: 'It did not work. Please try again later.',
  error_no_answer: 'No answer. Please send it again, that is safe.',
  wrong_thing: 'This is not a Thing id.',
  wrong_collection: 'Use an https address that ends in {path}, with no ? # or {at}.',
  wrong_contact: 'This is not an email address we can use.',
  wrong_notes: 'Use one line of at most 280 characters, with no email address.',
  wrong_consent: 'Please tick the box if you agree.',
  wrong_receipt: 'Open this page again.',
  wrong_receipt_hash: 'Open this page again from the app.',
  wrong_token: 'Please wait for the check against robots, then send again.',
  say_correct: 'Please correct the marked fields.',
  say_no_challenge: 'The check against robots did not load. Allow {host} and open this page again.',
  say_wait: 'One moment.',
  say_done: 'Done.',
  say_give_both: 'Give the Thing id and the receipt. It starts with {start} and has 47 characters.',
  say_copied: 'Receipt copied.',
  say_not_copied: 'Copying did not work. Select the receipt and copy it.',
};

// The part after # stays in the browser. An app can give thing, collection, receipt_hash and lang, and nothing else is read.
// The hash lets it keep the receipt to itself. Without one the page makes a receipt and shows it.
const given = new URLSearchParams(location.hash.slice(1));
history.replaceState(null, '', location.pathname);
const hash = given.get('receipt_hash') ?? '';
const fromApp = /^[0-9a-f]{64}$/.test(hash);
const random = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))));
const receipt = `osr_${random.replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')}`;
for (const name of ['thing', 'collection']) at(name).value = given.get(name) ?? '';
at('from-app').hidden = !fromApp;
at('own-copy').hidden = fromApp;
at('bad-link').hidden = fromApp || (hash === '' && !given.has('receipt'));
if (!fromApp) at('receipt').textContent = receipt;

// The language on screen. `texts` has its own texts, by group and key, and is empty for English.
let shown = 'en';
let texts = {};
const ENGLISH = Object.fromEntries(Object.entries(MESSAGES).map(([key, text]) => [`form.${key}`, text]));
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
const putMessage = (element, key) => put(element, `form.${key}`, {
  path: document.querySelector('[data-slot="path"]').cloneNode(true), at: code('@'), host: code('challenges.cloudflare.com'), start: code('osr_'),
});

// These have a message but no input to mark.
const UNSEEN = ['receipt', 'receipt_hash', 'token'];
const FIELDS = ['thing', 'collection', 'contact', 'notes', 'consent', ...UNSEEN];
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
    // With the box ticked, the Worker does not know the consent text of this page, so the page is too old.
    const old = name === 'consent' && at(name).checked;
    if (wrong.includes(name)) putMessage(at(`${name}-error`), old ? 'wrong_receipt' : `wrong_${name}`);
    else at(`${name}-error`).textContent = '';
    if (!UNSEEN.includes(name)) at(name).setAttribute('aria-invalid', String(wrong.includes(name)));
  }
};
const mark = (names) => {
  wrong = names;
  showWrong();
  if (names.length === 0) return;
  say('say_correct');
  at(FIELDS.find((name) => names.includes(name) && !UNSEEN.includes(name)))?.focus();
};

// The registry checks the address itself. This link only lets the person look first.
const showLook = () => {
  const address = at('collection').value.trim();
  const good = /^https:\/\//i.test(address) && URL.canParse(address);
  at('look').hidden = !good;
  if (good) at('look').href = address;
  else at('look').removeAttribute('href');
};
at('collection').addEventListener('input', showLook);
showLook();

const showChallenge = () => {
  token = '';
  if (widget !== undefined) window.turnstile.remove(widget);
  widget = window.turnstile.render('#challenge', {
    // Turnstile shows English for a language it does not know.
    sitekey: at('challenge').dataset.sitekey, action: 'register', size: 'flexible', 'response-field': false, language: shown.toLowerCase(),
    callback: (value) => { token = value; },
    'expired-callback': () => { token = ''; },
    'error-callback': () => { token = ''; },
  });
};
window.addEventListener('load', () => {
  if (window.turnstile) showChallenge();
  else say('say_no_challenge');
});

const ask = async (path, options) => {
  for (const button of document.querySelectorAll('button')) button.disabled = true;
  say('say_wait');
  try {
    const response = await fetch(path, options);
    const answer = await response.json();
    const known = (key, other) => (Object.hasOwn(MESSAGES, key) ? key : other);
    if (response.ok) say(answer.second_look === true ? 'state_second_look' : known(`state_${answer.state}`, 'say_done'), answer.pull_url);
    else say(known(`error_${String(answer.error).replaceAll(' ', '_')}`, 'error_other'));
    if (answer.error === 'input') mark(answer.fields ?? []);
  } catch {
    say('error_no_answer');
  } finally {
    for (const button of document.querySelectorAll('button')) button.disabled = false;
  }
};

at('register').addEventListener('submit', async (event) => {
  event.preventDefault();
  const value = (name) => at(name).value.trim();
  const missing = [
    !UUID.test(value('thing')) && 'thing', !value('collection').startsWith('https://') && 'collection', !at('contact').checkValidity() && 'contact',
    !at('consent').checked && 'consent', token === '' && 'token',
  ].filter(Boolean);
  mark(missing);
  if (missing.length > 0) return;
  const body = { thing: value('thing'), collection: value('collection'), contact: value('contact'), notes: value('notes'), consent: at('consent').dataset.version, ...(fromApp ? { receipt_hash: hash } : { receipt }), token };
  await ask(API, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  // A token works once.
  token = '';
  window.turnstile?.reset(widget);
});

const manage = (method) => {
  const thing = at('own-thing').value.trim().toLowerCase();
  const secret = at('own-receipt').value.trim();
  if (!UUID.test(thing) || !RECEIPT.test(secret)) return say('say_give_both');
  return ask(`${API}/${thing}`, { method, headers: { authorization: `Bearer ${secret}` } });
};
at('manage').addEventListener('submit', (event) => { event.preventDefault(); manage('GET'); });
at('remove').addEventListener('click', () => manage('DELETE'));
at('copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(receipt);
    say('say_copied');
  } catch {
    say('say_not_copied');
  }
});

// The language, docs/languages.md. The choice is not stored, and nothing of it gets into an address but a tag of the list.
const FIRST = at('consent').dataset.version;
const load = async (path) => {
  const response = await fetch(path, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error('no file');
  return response.json();
};
// Takes a text only when it translates the English of this page. The consent text is taken as a whole or the language is not
// shown, since nobody may agree to a mix.
const read = (file, tag) => {
  const own = {};
  for (const [key, en] of Object.entries(ENGLISH)) {
    const [group, name] = key.split('.');
    const pair = file?.[group]?.[name];
    if (pair?.en === en && typeof pair.text === 'string' && pair.text.trim() !== '' && slotsOf(pair.text) === slotsOf(en)) own[key] = pair.text;
  }
  const version = file?.consent?.version;
  const whole = Object.keys(ENGLISH).every((key) => !key.startsWith('consent.') || Object.hasOwn(own, key));
  if (!whole || typeof version !== 'string' || !version.startsWith(`${FIRST}-${tag}`)) throw new Error('no consent text');
  return { own, version };
};
let turn = 0;
const choose = async ({ tag, dir }, byPerson) => {
  turn += 1;
  const mine = turn;
  at('language-error').textContent = '';
  if (tag === shown) return;
  let next = { own: {}, version: FIRST };
  try {
    if (tag !== 'en') next = read(await load(`/lang/${tag}.json`), tag);
  } catch {
    if (mine !== turn) return;
    at('language').value = shown;
    if (byPerson) putMessage(at('language-error'), 'error_other');
    return;
  }
  // A newer choice was made while this one loaded.
  if (mine !== turn) return;
  shown = tag;
  texts = next.own;
  document.documentElement.lang = tag;
  document.documentElement.dir = dir;
  at('language').value = tag;
  // The person has not read this consent text yet.
  at('consent').checked = false;
  at('consent').dataset.version = next.version;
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
