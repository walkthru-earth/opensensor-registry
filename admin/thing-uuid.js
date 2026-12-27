// Ours, not part of the CMS. Runs after it on index.html, the form with a GitHub sign in, and starts it. See docs/cms.md.
// The Thing UUID is the first field of a new entry and gives the file its name. The file must not hold it, so this takes
// it out before the commit. Each error thrown while the CMS saves stops the save.
{
  const TEXTS = {
    en: {
      missing: 'Type the Thing UUID.',
      other_thing: 'The address must end in /thing=, the same Thing UUID in lower case and /collection.json.',
      taken: 'This Thing already has an entry. Open it in the list and change it there.',
      not_removed: 'The entry was not saved. Load the page again and retry.',
    },
    ar: {
      missing: 'اكتب كود الجهاز UUID.',
      other_thing: 'لازم آخر العنوان يبقى thing وعلامة = وبعدها نفس كود الجهاز بحروف صغيرة وبعده collection.json.',
      taken: 'الجهاز ده متسجل قبل كده. افتحه من القايمة وعدله هناك.',
      not_removed: 'التسجيل متحفظش. حمل الصفحة تاني وجرب.',
    },
  };
  // The CMS sets lang of the page to its own language.
  const text = (key) => TEXTS[/^ar\b/.test(document.documentElement.lang) ? 'ar' : 'en'][key];
  const tidy = (value) => String(value ?? '').trim();

  // The CMS runs this on each Save, beside the patterns of config.yml. An entry that exists has its UUID in the file name.
  const validate = ({ data, isNew, slug }) => {
    const thing = isNew ? tidy(data.thing).toLowerCase() : slug;
    if (!thing) return { thing: text('missing') };
    return tidy(data.collection).endsWith(`/thing=${thing}/collection.json`) ? undefined : { collection: text('other_thing') };
  };

  // guest-entry.js hands over a plain object, and the CMS takes back what has a toJS. The CMS puts -1 after a file name that
  // is taken, so a name that is not the UUID means that the Thing has an entry.
  const takeOut = ({ entry: { data, slug, newRecord } }) => {
    const { thing, ...rest } = data;
    if (newRecord && slug !== tidy(thing).toLowerCase()) throw new Error(text('taken'));
    return { toJS: () => rest };
  };

  // The CMS skips takeOut when it cannot load guest-entry.js. Then the UUID is still here, and nothing may be written.
  const toFile = (content, { serialize }) => {
    if ('thing' in content) throw new Error(text('not_removed'));
    return serialize(content);
  };

  // An entry that exists has no such field, and the CMS has no option for that, so a style hides it there. Without the
  // style it is an empty optional field, and takeOut drops what is typed in it. The star is the one of a required field.
  const style = document.createElement('style');
  style.textContent = `html:not([data-new-thing]) [data-key-path="thing"] { display: none; }
    .field[data-key-path="thing"] h4::after { content: "*"; margin-inline-start: 6px; color: var(--sui-color-error-text); }`;
  document.head.append(style);
  const show = () => document.documentElement.toggleAttribute('data-new-thing', /^#\/collections\/things\/new\b/.test(location.hash));
  new MutationObserver(show).observe(document.documentElement, { subtree: true, childList: true });
  show();

  window.CMS.registerValidator({ collection: 'things', validate });
  window.CMS.registerEventListener({ name: 'preSave', handler: takeOut });
  window.CMS.registerCustomFormat('yaml', 'yaml', { toFile });
  // Last, so that the form does not open when anything above failed. See CMS_MANUAL_INIT in index.html.
  window.CMS.init();
}
