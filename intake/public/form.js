// The form page of the intake Worker. It talks only to its own Worker, and Turnstile runs in a frame of Cloudflare.
const at = (id) => document.getElementById(id);
const API = '/v1/registrations';
const RECEIPT = /^osr_[A-Za-z0-9_-]{43}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATES = {
  waiting: 'Received. The daily job checks your Thing within about a day. If your store does not answer on 14 days in a row, it is refused and you can send it again.',
  review: 'Your Thing passed the check. A maintainer looks at it now.',
  listed: 'Your Thing is listed. A new one is on the network page after the next daily run.',
  outdated: 'Your Thing is listed, but not with what you sent last. Remove it and send it again if you want to change it.',
  replaced: 'The Thing is listed with an entry that is not the one of this registration, so your receipt cannot remove it. Ask a maintainer at the address above.',
  refused: 'Not accepted, and your email address is deleted. The collection.json did not pass the check on two days, or your store did not answer on 14 days, or a maintainer said no, or the Thing is already listed. You can correct it and send it again.',
  removing: 'You asked for removal, and your email address is deleted. The daily job ends your registration. If the Thing is listed, a maintainer takes it out first.',
};
const SECOND_LOOK = 'Received, but the check of your Thing failed. It is checked again on another day, and refused if it fails again. Until then you can correct the collection.json.';
const ERRORS = {
  origin: 'This page was opened from a wrong address. Open it again from the registry.',
  challenge: 'The check against robots did not pass. Please try it again.',
  'not found': 'No registration has this Thing id and receipt. If you asked for removal, your registration is deleted.',
  registered: 'This Thing was registered with another receipt. Use that receipt. If you do not have it, ask a maintainer at the address above.',
  in_review: 'We have this Thing already, in review, listed or being removed, and nothing was changed. Look at its state below.',
  slow: 'Too many requests from your network. Wait a minute, then try again.',
  full: 'Too many Things are waiting. Please send it again in a day or two.',
};
const FIELDS = {
  thing: 'This is not a Thing id.',
  collection: 'Use an https address that ends in /thing=<the Thing id above>/collection.json, with no ? # or @.',
  contact: 'This is not an email address we can use.',
  notes: 'Use one line of at most 280 characters, with no email address.',
  consent: 'Please tick the box if you agree.',
  receipt: 'Open this page again.',
  receipt_hash: 'Open this page again from the app.',
  token: 'Please wait for the check against robots, then send again.',
};

// The part after # stays in the browser. An app can give thing, collection and receipt_hash, and nothing else is read.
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

// These have a message but no input to mark.
const UNSEEN = ['receipt', 'receipt_hash', 'token'];
let token = '';
let widget;
const say = (text, pull) => {
  at('message').textContent = text;
  // Only an address on GitHub becomes a link.
  const link = typeof pull === 'string' && pull.startsWith('https://github.com/');
  at('pull').hidden = !link;
  if (link) at('pull').href = pull;
  at('message').scrollIntoView({ block: 'nearest' });
};
const mark = (names) => {
  for (const name of Object.keys(FIELDS)) {
    at(`${name}-error`).textContent = names.includes(name) ? FIELDS[name] : '';
    if (!UNSEEN.includes(name)) at(name).setAttribute('aria-invalid', String(names.includes(name)));
  }
  if (names.length === 0) return;
  say('Please correct the marked fields.');
  at(names.find((name) => !UNSEEN.includes(name)))?.focus();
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

window.addEventListener('load', () => {
  if (!window.turnstile) return say('The check against robots did not load. Allow challenges.cloudflare.com and open this page again.');
  widget = window.turnstile.render('#challenge', {
    sitekey: at('challenge').dataset.sitekey, action: 'register', size: 'flexible', 'response-field': false,
    callback: (value) => { token = value; },
    'expired-callback': () => { token = ''; },
    'error-callback': () => { token = ''; },
  });
});

const ask = async (path, options) => {
  for (const button of document.querySelectorAll('button')) button.disabled = true;
  say('One moment.');
  try {
    const response = await fetch(path, options);
    const answer = await response.json();
    if (response.ok) say(answer.second_look === true ? SECOND_LOOK : STATES[answer.state] ?? 'Done.', answer.pull_url);
    else say(ERRORS[answer.error] ?? 'It did not work. Please try again later.');
    if (answer.error === 'input') mark(answer.fields ?? []);
  } catch {
    say('No answer. Please send it again, that is safe.');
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
  if (!UUID.test(thing) || !RECEIPT.test(secret)) return say('Give the Thing id and the receipt. It starts with osr_ and has 47 characters.');
  return ask(`${API}/${thing}`, { method, headers: { authorization: `Bearer ${secret}` } });
};
at('manage').addEventListener('submit', (event) => { event.preventDefault(); manage('GET'); });
at('remove').addEventListener('click', () => manage('DELETE'));
at('copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(receipt);
    say('Receipt copied.');
  } catch {
    say('Copying did not work. Select the receipt and copy it.');
  }
});
