import { expect } from '@esm-bundle/chai';
import '../../../setup-nx.js';
import { toolPanelHost } from '../../../../../blocks/form/tool-panel/host.js';
import { formVersionAdapter } from '../../../../../blocks/form/tool-panel/versions/form-version-adapter.js';

describe('toolPanelHost', () => {
  it('offers the form outline and version history', async () => {
    const [outline, versions] = toolPanelHost.getViews();

    expect(outline.id).to.equal('outline');
    expect((await outline.load()).localName).to.equal('ew-form-outline');
    expect(versions.id).to.equal('versions');
    const panel = await versions.load();
    expect(panel.localName).to.equal('ew-canvas-versions');
    expect(panel.adapter).to.equal(formVersionAdapter);
  });
});
