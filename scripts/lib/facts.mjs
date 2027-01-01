// The facts index.json, the Catalog and the page show of a Thing. They come from a document its owner can change at any
// time, so each one is checked here for its shape and size, whatever the schemas said. A bad one throws.
export const TITLE_LENGTH = 200;
const MOBILITY = ['fixed', 'moving'];

// Cuts between characters, and replaces half of a surrogate pair, which is no valid text.
export const short = (text, length = TITLE_LENGTH) => {
  const characters = [...String(text).toWellFormed()];
  return characters.length > length ? `${characters.slice(0, length - 1).join('')}…` : characters.join('');
};

// A title, or a line of the errors and warnings, may be in any language and direction. The bidi embeddings, overrides and isolates go, since they reach past the
// end of the text. Marks and joiners such as LRM, RLM, ALM, ZWJ and ZWNJ stay, real text and emoji need them.
export const oneLine = (text) => String(text).replace(/[\u202a-\u202e\u2066-\u2069]/g, '').replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ');
// Whether a reader can see any of it. A title of spaces, marks and joiners only is empty.
const isSeen = (text) => /[^\s\p{Default_Ignorable_Code_Point}]/u.test(text);

const need = (good, what) => { if (!good) throw new Error(`${what} cannot be used`); };
const isCell = (value) => typeof value === 'string' && /^H3-[0-9a-f]{15}$/.test(value);
const isObject = (value) => typeof value === 'object' && value !== null;

// The last known facts of an earlier index.json come through here too, so the same rules hold for them. isKnown says that, and then a moving Thing may
// have no bbox, see withoutPlace.
export const checkedFacts = ({ title: given, mobility, bbox, grid_code: cell, temporal, updated }, { canonical }, { isKnown = false } = {}) => {
  const time = (value, what) => {
    if (value === null || value === undefined) return null;
    need(typeof value === 'string' && value.length <= 40 && /^[0-9]{4}-[0-9]{2}-[0-9]{2}T/.test(value) && !Number.isNaN(Date.parse(value)), what);
    // The profile allows an offset, and the spec's own compare needs UTC.
    return Number.isNaN(canonical.microsOf(value)) ? new Date(value).toISOString() : value;
  };
  const title = typeof given === 'string' ? oneLine(given) : '';
  need(isSeen(title), 'title');
  need(MOBILITY.includes(mobility), 'opensensor:mobility');
  const isAway = isKnown && mobility === 'moving' && bbox === null && cell === null;
  need(isAway || (Array.isArray(bbox) && [4, 6].includes(bbox.length) && bbox.every(Number.isFinite)), 'extent.spatial.bbox');
  const half = isAway ? 0 : bbox.length / 2;
  need(isAway || ([bbox[0], bbox[half]].every((v) => Math.abs(v) <= 180) && [bbox[1], bbox[half + 1]].every((v) => Math.abs(v) <= 90)), 'extent.spatial.bbox');
  need(cell === null || isCell(cell), 'grid_code');
  need(Array.isArray(temporal) && temporal.length === 2, 'extent.temporal.interval');
  return {
    title: short(title), mobility, bbox: isAway ? null : [...bbox], grid_code: cell,
    temporal: temporal.map((t) => time(t, 'extent.temporal.interval')), updated: time(updated, 'updated'),
  };
};

// The Collection names no cell, only its File Items do. The check of the store reads the newest ones, see placeOf in store.mjs.
// This is for a Thing whose store gave no cell. A fixed Thing that never moved has the bbox of its one cell, so the cell in the
// middle is the right one exactly when its own bbox is the same. The bbox of a Thing that moved covers all its cells and
// never gets smaller, so it gives null, and so does anything else.
const cellOf = ({ mobility, bbox }, { canonical, h3 }) => {
  if (mobility !== 'fixed' || bbox.length !== 4) return null;
  const cell = h3.latLngToCell((bbox[1] + bbox[3]) / 2, (bbox[0] + bbox[2]) / 2, canonical.RESOLUTION);
  const own = canonical.bboxOf(canonical.geometryOf([cell]));
  return own.every((v, i) => Math.abs(v - bbox[i]) <= canonical.TOLERANCE) ? `H3-${cell}` : null;
};

export const factsOf = (collection, spec) => {
  const { spatial, temporal } = isObject(collection?.extent) ? collection.extent : {};
  const facts = checkedFacts({
    title: collection?.title, mobility: collection?.['opensensor:mobility'], bbox: spatial?.bbox?.[0], grid_code: null,
    temporal: temporal?.interval?.[0], updated: collection?.updated,
  }, spec);
  return { ...facts, grid_code: cellOf(facts, spec) };
};

// The last known facts of a Thing that was fixed when the Collection of now says moving and has a fault. The place is the one from before it moved.
export const withoutPlace = (known) => (known.mobility === 'fixed' ? { ...known, mobility: 'moving', bbox: null, grid_code: null } : known);

// The facts with the cell where a fixed Thing is now. A value that is no cell changes nothing.
export const withCell = (facts, cell) => (facts.mobility === 'fixed' && isCell(cell) ? { ...facts, grid_code: cell } : facts);

// Whether the whole cell lies in the bbox of the Collection, which covers every cell a Thing was ever in.
// A text can have the shape of a cell and be none, and h3 throws on that.
export const isInside = (cell, bbox, { canonical, h3 }) => {
  if (!isCell(cell) || !h3.isValidCell(cell.slice(3)) || bbox?.length !== 4) return false;
  const [west, south, east, north] = canonical.bboxOf(canonical.geometryOf([cell.slice(3)]));
  const near = canonical.TOLERANCE;
  return bbox[0] <= west + near && bbox[1] <= south + near && bbox[2] >= east - near && bbox[3] >= north - near;
};
