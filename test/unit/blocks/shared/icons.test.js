import { expect } from '@esm-bundle/chai';
import { render } from 'da-lit';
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
      label: 'Structured content',
      icon: `${icons.ICONS.file}#icon`,
      custom: true,
    });
    expect(icons.resolveTypeDisplay('html', 'form', {
      icon: '/img/icons/s2-icon-folder-20-n.svg#icon',
      label: 'Campaign',
    })).to.deep.equal({
      label: 'Campaign',
      icon: '/img/icons/s2-icon-folder-20-n.svg#icon',
      custom: true,
    });
    expect(icons.resolveTypeDisplay('json', undefined)).to.include({ label: 'Sheet', custom: false });
  });

  it('renders same-origin SVG symbols with <use> and any other icon as an <img>', () => {
    const tagOf = (icon) => {
      const host = document.createElement('div');
      render(icons.renderTypeIcon(icon, 'type-icon'), host);
      const el = host.firstElementChild;
      expect(el.classList.contains('type-icon'), icon).to.equal(true);
      return el.localName === 'svg' ? `use ${el.querySelector('use').getAttribute('href')}` : `img ${el.getAttribute('src')}`;
    };
    expect([
      '/img/icons/s2-icon-filetext-20-n.svg#icon',
      `${window.location.origin}/img/icons/story.svg#icon`,
      'https://main--site--org.aem.page/icons/story.svg#icon',
      '/img/icons/story.png',
      '/img/icons/story.svg',
    ].map(tagOf)).to.deep.equal([
      'use /img/icons/s2-icon-filetext-20-n.svg#icon',
      `use ${window.location.origin}/img/icons/story.svg#icon`,
      'img https://main--site--org.aem.page/icons/story.svg#icon',
      'img /img/icons/story.png',
      'img /img/icons/story.svg',
    ]);
  });
});
