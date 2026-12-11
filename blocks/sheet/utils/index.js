import { getNx, getNx2Api } from '../../../scripts/utils.js';
import { handleSave, staleCheck } from './utils.js';
import { NOT_PERMITTED } from '../../shared/empty-list.js';
import { fetchDaConfigs, getFirstSheet, getSheetByName } from '../../shared/utils.js';
import makeKeyboardAccessible, { releaseKeyboard } from './keyboard.js';
import { addRichText } from './rich-text-menu.js';
import '../da-sheet-tabs.js';

const nx = getNx();
const isNx2 = nx.endsWith('/nx2');
const { loadStyle } = await import(`${nx}/utils/utils.js`);
// TODO: remove the ternary and the nx v1 branch once nxver=2 is rolled
// out on the CDN. Kept for backward compat during the transition:
// nx v1 exposes loadScript at utils/script.js; nx2 re-exports it from
// utils/utils.js.
const loadScript = isNx2
  ? (await import(`${nx}/utils/utils.js`)).loadScript
  : (await import(`${nx}/utils/script.js`)).default;

async function adoptStyle(href) {
  const sheet = await loadStyle(href);
  if (!sheet || document.adoptedStyleSheets.includes(sheet)) return;
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
}

const SHEET_TEMPLATE = { minDimensions: [20, 20], sheetName: 'data' };
const RICH_TEXT_KEY = 'editor.sheetRichText';

let permissions;
let canWrite;
let loadError;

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

// The flag is read alongside the sheet, so the grid shows without waiting for it.
async function enableRichText(el, richTextOn) {
  const sheets = el.jexcel;
  const writable = canWrite;
  if (!await richTextOn || !writable || el.jexcel !== sheets) return;
  sheets.forEach(addRichText);
}

function resetSheets(el) {
  document.querySelector('da-sheet-tabs')?.remove();
  if (!el.jexcel) return;
  delete el.jexcel;
  el.innerHTML = '';
  el.classList.remove('jexcel_tabs');
}

function finishSetup(el, data) {
  // Set the names of each sheet to reference later
  el.jexcel.forEach((sheet, idx) => {
    sheet.name = data[idx].sheetName;
    sheet.options.onbeforepaste = (_el, pasteVal) => pasteVal?.trim();
    const save = () => handleSave(el.jexcel, el.details.view);
    sheet.options.onafterchanges = save;
    // onafterchanges doesn't fire for these; inserts are skipped since they start empty
    // and get saved once onafterchanges fires on their content. onmovecolumn is left
    // unbound - columnDrag is off, so there's no UI path that can ever fire it.
    sheet.options.ondeleterow = save;
    sheet.options.ondeletecolumn = save;
    sheet.options.onmoverow = save;
    makeKeyboardAccessible(sheet);
  });
  releaseKeyboard();

  // Setup tabs
  if (loadError) return;
  const daSheetTabs = document.createElement('da-sheet-tabs');
  daSheetTabs.permissions = permissions;
  el.insertAdjacentElement('beforebegin', daSheetTabs);
}

function getDefaultSheet() {
  return [
    { ...SHEET_TEMPLATE, minDimensions: [20, 20] },
  ];
}

function getSheetData(sheetData) {
  if (!sheetData?.length) return [[], []];
  const header = Object.keys(sheetData[0]).map((key) => key);
  const data = sheetData.reduce((acc, item) => {
    const values = Object.keys(item).map((key) => item[key]);
    acc.push(values);
    return acc;
  }, []);
  return [header, ...data];
}

const getColWidths = (colWidths, headers) => {
  if (colWidths) {
    return colWidths?.map((width) => {
      const opts = { width: `${width}` };
      if (!canWrite) opts.readOnly = true;
      return opts;
    });
  }
  return headers.map(() => {
    const opts = { width: '300' };
    if (!canWrite) opts.readOnly = true;
    return opts;
  });
};

function getSheet(json, sheetName) {
  const data = getSheetData(json.data);
  const templ = { ...SHEET_TEMPLATE };
  if (!canWrite) delete templ.minDimensions;

  return {
    ...templ,
    sheetName,
    data,
    columns: getColWidths(json[':colWidths'], data[0]),
  };
}

export function getPermissions() {
  return permissions;
}

function sheetErrorFromResponse(resp) {
  if (resp.status === 401) return 'Sign in required';
  if (resp.status === 403) return NOT_PERMITTED;
  return undefined;
}

function emitLoadStatus(errMsg) {
  loadError = errMsg;
  document.dispatchEvent(new CustomEvent('sheet-load-status', { detail: { errMsg } }));
}

// Takes a pathDetails object ({ org, site, path, view }). For a version restore,
// pass the same doc details plus a `versionId` and it routes through versions.get.
export async function getData(input) {
  const { config, source, versions } = await getNx2Api();
  const { org, site, path, view, versionId } = input;

  // Version snapshots are immutable; only live-file reads need to wait for our own writes.
  if (!versionId) await staleCheck.awaitPendingSave();

  let resp;
  let isVersion = false;
  if (versionId) {
    isVersion = true;
    resp = await versions.get({ org, site, path, versionId });
  } else if (view === 'config') {
    resp = await config.get({ org, site, cachebust: true });
  } else {
    resp = await source.get({ org, site, path, cachebust: true });
  }

  // Set permissions even if the file is a 404
  const daTitle = document.querySelector('da-title');
  if (daTitle) daTitle.permissions = resp.permissions;

  permissions = resp.permissions;
  canWrite = resp.permissions?.some((permission) => permission === 'write');

  if (!resp.ok) {
    if (!isVersion) emitLoadStatus(sheetErrorFromResponse(resp));
    return getDefaultSheet();
  }
  if (!isVersion) emitLoadStatus();

  const sheets = [];

  // Get base data
  const json = await resp.json();

  if (!isVersion) {
    staleCheck.markSynced(resp.headers.get('etag'));
    const sheetPanes = document.querySelector('da-sheet-panes');
    if (sheetPanes) sheetPanes.data = json;
  }

  // Single sheet
  if (json[':type'] === 'sheet') {
    sheets.push(getSheet(json, json[':sheetname'] || 'data'));
  }

  // Multi sheet
  const names = json[':names'];
  if (names) {
    names.forEach((sheetName) => {
      sheets.push(getSheet(json[sheetName], sheetName));
    });
  }

  const privateSheets = json[':private'];
  if (privateSheets) {
    Object.keys(privateSheets).forEach((sheetName) => {
      sheets.push(getSheet(privateSheets[sheetName], sheetName));
    });
  }

  return sheets;
}

export default async function init(el, data) {
  const richTextOn = isRichTextOn(el.details);
  const suppliedData = data || await getData(el.details);

  await adoptStyle('/deps/jspreadsheet-ce/dist/jspreadsheet.css');
  await loadScript('/deps/jspreadsheet-ce/dist/index.js');
  await loadScript('/deps/jsuites/dist/jsuites.js');

  resetSheets(el);

  // Initialize the spreadsheet
  window.jspreadsheet.tabs(el, suppliedData);
  // Manually fix it to be what we need
  finishSetup(el, suppliedData);
  enableRichText(el, richTextOn);

  return el.jexcel;
}
