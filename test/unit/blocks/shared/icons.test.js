import { expect } from '@esm-bundle/chai';
import * as icons from '../../../../blocks/shared/icons.js';

describe('browse file types', () => {
  it('labels folders and known file types consistently', () => {
    expect([undefined, 'html', 'json', 'link', 'ico', 'pdf', 'mp4', 'webm', 'mov'].map(icons.getTypeLabel))
      .to.deep.equal(['Folder', 'Page', 'Sheet', 'Link', 'Image', 'PDF', 'Video', 'Video', 'Video']);
  });

  it('uses the image icon for ICO files and a file fallback for unknown extensions', () => {
    expect(icons.iconPathForExt('ico')).to.equal(icons.ICONS.png);
    expect(icons.iconPathForExt('unknown')).to.equal(icons.ICONS.file);
  });

  it('uses Form editor defaults and per-rule display overrides for documents', () => {
    expect(icons.resolveTypeDisplay('html', 'form')).to.deep.equal({
      id: 'structured-content',
      label: 'Structured content',
      icon: `${icons.ICONS.file}#icon`,
    });
    expect(icons.resolveTypeDisplay('html', 'form', {
      icon: '/img/icons/s2-icon-folder-20-n.svg#icon',
      label: 'Campaign',
    })).to.deep.equal({
      id: 'type:campaign',
      label: 'Campaign',
      icon: '/img/icons/s2-icon-folder-20-n.svg#icon',
    });
    expect(icons.resolveTypeDisplay('json', undefined).label).to.equal('Sheet');
  });
});
