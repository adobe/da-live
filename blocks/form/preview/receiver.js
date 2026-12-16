/**
 * App-side, preview-only receiver. Call after the application's renderer is ready.
 * Host this module with the app if cross-origin module loading is not permitted.
 */
export function connectPreview({ org, site, path, onDraft }) {
  if (!org || !site || !path?.startsWith('/') || typeof onDraft !== 'function') {
    throw new TypeError('Preview requires org, site, a site-relative path, and onDraft.');
  }
  if (window.parent === window) return () => {};
  const editorOrigin = 'https://da.live';
  let connected = false;
  const receive = (event) => {
    if (event.source !== window.parent || event.origin !== editorOrigin) return;
    const message = event.data;
    if (message?.v !== 1) return;
    if (message.type === 'sc:connect') {
      connected = message.edit === false && message.accepts === false;
      if (connected) {
        window.parent.postMessage({ v: 1, type: 'sc:connected', org, site, path }, editorOrigin);
      }
    } else if (connected && message.type === 'sc:draft'
      && message.org === org && message.site === site && message.path === path
      && message.data && typeof message.data === 'object' && !Array.isArray(message.data)) {
      onDraft(message.data);
    }
  };
  window.addEventListener('message', receive);
  window.parent.postMessage({ v: 1, type: 'sc:ready' }, editorOrigin);
  return () => window.removeEventListener('message', receive);
}
