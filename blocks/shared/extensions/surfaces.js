// Where a `library` sheet plugin row shows, from its optional `surface` column. Kept free of
// imports, so the classic editor can use it without loading the shared extension config.

/** The surfaces a row can name. `canvas` covers the document editors, canvas and classic. */
export const SURFACES = ['canvas', 'form'];

/** The `surface` value that shows a row on every surface. */
export const ALL_SURFACES = 'all';

/** The `experience` of extensions that only the form shows, as a view next to its fields. */
export const PREVIEW_EXPERIENCE = 'preview';

/**
 * The surfaces named by a `surface` cell, e.g. `canvas, form`, lowercased.
 * @param {string} [value] The cell.
 * @returns {string[]}
 */
export function parseSurfaces(value) {
  return String(value ?? '').split(',').map((part) => part.trim().toLowerCase()).filter(Boolean);
}

/**
 * Whether `surface` shows a plugin row. The form shows only the rows that name it, or `all`. An
 * empty `surface` cell keeps the rows written before the column existed in the document editors.
 * A `preview` row opens next to the form, so the document editors never show it.
 * @param {{ surface?: string, experience?: string }} row The row or the extension built from it.
 * @param {'canvas'|'form'} surface The surface asking.
 */
export function isForSurface(row, surface) {
  if (row.experience === PREVIEW_EXPERIENCE && surface !== 'form') return false;
  const surfaces = parseSurfaces(row.surface);
  if (!surfaces.length) return surface === 'canvas';
  return surfaces.includes(ALL_SURFACES) || surfaces.includes(surface);
}
