import { expect } from '@esm-bundle/chai';
import '../../../setup-nx.js';
import { ingestImage } from '../../../../../blocks/form/assets/ingest.js';

const HLX6_DETAILS = { parent: '/example/site/forms', name: 'sample', hlx6: true };
const AEM_IMAGE_URL = 'https://delivery-p1-e1.adobeaemcloud.com/content/dam/hero.png';
const AEM_IMAGE_SELECTION = { href: AEM_IMAGE_URL, name: 'hero.png', alt: 'A runner at dawn' };

const allowAnySize = async () => false;

const respondWith = (contentUrl) => async () => ({
  ok: true,
  json: async () => ({ source: { contentUrl } }),
});

const imageResponse = ({ type = 'image/png', size = 4 } = {}) => async () => ({
  ok: true,
  status: 200,
  headers: new Headers({ 'content-type': type }),
  blob: async () => new Blob([new Uint8Array(size)], { type }),
});

const ingestWith = (options) => ingestImage({
  details: HLX6_DETAILS,
  selection: AEM_IMAGE_SELECTION,
  fetchAsset: imageResponse(),
  upload: respondWith('./media_abc123.png'),
  refuseOversized: allowAnySize,
  ...options,
});

describe('remote image ingestion', () => {
  let savedWarn;

  beforeEach(() => {
    savedWarn = console.warn;
    console.warn = () => {};
  });

  afterEach(() => {
    console.warn = savedWarn;
  });

  it('fetches and uploads a remote image into the Media Bus while keeping name and alt', async () => {
    const fetchedUrls = [];
    const uploads = [];

    const result = await ingestWith({
      fetchAsset: async (url) => {
        fetchedUrls.push(url);
        return imageResponse({ type: 'image/png; charset=utf-8' })();
      },
      upload: async (path, { body }) => {
        uploads.push({ path, name: body.name, type: body.type });
        return respondWith('./media_abc123.png')();
      },
    });

    expect(fetchedUrls).to.deep.equal([AEM_IMAGE_URL]);
    expect(uploads).to.deep.equal([{
      path: '/example/site/forms/.sample/hero.png',
      name: 'hero.png',
      type: 'image/png',
    }]);
    expect(result).to.deep.equal({
      href: './media_abc123.png',
      name: 'hero.png',
      alt: 'A runner at dawn',
    });
  });

  it('aligns the uploaded file extension to the fetched MIME type while keeping display name', async () => {
    const uploads = [];

    const result = await ingestWith({
      selection: { href: AEM_IMAGE_URL, name: 'Hero Banner', alt: 'Banner' },
      fetchAsset: imageResponse({ type: 'image/webp' }),
      upload: async (path, { body }) => {
        uploads.push({ path, name: body.name, type: body.type });
        return respondWith('./media_webp123.webp')();
      },
    });

    expect(uploads).to.deep.equal([{
      path: '/example/site/forms/.sample/Hero Banner.webp',
      name: 'Hero Banner.webp',
      type: 'image/webp',
    }]);
    expect(result).to.deep.equal({
      href: './media_webp123.webp',
      name: 'Hero Banner',
      alt: 'Banner',
    });
  });

  it('fails fast on network or CORS fetch errors without uploading', async () => {
    let uploads = 0;

    const result = await ingestWith({
      fetchAsset: async () => { throw new TypeError('Failed to fetch'); },
      upload: async () => {
        uploads += 1;
        return respondWith('./media_abc123.png')();
      },
    });

    expect(result).to.deep.equal({ error: 'The selected AEM image could not be fetched for upload.' });
    expect(uploads).to.equal(0);
  });

  it('fails fast on non-OK fetch status without uploading', async () => {
    let uploads = 0;

    const result = await ingestWith({
      fetchAsset: async () => ({ ok: false, status: 403 }),
      upload: async () => {
        uploads += 1;
        return respondWith('./media_abc123.png')();
      },
    });

    expect(result).to.deep.equal({ error: 'Could not fetch the selected AEM image: status 403.' });
    expect(uploads).to.equal(0);
  });

  it('fails fast when the image body cannot be read', async () => {
    let uploads = 0;

    const result = await ingestWith({
      fetchAsset: async () => ({
        ok: true,
        status: 200,
        blob: async () => { throw new Error('Stream interrupted'); },
      }),
      upload: async () => {
        uploads += 1;
        return respondWith('./media_abc123.png')();
      },
    });

    expect(result).to.deep.equal({ error: 'Could not read the selected AEM image. Try again.' });
    expect(uploads).to.equal(0);
  });

  it('fails fast on unsupported MIME types without uploading', async () => {
    let uploads = 0;

    const result = await ingestWith({
      fetchAsset: imageResponse({ type: 'text/html; charset=utf-8' }),
      upload: async () => {
        uploads += 1;
        return respondWith('./media_abc123.png')();
      },
    });

    expect(result).to.deep.equal({ error: 'The selected AEM image type is not supported for upload.' });
    expect(uploads).to.equal(0);
  });

  it('cancels without uploading when the fetched image exceeds the size limit', async () => {
    const checks = [];
    let uploads = 0;

    const result = await ingestWith({
      fetchAsset: imageResponse({ type: 'image/png', size: 12 }),
      refuseOversized: async (bytes, parentPath) => {
        checks.push({ bytes, parentPath });
        return true;
      },
      upload: async () => {
        uploads += 1;
        return respondWith('./media_abc123.png')();
      },
    });

    expect(result).to.deep.equal({ cancelled: true });
    expect(checks).to.deep.equal([{ bytes: 12, parentPath: '/example/site/forms' }]);
    expect(uploads).to.equal(0);
  });

  it('fails fast on an empty image response without uploading', async () => {
    let uploads = 0;

    const result = await ingestWith({
      fetchAsset: imageResponse({ type: 'image/png', size: 0 }),
      upload: async () => {
        uploads += 1;
        return respondWith('./media_abc123.png')();
      },
    });

    expect(result).to.deep.equal({ error: 'Could not read the selected AEM image. Try again.' });
    expect(uploads).to.equal(0);
  });

  it('returns the upload error instead of the raw AEM URL when Media Bus upload fails', async () => {
    const result = await ingestWith({ upload: async () => ({ ok: false, status: 500 }) });

    expect(result).to.deep.equal({ error: 'Upload failed with status 500.' });
  });
});
