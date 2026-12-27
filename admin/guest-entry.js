// Ours, not part of the CMS. The CMS takes Immutable.js from unpkg.com to hand an entry to an event listener, and it skips
// the listener when it cannot. Our policy blocks that host, so the import map in guest.html and index.html names this file.
// The listeners only read the entry, so a plain object is enough. One that changes it returns an object with toJS, see
// thing-uuid.js. See docs/cms.md.
export const fromJS = (value) => value;
export const isMap = (value) => typeof value?.toJS === 'function';
