// The two pages of the desk in each language, from the texts of docs/languages.md. One is for a sensor that stays in one place, and one for the trips of a
// sensor that moves. desk.mjs writes them at each start of wrangler, and gives a number for the second one only for the side that has it.
import { partsOf, withTexts } from '../scripts/lib/languages.mjs';
import { escapeHtml } from '../scripts/lib/text.mjs';

export const pathOf = ({ tag }) => (tag === 'en' ? '/' : `/${tag}/`);
// The public address for a removal, the same as on the page for guests.
const EMAIL = 'hi@walkthru.earth';
const SLOTS = {
  licence: '<a dir="ltr" href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer">CC BY 4.0</a>',
  email: `<strong dir="ltr"><a href="mailto:${EMAIL}">${EMAIL}</a></strong>`,
  host: '<code dir="ltr">challenges.cloudflare.com</code>',
  maker: '<span class="maker" dir="ltr"><img src="/brand/walkthru-earth.svg" alt="" width="18" height="22"> walkthru.earth</span>',
  end: '<code dir="ltr" id="end"></code>',
};
export const MESSAGE = /^(?:say|error)_/;
// The page for trips takes each text that it does not have from the group of the other one. api, state and action are its path, its field and its name for Turnstile in src/index.ts.
const PAGES = {
  desk: { folder: '', api: '/v1/pass', state: 'state', action: 'desk', points: ['data', 'card', 'home', 'end', 'licence', 'list', 'host', 'fixed', 'yes'] },
  moving: { folder: 'moving/', api: '/v1/moving-pass', state: 'moving', action: 'desk-trips', points: ['trips', 'life', 'same', 'late', 'network', 'start', 'names', 'people', 'end', 'licence', 'list', 'host', 'yes'] },
};

const renderPage = (group, language, languages, { sitekey, notice }) => {
  const { folder, api, state, action, points } = PAGES[group];
  const { tag, dir, missing } = language;
  // English in a page of another language says so.
  const marks = (at) => (missing.includes(at) ? ' lang="en" dir="ltr"' : '');
  const textOf = (at) => at.split('.').reduce((found, name) => found[name], language);
  // No text is ever HTML. Only our own elements go in, at the placeholders.
  const say = (at) => partsOf(escapeHtml(textOf(at))).map((part, i) => (i % 2 === 0 ? part : SLOTS[part])).join('');
  const own = (key) => `${Object.hasOwn(language[group], key) ? group : 'desk'}.${key}`;
  const block = (name, at, more = '') => `<${name}${more}${marks(at)}>${say(at)}</${name}>`;
  const options = languages.map((l) => `<option value="${pathOf(l)}${folder}" lang="${l.tag}" dir="${l.dir}"${l === language ? ' selected' : ''}>${escapeHtml(l.name)}</option>`);
  return `<!doctype html>
<html lang="${tag}" dir="${dir}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
${block('title', own('page_title'))}
<link rel="icon" type="image/png" sizes="48x48" href="/brand/favicon.png">
<link rel="apple-touch-icon" href="/brand/apple-touch-icon.png">
<link rel="stylesheet" href="/form.css">
<script src="/desk.js" defer></script>
<script src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit" defer></script>
</head>
<body>
<header><img src="/brand/logo.webp" alt="" width="56" height="56"> ${block('span', 'shared.header')}
<p id="languages" hidden>${block('label', 'shared.language', ' for="language"')} <select id="language" autocomplete="off">${options.join('')}</select></p></header>
<main>
${block('h1', own('title'))}
<noscript>${block('p', 'desk.no_script', ' class="note"')}</noscript>
<form id="desk" data-notice="${notice}" data-api="${api}" data-state="${state}" data-action="${action}" novalidate hidden>
${block('p', own('intro'))}
${block('p', 'desk.thing_end')}
<section class="note" aria-labelledby="notice-title">
${block('h2', own('notice_title'), ' id="notice-title"')}
${points.map((name) => block('p', `${group}.notice_${name}`)).join('\n')}
</section>
<div id="challenge" data-sitekey="${escapeHtml(sitekey)}"></div>
<p>${block('button', own('send'), ' type="submit" id="send"')}</p>
</form>
<div id="message" role="status" aria-live="polite" tabindex="-1"></div>
<div hidden>
${Object.keys(language.desk).filter((key) => MESSAGE.test(key)).map((key) => block('p', own(key), ` id="${key}"`)).join('\n')}
</div>
</main>
${block('footer', 'shared.made_by')}
</body>
</html>
`;
};

// By its path in the folder of the page. English is at the top.
export const renderDesk = (languages, { sitekey, notice, tripsNotice }) => Object.fromEntries(Object.entries({ desk: notice, ...(tripsNotice ? { moving: tripsNotice } : {}) }).flatMap(([group, number]) => {
  const own = withTexts(languages, group);
  return own.map((language) => [`${pathOf(language).slice(1)}${PAGES[group].folder}index.html`, renderPage(group, language, own, { sitekey, notice: number })]);
}));
