// Ours, not part of the CMS. The CMS takes Immutable.js from unpkg.com to hand an entry to an event listener, and it skips
// the listener when it cannot. Our policy blocks that host, so the import map in guest.html names this file instead.
// The listener in guest.js only reads the entry, so a plain object is enough. See docs/cms.md.
export const fromJS = (value) => value;
export const isMap = () => false;
