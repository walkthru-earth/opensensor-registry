// The facts index.json, the Catalog and the page show of a Thing. They come from a document its owner can change at any
// time, so each one is checked here for its shape and size, whatever the schemas said. A bad one throws.
const TITLE_LENGTH = 200;
const MOBILITY = ['fixed', 'moving'];

// Cuts between characters, and replaces half of a surrogate pair, which is no valid text.
export const short = (text, length = TITLE_LENGTH) => {
  const characters = [...String(text).toWellFormed()];
  return characters.length > length ? `${characters.slice(0, length - 1).join('')}…` : characters.join('');
};

const need = (good, what) => { if (!good) throw new Error(`${what} cannot be used`); };
const isObject = (value) => typeof value === 'object' && value !== null;

export const checkedFacts = ({ title, mobility, bbox, grid_code: cell, temporal, updated }, { canonical }) => {
  const time = (value, what) => {
    if (value === null || value === undefined) return null;
    need(typeof value === 'string' && value.length <= 40 && /^[0-9]{4}-[0-9]{2}-[0-9]{2}T/.test(value) && !Number.isNaN(Date.parse(value)), what);
    // The profile allows an offset, and the spec's own compare needs UTC.
    return Number.isNaN(canonical.microsOf(value)) ? new Date(value).toISOString() : value;
  };
  need(typeof title === 'string' && title.trim() !== '', 'title');
  need(MOBILITY.includes(mobility), 'opensensor:mobility');
  need(Array.isArray(bbox) && [4, 6].includes(bbox.length) && bbox.every(Number.isFinite), 'extent.spatial.bbox');
  const half = bbox.length / 2;
  need([bbox[0], bbox[half]].every((v) => Math.abs(v) <= 180) && [bbox[1], bbox[half + 1]].every((v) => Math.abs(v) <= 90), 'extent.spatial.bbox');
  need(cell === null || (typeof cell === 'string' && /^H3-[0-9a-f]{15}$/.test(cell)), 'grid_code');
  need(Array.isArray(temporal) && temporal.length === 2, 'extent.temporal.interval');
  return {
    title: short(title), mobility, bbox: [...bbox], grid_code: cell,
    temporal: temporal.map((t) => time(t, 'extent.temporal.interval')), updated: time(updated, 'updated'),
  };
};

// The Collection names no cell, only its File Items do. A fixed Thing with one cell has the bbox of that cell, so the
// cell in the middle is the right one exactly when its own bbox is the same. Anything else gives null.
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
