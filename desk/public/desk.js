// The two pages where a person says yes, docs/desk.md. The app opens it with proof, end and lang behind #. proof is a SHA-256 over the UUID
// and a text that only the app has, so nobody can read the UUID here, and end has its last four characters. The page talks only to its own Worker, never sees a key and keeps nothing. Each language is a page of its own.
const at = (id) => document.getElementById(id);
const given = new URLSearchParams(location.hash.slice(1));
const values = location.hash;
// Out of the address and the history at once, before Turnstile starts. A new link of the app in the same tab changes only this part.
history.replaceState(null, '', location.pathname);
window.addEventListener('hashchange', () => location.reload());

const show = (key) => {
  // A copy, with the language and the direction of the text.
  const text = at(key).cloneNode(true);
  text.removeAttribute('id');
  at('message').replaceChildren(text);
  at('message').scrollIntoView({ block: 'nearest' });
};

// The whole tag first, then the language alone. So ar and ar-SA find ar-EG. What is in the link is compared with the list and never shown.
const options = [...at('language').options];
const find = (wanted) => {
  // Some phones write ar_EG.
  const full = wanted.toLowerCase().replaceAll('_', '-');
  const [short] = full.split('-');
  const by = (test) => options.find(({ lang }) => test(lang.toLowerCase()));
  return by((tag) => tag === full) ?? by((tag) => tag === short) ?? by((tag) => tag.split('-')[0] === short);
};
// The page of the language gets the same values, and lang so that it stays there.
const go = ({ value, lang }, replace) => {
  const next = new URLSearchParams(values.slice(1));
  next.set('lang', lang);
  location[replace ? 'replace' : 'assign'](`${value}#${next}`);
};
const wanted = given.has('lang') ? [given.get('lang')] : navigator.languages;
const right = wanted.map(find).find(Boolean) ?? options.find(({ lang }) => lang === 'en');

const start = () => {
  at('language').addEventListener('change', () => go(options.find(({ value }) => value === at('language').value), false));
  at('languages').hidden = options.length < 2;
  const proof = given.get('proof') ?? '';
  const end = given.get('end') ?? '';
  if (proof === '' && end === '') return show('say_empty');
  if (!/^[0-9a-f]{64}$/.test(proof) || !/^[0-9a-f]{4}$/.test(end)) return show('say_bad_link');
  at('end').textContent = end;
  at('desk').hidden = false;

  let token = '';
  let widget;
  // So that nobody reads all this while the desk is closed. Without an answer the button says it later.
  fetch('/v1/state').then((answer) => answer.json()).then(({ [at('desk').dataset.state]: state }) => {
    if (state !== 'closed' && state !== 'full') return;
    at('desk').hidden = true;
    show(`error_${state}`);
  }).catch(() => {});
  window.addEventListener('load', () => {
    if (!window.turnstile) return show('say_no_challenge');
    widget = window.turnstile.render('#challenge', {
      // Turnstile shows English for a language it does not know.
      sitekey: at('challenge').dataset.sitekey, action: at('desk').dataset.action, size: 'flexible', 'response-field': false, language: document.documentElement.lang.toLowerCase(),
      callback: (value) => { token = value; },
      'expired-callback': () => { token = ''; },
      'error-callback': () => { token = ''; },
    });
  });
  at('desk').addEventListener('submit', async (event) => {
    event.preventDefault();
    if (token === '') return show('say_token');
    at('send').disabled = true;
    show('say_wait');
    try {
      const response = await fetch(at('desk').dataset.api, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ proof, end, notice: Number(at('desk').dataset.notice), token }),
      });
      const { error } = await response.json();
      if (response.ok) {
        at('desk').hidden = true;
        show('say_done');
        // The button that had the focus is gone.
        at('message').focus();
      } else show(['closed', 'full', 'challenge', 'slow'].includes(error) ? `error_${error}` : 'error_other');
    } catch {
      show('error_no_answer');
    } finally {
      at('send').disabled = false;
    }
    // A token works once.
    token = '';
    window.turnstile?.reset(widget);
  });
};
if (right.lang === document.documentElement.lang) start();
else go(right, true);
