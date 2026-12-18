import { formEvents } from '../events.js';

const LIVE_DATA_DELAY = 150;

/**
 * Pushes the form document to an extension that subscribed with `subscribeLiveData`: right
 * away, then after every change, unsaved edits included, debounced. `json` is the whole document,
 * `{ metadata, data }` as stored in its `.json`, and null while no document is loaded.
 * `selection.pointer` is the JSON pointer of the selected field, so a change of selection alone
 * is sent too. `source: 'self'` marks a document that is the extension's own write (see
 * `markOwn`), so it can ignore its echo. Only the latest state is sent; an unchanged one is not
 * resent.
 *
 * @param {object} opts
 * @param {string} [opts.path] the document path, without the org and site
 * @returns {{
 *   onMessage: (data: object, port: MessagePort) => boolean,
 *   markOwn: (document: object) => void,
 *   destroy: () => void,
 * }}
 */
export function createLiveData({ path } = {}) {
  const docPath = `/${(path || '').replace(/^\/+/, '')}`;
  let port;
  let latest;
  let pointer = null;
  let own;
  let sent;
  let timer;
  let unsubscribers;

  const send = () => {
    clearTimeout(timer);
    timer = undefined;
    if (!unsubscribers) return;
    const doc = latest?.document ?? null;
    const selection = doc ? { pointer } : null;
    if (sent && doc === sent.doc && selection?.pointer === sent.selection?.pointer) return;
    sent = { doc, selection };
    port.postMessage({
      action: 'liveData',
      path: docPath,
      json: doc,
      selection,
      ...(doc && doc === own && { source: 'self' }),
    });
  };

  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(send, LIVE_DATA_DELAY);
  };

  const stop = () => {
    clearTimeout(timer);
    timer = undefined;
    unsubscribers?.forEach((unsubscribe) => unsubscribe());
    unsubscribers = undefined;
    sent = undefined;
  };

  const onMessage = ({ action }, hostPort) => {
    if (action === 'subscribeLiveData') {
      port = hostPort;
      // Both channels replay their current value, so the first send is immediate.
      unsubscribers ??= [
        formEvents.formState.subscribe((state) => {
          latest = state;
          schedule();
        }),
        formEvents.selectionState.subscribe((nav) => {
          pointer = nav?.pointer ?? null;
          schedule();
        }),
      ];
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

  /** Marks the document an action of this extension produced, sent with `source: 'self'`. */
  const markOwn = (document) => { own = document; };

  return { onMessage, markOwn, destroy: stop };
}
