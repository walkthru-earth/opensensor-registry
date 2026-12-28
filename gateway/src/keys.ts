// The key of one Thing. Its id is the UUID, and its secret comes from the master secret, the UUID and the version in
// hosted.json. So nothing has to be stored, and a new version ends the old key. scripts/host-thing.mjs uses this file too.
import { hmac } from './sigv4.ts';

export const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

// 43 characters are 32 random bytes in Base64. A file or a paste can end in a line break, so the ends are cut.
export const masterOf = (text: string | undefined) => {
  const master = text?.trim() ?? '';
  if (!/^[\x21-\x7e]{43,256}$/.test(master)) throw new Error('the master secret needs 43 to 256 characters with no space');
  return master;
};

// 43 characters of A-Z, a-z, 0-9, - and _. A board takes 8 to 128.
export const secretOf = async (master: string | undefined, thing: string, version: number) => {
  if (!UUID.test(thing) || !Number.isSafeInteger(version) || version < 1) throw new Error('no key for this Thing');
  const bytes = await hmac(new TextEncoder().encode(masterOf(master)), `opensensor-gateway\n${thing}\n${version}`);
  return btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
};

export type Hosted = Record<string, number>;
export const versionOf = (hosted: Hosted, thing: string) => {
  const version = Object.hasOwn(hosted, thing) ? hosted[thing] : 0;
  return Number.isSafeInteger(version) && version > 0 ? version : undefined;
};
