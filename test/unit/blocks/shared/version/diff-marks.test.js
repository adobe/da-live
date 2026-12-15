import { expect } from '@esm-bundle/chai';
import { labelModifications } from '../../../../../blocks/shared/version/htmldiff.js';
import { buildCompareDom } from '../../../../../blocks/shared/version/compare.js';

const MARKUP = '<p><del class="diffdel">Old</del><ins class="diffins">New</ins> <ins class="diffmod"><em>bold</em></ins> <a href="/b" data-diffmod="">link</a></p>';

describe('shared diff marks', () => {
  let host;

  beforeEach(async () => {
    host = document.createElement('div');
    host.style.setProperty('--s2-green-200', '#d7f7e1');
    host.style.setProperty('--s2-red-200', '#ffebe8');
    host.style.setProperty('--s2-orange-200', '#ffeccf');
    host.attachShadow({ mode: 'open' });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(await (await fetch('/blocks/shared/version/diff-marks.css')).text());
    host.shadowRoot.adoptedStyleSheets = [sheet];
    document.body.append(host);
  });

  afterEach(() => host.remove());

  const render = (html) => {
    const root = document.createElement('div');
    root.className = 'diff-marks';
    root.innerHTML = html;
    host.shadowRoot.replaceChildren(labelModifications(root));
    return root;
  };

  it('styles removed, added, and modified content differently', () => {
    const root = render(MARKUP);
    const style = (selector) => getComputedStyle(root.querySelector(selector));
    expect(style('del.diffdel').textDecorationLine).to.equal('line-through');
    expect(style('ins.diffins').textDecorationLine).to.equal('none');
    expect(style('a[data-diffmod]').textDecorationStyle).to.equal('dotted');
    const backgrounds = ['del.diffdel', 'ins.diffins', 'ins.diffmod'].map((s) => style(s).backgroundColor);
    expect(new Set(backgrounds).size).to.equal(3);
  });

  it('highlights added and removed paragraphs', () => {
    const root = render('<ins class="diffins"><p>Added</p></ins><del class="diffdel"><p>Removed</p></del><ul><li>Kept</li></ul>');
    ['ins.diffins', 'del.diffdel'].forEach((selector) => {
      const mark = root.querySelector(selector);
      expect(getComputedStyle(mark).display).to.equal('block');
      expect(mark.getBoundingClientRect().height).to.be.greaterThan(0);
    });
    const inline = render(MARKUP).querySelector('ins.diffins');
    expect(getComputedStyle(inline).display).to.equal('inline');
  });

  it('names changes for screen readers and on hover', () => {
    const root = render(MARKUP);
    const before = (selector) => getComputedStyle(root.querySelector(selector), '::before').content;
    expect(before('del.diffdel')).to.equal('" [removed] "');
    expect(before('ins.diffins')).to.equal('" [added] "');
    expect(before('ins.diffmod')).to.equal('" [formatting changed] "');
    expect(before('a[data-diffmod]')).to.equal('" [link changed] "');
    expect(root.querySelector('ins.diffmod').title).to.equal('Formatting changed');
    expect(root.querySelector('a[data-diffmod]').title).to.equal('Link changed');
  });

  it('marks compare output for the shared styles', async () => {
    const { dom } = await buildCompareDom({
      htmlA: '<p><a href="/a">link</a></p>',
      htmlB: '<p><a href="/b">link</a></p>',
      closeOnOutsideClick: false,
    });
    expect(dom.classList.contains('diff-marks')).to.equal(true);
    expect(dom.querySelector('a[data-diffmod]').title).to.equal('Link changed');
  });
});
