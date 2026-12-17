import { expect } from '@esm-bundle/chai';
import sinon from 'sinon';
import '../../../setup-nx.js';
import { getNx2 } from '../../../../../scripts/utils.js';
import {
  createAssetSources,
  isExternalLinkMode,
  withMediaBusIngestion,
  withStaleGuard,
} from '../../../../../blocks/form/assets/sources.js';
import { SUPPORTED_IMAGE_TYPES } from '../../../../../blocks/shared/constants.js';

const nx2 = getNx2();
const [
  { resetMockIms },
  { setSelection },
  { setSelectorLoadResult },
] = await Promise.all([
  import(`${nx2}/utils/ims.js`),
  import(`${nx2}/utils/aem-assets/selection.js`),
  import(`${nx2}/utils/aem-assets/selector.js`),
]);

const details = { parent: '/example/site/forms', name: 'sample' };
const HLX6_DETAILS = { ...details, hlx6: true };
const HLX5_DETAILS = { ...details, hlx6: false };

const REPO_CONFIG = { repositoryId: 'author-p1-e1.adobeaemcloud.com', tierType: 'author' };
const AEM_IMAGE_URL = 'https://delivery-p1-e1.adobeaemcloud.com/content/dam/hero.png';
const AEM_IMAGE_ASSET = { name: 'hero.png', path: '/content/dam/hero.png' };
const AEM_IMAGE_SELECTION = { href: AEM_IMAGE_URL, alt: 'A runner at dawn', isImage: true };
const AEM_PDF_URL = 'https://publish-p1-e1.adobeaemcloud.com/content/dam/spec.pdf';
const AEM_PDF_ASSET = { name: 'spec.pdf', path: '/content/dam/spec.pdf' };
const AEM_PDF_SELECTION = { href: AEM_PDF_URL, isImage: false };

const isCurrent = () => true;
const labelsOf = (sources) => sources.map(({ id, label }) => ({ id, label }));

function stubAemSelection(asset, selection) {
  setSelection(selection);
  setSelectorLoadResult({
    selectors: {
      renderAssetSelector: (_panel, props) => {
        props.handleSelection([asset]);
      },
    },
  });
}

describe('form asset sources', () => {
  it('offers only Upload without an AEM repository', () => {
    expect(labelsOf(createAssetSources({ details, isCurrent }))).to.deep.equal([
      { id: 'upload', label: 'Upload' },
    ]);
  });

  it('adds AEM Assets when the site has a repository', () => {
    const sources = createAssetSources({ details, repositoryConfig: REPO_CONFIG, isCurrent });
    expect(labelsOf(sources)).to.deep.equal([
      { id: 'upload', label: 'Upload' },
      { id: 'aem-assets', label: 'AEM Assets' },
    ]);
  });

  it('lets Upload pick only Canvas image types and AEM Assets pick in its own selector', () => {
    const [upload, aem] = createAssetSources({ details, repositoryConfig: REPO_CONFIG, isCurrent });
    expect(upload.fileTypes).to.deep.equal(SUPPORTED_IMAGE_TYPES);
    expect(aem.fileTypes).to.equal(undefined);
  });

  it('limits Upload to image fields and leaves AEM Assets open to every field', () => {
    const [upload, aem] = createAssetSources({ details, repositoryConfig: REPO_CONFIG, isCurrent });
    expect(upload.assetTypes).to.deep.equal(['image']);
    expect(aem.assetTypes).to.equal(undefined);
  });

  it('cancels a result that arrives after the document changed', async () => {
    let current = true;
    const [upload] = createAssetSources({ details, isCurrent: () => current });
    const file = new File(['x'], 'song.mp3', { type: 'audio/mpeg' });
    const pending = upload.select({ file });
    current = false;
    expect(await pending).to.deep.equal({ cancelled: true });
  });

  it('detects link mode from insertAsLink and imageType', () => {
    expect(isExternalLinkMode(undefined)).to.equal(false);
    expect(isExternalLinkMode(REPO_CONFIG)).to.equal(false);
    expect(isExternalLinkMode({ ...REPO_CONFIG, insertAsLink: true })).to.equal(true);
    expect(isExternalLinkMode({ ...REPO_CONFIG, imageType: 'link' })).to.equal(true);
    expect(isExternalLinkMode({ ...REPO_CONFIG, imageType: 'editable-link' })).to.equal(true);
  });
});

describe('asset source decorators', () => {
  it('ingests uploadable selections and preserves file selections unchanged', async () => {
    const calls = [];
    const baseSource = {
      id: 'external',
      label: 'External',
      select: async ({ assetType }) => (assetType === 'image'
        ? { href: AEM_IMAGE_URL, name: 'hero.png', alt: 'A runner' }
        : { href: AEM_PDF_URL, name: 'spec.pdf' }),
    };
    const decorated = withMediaBusIngestion({
      details: HLX6_DETAILS,
      ingest: async ({ details: documentDetails, selection }) => {
        calls.push({ documentDetails, selection });
        return { href: './media_abc123.png', name: selection.name, alt: selection.alt };
      },
    })(baseSource);

    const imageResult = await decorated.select({ assetType: 'image' });
    const fileResult = await decorated.select({ assetType: 'file' });

    expect(imageResult).to.deep.equal({
      href: './media_abc123.png',
      name: 'hero.png',
      alt: 'A runner',
    });
    expect(fileResult).to.deep.equal({ href: AEM_PDF_URL, name: 'spec.pdf' });
    expect(calls).to.have.lengthOf(1);
  });

  it('cancels stale results without leaking values across document changes', async () => {
    let current = true;
    const baseSource = {
      id: 'external',
      label: 'External',
      select: async () => {
        current = false;
        return { href: AEM_IMAGE_URL };
      },
    };
    const decorated = withStaleGuard(() => current)(baseSource);

    expect(await decorated.select({ assetType: 'image' })).to.deep.equal({ cancelled: true });
  });
});

describe('Helix 6 AEM Assets source composition', () => {
  let savedWarn;
  let fetchStub;

  beforeEach(() => {
    savedWarn = console.warn;
    console.warn = () => {};
    fetchStub = sinon.stub(window, 'fetch').callsFake(async (url, opts) => {
      const target = String(url);
      if (target === AEM_IMAGE_URL) {
        return new Response(new Uint8Array([1, 2, 3, 4]), {
          status: 200,
          headers: { 'content-type': 'image/png' },
        });
      }
      if (opts?.method === 'POST' && target.includes('/.sample/hero.png')) {
        return new Response(JSON.stringify({ source: { contentUrl: './media_abc123.png' } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('', { status: 404 });
    });
  });

  afterEach(() => {
    console.warn = savedWarn;
    sinon.restore();
    setSelectorLoadResult(undefined);
    resetMockIms();
    document.querySelectorAll('.aem-selector-dialog').forEach((dialog) => dialog.remove());
  });

  it('ingests uploadable AEM images on Helix 6 when link mode is off', async () => {
    stubAemSelection(AEM_IMAGE_ASSET, AEM_IMAGE_SELECTION);
    const [, aem] = createAssetSources({
      details: HLX6_DETAILS,
      repositoryConfig: REPO_CONFIG,
      isCurrent,
    });

    const result = await aem.select({ assetType: 'image' });

    expect(result).to.deep.equal({
      href: './media_abc123.png',
      name: 'hero.png',
      alt: 'A runner at dawn',
    });
    expect(fetchStub.calledWith(AEM_IMAGE_URL)).to.equal(true);
  });

  it('keeps the raw AEM URL when link mode is enabled with insertAsLink', async () => {
    stubAemSelection(AEM_IMAGE_ASSET, AEM_IMAGE_SELECTION);
    const [, aem] = createAssetSources({
      details: HLX6_DETAILS,
      repositoryConfig: { ...REPO_CONFIG, insertAsLink: true },
      isCurrent,
    });

    const result = await aem.select({ assetType: 'image' });

    expect(result).to.deep.equal({
      href: AEM_IMAGE_URL,
      name: 'hero.png',
      alt: 'A runner at dawn',
    });
    expect(fetchStub.calledWith(AEM_IMAGE_URL)).to.equal(false);
  });

  it('keeps the raw AEM URL when link mode is enabled with imageType', async () => {
    stubAemSelection(AEM_IMAGE_ASSET, AEM_IMAGE_SELECTION);
    const [, aem] = createAssetSources({
      details: HLX6_DETAILS,
      repositoryConfig: { ...REPO_CONFIG, imageType: 'link' },
      isCurrent,
    });

    const result = await aem.select({ assetType: 'image' });

    expect(result).to.deep.equal({
      href: AEM_IMAGE_URL,
      name: 'hero.png',
      alt: 'A runner at dawn',
    });
    expect(fetchStub.calledWith(AEM_IMAGE_URL)).to.equal(false);
  });

  it('keeps the raw AEM URL for file fields on Helix 6', async () => {
    stubAemSelection(AEM_PDF_ASSET, AEM_PDF_SELECTION);
    const [, aem] = createAssetSources({
      details: HLX6_DETAILS,
      repositoryConfig: REPO_CONFIG,
      isCurrent,
    });

    const result = await aem.select({ assetType: 'file' });

    expect(result).to.deep.equal({
      href: AEM_PDF_URL,
      name: 'spec.pdf',
      alt: undefined,
    });
    expect(fetchStub.calledWith(AEM_PDF_URL)).to.equal(false);
  });

  it('keeps the raw AEM URL for image fields on Helix 5', async () => {
    stubAemSelection(AEM_IMAGE_ASSET, AEM_IMAGE_SELECTION);
    const [, aem] = createAssetSources({
      details: HLX5_DETAILS,
      repositoryConfig: REPO_CONFIG,
      isCurrent,
    });

    const result = await aem.select({ assetType: 'image' });

    expect(result).to.deep.equal({
      href: AEM_IMAGE_URL,
      name: 'hero.png',
      alt: 'A runner at dawn',
    });
    expect(fetchStub.calledWith(AEM_IMAGE_URL)).to.equal(false);
  });

  it('propagates ingestion errors instead of falling back to the raw AEM URL', async () => {
    stubAemSelection(AEM_IMAGE_ASSET, AEM_IMAGE_SELECTION);
    fetchStub.withArgs(AEM_IMAGE_URL).rejects(new TypeError('Failed to fetch'));
    const [, aem] = createAssetSources({
      details: HLX6_DETAILS,
      repositoryConfig: REPO_CONFIG,
      isCurrent,
    });

    const result = await aem.select({ assetType: 'image' });

    expect(result).to.deep.equal({ error: 'The selected AEM image could not be fetched for upload.' });
  });
});
