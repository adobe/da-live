import { isDaRsSelected } from './da-rs-bootstrap.js';

const AEM_ADMIN = 'https://admin.hlx.page';
const AEM_APIS = ['preview', 'live', 'status', 'sidekick'];

// PoC: da-rs sites published through an AEM site whose content source is da-rs (BYOM).
export const DA_RS_AEM_SITES = { 'demo/harbor': 'jelmini/harbor-demo' };

export function toAemSiteUrl(url, sites = DA_RS_AEM_SITES) {
  let target;
  try {
    target = new URL(url);
  } catch {
    return null;
  }
  if (target.origin !== AEM_ADMIN) return null;
  const [, api, org, site, ...rest] = target.pathname.split('/');
  if (!AEM_APIS.includes(api)) return null;
  const mapped = sites[`${org}/${site}`.toLowerCase()];
  if (!mapped) return null;
  target.pathname = ['', api, mapped, ...rest].join('/');
  return target.href;
}

let installed = false;
export function installDaRsAemBridge(sites = DA_RS_AEM_SITES) {
  if (installed || !isDaRsSelected()) return;
  installed = true;
  const nativeFetch = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    const mapped = toAemSiteUrl(url, sites);
    if (!mapped) return nativeFetch(input, init);
    return nativeFetch(input instanceof Request ? new Request(mapped, input) : mapped, init);
  };
}
