import { formEvents } from '../events.js';

const LIVE_DATA_DELAY = 150;

/**
 * Pushes the form document to an extension that subscribed with `subscribeLiveData`: right
 * away, then after every change, unsaved edits included, debounced. `json` is the whole document,
 * `{ metadata, data }` as stored in its `.json`, and null while no document is loaded. Only the
 * latest document is sent; an unchanged document is not resent.
 *
 * @param {object} opts
 * @param {string} [opts.path] the document path, without the org and site
 * @returns {{ onMessage: (data: object, port: MessagePort) => boolean, destroy: () => void }}
 */
export function createLiveData({ path } = {}) {
  const docPath = `/${(path || '').replace(/^\/+/, '')}`;
  let port;
  let latest;
  let sent;
  let timer;
  let unsubscribe;

  const send = () => {
    clearTimeout(timer);
    timer = undefined;
    if (!unsubscribe) return;
    const doc = latest?.document ?? null;
    if (doc === sent) return;
    sent = doc;
    port.postMessage({
      action: 'liveData',
      path: docPath,
      json: doc,
    });
  };

  const stop = () => {
    clearTimeout(timer);
    timer = undefined;
    unsubscribe?.();
    unsubscribe = undefined;
    sent = undefined;
  };

  const onMessage = ({ action }, hostPort) => {
    if (action === 'subscribeLiveData') {
      port = hostPort;
      // The form state channel replays the current state, so the first send is immediate.
      unsubscribe ??= formEvents.formState.subscribe((state) => {
        latest = state;
        clearTimeout(timer);
        timer = setTimeout(send, LIVE_DATA_DELAY);
      });
      sent = undefined;
      send();
      return true;
    }
    if (action === 'unsubscribeLiveData') {
      stop();
      return true;
    }
    return false;
  };

  return { onMessage, destroy: stop };
}
