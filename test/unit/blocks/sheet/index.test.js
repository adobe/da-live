import { expect } from '@esm-bundle/chai';

// This is needed to make a dynamic import work that is indirectly referenced
// from blocks/sheet/index.js
const { setNx } = await import('../../../../scripts/utils.js');
setNx('/test/fixtures/nx', { hostname: 'example.com' });

const sh = await import('../../../../blocks/sheet/utils/index.js');

function mockJspreadsheetTabs(container, data) {
  // Mirrors real jspreadsheet.tabs: if jexcel_tabs is present it tries to
  // reuse e.children[0] / e.children[1], which are undefined after innerHTML='',
  // causing "Cannot read properties of undefined (reading 'appendChild')".
  if (container.classList.contains('jexcel_tabs')) {
    const first = container.children[0];
    first.appendChild(document.createElement('div')); // throws if first is undefined
  }
  const innerContainers = data.map(() => '<div class="jexcel_container"></div>').join('');
  container.innerHTML = `<div></div><div>${innerContainers}</div>`;
  container.classList.add('jexcel_tabs');
  container.jexcel = data.map((d) => ({ name: d.sheetName, options: {} }));
}

describe('init - double restore', () => {
  let el;
  let daTitle;
  let savedJspreadsheet;

  beforeEach(() => {
    el = document.createElement('div');
    el.className = 'da-sheet';
    document.body.appendChild(el);

    daTitle = document.createElement('da-title');
    daTitle.permissions = [];
    document.body.appendChild(daTitle);

    savedJspreadsheet = window.jspreadsheet;
    window.jspreadsheet = { tabs: mockJspreadsheetTabs };
  });

  afterEach(() => {
    el.remove();
    daTitle.remove();
    window.jspreadsheet = savedJspreadsheet;
    document.querySelectorAll('da-sheet-tabs').forEach((t) => t.remove());
  });

  it('preserves da-sheet class after second init so restore handler can re-query it', async () => {
    const data = [{ sheetName: 'data', minDimensions: [20, 20], data: [['Key'], ['A']], columns: [{ width: '300' }] }];

    await sh.default(el, data);
    await sh.default(el, data);

    expect(el.classList.contains('da-sheet')).to.be.true;
  });

  it('document.querySelector .da-sheet returns non-null after second init', async () => {
    const data = [{ sheetName: 'data', minDimensions: [20, 20], data: [['Key'], ['A']], columns: [{ width: '300' }] }];

    await sh.default(el, data);
    await sh.default(el, data);

    expect(document.querySelector('.da-sheet')).to.not.be.null;
  });

  it('does not crash on third init call (page load + two restores)', async () => {
    const data = [{ sheetName: 'data', minDimensions: [20, 20], data: [['Key'], ['A']], columns: [{ width: '300' }] }];

    // Simulates: page load, then first restore, then second restore
    await sh.default(el, data);
    await sh.default(el, data);

    // The restore handler always queries .da-sheet at restore time
    const daSheet = document.querySelector('.da-sheet');
    expect(daSheet).to.not.be.null;
    await sh.default(daSheet, data);
  });
});

describe('finishSetup - structural change handlers', () => {
  let el;
  let daTitle;
  let panes;
  let savedJspreadsheet;
  let savedFetch;
  let savedHash;

  beforeEach(() => {
    el = document.createElement('div');
    el.className = 'da-sheet';
    document.body.appendChild(el);

    daTitle = document.createElement('da-title');
    daTitle.permissions = [];
    document.body.appendChild(daTitle);

    panes = document.createElement('da-sheet-panes');
    document.body.appendChild(panes);

    savedJspreadsheet = window.jspreadsheet;
    window.jspreadsheet = { tabs: mockJspreadsheetTabs };

    savedFetch = window.fetch;
    savedHash = window.location.hash;
  });

  afterEach(() => {
    el.remove();
    daTitle.remove();
    panes.remove();
    window.jspreadsheet = savedJspreadsheet;
    window.fetch = savedFetch;
    if (savedHash) window.location.hash = savedHash;
    document.querySelectorAll('da-sheet-tabs').forEach((t) => t.remove());
  });

  // jspreadsheet-ce doesn't fire onafterchanges for row/column delete or row move, so
  // without their own hooks the change never reaches the server - it just sits in the
  // in-memory grid until an unrelated cell edit happens to flush it, or is lost on reload.
  // The actual delete-reload-verify behavior is covered end-to-end in test/e2e. Column move
  // has no onmovecolumn binding - columnDrag is off, so there's no UI path to reach it.
  ['ondeleterow', 'ondeletecolumn', 'onmoverow'].forEach((hookName) => {
    it(`${hookName} schedules a save, matching onafterchanges`, async () => {
      const data = [{ sheetName: 'data', minDimensions: [20, 20], data: [['Key'], ['A']], columns: [{ width: '300' }] }];

      el.details = { org: 'org', site: 'site', path: '/file', view: 'sheet' };
      window.location.hash = '#/org/site/file';

      const jexcel = await sh.default(el, data);
      jexcel[0].getData = () => data[0].data;
      jexcel[0].getConfig = () => ({ columns: data[0].columns });

      let captured;
      window.fetch = async (url, opts) => {
        const urlStr = String(url);
        if (urlStr.startsWith('https://admin.hlx.page/ping')) {
          return new Response('', { status: 200, headers: new Headers() });
        }
        if (opts?.method === 'POST' && urlStr.includes('/source/')) captured = urlStr;
        return new Response('', { status: 200 });
      };

      jexcel[0].options[hookName]();
      // wait beyond the 1000ms debounce, matching utils-utils.test.js's handleSave test
      await new Promise((r) => { setTimeout(r, 1200); });

      expect(captured).to.contain('/source/org/site/file');
    });
  });
});

describe('restoreVersion', () => {
  let savedFetch;
  let savedJspreadsheet;
  let savedHash;
  let daSheet;
  let daTitle;
  let panes;

  beforeEach(() => {
    savedFetch = window.fetch;
    savedHash = window.location.hash;
    savedJspreadsheet = window.jspreadsheet;
    window.jspreadsheet = {
      tabs: (container, data) => {
        const inner = data.map(() => '<div class="jexcel_container"></div>').join('');
        container.innerHTML = `<div></div><div>${inner}</div>`;
        container.classList.add('jexcel_tabs');
        container.jexcel = data.map((d) => ({
          name: d.sheetName,
          options: {},
          getData: () => d.data,
          getConfig: () => ({ columns: d.columns || [] }),
        }));
      },
    };

    daSheet = document.createElement('div');
    daSheet.className = 'da-sheet';
    document.body.appendChild(daSheet);

    // da-sheet-tabs's connectedCallback queries document for a da-title to
    // read .permissions from — provide a stub. Since the test file does not
    // import sheet.js (which would register da-title as a lit element),
    // da-title remains HTMLUnknownElement and skips connectedCallback.
    daTitle = document.createElement('da-title');
    daTitle.permissions = ['read', 'write'];
    document.body.appendChild(daTitle);

    panes = document.createElement('da-sheet-panes');
    document.body.appendChild(panes);
  });

  afterEach(() => {
    window.fetch = savedFetch;
    window.jspreadsheet = savedJspreadsheet;
    if (savedHash) window.location.hash = savedHash;
    daSheet.remove();
    daTitle.remove();
    panes.remove();
    document.querySelectorAll('da-sheet-tabs').forEach((t) => t.remove());
  });

  it('POSTs restored version data to /source and returns true', async () => {
    const { restoreVersion } = await import('../../../../blocks/sheet/utils/utils.js');

    const versionData = [{
      sheetName: 'data',
      minDimensions: [20, 20],
      data: [['Key'], ['restored']],
      columns: [{ width: '300' }],
    }];

    window.location.hash = '#/o/r/sheet';

    let saveUrl;
    let saveBody;
    window.fetch = async (url, opts) => {
      const urlStr = String(url);
      if (urlStr.startsWith('https://admin.hlx.page/ping')) {
        return new Response('', { status: 200, headers: new Headers() });
      }
      if (opts?.method === 'POST' && urlStr.includes('/source/')) {
        saveUrl = urlStr;
        saveBody = opts.body;
        return new Response('', { status: 200 });
      }
      return new Response('', { status: 200 });
    };

    const result = await restoreVersion(daTitle, daSheet, versionData);

    expect(result).to.be.true;
    expect(daTitle.sheet).to.exist;
    expect(saveUrl).to.contain('/source/o/r/sheet.json');
    expect(saveBody).to.be.instanceOf(FormData);
    const blob = saveBody.get('data');
    const payload = JSON.parse(await blob.text());
    expect(JSON.stringify(payload)).to.contain('restored');
  });

  it('Updates da-sheet-panes data so preview reflects restored content', async () => {
    const { restoreVersion } = await import('../../../../blocks/sheet/utils/utils.js');

    const versionData = [{
      sheetName: 'data',
      data: [['Key'], ['fromVersion']],
      columns: [{ width: '300' }],
    }];

    window.location.hash = '#/o/r/sheet';
    window.fetch = async () => new Response('', { status: 200 });

    await restoreVersion(daTitle, daSheet, versionData);

    expect(panes.data).to.exist;
    expect(JSON.stringify(panes.data)).to.contain('fromVersion');
  });
});

// getData takes pathDetails; source.get rebuilds the admin.da.live URL the mock serves.
const SOURCE_DETAILS = { org: 'org', site: 'site', path: '/file.json' };

// The new api.js makes two requests: an hlx6 upgrade probe to admin.hlx.page/ping
// and the actual source fetch. The probe must respond without an
// x-api-upgrade-available header so the source URL stays on DA_ADMIN.
function buildMockFetch(json) {
  return async (url) => {
    if (url.startsWith('https://admin.hlx.page/ping')) {
      return new Response('', { status: 200, headers: new Headers() });
    }
    if (url.startsWith('https://admin.da.live/source/')) {
      const headers = new Headers();
      headers.append('x-da-actions', '/=read,write');
      return new Response(json, { status: 200, headers });
    }
    return undefined;
  };
}

describe('Sheets', () => {
  it('Test single sheet getData', async () => {
    const json = `
    {
      "total": 3,
      "limit": 3,
      "offset": 0,
      "data": [
        { "Value": "A" },
        { "Value": "B" },
        { "Value": "C" }
      ],
      ":type": "sheet"
    }`;

    const savedFetch = window.fetch;
    try {
      window.fetch = buildMockFetch(json);

      const sheet = await sh.getData(SOURCE_DETAILS);
      expect(sheet.length).to.equal(1);
      expect(sheet[0].sheetName).to.equal('data');
      expect(sheet[0].data).to.deep.equal([['Value'], ['A'], ['B'], ['C']]);
    } finally {
      window.fetch = savedFetch;
    }
  });

  it('Test multiple sheet getData', async () => {
    const json = `
    {
      "data": {
        "total": 3,
        "offset": 0,
        "limit": 3,
        "data": [
          { "Tag": "red" },
          { "Tag": "blue" },
          { "Tag": "orange" }
        ]
      },
      "md": {
        "total": 1,
        "offset": 0,
        "limit": 1,
        "data": [{ "Title": "Foo" }]
      },
      ":version": 3,
      ":names": [
        "data",
        "md"
      ],
      ":type": "multi-sheet"
    }`;

    const savedFetch = window.fetch;
    try {
      window.fetch = buildMockFetch(json);

      const sheet = await sh.getData(SOURCE_DETAILS);
      expect(sheet.length).to.equal(2);
      expect(sheet[0].sheetName).to.equal('data');
      expect(sheet[0].data).to.deep.equal([['Tag'], ['red'], ['blue'], ['orange']]);
      expect(sheet[1].sheetName).to.equal('md');
      expect(sheet[1].data).to.deep.equal([['Title'], ['Foo']]);
    } finally {
      window.fetch = savedFetch;
    }
  });

  it('Test private single sheet', async () => {
    const json = `
    {
      "total": 1,
      "limit": 1,
      "offset": 0,
      "data": [
        {
          "single": "1",
          "sheet": "2",
          "here": "3"
        }
      ],
      ":colWidths": [10, 20, 30],
      ":sheetname": "single-sheet",
      ":type": "sheet",
      ":private": {
        "private-sheet": {
          "total": 1,
          "limit": 1,
          "offset": 0,
          "data": [
            {
              "private": "10",
              "sheet": "20",
              "here": "30"
            }
          ],
          ":colWidths": [5, 10, 15]
        }
      }
    }
    `;

    const savedFetch = window.fetch;
    try {
      window.fetch = buildMockFetch(json);

      const sheet = await sh.getData(SOURCE_DETAILS);
      expect(sheet.length).to.equal(2);
      expect(sheet[0].sheetName).to.equal('single-sheet');
      expect(sheet[1].sheetName).to.equal('private-sheet');
      expect(sheet[0].data).to.deep.equal([['single', 'sheet', 'here'], ['1', '2', '3']]);
      expect(sheet[1].data).to.deep.equal([['private', 'sheet', 'here'], ['10', '20', '30']]);
      expect(sheet[0].columns).to.deep.equal([{ width: '10' }, { width: '20' }, { width: '30' }]);
      expect(sheet[1].columns).to.deep.equal([{ width: '5' }, { width: '10' }, { width: '15' }]);
    } finally {
      window.fetch = savedFetch;
    }
  });

  it('Test private multi sheet', async () => {
    const json = `
      {
        "sheet1": {
          "total": 1,
          "limit": 1,
          "offset": 0,
          "data": [
            {
              "sheet1": "1",
              "stuff": "2"
            }
          ],
          ":colWidths": [10, 20]
        },
        "sheet2": {
          "total": 1,
          "limit": 1,
          "offset": 0,
          "data": [
            {
              "sheet2": "2",
              "hello": "world"
            }
          ],
          ":colWidths": [30, 40]
        },
        ":names": ["sheet1", "sheet2"],
        ":version": 3,
        ":type": "multi-sheet",
        ":private": {
          "private-mysheet": {
            "total": 1,
            "limit": 1,
            "offset": 0,
            "data": [
              {
                "this": "1",
                "is": "2",
                "private": "3"
              }
            ],
            ":colWidths": [50, 60, 70]
          }
        }
      }

    `;

    const savedFetch = window.fetch;
    try {
      window.fetch = buildMockFetch(json);

      const sheet = await sh.getData(SOURCE_DETAILS);
      expect(sheet.length).to.equal(3);
      expect(sheet[0].sheetName).to.equal('sheet1');
      expect(sheet[1].sheetName).to.equal('sheet2');
      expect(sheet[2].sheetName).to.equal('private-mysheet');

      expect(sheet[0].data).to.deep.equal([['sheet1', 'stuff'], ['1', '2']]);
      expect(sheet[1].data).to.deep.equal([['sheet2', 'hello'], ['2', 'world']]);
      expect(sheet[2].data).to.deep.equal([['this', 'is', 'private'], ['1', '2', '3']]);

      expect(sheet[0].columns).to.deep.equal([{ width: '10' }, { width: '20' }]);
      expect(sheet[1].columns).to.deep.equal([{ width: '30' }, { width: '40' }]);
      expect(sheet[2].columns).to.deep.equal([{ width: '50' }, { width: '60' }, { width: '70' }]);
    } finally {
      window.fetch = savedFetch;
    }
  });
});

function buildMockFetchStatus(status) {
  return async (url) => {
    if (url.startsWith('https://admin.hlx.page/ping')) {
      return new Response('', { status: 200, headers: new Headers() });
    }
    if (url.startsWith('https://admin.da.live/source/')) {
      return new Response('', { status });
    }
    return undefined;
  };
}

// getData signals its own status via a document event (matching the existing
// sheet-dirty / sheet-clean convention in utils/utils.js) rather than a getter
// over module state, so sheet.js doesn't have to thread a DOM node through
// setSheet/reloadSheet just to know whether to show a not-permitted message.
async function captureLoadEvents(run) {
  const events = [];
  const onStatus = (e) => events.push({ ...e.detail });
  document.addEventListener('sheet-load-status', onStatus);
  try {
    await run();
  } finally {
    document.removeEventListener('sheet-load-status', onStatus);
  }
  return events;
}

describe('sheet-load-status event', () => {
  it('emits a "Sign in required" message for a 401', async () => {
    const savedFetch = window.fetch;
    try {
      window.fetch = buildMockFetchStatus(401);

      const events = await captureLoadEvents(() => sh.getData(SOURCE_DETAILS));
      expect(events).to.deep.equal([{ errMsg: 'Sign in required' }]);
    } finally {
      window.fetch = savedFetch;
    }
  });

  it('emits a "Not permitted" message for a 403', async () => {
    const savedFetch = window.fetch;
    try {
      window.fetch = buildMockFetchStatus(403);

      const events = await captureLoadEvents(() => sh.getData(SOURCE_DETAILS));
      expect(events).to.deep.equal([{ errMsg: 'Not permitted' }]);
    } finally {
      window.fetch = savedFetch;
    }
  });

  it('emits no message for a 404 (treated as a new, empty sheet)', async () => {
    const savedFetch = window.fetch;
    try {
      window.fetch = buildMockFetchStatus(404);

      const events = await captureLoadEvents(() => sh.getData(SOURCE_DETAILS));
      expect(events).to.deep.equal([{ errMsg: undefined }]);
    } finally {
      window.fetch = savedFetch;
    }
  });

  it('emits no message once a load succeeds after a prior error', async () => {
    const savedFetch = window.fetch;
    try {
      window.fetch = buildMockFetchStatus(403);
      await sh.getData(SOURCE_DETAILS);

      window.fetch = buildMockFetch('{ "total": 0, "limit": 0, "offset": 0, "data": [], ":type": "sheet" }');
      const events = await captureLoadEvents(() => sh.getData(SOURCE_DETAILS));
      expect(events).to.deep.equal([{ errMsg: undefined }]);
    } finally {
      window.fetch = savedFetch;
    }
  });
});

describe('da-sheet-tabs on load errors', () => {
  let el;
  let daTitle;
  let savedJspreadsheet;

  async function load(mockFetch) {
    const savedFetch = window.fetch;
    window.fetch = mockFetch;
    try {
      return await sh.getData(SOURCE_DETAILS);
    } finally {
      window.fetch = savedFetch;
    }
  }

  beforeEach(() => {
    el = document.createElement('div');
    el.className = 'da-sheet';
    document.body.appendChild(el);

    daTitle = document.createElement('da-title');
    daTitle.permissions = [];
    document.body.appendChild(daTitle);

    savedJspreadsheet = window.jspreadsheet;
    window.jspreadsheet = { tabs: mockJspreadsheetTabs };
  });

  afterEach(() => {
    el.remove();
    daTitle.remove();
    window.jspreadsheet = savedJspreadsheet;
    document.querySelectorAll('da-sheet-tabs').forEach((t) => t.remove());
  });

  it('does not render the sheet tabs when not permitted and renders them once a load succeeds', async () => {
    await sh.default(el, await load(buildMockFetchStatus(403)));
    expect(document.querySelectorAll('da-sheet-tabs').length).to.equal(0);

    const json = '{ "total": 0, "limit": 0, "offset": 0, "data": [], ":type": "sheet" }';
    await sh.default(el, await load(buildMockFetch(json)));
    expect(document.querySelectorAll('da-sheet-tabs').length).to.equal(1);
  });
});

describe('rich text cells', () => {
  const SHEET_JSON = '{ "total": 1, "limit": 1, "offset": 0, "data": [{ "body": "<p>Hi</p>" }], ":type": "sheet" }';
  const DEFAULT_MENU = [{ title: 'Insert a new row before' }];
  let el;
  let daTitle;
  let savedJspreadsheet;
  let savedFetch;

  // Each test uses its own org because fetchDaConfigs caches the configs per org and site.
  function mockFetch({
    org, orgValue, siteValue, write = true, configStatus = 200, siteStatus = 200, sheets,
  }) {
    const config = (value) => JSON.stringify(sheets ?? { data: value === undefined ? [] : [{ key: 'editor.sheetRichText', value }] });
    return async (url) => {
      const u = String(url);
      if (u.startsWith('https://admin.hlx.page/ping')) return new Response('', { status: 200 });
      if (u.startsWith('https://admin.da.live/source/')) {
        const headers = new Headers({ 'x-da-actions': write ? '/=read,write' : '/=read' });
        return new Response(SHEET_JSON, { status: 200, headers });
      }
      if (configStatus !== 200) return new Response('', { status: configStatus });
      if (u.includes(`/config/${org}/site`)) {
        return new Response(siteStatus === 200 ? config(siteValue) : '', { status: siteStatus });
      }
      if (u.includes(`/config/${org}`)) return new Response(config(orgValue));
      return new Response('', { status: 404 });
    };
  }

  function tabsWithMenu(container, data) {
    mockJspreadsheetTabs(container, data);
    container.jexcel.forEach((sheet) => {
      sheet.options.contextMenu = () => DEFAULT_MENU;
    });
  }

  async function setup(org, values) {
    window.fetch = mockFetch({ org, ...values });
    el.details = { org, site: 'site', path: '/file', view: 'sheet' };
    const data = await sh.getData(el.details);
    const sheets = await sh.default(el, data);
    // The menu is set up once the flag is read, after the grid shows
    await sh.isRichTextOn(el.details);
    return sheets;
  }

  // A sheet that rich-text.js can open, on top of the mocked tab
  const asCell = (sheet) => Object.assign(sheet, {
    el,
    edition: null,
    selectedCell: ['0', '1', '0', '1'],
    records: [],
    getValueFromCoords: (x, y) => [['body'], ['<p>Hi</p>']][y]?.[x],
    updateSelectionFromCoords: () => {},
  });

  const press = (target, init) => {
    const event = new KeyboardEvent('keydown', { key: 'Enter', altKey: true, bubbles: true, cancelable: true, ...init });
    target.dispatchEvent(event);
    return event.defaultPrevented;
  };

  async function waitFor(predicate) {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const found = predicate();
      if (found) return found;
      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => { setTimeout(resolve, 10); });
    }
    throw new Error('Condition not met.');
  }

  beforeEach(() => {
    el = document.createElement('div');
    el.className = 'da-sheet';
    document.body.appendChild(el);

    daTitle = document.createElement('da-title');
    daTitle.permissions = [];
    document.body.appendChild(daTitle);

    savedJspreadsheet = window.jspreadsheet;
    window.jspreadsheet = { tabs: tabsWithMenu };
    savedFetch = window.fetch;
  });

  afterEach(() => {
    el.remove();
    daTitle.remove();
    window.jspreadsheet = savedJspreadsheet;
    window.fetch = savedFetch;
    document.querySelectorAll('da-sheet-tabs, da-dialog').forEach((node) => node.remove());
  });

  describe('isRichTextOn', () => {
    const flag = (org, values) => {
      window.fetch = mockFetch({ org, ...values });
      return sh.isRichTextOn({ org, site: 'site', view: 'sheet' });
    };

    it('is on only for `true`, with the site value winning over the org value', async () => {
      expect(await flag('rt-org-on', { orgValue: 'true' })).to.equal(true);
      expect(await flag('rt-site-off', { orgValue: 'true', siteValue: 'false' })).to.equal(false);
      expect(await flag('rt-site-on', { siteValue: 'TRUE' })).to.equal(true);
      expect(await flag('rt-site-empty', { orgValue: 'true', siteValue: '' })).to.equal(true);
      expect(await flag('rt-site-blank', { orgValue: 'true', siteValue: '  ' })).to.equal(true);
      expect(await flag('rt-site-bool', { orgValue: 'true', siteValue: false })).to.equal(false);
      expect(await flag('rt-other', { orgValue: 'yes' })).to.equal(false);
      expect(await flag('rt-unset', {})).to.equal(false);
      expect(await flag('rt-fail', { configStatus: 500 })).to.equal(false);
      expect(await flag('rt-site-fail', { orgValue: 'true', siteStatus: 503 })).to.equal(false);
      expect(await flag('rt-site-missing', { orgValue: 'true', siteStatus: 404 })).to.equal(true);
    });

    it('reads the flag from the data sheet the config editor writes to', async () => {
      const sheets = {
        ':type': 'multi-sheet',
        ':names': ['permissions', 'data'],
        permissions: { data: [{ path: '/+**', actions: 'write' }] },
        data: { data: [{ key: 'editor.sheetRichText', value: 'true' }] },
      };
      expect(await flag('rt-data-sheet', { sheets })).to.equal(true);
    });

    it('is off outside the sheet view and without an org', async () => {
      window.fetch = mockFetch({ org: 'rt-view', orgValue: 'true' });
      expect(await sh.isRichTextOn({ org: 'rt-view', site: 'site', view: 'config' })).to.equal(false);
      expect(await sh.isRichTextOn({ view: 'sheet' })).to.equal(false);
      expect(await sh.isRichTextOn()).to.equal(false);
    });
  });

  it('adds Edit as rich text after the default menu, for data cells only', async () => {
    const [sheet] = await setup('rt-menu', { orgValue: 'true' });
    const menu = (x, y) => sheet.options.contextMenu(sheet, x, y, new Event('contextmenu'));

    const items = menu('0', '1');
    expect(items.map((item) => item.title ?? item.type))
      .to.deep.equal(['Insert a new row before', 'line', 'Edit as rich text']);
    expect(items[2].shortcut).to.match(/^(Alt|⌥) \+ Enter$/);
    expect(menu('0', '0'), 'header row').to.deep.equal(DEFAULT_MENU);
    expect(menu('0', null), 'column header').to.deep.equal(DEFAULT_MENU);
    expect(menu(null, '1'), 'row header').to.deep.equal(DEFAULT_MENU);
  });

  it('opens the dialog from the menu item', async () => {
    const [sheet] = await setup('rt-menu-click', { orgValue: 'true' });
    asCell(sheet);
    window.jspreadsheet.current = sheet;
    sheet.options.contextMenu(sheet, '0', '1')[2].onclick();
    // Keys typed while the editor loads and in the dialog must not reach the grid
    expect(window.jspreadsheet.current).to.equal(null);

    const dialog = await waitFor(() => document.querySelector('da-dialog'));
    const field = await waitFor(() => dialog.querySelector('ew-form-rich-text'));
    expect(field.label).to.equal('body');
    dialog.close();
    await waitFor(() => window.jspreadsheet.current === sheet);
  });

  it('leaves the menu as it is when the flag is off or the user cannot write', async () => {
    let [sheet] = await setup('rt-flag-off', {});
    expect(sheet.options.contextMenu(sheet, '0', '1')).to.deep.equal(DEFAULT_MENU);

    [sheet] = await setup('rt-read-only', { orgValue: 'true', write: false });
    expect(sheet.options.contextMenu(sheet, '0', '1')).to.deep.equal(DEFAULT_MENU);
  });

  it('leaves the sheet as it is when it was rebuilt before the flag was read', async () => {
    window.fetch = mockFetch({ org: 'rt-rebuilt', orgValue: 'true' });
    el.details = { org: 'rt-rebuilt', site: 'site', path: '/file', view: 'sheet' };
    const data = await sh.getData(el.details);
    const [first] = await sh.default(el, data);
    // The flag for this init is still being read when the grid is rebuilt
    el.jexcel = [{ name: 'data', options: {} }];
    await sh.isRichTextOn(el.details);
    expect(first.options.contextMenu(first, '0', '1')).to.deep.equal(DEFAULT_MENU);
  });

  it('adds rich text, menu and shortcut, to a tab added with Add sheet', async () => {
    const [first] = await setup('rt-add-tab', { orgValue: 'true' });
    window.jspreadsheet.tabs = (container, data) => {
      const contextMenu = () => DEFAULT_MENU;
      container.jexcel.push(...data.map((d) => ({ name: d.sheetName, options: { contextMenu } })));
    };
    document.querySelector('da-sheet-tabs').handleAdd();
    const added = el.jexcel.at(-1);
    expect(added).to.not.equal(first);
    expect(added.options.contextMenu(added, '0', '1').map((item) => item.title ?? item.type))
      .to.deep.equal(['Insert a new row before', 'line', 'Edit as rich text']);

    asCell(added);
    window.jspreadsheet.current = added;
    expect(press(el)).to.equal(true);
    const dialog = await waitFor(() => document.querySelector('da-dialog'));
    dialog.close();
    await waitFor(() => window.jspreadsheet.current === added);
  });

  it('opens the dialog on Alt+Enter for a selected data cell that is not being edited', async () => {
    const [sheet] = await setup('rt-key', { orgValue: 'true' });
    asCell(sheet);
    window.jspreadsheet.current = sheet;
    const outside = document.createElement('input');
    document.body.append(outside);

    expect(press(el, { altKey: false }), 'Enter alone').to.equal(false);
    expect(press(el, { metaKey: true }), 'with another modifier').to.equal(false);
    expect(press(el, { repeat: true }), 'held down').to.equal(false);
    expect(press(outside), 'focus outside the sheet').to.equal(false);
    outside.remove();
    sheet.edition = [];
    expect(press(el), 'while editing').to.equal(false);
    sheet.edition = null;
    sheet.selectedCell = ['0', '0', '0', '0'];
    expect(press(el), 'header row').to.equal(false);
    expect(document.querySelector('da-dialog')).to.equal(null);

    sheet.selectedCell = ['0', '1', '0', '1'];
    expect(press(el)).to.equal(true);
    const dialog = await waitFor(() => document.querySelector('da-dialog'));
    await waitFor(() => dialog.querySelector('ew-form-rich-text'));
    dialog.close();
    await waitFor(() => window.jspreadsheet.current === sheet);
  });

  it('opens one dialog when the shortcut is pressed again while the editor loads', async () => {
    const [sheet] = await setup('rt-twice', { orgValue: 'true' });
    asCell(sheet);
    window.jspreadsheet.current = sheet;
    expect(press(el)).to.equal(true);
    expect(press(el), 'second press').to.equal(false);
    // keyboard.js gives the grid the keys back when Alt is pressed again
    window.jspreadsheet.current = sheet;
    press(el);
    sheet.options.contextMenu(sheet, '0', '1')[2].onclick();

    const dialog = await waitFor(() => document.querySelector('da-dialog ew-form-rich-text')?.closest('da-dialog'));
    expect(document.querySelectorAll('da-dialog').length).to.equal(1);
    dialog.close();
    await waitFor(() => window.jspreadsheet.current === sheet);
  });

  it('opens again after a dialog was removed by opening another sheet', async () => {
    const [sheet] = await setup('rt-removed', { orgValue: 'true' });
    asCell(sheet);
    window.jspreadsheet.current = sheet;
    sheet.options.contextMenu(sheet, '0', '1')[2].onclick();
    const first = await waitFor(() => document.querySelector('da-dialog ew-form-rich-text')?.closest('da-dialog'));
    first.remove();
    // The author clicks back into the grid
    window.jspreadsheet.current = sheet;

    sheet.options.contextMenu(sheet, '0', '1')[2].onclick();
    const second = await waitFor(() => document.querySelector('da-dialog ew-form-rich-text')?.closest('da-dialog'));
    expect(second).to.not.equal(first);
    second.close();
    await waitFor(() => window.jspreadsheet.current === sheet);
  });

  it('logs and gives the keys back to the grid when the editor cannot open', async () => {
    const [sheet] = await setup('rt-broken', { orgValue: 'true' });
    asCell(sheet);
    sheet.getValueFromCoords = () => { throw new Error('broken'); };
    window.jspreadsheet.current = sheet;
    const savedError = console.error;
    const logged = [];
    console.error = (...args) => logged.push(args);
    try {
      sheet.options.contextMenu(sheet, '0', '1')[2].onclick();
      await waitFor(() => logged.length);
    } finally {
      console.error = savedError;
    }
    expect(logged[0][0]).to.equal('Could not open the rich text editor');
    expect(window.jspreadsheet.current).to.equal(sheet);
    expect(document.querySelector('da-dialog')).to.equal(null);
  });
});
