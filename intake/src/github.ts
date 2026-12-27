// Signs in as the GitHub App and has the few calls the way for guests needs. The key and the token never leave this file.
// The only write to a branch makes a new one, guest/add-<uuid>-<number>. Nothing here can move or delete a branch, write to
// main or change a file that is there. docs/guest.md has the sources in the GitHub docs.
const API = 'https://api.github.com';
const MS = 10_000;
const PAGES = 5;
const SHA = /^[0-9a-f]{40}([0-9a-f]{24})?$/;
export type App = { clientId: string; key: string; repository: string; repositoryId: string };
type Answer = { status: number; body: any };

const base64url = (value: Uint8Array | string) => btoa(Array.from(typeof value === 'string' ? new TextEncoder().encode(value) : value, (b) => String.fromCharCode(b)).join(''))
  .replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');

// One DER element, a tag, the length and the content.
const der = (tag: number, ...parts: ArrayLike<number>[]) => {
  const content = parts.flatMap((part) => Array.from(part));
  const size = content.length;
  return [tag, ...(size < 128 ? [size] : size < 256 ? [0x81, size] : [0x82, size >> 8, size & 255]), ...content];
};
// Version 0 and the name of the algorithm, rsaEncryption with NULL. These stand before the key in PKCS#8.
const RSA = [2, 1, 0, ...der(0x30, [6, 9, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 1, 1, 1, 5, 0])];
// GitHub gives the key as PKCS#1 and WebCrypto takes PKCS#8, which is the same key with a head. So both forms work.
export const pkcs8Of = (pem: string): Uint8Array<ArrayBuffer> => {
  const [, old, text] = /-----BEGIN (RSA )?PRIVATE KEY-----([A-Za-z0-9+/=\s]+)-----END \1PRIVATE KEY-----/.exec(pem) ?? [];
  if (!text) throw new Error('no key');
  const bytes = Uint8Array.from(atob(text.replace(/\s+/g, '')), (c) => c.charCodeAt(0));
  return old ? Uint8Array.from(der(0x30, RSA, der(4, bytes))) : bytes;
};

const jwtOf = async ({ clientId, key }: App, clock: () => number) => {
  const algorithm = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
  const signer = await crypto.subtle.importKey('pkcs8', pkcs8Of(key), algorithm, false, ['sign']);
  // Read here and not at the start of the request, since the body and Turnstile can take a while.
  const now = clock();
  // A minute back, as GitHub asks, since clocks differ. The end may be at most 10 minutes ahead, and 2 are enough.
  const body = `${base64url('{"alg":"RS256","typ":"JWT"}')}.${base64url(JSON.stringify({ iat: now - 60, exp: now + 120, iss: clientId }))}`;
  return `${body}.${base64url(new Uint8Array(await crypto.subtle.sign(algorithm, signer, new TextEncoder().encode(body))))}`;
};

const caller = (bearer: string, fetcher: typeof fetch) => async (method: string, path: string, body?: object, allowed: number[] = []): Promise<Answer> => {
  // A redirect is not followed, so the token goes to this host only.
  const response = await fetcher(`${API}/${path}`, {
    method, redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(MS),
    headers: {
      accept: 'application/vnd.github+json', authorization: `Bearer ${bearer}`, 'x-github-api-version': '2026-03-10',
      'user-agent': 'opensensor-registry-guest', ...(body ? { 'content-type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (allowed.includes(response.status)) {
    await response.body?.cancel();
    return { status: response.status, body: undefined };
  }
  if (!response.ok) throw new Error('GitHub did not do it');
  return { status: response.status, body: await response.json() };
};
const shaOf = (value: unknown): string => {
  if (typeof value !== 'string' || !SHA.test(value)) throw new Error('GitHub sent no commit');
  return value;
};
const numberOf = (value: unknown): number => {
  if (!Number.isSafeInteger(value) || (value as number) <= 0) throw new Error('GitHub sent no number');
  return value as number;
};

export type Pull = { branch: string; number: number };
export type Attempt = { number: number; commit: string };
// Each attempt to add a Thing has a branch of its own, counted from 1.
export const branchOf = (thing: string, attempt: number) => `guest/add-${thing}-${attempt}`;
export const attemptOf = (thing: string, branch: unknown): number => {
  const [, number] = /^guest\/add-[0-9a-f-]{36}-([1-9][0-9]{0,8})$/.exec(String(branch)) ?? [];
  return number && branch === branchOf(thing, Number(number)) ? Number(number) : 0;
};
const fileOf = (thing: string) => `things/${thing}.yaml`;

export const signIn = async (app: App, fetcher: typeof fetch, clock: () => number) => {
  const asApp = caller(await jwtOf(app, clock), fetcher);
  const installation = numberOf((await asApp('GET', `repos/${app.repository}/installation`)).body.id);
  // For this repository only and with these two permissions, whatever else the App has.
  const { body } = await asApp('POST', `app/installations/${installation}/access_tokens`, {
    repository_ids: [Number(app.repositoryId)], permissions: { contents: 'write', pull_requests: 'write' },
  });
  if (typeof body.token !== 'string' || body.token === '') throw new Error('GitHub gave no token');
  const send = caller(body.token, fetcher);
  const call = (method: string, path: string, more?: object, allowed?: number[]) => send(method, `repos/${app.repository}/${path}`, more, allowed);

  return {
    main: async () => shaOf((await call('GET', 'git/ref/heads/main')).body.object?.sha),
    // Whether the Thing has an entry, or anything else with that name, in this commit.
    isListed: async (thing: string, commit: string) => (await call('GET', `contents/${fileOf(thing)}?ref=${commit}`, undefined, [404])).status !== 404,
    // The open pull requests from a branch of this repository. A fork can use the same branch name, so it does not count.
    // undefined when there are more than this reads.
    pulls: async (): Promise<Pull[] | undefined> => {
      const all: Pull[] = [];
      for (let page = 1; page <= PAGES; page += 1) {
        const { body: list } = await call('GET', `pulls?state=open&per_page=100&page=${page}`);
        for (const { number, head } of list) if (head?.repo?.id === Number(app.repositoryId)) all.push({ branch: head.ref, number: numberOf(number) });
        if (list.length < 100) return all;
      }
      return undefined;
    },
    // A commit on top of main with one new file. No branch has it yet, so nobody sees one that is half done.
    commit: async (thing: string, main: string, text: string) => {
      const tree = shaOf((await call('GET', `git/commits/${main}`)).body.tree?.sha);
      const next = await call('POST', 'git/trees', { base_tree: tree, tree: [{ path: fileOf(thing), mode: '100644', type: 'blob', content: text }] });
      return shaOf((await call('POST', 'git/commits', { message: `Add Thing ${thing}`, tree: shaOf(next.body.sha), parents: [main] })).body.sha);
    },
    // The last attempt to add this Thing, or undefined when there was none.
    lastAttempt: async (thing: string): Promise<Attempt | undefined> => {
      let last: Attempt | undefined;
      for (const { ref, object } of (await call('GET', `git/matching-refs/heads/guest/add-${thing}-`)).body) {
        const number = attemptOf(thing, String(ref).replace('refs/heads/', ''));
        if (number > (last?.number ?? 0)) last = { number, commit: shaOf(object?.sha) };
      }
      return last;
    },
    // false when GitHub refuses it, for example since the branch is there. It makes a branch only once, so of two requests
    // only one gets the number.
    addBranch: async (thing: string, attempt: number, commit: string) =>
      (await call('POST', 'git/refs', { ref: `refs/heads/${branchOf(thing, attempt)}`, sha: commit }, [422])).status !== 422,
    // The time of a commit in seconds and the text of the entry in it.
    look: async (thing: string, commit: string) => {
      const { body: { committer } } = await call('GET', `git/commits/${commit}`);
      const { status, body: file } = await call('GET', `contents/${fileOf(thing)}?ref=${commit}`, undefined, [404]);
      const text = status !== 404 && typeof file.content === 'string'
        ? new TextDecoder().decode(Uint8Array.from(atob(file.content.replace(/\s+/g, '')), (c) => c.charCodeAt(0))) : undefined;
      const made = Date.parse(committer?.date) / 1000;
      if (!Number.isFinite(made)) throw new Error('GitHub sent no time');
      return { made, text };
    },
    // The number, or undefined when GitHub refuses it, for example since this branch has one.
    openPull: async (thing: string, attempt: number, title: string, text: string) => {
      const { status, body: pull } = await call('POST', 'pulls', { title, body: text, head: branchOf(thing, attempt), base: 'main', maintainer_can_modify: false }, [422]);
      return status === 422 ? undefined : numberOf(pull.number);
    },
  };
};
