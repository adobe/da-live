import { html, nothing } from 'da-lit';
import { getNx2 } from '../../scripts/utils.js';

const nx2 = getNx2();
const [{ getConfig }, { loadHrefSvg }] = await Promise.all([
  import(`${nx2}/scripts/nx.js`),
  import(`${nx2}/utils/svg.js`),
]);

/** The base URL of the code that serves the icon files. */
const { codeBase } = getConfig();

/**
 * Builds the URL of an icon file.
 * @param {string} file The icon file name, without the extension.
 * @returns {string} The URL of the SVG file.
 */
const iconUrl = (file) => `${codeBase}/img/icons/${file}.svg`;

/**
 * The file names of the form icons, by icon name. The icons load once from the
 * content-repository sprites through the nx2 svg helper, the same mechanism as the schema
 * editor and the media library. Each file is a standalone S2 icon.
 */
const FILES = {
  add: 's2-icon-add-20-n',
  alert: 's2-icon-alerttriangle-20-n',
  chevronUp: 's2-icon-chevronup-20-n',
  chevronDown: 's2-icon-chevrondown-20-n',
  doubleLeft: 's2-icon-chevrondoubleleft-20-n',
  doubleRight: 's2-icon-chevrondoubleright-20-n',
  reorder: 's2-icon-switchvertical-20-n',
  remove: 's2-icon-delete-20-n',
  settingsEdit: 's2-icon-settingsedit-20-n',
  confirm: 's2-icon-checkmarkcircle-20-n',
  cancel: 's2-icon-closecircle-20-n',
  replace: 's2-icon-replace-20-n',
  copy: 's2-icon-copy-20-n',
  copied: 's2-icon-checkmark-20-n',
  altText: 's2-icon-imagetext-20-n',
  file: 's2-icon-file-20-n',
  upload: 's2-icon-upload-20-n',
  cloud: 's2-icon-cloud-20-n',
  image: 's2-icon-image-20-n',
};

/** The loaded icon elements, by icon name. Icons that failed to load are left out. */
const NODES = Object.fromEntries(
  (await Promise.all(
    Object.entries(FILES).map(async ([name, file]) => [
      name,
      await loadHrefSvg(iconUrl(file)),
    ]),
  )).filter(([, svg]) => svg),
);

/**
 * Renders a form icon. Each call hands out a clone, so the same glyph can render in
 * several places. Icons are decorative, so they are hidden from assistive technology.
 * @param {string} name The icon name, see `FILES`.
 * @param {string} [className] The classes of the icon element.
 * @returns {SVGElement|typeof nothing} The icon, or nothing when it did not load.
 */
export function icon(name, className) {
  const svg = NODES[name];
  if (!svg) {
    return nothing;
  }

  const node = svg.cloneNode(true);
  node.setAttribute('aria-hidden', 'true');
  if (className) {
    node.setAttribute('class', className);
  }
  return node;
}

/**
 * Renders an S2 icon from its sprite, which the browser loads and caches.
 * @param {string} name The name of the S2 icon, such as `tagbold`.
 * @returns {import('da-lit').TemplateResult} The icon.
 */
export const spriteIcon = (name) => html`<svg aria-hidden="true" viewBox="0 0 20 20"><use
  href="${iconUrl(`s2-icon-${name}-20-n`)}#icon"></use></svg>`;
