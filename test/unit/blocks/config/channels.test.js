import { expect } from '@esm-bundle/chai';
import channels, { validateRow } from '../../../../blocks/config/panels/channels.js';
import { ORG, SITE, sectionById, tabsForScope } from '../../../../blocks/config/sections.js';
import { rowStates, rowErrors } from '../../../../blocks/config/editors/rows.js';
import { mutationFor } from '../../../../blocks/config/da-config/model.js';
import { getRows } from '../../../../blocks/config/sheets.js';

describe('channels configuration', () => {
  const row = { schema: 'article', label: 'Website', url: 'https://example.com{path}' };
  const section = sectionById('channels');

  it('is site-only, stored without inheritance in the channels sheet', () => {
    expect(section.store).to.deep.equal({ type: 'config', sheet: 'channels', inherit: false });
    expect(tabsForScope(SITE).flatMap((tab) => tab.sections)).to.include(section);
    expect(tabsForScope(ORG).flatMap((tab) => tab.sections)).not.to.include(section);
  });

  it('validates required fields, URL tokens and device against the runtime contract', () => {
    expect(validateRow({})).to.have.keys('label', 'url');
    expect(validateRow(row)).to.deep.equal({});
    expect(validateRow({ ...row, device: 'kiosk' })).to.deep.equal({});
    expect(validateRow({ ...row, url: 'http://localhost:3000', device: 'watch' }))
      .to.have.keys('url', 'device');
    expect(validateRow({ ...row, url: 'https://example.com/{other}' })).to.have.keys('url');
    expect(channels.columns.find((column) => column.key === 'device').emptyLabel)
      .to.equal('Phone (default)');
  });

  it('allows the same label for distinct schemas but rejects duplicate schema/label pairs', () => {
    const draft = { index: null, row };
    expect(rowErrors(channels, [{ ...row, schema: 'product' }], draft)).to.deep.equal({});
    expect(rowErrors(channels, [row], draft)).to.have.keys('label');
  });

  [
    { channels: [row], flags: [{ key: 'other', value: 'keep' }] },
    {
      channels: { data: [row] },
      flags: { data: [{ key: 'other', value: 'keep' }] },
      ':type': 'multi-sheet',
      ':names': ['flags', 'channels'],
    },
    { channels: { data: [row] }, flags: { data: [{ key: 'other', value: 'keep' }] } },
  ].forEach((shape, index) => {
    it(`edits shape ${index + 1} while keeping other rows, sheets and unknown columns`, () => {
      const saved = [{ ...row, note: 'keep me' }, { ...row, label: 'App', device: 'car' }];
      const own = structuredClone(shape);
      if (Array.isArray(own.channels)) own.channels = saved;
      else own.channels.data = saved;
      const before = structuredClone(own);
      const list = rowStates(channels, { own, sheet: 'channels', inherited: null });
      expect(list.rows).to.deep.equal(saved);
      const mine = [{ ...saved[0], label: 'Web' }, saved[1]];
      const mutate = mutationFor({ ...section, panel: channels }, { list: { saved, rows: mine } });
      const result = mutate(own);
      expect(getRows(result.config, 'channels')).to.deep.equal(mine);
      expect(result.config.flags).to.deep.equal(before.flags);
      expect(own).to.deep.equal(before);
    });
  });

  it('creates a channels array in an array-shaped config without altering legacy previews', () => {
    const own = { flags: [], previews: [row] };
    const mutate = mutationFor(section, { list: { saved: [], rows: [row] } });
    const result = mutate(own);
    expect(result.config).to.deep.equal({ ...own, channels: [row] });
  });
});
