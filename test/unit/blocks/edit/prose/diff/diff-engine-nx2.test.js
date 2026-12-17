import { expect } from '@esm-bundle/chai';
import { setNx } from '../../../../../../scripts/utils.js';
import {
  getDiffEngine,
  hasDiffEngineFailed,
  loadDiffEngine,
} from '../../../../../../blocks/edit/prose/diff/diff-engine.js';

describe('shared da-merge bundle loading on NX2', () => {
  before(() => {
    setNx(`${window.location.origin}/test/fixtures/nx2`, { hostname: 'example.com' });
  });

  after(() => {
    setNx('/test/fixtures/nx', { hostname: 'example.com' });
  });

  it('loads the real NX1 bundle while preserving the configured origin', async () => {
    const engine = await loadDiffEngine();
    expect(engine.resolve).to.be.a('function');
    expect(engine.reviewHash).to.be.a('function');
    expect(getDiffEngine()).to.equal(engine);
    expect(hasDiffEngineFailed()).to.equal(false);
  });
});
