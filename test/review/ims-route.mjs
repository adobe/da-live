// Signs a browser in to the local DA: answers its requests for Adobe's imslib.min.js and
// for adobelogin.com from mock-ims.mjs, in every tab, for as long as it runs.
//
// It holds its own CDP connection to the browser and intercepts with the Fetch domain,
// so the page, da-live and da-nx stay as they are, and whatever else drives the browser
// (playwright-cli, a reviewer) sees a signed-in DA.
//
//   REVIEW_CDP   the browser's DevTools endpoint, e.g. http://127.0.0.1:9301
//   IMS_URL      the mock IMS (http://127.0.0.1:9999)
const CDP = process.env.REVIEW_CDP;
const IMS = process.env.IMS_URL || 'http://127.0.0.1:9999';
const IMSLIB = /^https:\/\/auth\.services\.adobe\.com\/imslib\//;
const IMS_API = /^https:\/\/ims-na1(-stg1)?\.adobelogin\.com(\/[^?#]*)/;

const { webSocketDebuggerUrl } = await (await fetch(`${CDP}/json/version`)).json();
const ws = new WebSocket(webSocketDebuggerUrl);
let id = 0;
const pending = new Map();
const attached = new Set();
const send = (method, params = {}, sessionId = undefined) => new Promise((resolve) => {
  id += 1;
  pending.set(id, resolve);
  ws.send(JSON.stringify({ id, method, params, sessionId }));
});

function target(url) {
  if (IMSLIB.test(url)) return `${IMS}/imslib.min.js`;
  const api = url.match(IMS_API);
  return api ? `${IMS}${api[2]}` : null;
}

async function answer({ requestId, request }, sessionId) {
  const to = target(request.url);
  if (!to) {
    await send('Fetch.continueRequest', { requestId }, sessionId);
    return;
  }
  try {
    const resp = await fetch(to, { method: request.method, headers: request.headers });
    const responseHeaders = [...resp.headers].map(([name, value]) => ({ name, value }));
    const body = Buffer.from(await resp.arrayBuffer()).toString('base64');
    await send('Fetch.fulfillRequest', { requestId, responseCode: resp.status, responseHeaders, body }, sessionId);
  } catch (e) {
    await send('Fetch.failRequest', { requestId, errorReason: 'ConnectionRefused' }, sessionId);
  }
}

async function intercept(sessionId, waiting) {
  await send('Fetch.enable', {
    patterns: [
      { urlPattern: 'https://auth.services.adobe.com/imslib/*' },
      { urlPattern: 'https://ims-na1*.adobelogin.com/*' },
    ],
  }, sessionId);
  if (waiting) await send('Runtime.runIfWaitingForDebugger', {}, sessionId);
}

ws.addEventListener('message', ({ data }) => {
  const msg = JSON.parse(data);
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg.result);
    pending.delete(msg.id);
  } else if (msg.method === 'Target.attachedToTarget') {
    const { sessionId, targetInfo, waitingForDebugger } = msg.params;
    attached.add(targetInfo.targetId);
    if (['page', 'iframe'].includes(targetInfo.type)) intercept(sessionId, waitingForDebugger);
    else if (waitingForDebugger) send('Runtime.runIfWaitingForDebugger', {}, sessionId);
  } else if (msg.method === 'Fetch.requestPaused') {
    answer(msg.params, msg.sessionId);
  }
});
ws.addEventListener('close', () => process.exit(1));
await new Promise((resolve) => { ws.addEventListener('open', resolve); });

// tabs opened from now on, then the ones already open
await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
const { targetInfos } = await send('Target.getTargets');
for (const { targetId, type } of targetInfos) {
  if (type === 'page' && !attached.has(targetId)) {
    attached.add(targetId);
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    await intercept(sessionId, false);
  }
}
// eslint-disable-next-line no-console
console.log(`answering IMS for ${CDP} from ${IMS}`);
