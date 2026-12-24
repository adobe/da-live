import { expect } from '@esm-bundle/chai';
import { setNx, getPathPause } from '../../../scripts/utils.js';

setNx('/test/fixtures/oldnx/nx', { hostname: 'example.com' });

describe('getPathPause with an nx2 that does not pace yet', () => {
  it('Keeps a Helix 6 site Helix 6, with a pause that never starts', async () => {
    const pause = await getPathPause('/org/h6site');
    expect(pause.pausedFor()).to.equal(0);
    expect(typeof pause.onPause(() => {})).to.equal('function');
  });

  it('Keeps legacy sites legacy', async () => {
    expect(await getPathPause('/org/legacy')).to.equal(undefined);
  });
});
