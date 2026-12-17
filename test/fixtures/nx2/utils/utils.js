// Test fixture mirroring nx2/utils/utils.js constants.
export const HLX_ADMIN = 'https://admin.hlx.page';
export const AEM_API = 'https://api.aem.live';
export const DA_ADMIN = 'https://admin.da.live';
export const ALLOWED_TOKEN = [DA_ADMIN, HLX_ADMIN, AEM_API];

export function sheet2object(json) {
  if (!json || typeof json !== 'object') return json;
  if (json[':type'] === 'multi-sheet') {
    return (json[':names'] || []).reduce((acc, name) => {
      const sheet = json[name];
      acc[sheet?.[':sheetname'] || name] = sheet?.data;
      return acc;
    }, {});
  }
  if (json[':type'] === 'sheet') return { [json[':sheetname']]: json.data };
  return json;
}

export function object2sheet(obj) {
  const names = Object.keys(obj);
  const toSheet = (data) => ({ total: data.length, limit: data.length, offset: 0, data });
  if (names.length === 1) {
    const [name] = names;
    return { ...toSheet(obj[name]), ':sheetname': name, ':type': 'sheet' };
  }
  return names.reduce((acc, name) => {
    acc[name] = toSheet(obj[name]);
    return acc;
  }, { ':type': 'multi-sheet', ':names': names });
}

const styleCache = {};

export const loadStyle = (supplied) => {
  const path = supplied.replace('.js', '.css');
  styleCache[path] ??= (async () => {
    const resp = await fetch(path);
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(resp.ok ? await resp.text() : '');
    return sheet;
  })();
  return styleCache[path];
};

export const loadPageStyle = async () => {};
