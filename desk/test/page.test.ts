// The real page of each language with desk.js, with the few parts of a browser that it needs.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { after, test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { Element, parse, settle } from '../../intake/test/page.ts';
import { deskConfig } from '../../scripts/lib/desk.mjs';
import { readLanguages } from '../../scripts/lib/languages.mjs';
import { PLACES, storesOf } from '../../scripts/lib/places.mjs';
import { prepareDesk } from '../desk.mjs';
import { proofOf } from '../src/index.ts';
import { NOTICE, TRIPS_NOTICE } from '../src/notice.ts';
import { THING } from './support.ts';

const languages = readLanguages();
const [en, ar] = ['en', 'ar-EG'].map((tag) => languages.find((l: { tag: string }) => l.tag === tag));
const folder = mkdtempSync(join(tmpdir(), 'desk-page-'));
after(() => rmSync(folder, { recursive: true, force: true }));
prepareDesk('development', folder, deskConfig('development'), { sitekey: '0xcanary-sitekey' });
const site = (path: string) => readFileSync(join(folder, 'site', path), 'utf8');
const PROOF = 'a1'.repeat(32);
const END = THING.slice(-4);
const HASH = `#proof=${PROOF}&end=${END}`;

const openPage = ({ path = '/', hash = HASH, languages: wanted = ['en'], state = 'open', moving = state, api = () => ({}) as any, turnstile = true }: { path?: string; hash?: string; languages?: string[]; state?: string; moving?: string; api?: (body: any) => any; turnstile?: boolean } = {}) => {
  const root = parse(site(`${path.slice(1)}index.html`));
  const at = (id: string): any => root.all.find((e) => e.attributes.id === id);
  const options = at('language').all;
  for (const option of options) option.value = option.attributes.value;
  at('language').options = options;
  const went: string[] = [];
  const replaced: unknown[][] = [];
  const sent: any[] = [];
  const widgets: any[] = [];
  const loads: (() => void)[] = [];
  const location = { hash, pathname: path, reload: () => went.push('reload'), assign: (to: string) => went.push(`assign ${to}`), replace: (to: string) => went.push(`replace ${to}`) };
  const window: any = { addEventListener: (name: string, run: () => void) => { if (name === 'load') loads.push(run); } };
  if (turnstile) window.turnstile = { render: (_: string, o: any) => { assert.equal(replaced.length, 1, 'the values are out of the address first'); return widgets.push(o) - 1; }, reset: () => {} };
  runInNewContext(site('desk.js'), {
    document: { documentElement: root.all.find((e) => e.name === 'html'), getElementById: at }, location, window, URLSearchParams, navigator: { languages: wanted },
    history: { replaceState: (...args: unknown[]) => replaced.push(args) },
    fetch: async (to: string, o: any) => {
      if (to === '/v1/state') return Response.json({ state, moving });
      assert.equal(to, path.endsWith('/moving/') ? '/v1/moving-pass' : '/v1/pass');
      sent.push(JSON.parse(o.body));
      const answer = api(sent.at(-1));
      return answer instanceof Response ? answer : Response.json(answer);
    },
  });
  for (const run of loads) run();
  const press = async () => { await at('desk').on.submit({ preventDefault: () => {} }); await settle(); };
  return { at, root, went, replaced, sent, widgets, press, said: () => at('message').textContent };
};

// The page for trips has its own notice and takes the messages of the other one where it has none.
const tripsOf = ({ desk, moving }: any): Record<string, string> => ({ ...Object.fromEntries(Object.entries(desk).filter(([key]) => !key.startsWith('notice_'))) as Record<string, string>, ...moving });

test('each text of the desk is on its pages in both languages, and nothing else', () => {
  for (const [path, language, own] of [['index.html', en, en.desk], ['ar-EG/index.html', ar, ar.desk], ['moving/index.html', en, tripsOf(en)], ['ar-EG/moving/index.html', ar, tripsOf(ar)]] as [string, any, Record<string, string>][]) {
    const root = parse(site(path));
    const html = root.all.find((e) => e.name === 'html')!;
    assert.deepEqual([html.attributes.lang, html.attributes.dir], [language.tag, language.dir]);
    const values: Record<string, string> = { licence: 'CC BY 4.0', email: 'hi@walkthru.earth', host: 'challenges.cloudflare.com', end: '', maker: ' walkthru.earth' };
    const texts = root.all.filter((e) => ['title', 'h1', 'h2', 'p', 'button'].includes(e.name) && !e.all.some((c) => ['button', 'label'].includes(c.name))).map((e) => e.textContent);
    assert.deepEqual(texts.sort(), Object.values(own).map((text) => text.replace(/\{(\w+)\}/g, (_, name) => values[name])).sort());
    for (const name of ['header', 'language']) assert.ok(root.textContent.includes(language.shared[name]));
    // Nothing from another host but Turnstile, and no side is named.
    const addresses = root.all.flatMap((e) => (['link', 'script', 'img'].includes(e.name) ? [e.attributes.href ?? e.attributes.src] : []));
    for (const address of addresses) assert.ok(address.startsWith('/') || address === 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit', address);
    for (const address of addresses.filter((a) => a.startsWith('/'))) assert.ok(readFileSync(join(folder, 'site', address)).length > 0);
    assert.doesNotMatch(site(path), /\bstyle=|<style|\bon[a-z]+="/);
  }
});

// Each text that a person has above the button, in the order of the page.
const aboveButton = (html: string) => {
  const { all } = parse(html);
  const texts = all.filter((e) => ['h1', 'h2', 'p', 'button'].includes(e.name) && !e.all.some((c) => ['button', 'label'].includes(c.name)));
  return texts.slice(0, texts.findIndex((e) => e.attributes.id === 'send') + 1).map((e) => e.textContent);
};
const hashOf = (html: string) => createHash('sha256').update(aboveButton(html).join('\n')).digest('hex').slice(0, 16);

test('a new text above the button gets a new number, in each language', () => {
  // When this fails, raise the number in src/notice.ts and add a line. Never change an old one, since it says what people said yes to. A new language
  // adds its text to the line of the number of today.
  const NOTICES: [string, number, Record<number, Record<string, string>>][] = [
    ['', NOTICE, { 1: { en: '1f866f55c1c350b1', 'ar-EG': '49a600ae77d1488c' }, 2: { en: '1f866f55c1c350b1', 'ar-EG': '8d020a732707fa1b' } }],
    ['moving/', TRIPS_NOTICE, { 1: { en: '62151a6063c1f5ef', 'ar-EG': '84d356fa927d0c86' }, 2: { en: '62151a6063c1f5ef', 'ar-EG': '113d45db07f080d2' } }],
  ];
  for (const [path, number, texts] of NOTICES) {
    const now = Object.fromEntries(languages.map(({ tag }: { tag: string }) => [tag, hashOf(site(`${tag === 'en' ? '' : `${tag}/`}${path}index.html`))]));
    assert.deepEqual(now, texts[number], path);
    assert.equal(Math.max(...Object.keys(texts).map(Number)), number);
  }
});

test('the check of the notice sees a change of each text above the button, in both languages', async () => {
  const { renderDesk } = await import('../page.mjs');
  const pagesOf = (list: any[]) => renderDesk(list, { sitekey: 'x', notice: 1, tripsNotice: 1 }) as Record<string, string>;
  const before = pagesOf([en, ar]);
  const above = (key: string) => key.startsWith('notice_') || ['title', 'intro', 'thing_end', 'no_script', 'send'].includes(key);
  for (const [n, language] of [en, ar].entries()) {
    const folderOf = n === 0 ? '' : 'ar-EG/';
    for (const [group, path] of [['desk', ''], ['moving', 'moving/']]) for (const key of Object.keys(language[group])) {
      const changed = { ...language, [group]: { ...language[group], [key]: `${language[group][key]} x` } };
      const after = pagesOf(n === 0 ? [changed, ar] : [en, changed]);
      const name = `${folderOf}${path}index.html`;
      assert.equal(hashOf(after[name]) !== hashOf(before[name]), above(key), `${language.tag} ${group}.${key}`);
    }
  }
});

test('the id of a sensor has the word of the app in Arabic', () => {
  for (const group of ['desk', 'moving']) for (const [key, text] of Object.entries(ar[group]) as [string, string][]) {
    assert.doesNotMatch(text, /كود/, `${group}.${key}`);
    assert.equal(/معرّف/.test(text), /\bid\b/.test(en[group][key]), `${group}.${key}`);
  }
});

test('a missing text is in English and says so, and no text is HTML', async () => {
  const { renderDesk } = await import('../page.mjs');
  const half = { ...ar, desk: { ...ar.desk, title: en.desk.title, send: '<b>"&' }, moving: { ...ar.moving, title: en.moving.title }, missing: ['desk.title', 'moving.title'] };
  const pages = renderDesk([en, half], { sitekey: '"><x', notice: 1, tripsNotice: 1 });
  const html = pages['ar-EG/index.html'];
  assert.ok(pages['ar-EG/moving/index.html'].includes(`<h1 lang="en" dir="ltr">${en.moving.title}</h1>`));
  assert.ok(html.includes(`<h1 lang="en" dir="ltr">${en.desk.title}</h1>`) && html.includes('id="send">&lt;b&gt;&quot;&amp;</button>') && html.includes('data-sitekey="&quot;&gt;&lt;x"'));
  const none = { ...ar, desk: en.desk, missing: Object.keys(en.desk).map((key) => `desk.${key}`) };
  assert.deepEqual(Object.keys(renderDesk([en, none], { sitekey: 'x', notice: 1, tripsNotice: 1 })), ['index.html', 'moving/index.html', 'ar-EG/moving/index.html']);
});

test('the yes goes out once with the number of the notice, and the page says what to do next', async () => {
  for (const [path, language] of [['/', en], ['/ar-EG/', ar]] as [string, any][]) {
    const page = openPage({ path, languages: [language.tag] });
    await settle();
    assert.deepEqual([page.went, page.replaced[0][2], page.at('desk').hidden, page.at('end').textContent], [[], path, false, END]);
    const [widget] = page.widgets;
    assert.deepEqual([widget.sitekey, widget.action, widget.language], ['0xcanary-sitekey', 'desk', language.tag.toLowerCase()]);
    await page.press();
    assert.deepEqual([page.said(), page.sent], [language.desk.say_token, []]);
    widget.callback('token');
    await page.press();
    assert.deepEqual(page.sent, [{ proof: PROOF, end: END, notice: NOTICE, token: 'token' }]);
    assert.deepEqual([page.said(), page.at('desk').hidden], [language.desk.say_done, true]);
  }
});

test('the page for trips sends a yes of its own, and hears its own switch', async () => {
  for (const [path, language] of [['/moving/', en], ['/ar-EG/moving/', ar]] as [string, any][]) {
    const page = openPage({ path, languages: [language.tag] });
    await settle();
    assert.deepEqual([page.went, page.replaced[0][2], page.at('end').textContent], [[], path, END]);
    assert.equal(page.widgets[0].action, 'desk-trips');
    page.widgets[0].callback('token');
    await page.press();
    assert.deepEqual([page.sent, page.said()], [[{ proof: PROOF, end: END, notice: TRIPS_NOTICE, token: 'token' }], language.moving.say_done]);
    const closed = openPage({ path, languages: [language.tag], moving: 'closed' });
    await settle();
    assert.deepEqual([closed.said(), closed.at('desk').hidden], [language.moving.error_closed, true]);
    // The other page does not look at that switch.
    const fixed = openPage({ path: path.replace('moving/', ''), languages: [language.tag], moving: 'closed' });
    await settle();
    assert.deepEqual([fixed.said(), fixed.at('desk').hidden], ['', false]);
  }
});

test('each refusal has its text, and a token counts once', async () => {
  const cases: [any, string][] = [
    [Response.json({ error: 'closed' }, { status: 503 }), 'error_closed'], [Response.json({ error: 'full' }, { status: 503 }), 'error_full'], [Response.json({ error: 'challenge' }, { status: 403 }), 'error_challenge'],
    [Response.json({ error: 'slow' }, { status: 429 }), 'error_slow'], [Response.json({ error: 'again' }, { status: 503 }), 'error_other'], [Response.json({ error: '__proto__' }, { status: 400 }), 'error_other'], [new Response('<html>'), 'error_no_answer'],
  ];
  for (const [answer, key] of cases) {
    const page = openPage({ api: () => answer });
    page.widgets[0].callback('token');
    await page.press();
    assert.deepEqual([page.said(), page.at('desk').hidden, page.at('send').disabled], [en.desk[key], false, false], key);
    await page.press();
    assert.deepEqual([page.said(), page.sent.length], [en.desk.say_token, 1]);
  }
});

test('the page says at once when it cannot be used', async () => {
  for (const [options, key] of [[{ hash: '' }, 'say_empty'], [{ hash: '#proof=x' }, 'say_bad_link'], [{ hash: `#proof=${PROOF}&end=x` }, 'say_bad_link'], [{ hash: `#thing=${THING}&proof=${PROOF}` }, 'say_bad_link'], [{ turnstile: false }, 'say_no_challenge'], [{ state: 'closed' }, 'error_closed'], [{ state: 'full' }, 'error_full']] as [object, string][]) {
    const page = openPage(options);
    await settle();
    assert.equal(page.said(), en.desk[key].replace('{host}', 'challenges.cloudflare.com'), key);
    if (key !== 'say_no_challenge') assert.equal(page.at('desk').hidden, true, key);
  }
});

test('each person gets the page of their language with the same values, and can change it', () => {
  const to = (tag: string) => `${HASH}&lang=${tag}`;
  assert.deepEqual(openPage({ languages: ['ar'] }).went, [`replace /ar-EG/${to('ar-EG')}`]);
  assert.deepEqual(openPage({ languages: ['xx', 'ar_SA'] }).went, [`replace /ar-EG/${to('ar-EG')}`]);
  assert.deepEqual(openPage({ path: '/ar-EG/', languages: ['de'] }).went, [`replace /${to('en')}`]);
  // The link counts alone, and a page that was chosen stays.
  assert.deepEqual(openPage({ path: '/ar-EG/', hash: to('ar-EG'), languages: ['en'] }).went, []);
  assert.deepEqual(openPage({ hash: to('//evil.example'), languages: ['ar'] }).went, []);
  // The page for trips leads to the same page in the other language.
  assert.deepEqual(openPage({ path: '/moving/', languages: ['ar'] }).went, [`replace /ar-EG/moving/${to('ar-EG')}`]);
  assert.deepEqual(openPage({ path: '/ar-EG/moving/', languages: ['de'] }).went, [`replace /moving/${to('en')}`]);
  const page = openPage();
  page.at('language').value = '/ar-EG/';
  page.at('language').on.change();
  assert.deepEqual(page.went, [`assign /ar-EG/${to('ar-EG')}`]);
  assert.ok(page.at('message') instanceof Element);
});

test('the folder of the page has its own files and the look of brand/ alone', () => {
  const files = (readdirSync(join(folder, 'site'), { recursive: true }) as string[]).filter((path) => path.includes('.') || path === '_headers').sort();
  assert.deepEqual(files, ['_headers', 'ar-EG/index.html', 'ar-EG/moving/index.html', 'brand/apple-touch-icon.png', 'brand/cairo.LICENSE.txt', 'brand/cairo.woff2', 'brand/favicon.png', 'brand/logo.webp', 'brand/quicksand.LICENSE.txt', 'brand/quicksand.woff2', 'brand/walkthru-earth.svg', 'desk.js', 'favicon.ico', 'form.css', 'index.html', 'moving/index.html']);
  assert.match(site('_headers'), /default-src 'none'; script-src 'self' https:\/\/challenges\.cloudflare\.com; .*connect-src 'self'; .*frame-ancestors 'none'/);
});

test('production has no page for trips, and its other files are the same', () => {
  const other = mkdtempSync(join(tmpdir(), 'desk-page-'));
  try {
    prepareDesk('production', other, deskConfig('production'), { sitekey: '0xcanary-sitekey' });
    const filesOf = (at: string) => (readdirSync(join(at, 'site'), { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile()).map((entry) => relative(join(at, 'site'), join(entry.parentPath, entry.name))).sort();
    assert.deepEqual(filesOf(other), filesOf(folder).filter((path) => !path.includes('moving/')));
    assert.equal(filesOf(folder).length - filesOf(other).length, 2);
    for (const path of filesOf(other)) {
      const bytes = readFileSync(join(other, 'site', path));
      assert.ok(bytes.equals(readFileSync(join(folder, 'site', path))), path);
      for (const { moving } of [en, ar]) assert.ok(!bytes.includes(moving.title) && !bytes.includes(moving.notice_title), path);
    }
  } finally {
    rmSync(other, { recursive: true, force: true });
  }
});

test('each side has a desk, a gateway and places of its own', () => {
  const [production, development] = ['production', 'development'].map((side) => deskConfig(side));
  assert.deepEqual([production.services, development.services], [[{ binding: 'DESK', service: 'opensensor-gateway', entrypoint: 'Desk' }], [{ binding: 'DESK', service: PLACES.development.gateway.worker, entrypoint: 'Desk' }]]);
  for (const read of [(c: any) => c.name, (c: any) => c.vars.HOSTNAME, (c: any) => c.vars.GATEWAY, (c: any) => c.routes[0].pattern, (c: any) => c.ratelimits[0].namespace_id]) assert.notEqual(read(production), read(development));
  // No Thing is on both sides, so each desk looks at the lists and the stores of both, whatever places.json names.
  const main = 'https://raw.githubusercontent.com/walkthru-earth/opensensor-registry/main/gateway/';
  for (const { vars } of [production, development]) {
    assert.deepEqual(vars.LISTS, ['https://registry.opensensor.space/index.json', `${main}hosted.json`, `${main}hosted-dev.json`]);
    assert.deepEqual([...vars.STORES].sort(), [...storesOf('production'), ...storesOf('development')].sort());
  }
  for (const { observability, workers_dev: dev, preview_urls: preview, vars } of [production, development]) assert.deepEqual([observability.enabled, dev, preview, Object.keys(vars).sort()], [false, false, false, ['ENTRIES', 'GATEWAY', 'HOSTNAME', 'LISTS', 'STORES']]);
  const { production: p, development: d } = PLACES;
  const swapped = [
    ['production', { ...PLACES, production: { ...p, desk: d.desk } }], ['development', { ...PLACES, development: { ...d, desk: p.desk } }],
    ['production', { ...PLACES, production: { ...p, desk: { ...p.desk, worker: 'opensensor-gateway' } } }], ['development', { ...PLACES, development: { ...d, desk: { ...d.desk, host: d.gateway.host } } }],
    ['production', { ...PLACES, production: { ...p, desk: undefined } }], ['production', { ...PLACES, production: { ...p, desk: { ...p.desk, sitekey: 'secret' } } }], ['other', PLACES],
  ] as [string, any][];
  for (const [side, places] of swapped) assert.throws(() => deskConfig(side, places), /docs\/desk\.md|say production/, JSON.stringify(places[side]?.desk));
});

test('the example for the app in the guide is right, and it opens the page', async () => {
  const guide = readFileSync(new URL('../../docs/desk.md', import.meta.url), 'utf8');
  const valueOf = (name: string) => new RegExp(`\\| ${name} \\| \`([^\`]+)\` \\|`).exec(guide)![1];
  const [thing, receipt, link] = ['UUID', 'Receipt', 'Link'].map(valueOf);
  const { hostname, pathname, hash } = new URL(link);
  assert.deepEqual([hostname, hash], [PLACES.production.desk.host, `#proof=${await proofOf(thing, receipt)}&end=${thing.slice(-4)}&lang=ar-EG`]);
  assert.ok(!link.includes(thing) && !link.includes(receipt));
  const page = openPage({ path: pathname, hash, languages: ['en'] });
  await settle();
  assert.deepEqual([page.at('end').textContent, page.went], [thing.slice(-4), []]);
  // The one for trips is in development, and has the same values.
  const trips = new URL(valueOf('Link for trips'));
  assert.deepEqual([trips.hostname, trips.pathname, trips.hash], [PLACES.development.desk.host, '/ar-EG/moving/', hash]);
  const moving = openPage({ path: trips.pathname, hash, languages: ['en'] });
  await settle();
  assert.deepEqual([moving.at('end').textContent, moving.went], [thing.slice(-4), []]);
});
