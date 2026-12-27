// Ours, not part of the CMS. Runs after it on index.html, the form with a GitHub sign in, and starts it. See docs/cms.md.
{
  // The file of a Thing has its UUID as the name. It is at the end of the Collection address, so nobody types it.
  const thingOf = (address) => /\/thing=([0-9a-f-]{36})\/collection\.json$/.exec(String(address ?? '').trim())?.[1] ?? '';
  window.CMS.registerStringTransformation('thing_uuid', thingOf);

  // The CMS keeps the file name of a saved entry, so its address must stay the one of the same Thing.
  const OTHER_THING = {
    en: 'This is the address of another Thing. The UUID in it must stay the one of this entry. For another Thing, make a new entry.',
    ar: 'ده عنوان جهاز تاني. الـ UUID اللي فيه لازم يفضل بتاع التسجيل ده. لو عندك جهاز تاني، اعمله تسجيل جديد.',
  };
  const validate = ({ data, isNew, slug }) => {
    const thing = thingOf(data.collection);
    if (isNew || !thing || thing === slug) return undefined;
    // The CMS sets lang of the page to its own language.
    return { collection: OTHER_THING[/^ar\b/.test(document.documentElement.lang) ? 'ar' : 'en'] };
  };
  window.CMS.registerValidator({ collection: 'things', validate });

  // The CMS takes first values from the address of the form. It has a tag for the username in hidden fields only, and people
  // must see this one. The sign in of the CMS is in the browser storage, and only the username is read from it.
  const FORM = '#/collections/things/new';
  const fillIn = () => {
    if (location.hash !== FORM) return;
    try {
      const { login } = JSON.parse(localStorage.getItem('sveltia-cms.user')) ?? {};
      if (login) history.replaceState(history.state, '', `${FORM}?contact=${encodeURIComponent(login)}`);
    } catch (error) {
      // The field is then empty, and the person types it.
      console.error(error);
    }
  };
  // Before the listener of the CMS, which reads the address.
  window.addEventListener('hashchange', fillIn);
  fillIn();

  // Last, so that there is no form when this file is missing or failed. See CMS_MANUAL_INIT in index.html.
  window.CMS.init();
}
