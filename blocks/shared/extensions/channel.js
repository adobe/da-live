import { getNx } from '../../../scripts/utils.js';
import { getPostMessageTargetOrigin, isValidHref } from '../utils.js';
import { chatTurnCompleted } from '../chat-panel.js';

const { CHAT_EVENT } = await import(`${getNx()}/utils/chat.js`);
const { PANEL_EVENT } = await import(`${getNx()}/utils/panel.js`);

const READY_DELAY = 750;

const normalizePath = (value) => (value || '').replace(/^\/+/, '');

/**
 * The editor-neutral half of the extension host: one MessageChannel per extension iframe, the
 * `ready` handshake (context, IMS token, capabilities) and the actions every editor supports.
 * Each editor adds its own actions through `onMessage`, which runs first and returns true when
 * it handled the message.
 *
 * @param {object} opts
 * @param {HTMLIFrameElement} opts.iframe
 * @param {{ org: string, site: string, path?: string, view?: string }} opts.hashState
 * @param {() => string|undefined} [opts.getBranch] the site's code branch, read when `ready` is
 *   sent and reported next to the plugin `ref`
 * @param {object} [opts.capabilities] editor capabilities; `chatTurnCompleted` is always added
 * @param {string} [opts.editor] names the editor in the `ready` message; left out by default,
 *   so canvas sends none and an extension that finds no `editor` is in canvas
 * @param {(data: object, port: MessagePort) => boolean} [opts.onMessage]
 * @param {Function} [opts.onClose]
 * @returns {Promise<{ channel: MessageChannel, destroy: () => void }>}
 */
export async function createExtensionChannel({
  iframe, hashState, getBranch, capabilities = {}, editor, onMessage, onClose,
}) {
  const { org, site, path, view } = hashState;
  const targetOrigin = getPostMessageTargetOrigin(iframe.src);
  const channel = new MessageChannel();
  const port = channel.port1;
  let unsubscribeTurn;

  port.onmessage = (e) => {
    const data = e.data || {};
    const { action, details } = data;
    if (action === 'subscribeChatTurnCompleted') {
      unsubscribeTurn ??= chatTurnCompleted.subscribe((detail) => {
        if (detail?.org !== org || detail.site !== site
          || normalizePath(detail.path) !== normalizePath(path)) return;
        port.postMessage({ action: 'chatTurnCompleted', detail });
      });
      return;
    }
    if (action === 'unsubscribeChatTurnCompleted') {
      unsubscribeTurn?.();
      unsubscribeTurn = undefined;
      return;
    }
    if (onMessage?.(data, port)) return;

    if (action === 'setHash') {
      window.location.hash = details;
    }
    if (action === 'setHref' && isValidHref(details)) {
      window.location.href = details;
    }
    if (action === 'closeLibrary') {
      onClose?.();
    }
    if (action === 'showPanel') {
      document.dispatchEvent(
        new CustomEvent(PANEL_EVENT.OPEN, { detail: { section: 'tools', id: details } }),
      );
    }
    if (action === 'setPrompt') {
      const text = typeof details === 'string' ? details : details.text;
      const autoSend = typeof details === 'object' && details.autoSend;
      document.dispatchEvent(
        new CustomEvent(PANEL_EVENT.OPEN, { detail: { section: 'chat', options: { text, autoSend } } }),
      );
    }
  };

  const ref = new URLSearchParams(window.location.search).get('ref') || 'main';
  const project = {
    org,
    repo: site,
    site,
    ref,
    path: path ? `/${path}` : '/',
    view: view || 'edit',
    hash: window.location.hash,
  };

  let token;
  try {
    const { loadIms } = await import(`${getNx()}/utils/ims.js`);
    const ims = await loadIms();
    token = ims?.accessToken?.token;
  } catch { /* proceed without token */ }

  const readyTimer = setTimeout(() => {
    if (!iframe.contentWindow) return;
    // Keep ref's plugin-development meaning; branch is the selected site code.
    const context = { ...project, branch: getBranch?.() };
    iframe.contentWindow.postMessage(
      {
        ready: true,
        project: context,
        context,
        token,
        capabilities: { ...capabilities, chatTurnCompleted: 1 },
        ...(editor && { editor }),
      },
      targetOrigin,
      [channel.port2],
    );
  }, READY_DELAY);

  const onAgentChange = ({ detail }) => {
    if (!iframe.contentWindow) return;
    iframe.contentWindow.postMessage({ action: 'agentChange', detail }, targetOrigin);
  };
  document.addEventListener(CHAT_EVENT.AGENT_CHANGE, onAgentChange);

  const destroy = () => {
    unsubscribeTurn?.();
    unsubscribeTurn = undefined;
    clearTimeout(readyTimer);
    document.removeEventListener(CHAT_EVENT.AGENT_CHANGE, onAgentChange);
    channel.port1.close();
    channel.port2.close();
  };

  return { channel, targetOrigin, destroy };
}
