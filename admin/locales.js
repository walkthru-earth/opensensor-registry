// Ours, not part of the CMS. Sveltia CMS takes each language but US English from unpkg.com and has no setting for the
// address. Our policy blocks that host, so this sends exactly those addresses to the copies in locales/ here.
// Every other request passes unchanged. To add a language or update the version, see docs/cms.md.
{
  const FROM = 'https://unpkg.com/@sveltia/cms@5.28.1/locales/';
  const NAME = /^[a-z]{2}(?:-[A-Z]{2})?\.json$/;
  const original = window.fetch;
  window.fetch = function fetch(...args) {
    const [url] = args;
    if (typeof url === 'string' && url.startsWith(FROM) && NAME.test(url.slice(FROM.length))) {
      args[0] = `locales/${url.slice(FROM.length)}`;
    }
    return original.apply(this, args);
  };
}
