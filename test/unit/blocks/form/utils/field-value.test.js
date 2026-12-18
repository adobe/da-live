import { expect } from '@esm-bundle/chai';
import { fieldValue, isLeafField, sameValue } from '../../../../../blocks/form/utils/field-value.js';

describe('field-value', () => {
  it('knows which nodes are single fields', () => {
    expect(isLeafField({ kind: 'string' })).to.equal(true);
    expect(isLeafField({ kind: 'integer' })).to.equal(true);
    expect(isLeafField({ kind: 'object', sharedSchemaName: 'image' })).to.equal(true);
    expect(isLeafField({ kind: 'object' })).to.equal(false);
    expect(isLeafField({ kind: 'array' })).to.equal(false);
    expect(isLeafField({ kind: 'unsupported' })).to.equal(false);
  });

  it('checks a value against the field and clears with null or an empty string', () => {
    expect(fieldValue({ kind: 'string' }, 'a')).to.deep.equal({ value: 'a' });
    expect(fieldValue({ kind: 'string' }, '')).to.deep.equal({ value: undefined });
    expect(fieldValue({ kind: 'number' }, null)).to.deep.equal({ value: undefined });
    expect(fieldValue({ kind: 'string' }, 1)).to.deep.equal({ error: 'invalid' });
    expect(fieldValue({ kind: 'integer' }, 1.5)).to.deep.equal({ error: 'invalid' });
    expect(fieldValue({ kind: 'number' }, 1.5)).to.deep.equal({ value: 1.5 });
    expect(fieldValue({ kind: 'number' }, Infinity)).to.deep.equal({ error: 'invalid' });
    expect(fieldValue({ kind: 'boolean' }, 'true')).to.deep.equal({ error: 'invalid' });
    expect(fieldValue({ kind: 'string', enumValues: ['a', 'b'] }, 'c')).to.deep.equal({ error: 'invalid' });
    expect(fieldValue({ kind: 'string', enumValues: ['a', 'b'] }, 'b')).to.deep.equal({ value: 'b' });
  });

  it('takes an asset with a source and an optional alt text', () => {
    const asset = { kind: 'object', sharedSchemaName: 'image' };
    expect(fieldValue(asset, { src: '/a.png', alt: 'A' })).to.deep.equal({ value: { src: '/a.png', alt: 'A' } });
    expect(fieldValue(asset, { src: '/a.png', alt: '' })).to.deep.equal({ value: { src: '/a.png' } });
    expect(fieldValue(asset, { src: '' })).to.deep.equal({ error: 'invalid' });
    expect(fieldValue(asset, { src: '/a.png', title: 'x' })).to.deep.equal({ error: 'invalid' });
  });

  it('compares JSON values, treating empty values alike', () => {
    expect(sameValue(undefined, null)).to.equal(true);
    expect(sameValue('', undefined)).to.equal(true);
    expect(sameValue({ src: 'a', alt: undefined }, { src: 'a' })).to.equal(true);
    expect(sameValue({ src: 'a' }, { src: 'b' })).to.equal(false);
    expect(sameValue(['a'], ['a'])).to.equal(true);
    expect(sameValue(0, '')).to.equal(false);
  });
});
