import '../ew-editor-wysiwyg/ew-editor-wysiwyg.js';
import { canvasBus } from './canvas-bus.js';
import { MESSAGE_TYPES } from './quick-edit-messages.js';

const READY_TIMEOUT_MS = 15000;

export function mountReadonlyLayout({
  container, ctx, signal, isCurrent, loadBody, onError,
}) {
  const preview = document.createElement('ew-editor-wysiwyg');
  preview.canWrite = false;
  preview.ctx = ctx;

  let activePort;
  let body;
  const timer = setTimeout(() => {
    if (isCurrent()) onError('Layout preview unavailable');
  }, READY_TIMEOUT_MS);

  const sendBody = () => {
    if (!body || !activePort || !isCurrent()) return;
    try {
      activePort.postMessage({ type: MESSAGE_TYPES.SET_BODY, payload: { body } });
    } catch (error) {
      onError(error);
    }
  };

  const unsubscribe = canvasBus.readonlyLayoutPortReady.subscribe(({ iframe, port }) => {
    if (!isCurrent() || !iframe || iframe !== preview.shadowRoot?.querySelector('iframe')
      || port === activePort) return;
    clearTimeout(timer);
    activePort?.close();
    activePort = port;
    // Replace the READY handler; inspection never handles inbound editor messages.
    port.onmessage = null;
    sendBody();
  });
  signal.addEventListener('abort', () => {
    clearTimeout(timer);
    unsubscribe();
    activePort?.close();
    activePort = undefined;
  }, { once: true });
  container.replaceChildren(preview);
  Promise.resolve().then(loadBody).then((html) => {
    body = html;
    sendBody();
  }).catch((error) => {
    if (isCurrent()) onError(error);
  });
}
