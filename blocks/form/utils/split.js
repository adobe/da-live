/**
 * The width of the side pane in the split views, as a percentage of the workspace. The author
 * drags or uses the keyboard on the separator; the last width is kept for the next document.
 */
export const SPLIT = { min: 25, max: 75, step: 5, initial: 50 };

const STORAGE_KEY = 'ew-form-split';

/** Keeps a width inside the range where both panes stay usable. */
export const clampSplit = (value) => Math.round(Math.min(SPLIT.max, Math.max(SPLIT.min, value)));

/**
 * The width at a pointer position.
 * @param {number} clientX The pointer position.
 * @param {{ left: number, width: number }} rect The workspace box.
 */
export const splitAtPointer = (clientX, rect) => clampSplit(
  ((clientX - rect.left) / rect.width) * 100,
);

/**
 * The width after a key press on the separator, following the ARIA separator pattern.
 * @returns {number|null} The new width, or null when the key does not resize.
 */
export function splitAfterKey(key, current) {
  switch (key) {
    case 'ArrowLeft':
    case 'ArrowDown':
      return clampSplit(current - SPLIT.step);
    case 'ArrowRight':
    case 'ArrowUp':
      return clampSplit(current + SPLIT.step);
    case 'Home':
      return SPLIT.min;
    case 'End':
      return SPLIT.max;
    case 'Enter':
      return SPLIT.initial;
    default:
      return null;
  }
}

/** The last width the author chose, or the initial one. */
export function loadSplit(storage = globalThis.localStorage) {
  try {
    const value = Number(storage?.getItem(STORAGE_KEY));
    return value > 0 ? clampSplit(value) : SPLIT.initial;
  } catch {
    return SPLIT.initial;
  }
}

export function saveSplit(value, storage = globalThis.localStorage) {
  try {
    storage?.setItem(STORAGE_KEY, String(value));
  } catch {
    // Storage can be blocked; the width then lasts for this page only.
  }
}
