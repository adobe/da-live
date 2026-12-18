import { getNx } from '../../../scripts/utils.js';
import { ensurePreviewProxySession, toPreviewProxyUrl } from '../preview-proxy.js';
import { getPreviewOrigin } from '../preview-url.js';

const { hashChange } = await import(`${getNx()}/utils/utils.js`);

function currentHashState() {
  let state;
  const unsubscribe = hashChange.subscribe((hashState) => { state = hashState; });
  unsubscribe();
  return state ?? {};
}

/**
 * Turns a configured extension (a `library` sheet row) into a tool panel view. `inline`
 * extensions load in the panel, `window` ones open in a new tab and `fullsize-dialog` ones in
 * a modal. The editor's `connect({ iframe, hashState, onClose })` wires the iframe's message
 * channel and resolves to a teardown function.
 */
export function createExtensionView(ext, { section, connect }) {
  const proxyOpts = { getUrl: getPreviewOrigin, currentOrg: ext.org };
  const view = {
    id: ext.name,
    label: ext.title,
    section,
    firstParty: ext.ootb,
    ...(!ext.ootb && { cacheKey: JSON.stringify(ext.sources || []) }),
    experience: ext.experience,
    // Window extensions open in a new tab where the user authenticates via sidekick.
    sources: ext.ootb || ext.experience === 'window'
      ? ext.sources
      : (ext.sources || []).map((source) => toPreviewProxyUrl(source, proxyOpts)),
    icon: ext.ootb ? ext.icon : toPreviewProxyUrl(ext.icon, proxyOpts),
    load: async () => {
      await import('./ew-panel-extension.js');
      const el = document.createElement('ew-panel-extension');
      el.extension = ext;
      el.connect = connect;
      return el;
    },
  };

  if (ext.experience === 'fullsize-dialog') {
    view.loadModal = async (container, onClose) => {
      const iframe = document.createElement('iframe');
      iframe.className = 'ext-iframe';
      const src = toPreviewProxyUrl(ext.sources?.[0] ?? '', proxyOpts);
      await ensurePreviewProxySession(src, proxyOpts);
      iframe.src = src;
      iframe.title = ext.title;
      iframe.allow = 'clipboard-write *';
      container.append(iframe);

      let destroyChannel = () => { };
      iframe.addEventListener('load', async () => {
        destroyChannel = await connect({ iframe, hashState: currentHashState(), onClose });
      }, { once: true });

      return () => destroyChannel();
    };
  }

  return view;
}
