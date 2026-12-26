// Reads one public document over https, with a limit on time, size and redirects.
export const LIMITS = { bytes: 1024 * 1024, ms: 20_000, redirects: 3 };

// The document may be fine on the next try, unlike an answer that breaks a rule.
export class Unreachable extends Error {}

// The time of the whole run ended before the store had all of its own. That limit is ours and says nothing about the store.
export class OutOfTime extends Error {
  constructor() { super('not read, the time for this run was used up'); }
}

const once = async (url, limits, fetcher, signal) => {
  let at = url;
  for (let hop = 0; ; hop += 1) {
    if (new URL(at).protocol !== 'https:') throw new Error('it is not https, or redirects to an address that is not');
    let response;
    try {
      response = await fetcher(at, { redirect: 'manual', credentials: 'omit', signal, headers: { accept: 'application/json' } });
    } catch (e) {
      throw new Unreachable(`no answer, ${e.cause?.code ?? e.name}`);
    }
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      await response.body?.cancel();
      const location = response.headers.get('location');
      if (!location || !URL.canParse(location, at)) throw new Error('it redirects to no valid address');
      if (hop >= limits.redirects) throw new Error(`it redirects more than ${limits.redirects} times`);
      at = new URL(location, at).href;
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new Unreachable(`HTTP ${response.status}`);
    }
    // Counted while it arrives. Content-Length can be missing, wrong or the size before decompression.
    const chunks = [];
    let size = 0;
    try {
      for await (const chunk of response.body ?? []) {
        size += chunk.length;
        if (size > limits.bytes) break;
        chunks.push(chunk);
      }
    } catch (e) {
      throw new Unreachable(`the answer stopped early, ${e.cause?.code ?? e.name}`);
    }
    if (size > limits.bytes) throw new Error(`it is larger than ${limits.bytes} bytes`);
    return Buffer.concat(chunks);
  }
};

// deadline is the time in ms after which no try starts and a running one is stopped. Both throw OutOfTime. A store is
// Unreachable only when each of its tries ended by itself or had all of limits.ms.
export const fetchDocument = async (url, { limits = LIMITS, fetcher = fetch, tries = 3, waitMs = 2000, deadline = Infinity } = {}) => {
  for (let left = tries - 1; ; left -= 1) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new OutOfTime();
    const signal = AbortSignal.timeout(Math.min(limits.ms, Math.ceil(remaining)));
    try {
      return await once(url, limits, fetcher, signal);
    } catch (e) {
      if (!(e instanceof Unreachable)) throw e;
      if (signal.aborted && remaining < limits.ms) throw new OutOfTime();
      if (left <= 0) throw e;
      await new Promise((done) => { setTimeout(done, waitMs); });
    }
  }
};
