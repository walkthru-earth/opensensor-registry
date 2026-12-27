// Ours, not part of the CMS. Runs after it on index.html, the form with a GitHub sign in, and starts it. See docs/cms.md.
// The file of a Thing has its UUID as the name. This takes it from the end of the Collection address, so nobody types it.
// It also fills in the contact with the GitHub username.
{
  const TEXTS = {
    en: {
      other_thing: 'This is the address of another Thing. The UUID in it must stay the one of this entry. For another Thing, make a new entry.',
      taken: 'This Thing already has an entry. Open it in the list and change it there.',
      not_checked: 'A part of this page did not load, so nothing was saved. Load the page again and retry.',
    },
    ar: {
      other_thing: 'ده عنوان جهاز تاني. الـ UUID اللي فيه لازم يفضل بتاع التسجيل ده. لو عندك جهاز تاني، اعمله تسجيل جديد.',
      taken: 'الجهاز ده متسجل قبل كده. افتحه من القايمة وعدله هناك.',
      not_checked: 'في جزء من الصفحة محملش، فمفيش حاجة اتحفظت. حمل الصفحة تاني وجرب.',
    },
  };
  // The CMS sets lang of the page to its own language.
  const text = (key) => TEXTS[/^ar\b/.test(document.documentElement.lang) ? 'ar' : 'en'][key];
  const thingOf = (address) => /\/thing=([0-9a-f-]{36})\/collection\.json$/.exec(String(address ?? '').trim())?.[1] ?? '';

  // The CMS runs this on each Save, beside the patterns of config.yml. The name of a file never changes, so an address that
  // no longer fits it is refused. The CMS skips its listeners when it cannot load guest-entry.js, so this loads it first.
  const validate = async ({ data, isNew, slug }) => {
    try {
      await import('./guest-entry.js');
    } catch {
      return { collection: text('not_checked') };
    }
    const thing = thingOf(data.collection);
    return thing && !isNew && thing !== slug ? { collection: text('other_thing') } : undefined;
  };

  // The CMS puts -1 after a file name that is taken. An error here stops the save.
  const check = ({ entry: { data, slug } }) => {
    if (slug !== thingOf(data.collection)) throw new Error(text('taken'));
  };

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

  window.CMS.registerStringTransformation('thing_uuid', thingOf);
  window.CMS.registerValidator({ collection: 'things', validate });
  window.CMS.registerEventListener({ name: 'preSave', handler: check });
  // Last, so that the form does not open when anything above failed. See CMS_MANUAL_INIT in index.html.
  window.CMS.init();
}
