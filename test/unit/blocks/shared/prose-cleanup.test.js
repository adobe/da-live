import { expect } from '@esm-bundle/chai';
import { parseIcons, removeEditorArtifacts } from '../../../../blocks/shared/prose-cleanup.js';

const el = (html) => {
  const div = document.createElement('div');
  div.innerHTML = html;
  return div;
};

describe('prose-cleanup', () => {
  it('removes ProseMirror editor artifacts', () => {
    const editor = el('<p>a<img class="ProseMirror-separator"><br class="ProseMirror-trailingBreak">'
      + '<span class="ProseMirror-yjs-cursor">x</span><span class="ProseMirror-gapcursor"></span></p>');
    removeEditorArtifacts(editor);
    expect(editor.innerHTML).to.equal('<p>a</p>');
  });

  it('converts icon syntax but not URLs, on repeated calls', () => {
    const first = el('<p>Go :arrow: <a href="https://x.com/:a:">x</a></p>');
    const second = el('<p>:home:</p>');
    parseIcons(first);
    parseIcons(second);
    expect(first.innerHTML).to.equal('<p>Go <span class="icon icon-arrow"></span> <a href="https://x.com/:a:">x</a></p>');
    expect(second.innerHTML).to.equal('<p><span class="icon icon-home"></span></p>');
  });

  it('leaves the DOM untouched without icons', () => {
    const editor = el('<p>plain</p>');
    const p = editor.firstChild;
    parseIcons(editor);
    expect(editor.firstChild).to.equal(p);
  });

  it('does not rewrite :icon: tokens inside element attributes', () => {
    const editor = document.createElement('div');
    const p = document.createElement('p');
    const link = document.createElement('a');
    link.setAttribute('href', 'https://example.com');
    link.setAttribute('title', ':foo-bar:');
    link.setAttribute('data-label', 'prefix :arrow-down: suffix');
    link.textContent = 'Click :check: here';
    p.append(link);
    editor.append(p);

    parseIcons(editor);

    const resultLink = editor.querySelector('a');
    expect(resultLink.getAttribute('title')).to.equal(':foo-bar:');
    expect(resultLink.getAttribute('data-label')).to.equal('prefix :arrow-down: suffix');
    expect(resultLink.querySelector('span.icon.icon-check')).to.exist;
    expect(resultLink.textContent).to.equal('Click  here');
  });

  it('does not parse HTML-like text alongside :icon: tokens as markup', () => {
    const editor = document.createElement('div');
    const p = document.createElement('p');
    const payload = '<img src="x" onerror="alert(1)">';
    p.textContent = `${payload} :check:`;
    editor.append(p);

    parseIcons(editor);

    expect(editor.querySelector('img')).to.not.exist;
    expect(editor.querySelector('span.icon.icon-check')).to.exist;
    expect(p.textContent).to.equal(`${payload} `);
  });

  it('converts an :icon: token split across adjacent text nodes', () => {
    const editor = document.createElement('div');
    const p = document.createElement('p');
    p.append(document.createTextNode('Go :arr'), document.createTextNode('ow: now'));
    editor.append(p);

    parseIcons(editor);

    expect(editor.querySelector('span.icon.icon-arrow')).to.exist;
    expect(p.textContent).to.equal('Go  now');
  });

  it('does not convert :token: inside a URL split across adjacent text nodes', () => {
    const editor = document.createElement('div');
    const p = document.createElement('p');
    p.append(
      document.createTextNode('https://this.url.com/imageid/'),
      document.createTextNode(':aem-id:/image.jpg'),
    );
    editor.append(p);

    parseIcons(editor);

    expect(editor.querySelector('span.icon')).to.not.exist;
    expect(p.textContent).to.equal('https://this.url.com/imageid/:aem-id:/image.jpg');
  });

  it('converts an :icon: token separated from a URL by a non-breaking space', () => {
    const editor = el('<p>https://example.com&nbsp;:arrow:</p>');

    parseIcons(editor);

    expect(editor.querySelector('span.icon.icon-arrow')).to.exist;
    expect(editor.querySelector('p').textContent).to.equal('https://example.com\u00a0');
  });
});
