import { expect } from '@esm-bundle/chai';
import '../../../setup-nx.js';
import {
  MODE, documentViews, emptyPrefs, loadViewPrefs, pickView, pinTab, saveViewPrefs,
  viewMode, viewPickerItems, viewTabs,
} from '../../../../../blocks/form/utils/views.js';

const ext = (name, extra = {}) => ({
  name, title: name.toUpperCase(), experience: 'view', schemas: [], layout: 'split', group: '', ...extra,
});

describe('form views', () => {
  const product = ext('product', { group: 'Previews' });
  const wknd = ext('wknd', { group: 'Previews', layout: 'split' });
  const report = ext('report', { layout: 'full', schemas: ['menu'] });
  const panel = { name: 'panel', title: 'Panel', experience: 'inline', schemas: [] };

  it('lists JSON Preview, then the views for the schema', () => {
    const ids = (schema) => documentViews([product, panel, report, wknd], schema).map((v) => v.id);
    expect(ids('roast')).to.deep.equal(['json', 'extension:product', 'extension:wknd']);
    expect(ids('menu')).to.deep.equal(['json', 'extension:product', 'extension:report', 'extension:wknd']);
  });

  it('shares one tab per group, showing the view on screen, the last pick or the first', () => {
    const views = documentViews([product, wknd], 'roast');
    let prefs = pinTab(emptyPrefs(), 'group:Previews', true);
    const tab = (p, current) => viewTabs(views, p, current)[1];

    expect(viewTabs(views, prefs).map((t) => [t.key, t.pinned])).to.deep.equal([['json', false], ['group:Previews', true]]);
    expect(tab(prefs)).to.include({ name: 'Previews', label: 'PRODUCT', view: 'extension:product' });
    expect(tab(prefs).members.map((m) => m.id)).to.deep.equal(['extension:product', 'extension:wknd']);
    expect(tab(prefs, 'extension:wknd').label).to.equal('WKND');

    prefs = pickView(prefs, views[2]);
    expect(tab(prefs).view).to.equal('extension:wknd');
    expect(pickView(prefs, views[0])).to.equal(prefs);
  });

  it('separates the extension views in the picker only when there are any', () => {
    const items = (exts) => viewPickerItems(viewTabs(documentViews(exts, 'menu')));
    expect(items([panel])).to.deep.equal([{ value: 'json', label: 'JSON Preview' }]);
    expect(items([product, wknd, report])).to.deep.equal([
      { section: 'Editor' },
      { value: 'json', label: 'JSON Preview' },
      { section: 'Extensions' },
      { value: 'group:Previews', label: 'Previews' },
      { value: 'extension:report', label: 'REPORT' },
    ]);
  });

  it('pins and unpins tabs', () => {
    const prefs = pinTab(pinTab(emptyPrefs(), 'json', true), 'group:A', true);
    expect(prefs.pinned).to.deep.equal(['json', 'group:A']);
    expect(pinTab(prefs, 'json', false).pinned).to.deep.equal(['group:A']);
  });

  it('shows a view by its layout', () => {
    const [json, split, full] = documentViews([wknd, report], 'menu');
    expect(viewMode(undefined)).to.equal(MODE.CONTENT);
    expect(viewMode(json)).to.equal(MODE.SPLIT);
    expect(viewMode(split)).to.equal(MODE.SPLIT);
    expect(viewMode(full)).to.equal(MODE.FULL);
  });

  it('remembers the preferences per org and site', () => {
    const scope = { org: 'org', site: 'site' };
    try {
      expect(loadViewPrefs(scope)).to.deep.equal(emptyPrefs());
      const prefs = { pinned: ['json'], active: { 'group:A': 'extension:a' } };
      saveViewPrefs(scope, prefs);
      expect(loadViewPrefs(scope)).to.deep.equal(prefs);
      expect(loadViewPrefs({ org: 'org', site: 'other' })).to.deep.equal(emptyPrefs());
      window.localStorage.setItem('ew-form-views:org/site', '{bad');
      expect(loadViewPrefs(scope)).to.deep.equal(emptyPrefs());
    } finally {
      window.localStorage.removeItem('ew-form-views:org/site');
    }
  });
});
