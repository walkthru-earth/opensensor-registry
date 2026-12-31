// Ours, not part of the CMS. Runs before it on guest.html, the form without an account. See docs/cms.md.
// The CMS works on its test backend, which has no server. This keeps all of that in the memory of the page, and after Save
// it opens the page of the intake Worker with the values in the fragment. It sends nothing itself.
{
  const SEND = 'https://opensensor-intake.walkthru-earth.workers.dev/guest';
  const FORM = '#/collections/things/new';
  const SAVED = '#/collections/things/entries/';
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
  // The browser still tells this page what another tab changes in the real storage. The CMS would take a sign out of admin/
  // for its own, close the form and lose what the guest typed. This runs before the CMS listens, so nothing reaches it.
  window.addEventListener('storage', (event) => event.stopImmediatePropagation());
  replace(window, 'indexedDB', undefined);
  // Without these two the test backend keeps its files in memory, also in a browser that cannot write such files.
  replace(window, 'FileSystemFileHandle', undefined);
  replace(navigator, 'storage', undefined);

  // The CMS has no file for a language that is not here and would show an error, so it gets English then. It has only US
  // English inside, so each other English gets that too. The page of the Worker may have a language that is not here, so it
  // is not told one and chooses by itself.
  const block = window.guestBlock(navigator.languages[0]);
  const known = Boolean(block);
  if (!known || block === window.GUEST_TEXTS.en) {
    replace(navigator, 'language', 'en-US');
    replace(navigator, 'languages', ['en-US']);
  }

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
  const query = (values) =>
    Object.entries(values)
      .filter(([, value]) => value)
      .map(([name, value]) => `${name}=${encodeURIComponent(value)}`)
      .join('&');
  if (!isForm(location.href)) history.replaceState(null, '', FORM);
  const replaceState = history.replaceState.bind(history);
  for (const name of ['pushState', 'replaceState']) {
    const original = history[name].bind(history);
    history[name] = (state, title, address) => {
      if (address === undefined || address === null || isForm(address)) original(state, title, address);
      // The CMS goes here after each save. When the next page does not open by then, the event did not come.
      else if (new URL(address, location.href).hash.startsWith(SAVED)) fail();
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

  // Half an emoji cannot stand in an address, and encodeURIComponent throws on it. With the flag u this finds only a half.
  const tidy = (text) => String(text ?? '').replace(/\p{Surrogate}/gu, '\ufffd').trim();
  const clean = ({ collection, notes }) => ({ collection: tidy(collection), notes: tidy(notes) });
  // So that Back, or a new load, shows the form with the values in it.
  const keep = (values) => replaceState(history.state, '', `${FORM}?${query(values)}`);
  // The address ends in the UUID of the Thing, guest.yml has the rule. The Worker wants it as a value of its own too.
  const thingOf = (collection) => /\/thing=([0-9a-f-]{36})\/collection\.json$/.exec(collection)?.[1];
  const addressOf = (values) => `${SEND}#${query({ thing: thingOf(values.collection), ...values, lang: known && window.guestTexts().lang })}`;

  // The CMS runs this on each Save, before its event. It finds no fault, it keeps the values for fail().
  let typed;
  const validate = ({ data }) => {
    typed = data;
  };

  // The CMS has closed the form and says that it is saved. So take its screen away and say what is true.
  const fail = () => {
    if (leaving) return;
    leaving = true;
    const values = clean(typed);
    keep(values);
    document.getElementById('nc-root').hidden = true;
    document.getElementById('guest-note').hidden = true;
    document.getElementById('guest-next').href = addressOf(values);
    document.getElementById('guest-failed').hidden = false;
  };

  const send = ({ entry }) => {
    try {
      const values = clean(entry.data);
      const address = addressOf(values);
      keep(values);
      leave(address);
    } catch (error) {
      console.error(error);
      leaving = false;
      fail();
    }
  };

  const showTexts = () => {
    const texts = window.guestTexts();
    for (const name of ['guest-note', 'guest-failed']) {
      const box = document.getElementById(name);
      box.lang = texts.lang;
      box.dir = texts.dir;
      for (const part of box.querySelectorAll('[data-text]')) part.textContent = texts[part.dataset.text];
    }
    document.getElementById('guest-note').hidden = leaving;
  };
  // The CMS sets lang once it knows the language.
  new MutationObserver(showTexts).observe(document.documentElement, { attributeFilter: ['lang'] });

  document.addEventListener('DOMContentLoaded', () => {
    // The CMS opens a link to another page in a new tab, and it decides so when the mouse goes down.
    for (const name of ['guest-note', 'guest-failed']) {
      document.getElementById(name).addEventListener('mousedown', (event) => event.stopPropagation());
    }
    document.getElementById('guest-form').addEventListener('click', () => location.reload());
    window.CMS.registerValidator({ collection: 'things', validate });
    window.CMS.registerEventListener({ name: 'postSave', handler: send });
  });
}
