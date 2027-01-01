// Ours, not part of the CMS. Runs after it on index.html, the form with a GitHub sign in, and starts it. See docs/cms.md.
{
  // The file of a Thing has its UUID as the name. It is at the end of the Collection address, so nobody types it.
  const thingOf = (address) => /\/thing=([0-9a-f-]{36})\/collection\.json$/.exec(String(address ?? '').trim())?.[1] ?? '';
  window.CMS.registerStringTransformation('thing_uuid', thingOf);

  const TEXTS = {
    en: {
      taken: 'This Thing already has an entry. Open it in the list and change it there.',
      other_thing: 'This is the address of another Thing. The UUID in it must stay the one of this entry. For another Thing, make a new entry.',
    },
    ar: {
      taken: 'الجهاز ده متسجل قبل كده. افتحه من القايمة وعدله هناك.',
      other_thing: 'ده عنوان جهاز تاني. الـ UUID اللي فيه لازم يفضل بتاع التسجيل ده. لو عندك جهاز تاني، اعمله تسجيل جديد.',
    },
  };
  // The CMS sets lang of the page to its own language. A block here is for the whole tag or for its first part.
  const refuse = (key) => {
    const { lang } = document.documentElement;
    return { collection: (TEXTS[lang] ?? TEXTS[lang.split('-')[0]] ?? TEXTS.en)[key] };
  };

  // Each registered Thing is in the index of this site. One with no entry is there too, and it may still get one. Without the index the save goes on, and the check on GitHub decides.
  let index;
  const isListed = async (thing) => {
    index ??= fetch('../index.json', { cache: 'no-cache', signal: AbortSignal.timeout(5000) })
      .then((answer) => answer.json())
      .then(({ things }) => new Set(things.filter(({ entry }) => entry !== null).map(({ id }) => id)))
      .catch(() => new Set());
    return (await index).has(thing);
  };
  const validate = async ({ data, isNew, slug }) => {
    const thing = thingOf(data.collection);
    // The pattern of the field speaks for this.
    if (!thing) return undefined;
    if (isNew) return (await isListed(thing)) ? refuse('taken') : undefined;
    // The CMS keeps the file name of a saved entry. It puts a number after a name that was taken.
    if (slug.startsWith(`${thing}-`)) return refuse('taken');
    return slug === thing ? undefined : refuse('other_thing');
  };
  window.CMS.registerValidator({ collection: 'things', validate });

  // The CMS takes first values from the address of the form. It has a tag for the username in hidden fields only, and people
  // must see this one. The sign in of the CMS is in the browser storage, and only the username is read from it. A contact
  // that is in the address already can be the one of another person.
  const FORM = '#/collections/things/new';
  const fillIn = () => {
    const [path, ...query] = location.hash.split('?');
    // The CMS opens the form also without the first slash and with more at the end.
    if (path.replace(/^#\/?/, '#/').replace(/\/+$/, '') !== FORM) return;
    const values = new URLSearchParams(query.join('?'));
    values.delete('contact');
    try {
      const { login } = JSON.parse(localStorage.getItem('sveltia-cms.user')) ?? {};
      if (login) values.set('contact', login);
    } catch (error) {
      // The field is then empty, and the person types it.
      console.error(error);
    }
    const address = String(values) ? `${FORM}?${values}` : FORM;
    if (address !== location.hash) history.replaceState(history.state, '', address);
  };
  // Before the listener of the CMS, which reads the address. The page changes after a sign in, before the form opens.
  window.addEventListener('hashchange', fillIn);
  new MutationObserver(fillIn).observe(document.body, { childList: true, subtree: true });
  fillIn();

  // Last, so that there is no form when this file is missing or failed. See CMS_MANUAL_INIT and not-loaded in index.html.
  window.CMS.init();
  document.documentElement.dataset.started = '';
}
