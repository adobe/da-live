import { getExtensionsBridge } from '../editor-utils/extensions-bridge.js';
import '../../shared/extensions/ew-panel-extension.js';
import './ew-panel-library.js';

/** Connects a canvas extension iframe: the shared handshake plus the canvas editor actions. */
export async function connectCanvasExtension({ iframe, hashState, onClose }) {
  const { setupIframeChannel } = await import('./iframe-protocol.js');
  const { destroy } = await setupIframeChannel({
    iframe,
    hashState,
    getView: () => getExtensionsBridge().view,
    onClose,
  });
  return destroy;
}
