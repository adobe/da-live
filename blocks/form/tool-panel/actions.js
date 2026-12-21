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
 * - `setSelection({ pointer, path?, focus? })`: selects, scrolls to and focuses the field or
 *   group. With `focus: false` it shows the field without taking the focus or changing the view,
 *   for an extension where the author keeps typing (an edit in a live preview).
 * - `setValue({ pointer, value, expected?, path? })`: writes one field, as the author's input
 *   would; `null` or `''` clears it. `ok` means applied to the open document, not saved: the
 *   editor saves it as any edit. Errors: `not-found`, `unsupported` (a group or an array),
 *   `readonly`, `invalid` (a value the field can't hold) and `conflict`, with the current
 *   `value`, when `expected` differs from it.
 *
 * Before the shared `setHash` and `setHref`, the author's pending typing is applied, so its save
 * starts before the editor loads another document. A `setHref` that leaves the page can still
 * cancel that save.
 *
 * @param {object} opts
 * @param {string} [opts.path] the document path, without the org and site
 * @param {(document: object) => void} [opts.onWrite] called with the document after a write
 * @returns {{ onMessage: (data: object, port: MessagePort) => boolean }}
 */
export function createFormActions({ path, onWrite } = {}) {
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
      ...(details.focus === false && { focus: false }),
      reply: (answer) => { result = answer; },
    });
    return result;
  };

  const setValue = (details) => {
    const { pointer, error } = target(details);
    if (error) return { ok: false, error };
    let result = { ok: false, error: 'not-open' };
    formEvents.valueRequest.emit({
      pointer,
      value: details.value,
      ...('expected' in details && { expected: details.expected }),
      reply: (answer) => { result = answer; },
    });
    const { document, ...rest } = result;
    if (rest.ok) onWrite?.(document);
    return rest;
  };

  const handlers = { setSelection, setValue };

  const onMessage = (data, port) => {
    // The shared host navigates; the author's pending typing is applied first so it saves.
    if (data?.action === 'setHash' || data?.action === 'setHref') {
      formEvents.flushRequest.emit();
      return false;
    }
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
