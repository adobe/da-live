import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import {
  renderDiff,
  renderDocument,
} from '../../../../../../blocks/form/tool-panel/versions/form-version-diff.js';

const createDocument = (data, metadata = { schemaName: 'demo' }) => ({ metadata, data });

/** Splits a comparison like the compare popover, without `ins` left and without `del` right. */
function split(dom) {
  const side = (row, tag) => {
    if (row.localName === tag) return null;
    const clone = row.cloneNode(true);
    clone.querySelectorAll(tag).forEach((element) => element.remove());
    return clone.textContent;
  };
  return [...dom.children].map((row) => [side(row, 'ins'), side(row, 'del')]);
}

describe('form version diff', () => {
  afterEach(() => {
    sinon.restore();
  });

  it('compares the pretty-printed JSON line by line', () => {
    const current = createDocument({ title: 'Old', tags: ['a'] });
    const version = createDocument({ title: 'New', tags: ['a'] });

    const dom = renderDiff(current, version);

    const rows = split(dom);
    expect(rows.map(([left]) => left)).to.deep.equal(
      JSON.stringify(current, null, 2).split('\n'),
    );
    expect(rows.filter(([left, right]) => left !== right)).to.deep.equal([
      ['    "title": "Old",', '    "title": "New",'],
    ]);
  });

  it('lists added and removed lines on their side only', () => {
    const dom = renderDiff(
      createDocument({ tags: ['a', 'b'] }),
      createDocument({ tags: ['b', 'c'] }),
    );

    const rows = split(dom);
    expect(rows).to.deep.include(['      "a",', null]);
    expect(rows).to.deep.include(['      "b"', '      "b",']);
    expect(rows).to.deep.include([null, '      "c"']);
  });

  it('lists each side whole and unpaired when the documents take too long to align', () => {
    const now = sinon.stub(Date, 'now');
    now.onFirstCall().returns(0);
    now.returns(2000);
    const current = createDocument({ title: 'Old' });
    const version = createDocument({ title: 'New' });
    const toLines = (json) => JSON.stringify(json, null, 2).split('\n');

    const dom = renderDiff(current, version);

    expect(split(dom)).to.deep.equal([
      ...toLines(current).map((line) => [line, null]),
      ...toLines(version).map((line) => [null, line]),
    ]);
  });

  it('ignores keys that are only in another order', () => {
    const dom = renderDiff(createDocument({ a: 1, b: 2 }), createDocument({ b: 2, a: 1 }));

    expect(dom.querySelectorAll('del, ins')).to.have.lengthOf(0);
  });

  it('ignores key order in array items that moved', () => {
    const dom = renderDiff(
      createDocument({ items: [{ title: 'A', link: '/a' }, { link: '/b', title: 'B' }] }),
      createDocument({ items: [{ link: '/b', title: 'B' }] }),
    );

    const removedLines = [...dom.querySelectorAll('del.sc-json-whole')].map((element) => element.textContent);
    expect(removedLines).to.have.lengthOf(4);
    expect(removedLines.join()).to.not.match(/B|\/b/);
    expect(dom.querySelectorAll('ins.diffins')).to.have.lengthOf(0);
  });

  it('does not leak inherited Object.prototype keys into the other document', () => {
    const current = createDocument(JSON.parse('{"__proto__":{"a":1},"toString":"custom","title":"Same"}'));
    const version = createDocument({ title: 'Same' });

    const dom = renderDiff(current, version);

    const versionLines = split(dom).map(([, right]) => right).filter(Boolean).join('\n');
    expect(versionLines).to.not.include('__proto__');
    expect(versionLines).to.not.include('toString');
  });

  it('shows each side its own comma without marking a change', () => {
    const dom = renderDiff(
      createDocument({ tags: ['a', 'b'] }),
      createDocument({ tags: ['a', 'b', 'c'] }),
    );

    expect(split(dom)).to.deep.include(['      "b"', '      "b",']);
    expect(dom.querySelectorAll('.diffdel, .diffins')).to.have.lengthOf(1);
  });

  it('splits into the current and version side with changed words marked', () => {
    const dom = renderDiff(
      createDocument({ title: 'Old title' }),
      createDocument({ title: 'New title', extra: 'x' }),
    );
    const rows = split(dom);

    expect(rows).to.deep.include(['    "title": "Old title"', '    "title": "New title",']);
    expect(rows).to.deep.include([null, '    "extra": "x"']);
    const changed = dom.querySelector('.sc-json-line:has(del)');
    expect(changed.querySelector('del').textContent).to.equal('Old');
    expect(changed.querySelector('ins').textContent).to.equal('New');
    expect([...changed.querySelectorAll('ins.diffins')].map((element) => element.textContent))
      .to.deep.equal(['New']);
  });

  it('shows stored markup as text', () => {
    const dom = renderDiff(
      createDocument({ body: '<p>Old</p>' }),
      createDocument({ body: '<img src=x onerror=alert(1)>' }),
    );

    expect(dom.querySelector('img, p')).to.be.null;
    expect(split(dom).map(([, version]) => version)).to.include('    "body": "<img src=x onerror=alert(1)>"');
  });

  it('renders a document as its JSON', () => {
    const json = createDocument({ title: 'Hi' });

    const dom = renderDocument(json);

    expect([...dom.children].map((line) => line.textContent))
      .to.deep.equal(JSON.stringify(json, null, 2).split('\n'));
  });

  it('highlights the JSON with Prism, also in a changed line', () => {
    const dom = renderDiff(
      createDocument({ title: 'Old', count: 1, done: true }),
      createDocument({ title: 'New words', count: 1, done: true }),
    );
    const kinds = (kind) => [...dom.querySelectorAll(`.token.${kind}`)]
      .map((element) => element.textContent);

    expect(kinds('property')).to.include.members(['"title"', '"count"', '"done"']);
    expect(kinds('number')).to.include('1');
    expect(kinds('boolean')).to.include('true');
    const changed = [...dom.children].find((line) => line.querySelector('del, ins'));
    expect(changed.querySelector('del .token.string').textContent).to.equal('Old');
    expect(changed.querySelector('ins .token.string').textContent).to.equal('New words');
  });
});
