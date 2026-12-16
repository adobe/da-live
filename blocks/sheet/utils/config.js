import { fetchDaConfigs, getFirstSheet, getSheetByName } from '../../shared/utils.js';

const RICH_TEXT_KEY = 'editor.sheetRichText';

// The config editor keeps the flag in the `data` sheet. Configs without one keep their settings
// in their first sheet, as the other `editor.*` keys are read.
const settingsOf = (config) => getSheetByName(config, 'data') ?? getFirstSheet(config);

const valueOf = (config) => `${settingsOf(config)?.find(({ key }) => key === RICH_TEXT_KEY)?.value ?? ''}`.trim();

// A config that doesn't exist (404) just doesn't set the flag; any other error can't be read.
const failed = (config) => config?.error && config.status !== 404;

function warn(...details) {
  // eslint-disable-next-line no-console
  console.warn('Rich text in sheets is off: the config could not be read.', ...details);
}

// Only `true` turns it on. A value set in the site config wins, and the org config is only read
// when the site doesn't set one. A config that is needed but fails (other than 404) turns it off.
export async function isRichTextOn({ org, site, view } = {}) {
  if (!org || view !== 'sheet') return false;
  try {
    const [orgConfig, siteConfig] = fetchDaConfigs({ org, site });
    // Not needed when the site config sets the flag, so its failure mustn't go unhandled
    orgConfig.catch(() => {});
    if (siteConfig) {
      const config = await siteConfig;
      if (failed(config)) {
        warn(config.error, config.status);
        return false;
      }
      const value = valueOf(config);
      if (value) return value.toLowerCase() === 'true';
    }
    const config = await orgConfig;
    if (failed(config)) {
      warn(config.error, config.status);
      return false;
    }
    return valueOf(config).toLowerCase() === 'true';
  } catch (e) {
    warn(e);
    return false;
  }
}
