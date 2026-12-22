import { html, nothing } from 'da-lit';

export const ICONS = {
  folder: '/img/icons/s2-icon-folder-20-n.svg',
  file: '/img/icons/s2-icon-filetext-20-n.svg',
  html: '/img/icons/s2-icon-filehtml-20-n.svg',
  json: '/img/icons/s2-icon-data-20-n.svg',
  link: '/img/icons/s2-icon-link-20-n.svg',
  jpg: '/img/icons/s2-icon-image-20-n.svg',
  jpeg: '/img/icons/s2-icon-image-20-n.svg',
  ico: '/img/icons/s2-icon-image-20-n.svg',
  png: '/img/icons/s2-icon-image-20-n.svg',
  svg: '/img/icons/s2-icon-image-20-n.svg',
  gif: '/img/icons/s2-icon-image-20-n.svg',
  avif: '/img/icons/s2-icon-image-20-n.svg',
  webp: '/img/icons/s2-icon-image-20-n.svg',
  mp4: '/img/icons/s2-icon-video-20-n.svg',
  webm: '/img/icons/s2-icon-video-20-n.svg',
  mov: '/img/icons/s2-icon-video-20-n.svg',
  m4v: '/img/icons/s2-icon-video-20-n.svg',
  ogv: '/img/icons/s2-icon-video-20-n.svg',
  media: '/img/icons/s2-icon-image-20-n.svg',
  pdf: '/img/icons/s2-icon-acrobatsolid-20-n.svg',
  folderClock: '/img/icons/s2-icon-folderclock-20-n.svg',
  favorite: '/img/icons/s2-icon-starfilled-20-n.svg',
};

const VIDEO_EXTS = ['mp4', 'webm', 'mov', 'm4v', 'ogv'];

const IMG_EXTS = ['jpg', 'jpeg', 'ico', 'png', 'gif', 'svg', 'webp', 'avif'];

export function isImageExt(ext) {
  return IMG_EXTS.includes(ext);
}

export function isMediaExt(ext) {
  return ext === 'pdf' || IMG_EXTS.includes(ext) || VIDEO_EXTS.includes(ext);
}

export function iconPathForExt(ext) {
  const type = !ext ? 'folder' : ext;
  return ICONS[type] || ICONS.file;
}

export function getTypeLabel(ext) {
  if (!ext) return 'Folder';
  if (ext === 'html') return 'Page';
  if (ext === 'link') return 'Link';
  if (ext === 'json') return 'Sheet';
  if (isImageExt(ext)) return 'Image';
  if (VIDEO_EXTS.includes(ext)) return 'Video';
  return ext.toUpperCase();
}

const EDITOR_TYPE_DEFAULTS = {
  form: {
    label: 'Structured content',
    icon: `${ICONS.file}#icon`,
  },
};

// `custom` marks a label from an editor.path rule or an editor default: it is shown as written,
// while built-in labels take a plural "s".
export function resolveTypeDisplay(ext, editorName, rule = {}) {
  const isDocument = ext === 'html' || ext === 'json';
  const defaults = isDocument ? EDITOR_TYPE_DEFAULTS[editorName] : null;
  const customLabel = (isDocument && rule.label) || defaults?.label;
  return {
    label: customLabel || getTypeLabel(ext),
    icon: (isDocument && rule.icon) || defaults?.icon || `${iconPathForExt(ext)}#icon`,
    custom: Boolean(customLabel),
  };
}

const svgSymbols = new Map();

// Same-origin SVGs referenced by fragment (/img/icons/x.svg#icon) render through <use>, so they
// take the text color. <use> can't load other origins or raster images; those render as <img>.
export function isSvgSymbol(icon) {
  if (!svgSymbols.has(icon)) {
    let symbol = false;
    try {
      const { origin, pathname, hash } = new URL(icon, window.location.href);
      symbol = origin === window.location.origin && hash.length > 1
        && pathname.toLowerCase().endsWith('.svg');
    } catch {
      // Not a URL: it renders as an <img> that shows nothing.
    }
    svgSymbols.set(icon, symbol);
  }
  return svgSymbols.get(icon);
}

export function renderTypeIcon(icon, className) {
  return isSvgSymbol(icon)
    ? html`<svg class=${className ?? nothing} viewBox="0 0 20 20" aria-hidden="true"><use href=${icon}></use></svg>`
    : html`<img class=${className ?? nothing} src=${icon} alt="" draggable="false">`;
}
