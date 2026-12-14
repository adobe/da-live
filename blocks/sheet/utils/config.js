import { fetchDaConfigs, getFirstSheet, getSheetByName } from '../../shared/utils.js';

const RICH_TEXT_KEY = 'editor.sheetRichText';

// The config editor keeps the flag in the `data` sheet. Configs without one keep their settings
// in their first sheet, as the other `editor.*` keys are read.
const settingsOf = (config) => getSheetByName(config, 'data') ?? getFirstSheet(config);

// Only `true` turns it on. The site config comes last, so a site value wins over the org value.
// A config that fails to load (other than one that doesn't exist) turns it off.
export async function isRichTextOn({ org, site, view } = {}) {
  if (!org || view !== 'sheet') return false;
  try {
    const configs = await Promise.all(fetchDaConfigs({ org, site }));
    const failed = configs.find((config) => config?.error && config.status !== 404);
    if (failed) {
      // eslint-disable-next-line no-console
      console.warn('Rich text in sheets is off: the config could not be read.', failed.error, failed.status);
      return false;
    }
    const value = configs.reduce((found, config) => {
      const row = settingsOf(config)?.find(({ key }) => key === RICH_TEXT_KEY);
      return `${row?.value ?? ''}`.trim() || found;
    }, '');
    return value.toLowerCase() === 'true';
  } catch (e) {
    // eslint-disable-next-line no-console
    console.warn('Rich text in sheets is off: the config could not be read.', e);
    return false;
  }
}
