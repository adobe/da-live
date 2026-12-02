export const SPLIT_GUTTER_PX = 2;
export const SPLIT_MIN_PANE_PX = 120;

const SPLIT_RATIO_KEY = 'da-imported-page-split-ratio';
const SPLIT_MIN_RATIO = 0.15;
const SPLIT_MAX_RATIO = 1 - SPLIT_MIN_RATIO;

function readSplitRatio() {
  try {
    const ratio = Number.parseFloat(sessionStorage.getItem(SPLIT_RATIO_KEY));
    if (ratio >= SPLIT_MIN_RATIO && ratio <= SPLIT_MAX_RATIO) return ratio;
  } catch { /* ignore if browser disallows session storage */ }
  return 0.5;
}

function persistSplitRatio(ratio) {
  try {
    sessionStorage.setItem(SPLIT_RATIO_KEY, String(ratio));
  } catch { /* ignore if browser disallows session storage */ }
}

function splitRatioFromPointer(row, clientX) {
  const { left, width } = row.getBoundingClientRect();
  const available = width - SPLIT_GUTTER_PX;
  if (available <= 0) return 0.5;
  const min = Math.min(0.5, Math.max(SPLIT_MIN_RATIO, SPLIT_MIN_PANE_PX / available));
  return Math.min(1 - min, Math.max(min, (clientX - left) / available));
}

export function createSplitLayout([layout, content]) {
  const row = document.createElement('div');
  row.className = 'da-imported-page-split-row';
  const gutter = document.createElement('div');
  gutter.className = 'da-imported-page-split-gutter';
  gutter.setAttribute('role', 'separator');
  gutter.setAttribute('aria-orientation', 'vertical');
  gutter.setAttribute('aria-label', 'Resize split between Layout and Content');
  row.append(layout, gutter, content);

  const listeners = new AbortController();
  const { signal } = listeners;
  let ratio = readSplitRatio();
  row.style.setProperty('--da-imported-page-split-ratio', String(ratio));
  let pointerId;

  function stopDrag() {
    const capturedPointer = pointerId;
    pointerId = undefined;
    row.classList.remove('is-dragging');
    if (capturedPointer !== undefined && gutter.hasPointerCapture(capturedPointer)) {
      gutter.releasePointerCapture(capturedPointer);
    }
  }

  gutter.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || pointerId !== undefined) return;
    gutter.setPointerCapture(event.pointerId);
    event.preventDefault();
    pointerId = event.pointerId;
    row.classList.add('is-dragging');
  }, { signal });

  gutter.addEventListener('pointermove', (event) => {
    if (event.pointerId !== pointerId) return;
    ratio = splitRatioFromPointer(row, event.clientX);
    row.style.setProperty('--da-imported-page-split-ratio', String(ratio));
  }, { signal });

  ['pointerup', 'pointercancel', 'lostpointercapture'].forEach((type) => {
    gutter.addEventListener(type, (event) => {
      if (event.pointerId !== pointerId) return;
      stopDrag();
      persistSplitRatio(ratio);
    }, { signal });
  });

  return {
    row,
    cleanup() {
      listeners.abort();
      stopDrag();
    },
  };
}
