// The real pages, index.html with form.js and guest.html with guest.js, with the few parts of a browser that they need. No package and no network.
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&' };
const VOID = ['meta', 'link', 'img', 'input'];

class Text {
  nodeType = 3;
  data: string;
  parent?: Element;
  constructor(data: string) { this.data = data; }
  get textContent() { return this.data; }
  cloneNode() { return new Text(this.data); }
}
export class Element {
  nodeType = 1;
  name: string;
  attributes: Record<string, string>;
  childNodes: (Element | Text)[] = [];
  parent?: Element;
  on: Record<string, any> = {};
  value = '';
  checked = false;
  disabled = false;
  hidden: boolean;
  dataset: Record<string, string>;
  constructor(name: string, attributes: Record<string, string> = {}) {
    this.name = name;
    this.attributes = attributes;
    this.hidden = 'hidden' in attributes;
    this.dataset = Object.fromEntries(Object.entries(attributes).filter(([key]) => key.startsWith('data-')).map(([key, value]) => [key.slice(5), value]));
  }
  setAttribute(name: string, value: string) { this.attributes[name] = String(value); }
  removeAttribute(name: string) { delete this.attributes[name]; }
  replaceChildren(...nodes: any[]) {
    for (const node of this.childNodes) node.parent = undefined;
    this.childNodes = [];
    for (const node of nodes) this.append(node);
  }
  append(node: any) {
    const child = typeof node === 'object' ? node : new Text(String(node));
    if (child.parent) child.parent.childNodes = child.parent.childNodes.filter((n: any) => n !== child);
    child.parent = this;
    this.childNodes.push(child);
  }
  cloneNode(deep = false) {
    const copy = new Element(this.name, { ...this.attributes });
    if (deep) for (const node of this.childNodes) copy.append(node.cloneNode(true));
    return copy;
  }
  get textContent(): string { return this.childNodes.map((node) => node.textContent).join(''); }
  set textContent(text: string) { this.replaceChildren(...(text === '' ? [] : [text])); }
  get all(): Element[] { return this.childNodes.flatMap((node) => (node instanceof Element ? [node, ...node.all] : [])); }
  addEventListener(name: string, run: unknown) { this.on[name] = run; }
  scrollIntoView() {}
  focused = 0;
  focus() { this.focused += 1; }
  checkValidity() { return this.value.includes('@'); }
}
for (const name of ['lang', 'dir', 'href']) {
  Object.defineProperty(Element.prototype, name, {
    get(this: Element) { return this.attributes[name]; }, set(this: Element, value: string) { this.attributes[name] = String(value); },
  });
}

const parse = (html: string) => {
  const root = new Element('root');
  let open = root;
  for (const [, comment, close, name, attributes, text] of html.matchAll(/(<!--[^]*?-->|<!doctype[^>]*>)|<\/([a-z0-9]+)>|<([a-z0-9]+)((?:\s+[a-z-]+(?:="[^"]*")?)*)\s*>|([^<]+)/g)) {
    if (comment) continue;
    if (close) open = open.parent!;
    else if (name) {
      const element = new Element(name, Object.fromEntries([...attributes.matchAll(/([a-z-]+)(?:="([^"]*)")?/g)].map((m) => [m[1], m[2] ?? ''])));
      open.append(element);
      if (!VOID.includes(name)) open = element;
    } else open.append(new Text(text.replace(/&([a-z]+);/g, (_, entity) => ENTITIES[entity])));
  }
  if (open !== root) throw new Error(`${open.name} is not closed`);
  return root;
};

export const settle = async () => { for (let i = 0; i < 5; i += 1) await new Promise((done) => { setImmediate(done); }); };

// `files` gives the answer for a path, as JSON text, a promise of it or a function. Each other path is not found. `api` answers the Worker.
export const openPage = ({ page = 'index', hash = '', languages = ['en'], files = {}, api = () => ({}) }:
  { page?: 'index' | 'guest'; hash?: string; languages?: string[]; files?: Record<string, any>; api?: (options: any) => object } = {}) => {
  const root = parse(read(`../public/${page}.html`));
  const at = (id: string): any => root.all.find((e) => e.attributes.id === id);
  // Every address the page asked for or put in the address bar.
  const addresses: string[] = [];
  const sent: any[] = [];
  const widgets: any[] = [];
  const removed: unknown[] = [];
  const loads: (() => void)[] = [];
  const events: Record<string, () => void> = {};
  const reloads: string[] = [];
  // The time limit of each file, and a way to reach it at once.
  const limits: { ms: number; end: () => void }[] = [];
  const timeout = (ms: number) => {
    const control = new AbortController();
    limits.push({ ms, end: () => control.abort() });
    return control.signal;
  };
  const html = root.all.find((e) => e.name === 'html')!;
  const window = {
    addEventListener: (name: string, run: () => void) => { if (name === 'load') loads.push(run); else events[name] = run; },
    turnstile: { render: (_: string, options: any) => widgets.push(options) - 1, remove: (id: unknown) => { removed.push(id); }, reset: () => {} },
  };
  runInNewContext(read(`../public/${page === 'index' ? 'form' : page}.js`), {
    document: {
      documentElement: html, getElementById: at, createElement: (name: string) => new Element(name),
      querySelector: () => root.all.find((e) => e.dataset.slot === 'path'),
      querySelectorAll: (what: string) => root.all.filter((e) => (what === 'button' ? e.name === 'button' : 'data-text' in e.attributes)),
    },
    location: { hash, pathname: '/', reload: () => { reloads.push(hash); } }, history: { replaceState: (_: unknown, __: unknown, path: string) => { addresses.push(path); } },
    navigator: { languages }, window, URL, URLSearchParams, TextEncoder, crypto, btoa, AbortSignal: { timeout },
    fetch: async (path: string, options: any) => {
      addresses.push(path);
      if (path.startsWith('/v1/')) { sent.push(options); const answer = api(options); return answer instanceof Response ? answer : Response.json(answer); }
      const ended = new Promise((_, fail) => { options?.signal?.addEventListener('abort', () => fail(new Error('too late'))); });
      const file: any = await Promise.race([typeof files[path] === 'function' ? files[path]() : files[path], ended]);
      return file === undefined ? new Response('', { status: 404 }) : new Response(file);
    },
  });
  for (const run of loads) run();
  const choose = (tag: string) => { at('language').value = tag; at('language').on.change(); };
  return { events, reloads, at, html, root, addresses, sent, widgets, removed, limits, choose, title: () => root.all.find((e) => e.name === 'title')!.textContent };
};
