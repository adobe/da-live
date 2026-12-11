import { expect } from '@esm-bundle/chai';
import {
  diffLines,
  renderDiff,
  renderDocument,
} from '../../../../../../blocks/form/tool-panel/versions/form-version-diff.js';

const doc = (data, metadata = { schemaName: 'demo' }) => ({ metadata, data });

/** Splits a comparison like the compare popover: each row without `ins`, and without `del`. */
function split(dom) {
  const side = (row, tag) => {
    if (row.localName === tag) return null;
    const clone = row.cloneNode(true);
    clone.querySelectorAll(tag).forEach((element) => element.remove());
    return clone.textContent;
  };
  return [...dom.children].map((row) => [side(row, 'ins'), side(row, 'del')]);
}

const changes = (rows) => rows.filter(({ status }) => status !== 'same');

describe('form version diff', () => {
  it('compares the pretty-printed JSON line by line', () => {
    const rows = diffLines(doc({ title: 'Old', tags: ['a'] }), doc({ title: 'New', tags: ['a'] }));

    expect(rows.map(({ current }) => current)).to.deep.equal(
      JSON.stringify(doc({ title: 'Old', tags: ['a'] }), null, 2).split('\n'),
    );
    expect(changes(rows)).to.deep.equal([
      { status: 'changed', current: '    "title": "Old",', version: '    "title": "New",' },
    ]);
  });

  it('lists added and removed lines on their side only', () => {
    const rows = diffLines(doc({ tags: ['a', 'b'] }), doc({ tags: ['b', 'c'] }));

    expect(changes(rows)).to.deep.equal([
      { status: 'current', current: '      "a",' },
      { status: 'version', version: '      "c"' },
    ]);
    expect(rows).to.deep.include({ status: 'same', current: '      "b"', version: '      "b",' });
  });

  it('lists each side whole, unpaired, when the documents take too long to align', () => {
    const rows = diffLines(doc({ title: 'Old' }), doc({ title: 'New' }), Date.now() - 1);
    const lines = (json) => JSON.stringify(json, null, 2).split('\n');

    expect(rows).to.deep.equal([
      ...lines(doc({ title: 'Old' })).map((line) => ({ status: 'current', current: line })),
      ...lines(doc({ title: 'New' })).map((line) => ({ status: 'version', version: line })),
    ]);
  });

  it('ignores keys that are only in another order', () => {
    const rows = diffLines(doc({ a: 1, b: 2 }), doc({ b: 2, a: 1 }));
    expect(changes(rows)).to.be.empty;
  });

  it('ignores key order in array items that moved', () => {
    const rows = diffLines(
      doc({ items: [{ title: 'A', link: '/a' }, { link: '/b', title: 'B' }] }),
      doc({ items: [{ link: '/b', title: 'B' }] }),
    );

    expect(changes(rows).map(({ status }) => status)).to.deep.equal(
      ['current', 'current', 'current', 'current'],
    );
    expect(changes(rows).map(({ current }) => current).join()).to.not.match(/B|\/b/);
  });

  it('shows each side its own comma without marking a change', () => {
    const dom = renderDiff(doc({ tags: ['a', 'b'] }), doc({ tags: ['a', 'b', 'c'] }));
    expect(split(dom)).to.deep.include(['      "b"', '      "b",']);
    expect(dom.querySelectorAll('.diffdel, .diffins')).to.have.lengthOf(1);
  });

  it('splits into the current and version side, with changed words marked', () => {
    const dom = renderDiff(doc({ title: 'Old title' }), doc({ title: 'New title', extra: 'x' }));
    const rows = split(dom);

    expect(rows).to.deep.include(['    "title": "Old title"', '    "title": "New title",']);
    expect(rows).to.deep.include([null, '    "extra": "x"']);
    const changed = dom.querySelector('.sc-json-line:has(del)');
    expect(changed.querySelector('del').textContent).to.equal('Old');
    expect(changed.querySelector('ins').textContent).to.equal('New');
    expect([...changed.querySelectorAll('ins.diffins')].map((el) => el.textContent)).to.deep.equal(['New']);
  });

  it('shows stored markup as text', () => {
    const dom = renderDiff(doc({ body: '<p>Old</p>' }), doc({ body: '<img src=x onerror=alert(1)>' }));
    expect(dom.querySelector('img, p')).to.be.null;
    expect(split(dom).map(([, version]) => version)).to.include('    "body": "<img src=x onerror=alert(1)>"');
  });

  it('renders a document as its JSON', () => {
    const json = doc({ title: 'Hi' });
    const dom = renderDocument(json);
    expect([...dom.children].map((line) => line.textContent))
      .to.deep.equal(JSON.stringify(json, null, 2).split('\n'));
  });

  it('highlights the JSON with Prism, also in a changed line', () => {
    const dom = renderDiff(doc({ title: 'Old', count: 1, done: true }), doc({ title: 'New words', count: 1, done: true }));
    const kinds = (kind) => [...dom.querySelectorAll(`.token.${kind}`)].map((el) => el.textContent);

    expect(kinds('property')).to.include.members(['"title"', '"count"', '"done"']);
    expect(kinds('number')).to.include('1');
    expect(kinds('boolean')).to.include('true');
    const changed = [...dom.children].find((line) => line.querySelector('del, ins'));
    expect(changed.querySelector('del .token.string').textContent).to.equal('Old');
    expect(changed.querySelector('ins .token.string').textContent).to.equal('New words');
  });
});
