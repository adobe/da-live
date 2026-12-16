import { getNx, getNx2 } from '../../../scripts/utils.js';
import { createChannel } from '../channel.js';
import { TOOL_PANEL_SECTION } from '../tool-panel/tool-panel-section.js';
import { PREFLIGHT_VIEW_ID } from './preflight-view.js';

const [{ PANEL_EVENT }, { PREFLIGHT_EVENT }] = await Promise.all([
  import(`${getNx()}/utils/panel.js`),
  import(`${getNx2()}/utils/preflight-events.js`),
]);

function toPageRequest(detail) {
  const { paths, requestId } = detail ?? {};
  if (!requestId || !Array.isArray(paths) || paths.length !== 1) {
    return undefined;
  }

  return { path: paths[0], requestId };
}

const runRequests = createChannel();
let pendingRequest;

function onRunRequest({ detail }) {
  const request = toPageRequest(detail);
  if (request) {
    pendingRequest = request;
  }

  // Deliver to a mounted view before opening the panel so it claims the request and
  // enters loading before da-nx notifies panel visibility synchronously.
  runRequests.emit(detail);

  if (request) {
    const open = { section: TOOL_PANEL_SECTION, id: PREFLIGHT_VIEW_ID };
    document.dispatchEvent(new CustomEvent(PANEL_EVENT.OPEN, { detail: open }));
  }
}

// An editor that publishes starts the hook at page load, because the first publish
// fires while the view is closed. It then parks the request and opens the view, which
// claims it once mounted.
function start() {
  document.addEventListener(PREFLIGHT_EVENT.RUN, onRunRequest);
  return () => {
    document.removeEventListener(PREFLIGHT_EVENT.RUN, onRunRequest);
    pendingRequest = undefined;
  };
}

const subscribeRunRequest = (handler) => runRequests.subscribe(handler);

function takePendingRunRequest(requestId) {
  if (requestId && pendingRequest?.requestId !== requestId) {
    return undefined;
  }

  const request = pendingRequest;
  pendingRequest = undefined;
  return request;
}

function reportStatus(detail) {
  document.dispatchEvent(new CustomEvent(PREFLIGHT_EVENT.STATUS, { detail }));
}

/** Connects Preflight to publishing. */
export const publishHook = { start, subscribeRunRequest, takePendingRunRequest, reportStatus };
