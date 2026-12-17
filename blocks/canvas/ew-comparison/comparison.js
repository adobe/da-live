import { getNx, getNx2Api } from '../../../scripts/utils.js';
import { buildCompareDom, domToHtml } from '../../shared/version/compare.js';
import { htmlToProse } from '../../edit/utils/helpers.js';
import { isRequestId } from '../../shared/utils.js';
import { canvasBus } from '../utils/canvas-bus.js';

const CONTENT_TAGS = new Set('a p h1 h2 h3 h4 h5 h6 div span strong em b i u s del ins sub sup code pre blockquote ul ol li table thead tbody tfoot tr td th caption colgroup col br hr img figure figcaption'.split(' '));

function sourceComparisonContext(path) {
  if (typeof path !== 'string' || !path.startsWith('/') || /[%\\?#\s]/.test(path)
    || [...path].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)) {
    return null;
  }
  const parts = path.slice(1).split('/');
  if (parts.length < 3 || parts.some((part) => !part || ['.', '..'].includes(part))) return null;
  const [org, site, ...segments] = parts;
  return { org, site, path: `/${segments.join('/')}` };
}

function toClassName(text) {
  return text.toLowerCase().replace(/[^0-9a-z]+/g, '-').replace(/^-+|-+$/g, '');
}

// The first text node down the first children, as da-parser's getText reads a block name
function firstText(node) {
  let child = node;
  while (child && child.nodeType !== Node.TEXT_NODE) child = child.firstChild;
  return child?.textContent || '';
}

// Block name in the form the editor shows it: class name, then variants in parentheses
function toBlockName(text) {
  const idx = text.lastIndexOf('(');
  const name = toClassName(idx >= 0 ? text.slice(0, idx) : text);
  const variants = idx >= 0 ? text.slice(idx + 1).split(',').map(toClassName).filter(Boolean) : [];
  return variants.length ? `${name} (${variants.join(', ')})` : name;
}

function isComparisonOptions(options) {
  return (['document', 'preview'].includes(options?.candidate)
    || sourceComparisonContext(options?.candidate))
    && (options?.baseline === 'live' || sourceComparisonContext(options?.baseline));
}

export function comparisonContextKey(context) {
  const { org, site, path } = context || {};
  return org && site && typeof path === 'string'
    ? JSON.stringify([org, site, path.replace(/^\//, '').replace(/\.html$/, '')]) : null;
}

// The host owns the request lifecycle; source operands identify their own documents.
export function routeComparisonMessage({ action, details, requestId }, { context, port }) {
  if (action === 'openComparison') {
    if (isComparisonOptions(details)) {
      const { candidate, baseline } = details;
      canvasBus.comparisonRequest.emit({ action, details: { candidate, baseline }, context });
    }
    return true;
  }
  if (action === 'closeComparison') {
    canvasBus.comparisonRequest.emit({ action, context });
    return true;
  }
  if (action === 'saveDocument') {
    if (isRequestId(requestId)) {
      canvasBus.comparisonRequest.emit({
        action,
        context,
        resolve: (result) => port.postMessage({ action: 'sdkResponse', requestId, result }),
      });
    }
    return true;
  }
  return false;
}

export function normalizeComparisonHtml(html, context) {
  const dom = new DOMParser().parseFromString(html, 'text/html');
  // The publish pipeline drops elements marked data-mdast="ignore", such as the
  // upstream side of an unresolved merge, so they never reach the live page.
  dom.querySelectorAll('[data-mdast="ignore"]').forEach((el) => el.remove());
  dom.querySelectorAll('script, style, iframe, object, embed, form, input, button, base, link, meta, template, svg, math').forEach((el) => el.remove());
  dom.querySelectorAll('div.tableWrapper').forEach((el) => el.replaceWith(...el.childNodes));
  [...dom.body.querySelectorAll('*')].reverse().forEach((el) => {
    if (!CONTENT_TAGS.has(el.localName)) el.replaceWith(...el.childNodes);
  });
  // Collapse table cells and list items whose only content is a single paragraph. Live
  // markdown renders their text directly (<td>Omnichannel</td>, <li>Omnichannel</li>) while
  // the editor wraps it in a block node (<td><p>Omnichannel</p></td>); without this the
  // unmatched <p> tags make htmldiff mark every row or item as removed and re-added instead
  // of matched.
  dom.querySelectorAll('td > p:only-child, th > p:only-child, li > p:only-child').forEach((p) => {
    p.replaceWith(...p.childNodes);
  });
  // Live markdown also puts line breaks between list items, which the editor doesn't; drop
  // whitespace-only text directly inside lists so htmldiff doesn't mark it as removed.
  dom.querySelectorAll('ul, ol').forEach((list) => {
    [...list.childNodes].forEach((node) => {
      if (node.nodeType === Node.TEXT_NODE && !node.textContent.trim()) node.remove();
    });
  });
  // Live markdown title-cases block names (Section Metadata, Cards (tiles large)) while the
  // editor keeps the class names (section-metadata, cards (tiles-large)); compare the class form.
  // Saving keeps only the first text of the name row, so markup and later text don't publish.
  dom.querySelectorAll('table').forEach((table) => {
    if (table.parentElement.closest('table')) return;
    const [cell, ...rest] = table.querySelector('tr')?.children || [];
    const name = cell && !rest.length ? firstText(cell).trim() : '';
    if (name) cell.textContent = toBlockName(name);
  });
  // The markdown converter turns .hlx.page, .hlx.live and .aem.page into .aem.live in all live
  // text, link text included; do the same to both sides so the editor's text matches.
  const walker = dom.createTreeWalker(dom.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    node.textContent = node.textContent.replace(/\.(?:hlx\.(?:page|live)|aem\.page)/g, '.aem.live');
  }
  const base = `https://main--${context.site}--${context.org}.aem.live/${context.path.replace(/^\//, '').replace(/\.html$/, '')}`;
  dom.body.querySelectorAll('*').forEach((el) => {
    [...el.attributes].forEach(({ name, value }) => {
      if (!['href', 'src', 'alt', 'title', 'colspan', 'rowspan', 'start'].includes(name)) {
        el.removeAttribute(name);
      } else if (name === 'src' || name === 'href') {
        try {
          const url = new URL(value, base);
          if (!['https:', 'http:', ...(name === 'href' ? ['mailto:', 'tel:'] : [])].includes(url.protocol)) {
            el.removeAttribute(name);
          } else {
            url.hostname = url.hostname.replace(/\.(?:hlx|aem)\.(?:page|live)$/, '.aem.live');
            if (name === 'src' && url.hash.startsWith('#width')) url.hash = '';
            el.setAttribute(name, url.href);
          }
        } catch { el.removeAttribute(name); }
      }
    });
    if (el.localName === 'a' && el.hasAttribute('href')) {
      el.setAttribute('target', '_blank');
      el.setAttribute('rel', 'noopener noreferrer');
    }
  });
  return dom.body.innerHTML;
}

export async function readDeliveredContent(partition, context, { api, convert } = {}) {
  const { aem } = api || await getNx2Api();
  const path = `/${context.path.replace(/^\//, '').replace(/\.html$/, '')}`;
  const resourcePath = `${path.endsWith('/') ? `${path}index` : path}.md`;
  const response = await (partition === 'live' ? aem.getPublish : aem.getPreview)({ org: context.org, site: context.site, path: resourcePath });
  if (partition === 'live' && response.status === 404) return { html: '', missing: true };
  if (!response.ok) throw new Error(`Could not load ${partition} content (${response.status}).`);
  const converter = convert || (await import(`${getNx().replace(/\/nx2$/, '/nx')}/utils/converters.js`)).mdToDocDom;
  return { html: converter(await response.text()).body.innerHTML };
}

export async function readSourceContent(context, { api } = {}) {
  const { source } = api || await getNx2Api();
  const { org, site } = context;
  const path = `/${context.path.replace(/^\//, '').replace(/\.html$/, '')}.html`;
  const response = await source.get({ org, site, path, cachebust: true });
  if (!response.ok) throw new Error(`Could not load source content for ${path} (${response.status}).`);
  // Convert stored source into the editor's document shape (blocks as tables), matching
  // document, preview and live operands and version history's fetchVersionHtml.
  return { html: domToHtml(htmlToProse(await response.text()).dom) };
}

export function installComparison({
  mountRoot, getContext, getDocument,
  saveDocument, loadContent = readDeliveredContent, loadSource = readSourceContent,
}) {
  let surface;
  let generation = 0;
  let activeKey;
  let trigger;
  let shown = false;
  const inertStates = new Map();

  const reset = () => {
    generation += 1;
    const restoreFocus = document.activeElement === surface;
    surface?.remove();
    surface = undefined;
    activeKey = undefined;
    inertStates.forEach((inert, el) => { el.inert = inert; });
    inertStates.clear();
    mountRoot.classList.remove('ew-comparison-host');
    if (restoreFocus && trigger?.isConnected) trigger.focus();
  };

  const close = () => {
    reset();
    if (shown) {
      shown = false;
      canvasBus.comparisonState.emit({ open: false });
    }
    return { ok: true };
  };

  const open = async (options) => {
    if (!isComparisonOptions(options)) {
      return { ok: false, error: 'invalid-comparison' };
    }
    const context = getContext();
    const key = comparisonContextKey(context);
    if (!key) return { ok: false, error: 'no-document' };
    const candidateContext = sourceComparisonContext(options.candidate);
    const baselineContext = sourceComparisonContext(options.baseline);
    reset();
    const run = generation;
    activeKey = key;
    trigger = document.activeElement;
    const current = () => run === generation && comparisonContextKey(getContext()) === key;
    try {
      await import('./ew-comparison.js');
      if (!current()) return { ok: false, error: 'stale-context' };
      surface = document.createElement('ew-comparison');
      surface.candidate = options.candidate;
      surface.baseline = options.baseline;
      surface.path = candidateContext ? options.candidate : `/${context.path.replace(/^\//, '')}`;
      surface.onClose = close;
      surface.onRefresh = () => open(options);
      mountRoot.classList.add('ew-comparison-host');
      [...mountRoot.children].forEach((el) => {
        inertStates.set(el, el.inert);
        el.inert = true;
      });
      mountRoot.append(surface);
      shown = true;
      canvasBus.comparisonState.emit({ open: true });
      await surface.updateComplete;
      if (!current()) return { ok: false, error: 'stale-context' };
      surface.focusHeading();
      if (saveDocument && ['document', 'preview'].includes(options.candidate)) {
        const result = await saveDocument();
        if (!current()) return { ok: false, error: 'stale-context' };
        if (!result?.ok && result?.error !== 'not-writable') {
          throw new Error(result?.error || 'no-document');
        }
      }
      const documentHtml = options.candidate === 'document' ? getDocument?.() : null;
      if (options.candidate === 'document' && typeof documentHtml !== 'string') {
        throw new Error('The current document is not ready. Try again once it has loaded.');
      }
      const readCandidate = () => {
        if (candidateContext) return loadSource(candidateContext);
        return options.candidate === 'document' ? { html: documentHtml } : loadContent('preview', context);
      };
      const [baseline, candidate] = await Promise.all([
        baselineContext ? loadSource(baselineContext) : loadContent('live', context),
        readCandidate(),
      ]);
      if (!current()) return { ok: false, error: 'stale-context' };
      const htmlA = normalizeComparisonHtml(baseline.html, baselineContext || context);
      const htmlB = normalizeComparisonHtml(candidate.html, candidateContext || context);
      const { dom } = await buildCompareDom({ htmlA, htmlB, closeOnOutsideClick: false });
      if (!current()) return { ok: false, error: 'stale-context' };
      surface.diffDom = dom;
      surface.missingLive = baseline.missing;
      surface.identical = !dom.querySelector('ins, del, [data-diffmod]');
      surface.loadedAt = new Date().toLocaleTimeString();
      surface.loading = false;
      return { ok: true };
    } catch (error) {
      if (!current()) return { ok: false, error: 'stale-context' };
      if (surface) {
        surface.error = error.message;
        surface.loading = false;
      }
      return { ok: false, error: error.message };
    }
  };

  const contextChanged = () => {
    if (activeKey && activeKey !== comparisonContextKey(getContext())) close();
  };
  const unsubscribe = canvasBus.comparisonRequest.subscribe(async (request) => {
    const { action, details, context, resolve } = request;
    if (!comparisonContextKey(context)
      || comparisonContextKey(context) !== comparisonContextKey(getContext())) {
      resolve?.({ ok: false, error: 'stale-context' });
      return;
    }
    try {
      if (action === 'openComparison') {
        const result = await open(details);
        resolve?.(result);
      } else if (action === 'closeComparison') {
        const result = close();
        resolve?.(result);
      } else if (action === 'saveDocument') {
        const result = await saveDocument?.();
        resolve?.(comparisonContextKey(context) === comparisonContextKey(getContext())
          ? result || { ok: false, error: 'no-document' } : { ok: false, error: 'stale-context' });
      }
    } catch (error) { resolve?.({ ok: false, error: error.message }); }
  });
  const unsubscribeChanges = canvasBus.editorHtmlState.subscribe(() => {
    if (surface?.candidate === 'document') surface.stale = true;
  });
  return {
    open,
    close,
    contextChanged,
    destroy: () => {
      close();
      unsubscribe();
      unsubscribeChanges();
    },
  };
}
