import { expect } from '@esm-bundle/chai';
import '../../../setup-nx.js';
import {
  MODE, documentViews, emptyPrefs, loadViewPrefs, pickView, pinTab, saveViewPrefs, splitView,
  viewMode, viewTabs,
} from '../../../../../blocks/form/utils/views.js';

const ext = (name, extra = {}) => ({
  name, title: name.toUpperCase(), experience: 'view', schemas: [], layout: 'both', group: '', ...extra,
});

describe('form views', () => {
  const kiosk = ext('kiosk', { group: 'Previews' });
  const wknd = ext('wknd', { group: 'Previews', layout: 'split' });
  const report = ext('report', { layout: 'full', schemas: ['menu'] });
  const panel = { name: 'panel', title: 'Panel', experience: 'inline', schemas: [] };

  it('lists JSON Preview, then the views for the schema', () => {
    const ids = (schema) => documentViews([kiosk, panel, report, wknd], schema).map((v) => v.id);
    expect(ids('roast')).to.deep.equal(['json', 'extension:kiosk', 'extension:wknd']);
    expect(ids('menu')).to.deep.equal(['json', 'extension:kiosk', 'extension:report', 'extension:wknd']);
  });

  it('shares one tab per group, showing the view on screen, the last pick or the first', () => {
    const views = documentViews([kiosk, wknd], 'roast');
    let prefs = pinTab(emptyPrefs(), 'group:Previews', true);
    const tab = (p, current) => viewTabs(views, p, current)[1];

    expect(viewTabs(views, prefs).map((t) => [t.key, t.pinned])).to.deep.equal([['json', false], ['group:Previews', true]]);
    expect(tab(prefs)).to.include({ name: 'Previews', label: 'KIOSK', view: 'extension:kiosk' });
    expect(tab(prefs).members.map((m) => m.id)).to.deep.equal(['extension:kiosk', 'extension:wknd']);
    expect(tab(prefs, 'extension:wknd').label).to.equal('WKND');

    prefs = pickView(prefs, views[2]);
    expect(tab(prefs).view).to.equal('extension:wknd');
    expect(pickView(prefs, views[0])).to.equal(prefs);
  });

  it('pins and unpins tabs', () => {
    const prefs = pinTab(pinTab(emptyPrefs(), 'json', true), 'group:A', true);
    expect(prefs.pinned).to.deep.equal(['json', 'group:A']);
    expect(pinTab(prefs, 'json', false).pinned).to.deep.equal(['group:A']);
  });

  it('shows a view by its layout, and a both view by the remembered choice', () => {
    const [json, both, split, full] = documentViews([kiosk, wknd, report], 'menu');
    expect(viewMode(undefined)).to.equal(MODE.CONTENT);
    expect(viewMode(json)).to.equal(MODE.SPLIT);
    expect(viewMode(split)).to.equal(MODE.SPLIT);
    expect(viewMode(full, splitView(emptyPrefs(), full, true))).to.equal(MODE.FULL);
    expect(viewMode(both)).to.equal(MODE.FULL);
    expect(viewMode(both, splitView(emptyPrefs(), both, true))).to.equal(MODE.SPLIT);
  });

  it('remembers the preferences per org and site', () => {
    const scope = { org: 'org', site: 'site' };
    try {
      expect(loadViewPrefs(scope)).to.deep.equal(emptyPrefs());
      const prefs = { pinned: ['json'], active: { 'group:A': 'extension:a' }, split: { 'extension:a': true } };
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
