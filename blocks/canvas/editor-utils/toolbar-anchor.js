// The bottom toolbars (selection and block) sit centred under the editing area through
// the `--toolbar-anchor-x` custom property. The editing area moves and changes width
// when the window is resized or a side panel opens or closes, so the anchor is kept
// up to date for as long as a toolbar is open instead of being measured once on show.

function setAnchor(host) {
  const main = document.querySelector('main');
  if (!main) return;
  const { left, width } = main.getBoundingClientRect();
  host.style.setProperty('--toolbar-anchor-x', `${left + width / 2}px`);
}

/**
 * Centres `host` under <main> now and on every later resize of the window or of <main>.
 * @param {HTMLElement} host element that carries the `--toolbar-anchor-x` property
 * @returns {() => void} stops tracking
 */
export function trackToolbarAnchor(host) {
  const update = () => setAnchor(host);
  update();

  window.addEventListener('resize', update);
  const main = document.querySelector('main');
  const observer = main && typeof ResizeObserver !== 'undefined'
    ? new ResizeObserver(update)
    : null;
  observer?.observe(main);

  return () => {
    window.removeEventListener('resize', update);
    observer?.disconnect();
  };
}
