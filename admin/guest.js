// Ours, not part of the CMS. Runs before it on guest.html, the form without an account. See docs/cms.md.
// The CMS works on its test backend, which has no server. This keeps all of that in the memory of the page, and after Save
// it opens the page of the intake Worker with the values in the fragment. It sends nothing itself.
{
  const SEND = 'https://opensensor-intake.walkthru-earth.workers.dev/guest';
  const FORM = '#/collections/things/new';
  const START = './';

  // The sign in of admin/ is in the browser storage of this same site, and the CMS deletes a sign in that is not for its own
  // backend. So here the CMS gets a storage of its own, which is gone with the page. It never sees the real one.
  const memory = (first) => {
    const items = new Map(Object.entries(first));
    return {
      get length() {
        return items.size;
      },
      key: (n) => [...items.keys()][n] ?? null,
      getItem: (name) => items.get(String(name)) ?? null,
      setItem: (name, value) => {
        items.set(String(name), String(value));
      },
      removeItem: (name) => {
        items.delete(String(name));
      },
      clear: () => items.clear(),
    };
  };
  const replace = (target, name, value) => Object.defineProperty(target, name, { value });
  replace(
    window,
    'localStorage',
    memory({
      // With this the CMS opens the form at once and asks nobody to sign in to a test repository.
      'sveltia-cms.user': JSON.stringify({ backendName: 'test-repo' }),
      'sveltia-cms.prefs': JSON.stringify({ useDraftBackup: false }),
    }),
  );
  replace(window, 'sessionStorage', memory({}));
  replace(window, 'indexedDB', undefined);
  // Without these two the test backend keeps its files in memory, also in a browser that cannot write such files.
  replace(window, 'FileSystemFileHandle', undefined);
  replace(navigator, 'storage', undefined);

  // The form is the only screen here. The lists, the settings and the account menu of the CMS are of no use to a guest, so
  // each way out of the form leads to the start page.
  const isForm = (address) => {
    const { hash } = new URL(address, location.href);
    return hash === FORM || hash.startsWith(`${FORM}?`);
  };
  let leaving = false;
  const leave = (address) => {
    if (leaving) return;
    leaving = true;
    location.assign(address);
  };
  if (!isForm(location.href)) history.replaceState(null, '', FORM);
  const replaceState = history.replaceState.bind(history);
  for (const name of ['pushState', 'replaceState']) {
    const original = history[name].bind(history);
    history[name] = (state, title, address) => {
      if (address === undefined || address === null || isForm(address)) original(state, title, address);
      else leave(START);
    };
  }
  window.addEventListener('hashchange', () => {
    if (!isForm(location.href)) leave(START);
  });
  // Back from the next page. The browser may show the old page again, where the form is closed, so load it new.
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) location.reload();
  });

  const query = (values) =>
    Object.entries(values)
      .filter(([, value]) => value)
      .map(([name, value]) => `${name}=${encodeURIComponent(value)}`)
      .join('&');

  const send = ({ entry }) => {
    const { thing, collection, notes } = entry.data;
    const values = { thing: thing.toLowerCase(), collection, notes: notes?.trim() };
    // So that Back shows the form with the values in it.
    replaceState(history.state, '', `${FORM}?${query(values)}`);
    leave(`${SEND}#${query({ ...values, lang: window.guestTexts().lang })}`);
  };

  const showTexts = () => {
    const texts = window.guestTexts();
    const note = document.getElementById('guest-note');
    note.lang = texts.lang;
    note.dir = texts.dir;
    for (const part of note.querySelectorAll('[data-text]')) part.textContent = texts[part.dataset.text];
    note.hidden = false;
  };
  // The CMS sets lang once it knows the language.
  new MutationObserver(showTexts).observe(document.documentElement, { attributeFilter: ['lang'] });

  document.addEventListener('DOMContentLoaded', () => {
    // The CMS opens a link to another page in a new tab, and it decides so when the mouse goes down.
    document.getElementById('guest-note').addEventListener('mousedown', (event) => event.stopPropagation());
    window.CMS.registerEventListener({ name: 'postSave', handler: send });
  });
}
