// Editors need a document path, browse at least org/site; the sites list has no hash.
const DOCUMENT = /^#\/[^/]+\/[^/]+\/.+/;
const ROUTES = {
  '/canvas': { scenario: 'canvas', hash: DOCUMENT },
  '/edit': { scenario: 'editor', hash: DOCUMENT },
  '/sheet': { scenario: 'sheet', hash: DOCUMENT },
  '/form': { scenario: 'form', hash: DOCUMENT },
};

function routeFor(url) {
  if (url.pathname !== '/') return ROUTES[url.pathname];
  return url.hash ? { scenario: 'browse', hash: /^#\/[^/]+\/[^/]+/ } : { scenario: 'sites', hash: /^$/ };
}

const LOOPBACK = ['localhost', '127.0.0.1', '[::1]'];

// Credentials only ever go to Adobe's sign-in domain (auth.js); this keeps the
// audit, and the session it stores, on DA application origins.
function isAllowedOrigin(url) {
  if (url.username || url.password || !['http:', 'https:'].includes(url.protocol)) return false;
  if (LOOPBACK.includes(url.hostname)) return true;
  const app = ['da.live', 'da.page'].includes(url.hostname)
    || /^[a-z0-9-]+--da-live--[a-z0-9-]+\.aem\.(page|live)$/.test(url.hostname);
  return app && url.protocol === 'https:' && !url.port;
}

export function validateTestUrls(urls) {
  if (!urls.length) throw new Error('Specify at least one test URL.');
  const seen = new Set();
  let origin;
  return urls.map((href, index) => {
    const prefix = `Test URL #${index + 1}`;
    let url;
    try {
      url = new URL(href);
    } catch {
      throw new Error(`${prefix} must be a full URL.`);
    }
    if (!isAllowedOrigin(url)) {
      throw new Error(`${prefix} must use localhost or an approved HTTPS DA application origin, without credentials.`);
    }
    const route = routeFor(url);
    if (!route?.hash.test(url.hash)) {
      throw new Error(`${prefix} requires a supported browse, sites, canvas, editor, sheet, or form route.`);
    }
    origin ||= url.origin;
    if (url.origin !== origin) throw new Error(`${prefix} must use the same origin as the first URL (${origin}).`);
    if (seen.has(url.href)) throw new Error(`${prefix} duplicates another test URL.`);
    seen.add(url.href);
    const { scenario } = route;
    return { id: `${scenario}-${index + 1}`, name: href, href: url.href, scenario };
  });
}
