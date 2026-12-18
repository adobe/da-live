import { NAV_ORIGIN, formEvents } from '../events.js';
import { isRequestId } from '../../shared/utils.js';

const DATA_POINTER = '/data';

const normalizePath = (value) => `/${String(value).replace(/^\/+/, '').replace(/\.(json|html)$/, '')}`;

const isDataPointer = (pointer) => typeof pointer === 'string'
  && (pointer === DATA_POINTER || pointer.startsWith(`${DATA_POINTER}/`));

/**
 * The actions an extension of the structured content editor can call. Each takes one object in
 * `details` and, when the message has a `requestId`, is answered with an `sdkResponse`:
 * `{ ok: true }`, or `{ ok: false, error }`. `path` is optional and defaults to the open
 * document; another document is `not-open`.
 *
 * - `setSelection({ pointer, path? })`: selects, scrolls to and focuses the field or group.
 *
 * @param {object} opts
 * @param {string} [opts.path] the document path, without the org and site
 * @returns {{ onMessage: (data: object, port: MessagePort) => boolean }}
 */
export function createFormActions({ path } = {}) {
  const docPath = normalizePath(path || '');

  const target = (details) => {
    if (!details || typeof details !== 'object' || !isDataPointer(details.pointer)) {
      return { error: 'invalid' };
    }
    if (details.path !== undefined && normalizePath(details.path) !== docPath) {
      return { error: 'not-open' };
    }
    return { pointer: details.pointer };
  };

  const setSelection = (details) => {
    const { pointer, error } = target(details);
    if (error) return { ok: false, error };
    let result = { ok: false, error: 'not-open' };
    formEvents.jumpRequest.emit({
      pointer,
      origin: NAV_ORIGIN.EXTENSION,
      reply: (answer) => { result = answer; },
    });
    return result;
  };

  const handlers = { setSelection };

  const onMessage = (data, port) => {
    const handler = handlers[data?.action];
    if (!handler) return false;
    const result = handler(data.details);
    if (isRequestId(data.requestId)) {
      port.postMessage({ action: 'sdkResponse', requestId: data.requestId, result });
    }
    return true;
  };

  return { onMessage };
}
