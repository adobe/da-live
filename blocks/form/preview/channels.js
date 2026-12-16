// Pure helpers shared by the form preview and the site's channels configuration editor.
export const DEVICES = {
  phone: { width: 390, height: 844 },
  tablet: { width: 820, height: 1180 },
  desktop: { width: 1280, height: 800 },
  kiosk: { width: 1080, height: 1920 },
  car: { width: 1280, height: 480 },
};

const TOKENS = new Set(['org', 'site', 'path', 'slug', 'tier', 'tld']);
const text = (value) => (typeof value === 'string' ? value.trim() : '');
const deviceOf = (value) => text(value).toLowerCase() || 'phone';

function absoluteUrl(value) {
  if (!/^https:\/\//i.test(value) || /[\s\\{}]/.test(value)) return '';
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname && !url.username && !url.password
      ? url.href : '';
  } catch {
    return '';
  }
}

/** Returns a corrective error message, or '' for a valid HTTPS URL template. */
export function validateChannelUrl(template) {
  const url = text(template);
  if (!url) return 'Enter a preview URL.';
  const tokens = [...url.matchAll(/\{([^{}]*)\}/g)];
  if (tokens.some(([, token]) => !TOKENS.has(token))) {
    return 'Use only {org}, {site}, {path}, {slug}, {tier}, and {tld} URL tokens.';
  }
  const sample = url.replace(/\{([^{}]*)\}/g, (_, token) => ({ path: '/folder/document', tld: 'page' }[token] ?? 'example'));
  return absoluteUrl(sample) ? '' : 'Enter an absolute HTTPS URL with valid URL tokens.';
}

/** Returns the first row validation error, or ''. A missing device defaults to phone. */
export function validateChannel(channel) {
  if (!text(channel?.label)) return 'Enter a channel label.';
  const error = validateChannelUrl(channel?.url);
  if (error) return error;
  if (channel.schema != null && typeof channel.schema !== 'string') {
    return 'Enter a schema name or leave it empty.';
  }
  const validDevice = channel.device == null || typeof channel.device === 'string';
  return validDevice && Object.hasOwn(DEVICES, deviceOf(channel.device))
    ? '' : 'Choose phone, tablet, desktop, kiosk, or car.';
}

/**
 * Valid rows from the channels sheet, or previews when channels is absent.
 * Both Helix 6 arrays and legacy { data: [] } sheets are accepted. Generic rows and exact
 * schema matches retain sheet order; rows for another schema are never a fallback.
 */
export function normalizeChannels(config, schemaName = '') {
  const sheet = config?.channels ?? config?.previews;
  const rows = Array.isArray(sheet) ? sheet : sheet?.data;
  if (!Array.isArray(rows)) return [];
  const schema = text(schemaName);
  return rows
    .filter((row) => row && typeof row === 'object' && !Array.isArray(row))
    .filter((row) => !validateChannel(row))
    .map((row) => ({
      ...row,
      schema: text(row.schema),
      label: text(row.label),
      url: text(row.url),
      device: deviceOf(row.device),
    }))
    .filter((row) => !row.schema || row.schema === schema);
}

/**
 * Fill a channel's URL tokens using { org, site, path, slug?, tier?, tld? }.
 * `path` is site-relative, including its leading slash. `slug` defaults to its last segment;
 * tier defaults to preview and tld to page (live for the live tier). Returns an absolute HTTPS
 * URL, or '' for an invalid template or a missing token value. No config fetching or mutation.
 */
export function resolveChannelUrl(channel, context = {}) {
  if (validateChannelUrl(channel?.url)) return '';
  const path = text(context.path);
  const tier = text(context.tier) || 'preview';
  const values = {
    org: text(context.org),
    site: text(context.site),
    path,
    slug: text(context.slug) || path.split('/').filter(Boolean).pop() || '',
    tier,
    tld: text(context.tld) || (tier === 'live' ? 'live' : 'page'),
  };
  let missing = false;
  const filled = text(channel.url).replace(/\{([^{}]*)\}/g, (_, token) => {
    if (!values[token]) missing = true;
    return values[token];
  });
  return missing ? '' : absoluteUrl(filled);
}
