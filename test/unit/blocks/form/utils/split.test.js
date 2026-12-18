import { expect } from '@esm-bundle/chai';
import { SPLIT, loadSplit, saveSplit, splitAfterKey, splitAtPointer } from '../../../../../blocks/form/utils/split.js';

const memoryStorage = () => {
  const values = new Map();
  return { getItem: (k) => values.get(k) ?? null, setItem: (k, v) => values.set(k, v) };
};

describe('form split', () => {
  it('follows the pointer within the usable range', () => {
    const rect = { left: 100, width: 1000 };
    expect(splitAtPointer(400, rect)).to.equal(30);
    expect(splitAtPointer(155.4, rect)).to.equal(SPLIT.min);
    expect(splitAtPointer(120, rect)).to.equal(SPLIT.min);
    expect(splitAtPointer(1090, rect)).to.equal(SPLIT.max);
  });

  it('resizes with the separator keys and ignores others', () => {
    expect(splitAfterKey('ArrowLeft', 50)).to.equal(45);
    expect(splitAfterKey('ArrowLeft', 27)).to.equal(SPLIT.min);
    expect(splitAfterKey('ArrowRight', 78)).to.equal(SPLIT.max);
    expect(splitAfterKey('Home', 50)).to.equal(SPLIT.min);
    expect(splitAfterKey('End', 50)).to.equal(SPLIT.max);
    expect(splitAfterKey('Enter', 30)).to.equal(SPLIT.initial);
    expect(splitAfterKey('a', 50)).to.equal(null);
  });

  it('remembers the width and survives bad or blocked storage', () => {
    const storage = memoryStorage();
    expect(loadSplit(storage)).to.equal(SPLIT.initial);
    saveSplit(35, storage);
    expect(loadSplit(storage)).to.equal(35);
    storage.setItem('ew-form-split', '999');
    expect(loadSplit(storage)).to.equal(SPLIT.max);
    const fail = () => { throw new Error('blocked'); };
    const blocked = { getItem: fail, setItem: fail };
    expect(loadSplit(blocked)).to.equal(SPLIT.initial);
    expect(() => saveSplit(40, blocked)).not.to.throw();
  });
});
