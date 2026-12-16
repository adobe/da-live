import { expect } from '@esm-bundle/chai';
import '../../../setup-nx.js';
import sinon from 'sinon';
import '../../../../../blocks/form/fields/asset.js';
import { CANCELLED } from '../../../../../blocks/form/assets/constants.js';

const mounted = [];

afterEach(() => {
  sinon.restore();
  while (mounted.length) mounted.pop().remove();
});

const source = ({
  id,
  label = id,
  select = async () => CANCELLED,
  fileTypes,
  assetTypes,
}) => ({ id, label, select, fileTypes, assetTypes });

const upload = (overrides = {}) => source({ id: 'upload', label: 'Upload', fileTypes: ['image/png', 'application/pdf'], ...overrides });
const imageUpload = () => upload({ assetTypes: ['image'] });
const aem = (overrides = {}) => source({ id: 'aem-assets', label: 'AEM Assets', ...overrides });

async function mount(options = {}) {
  const field = document.createElement('ew-form-asset');
  Object.assign(field, { label: 'Hero image', assetType: 'image', sources: [upload(), aem()], previewOrigin: 'https://main--site--org.aem.page', ...options });
  document.body.append(field);
  mounted.push(field);
  await field.updateComplete;
  return field;
}

const nextTask = () => new Promise((done) => { setTimeout(done, 0); });

const settle = async (field) => {
  await nextTask();
  await field.updateComplete;
};

/**
 * Creates a source `select` that stays pending until the test resolves it.
 * @returns {{ select: () => Promise<object>, resolve: (result: object) => void }}
 */
function deferredSelect() {
  let finish;
  const select = () => new Promise((done) => { finish = done; });
  return { select, resolve: (result) => finish(result) };
}

const query = (field, selector) => field.shadowRoot.querySelector(selector);
// Finds a button by its text, or an icon button by its label.
const button = (field, name) => [...field.shadowRoot.querySelectorAll('button')]
  .find((element) => element.textContent.trim() === name || element.getAttribute('aria-label') === name);
const menu = (field) => query(field, 'nx-menu');
const option = (field, id) => query(field, `.asset-option[data-source="${id}"]`);
const box = (field) => query(field, '.asset');
const heightOf = (element) => element.getBoundingClientRect().height;
const message = (field) => query(field, '.form-field-error, .form-field-description');

function recordChanges(field) {
  const values = [];
  field.addEventListener('change', (event) => values.push(event.target.value));
  return values;
}

async function pick(field, id) {
  menu(field).dispatchEvent(new CustomEvent('select', { detail: { id } }));
  await field.updateComplete;
}

function answerFilePicker(field, file) {
  const input = query(field, '.file-input');
  sinon.stub(input, 'click').callsFake(() => {
    if (!file) {
      input.dispatchEvent(new Event('cancel'));
      return;
    }
    const transfer = new DataTransfer();
    transfer.items.add(file);
    input.files = transfer.files;
    input.dispatchEvent(new Event('change'));
  });
  return input;
}

describe('ew-form-asset', () => {
  it('shows the label and required marker', async () => {
    const field = await mount({ required: true });
    expect(query(field, 'label').textContent).to.include('Hero image');
    expect(query(field, '.form-required')).to.exist;
    expect(query(field, 'nx-dialog')).to.equal(null);
  });

  it('offers every available source in a menu of the empty field', async () => {
    const field = await mount();
    expect(menu(field).items).to.deep.equal([
      { id: 'upload', label: 'Upload', icon: 'upload' },
      { id: 'aem-assets', label: 'Browse AEM Assets', icon: 'cloud' },
    ]);
    expect(menu(field).getAttribute('placement')).to.equal('below-end');
    expect(query(field, '.asset-hint').textContent.trim()).to.equal('Drag and drop here or');
    expect(query(field, '.asset-option-label').textContent.trim()).to.equal('Select');
  });

  it('exposes the menu state on the button inside the select trigger', async () => {
    const field = await mount();
    const trigger = query(field, 'ew-form-button[slot="trigger"]');
    // The real `nx-menu` sets these on its slotted trigger.
    trigger.setAttribute('aria-haspopup', 'menu');
    trigger.setAttribute('aria-expanded', 'false');
    await trigger.updateComplete;
    const inner = trigger.shadowRoot.querySelector('button');
    expect(inner.getAttribute('aria-haspopup')).to.equal('menu');
    expect(inner.getAttribute('aria-expanded')).to.equal('false');
  });

  it('opens a single source directly', async () => {
    const select = sinon.fake.resolves(CANCELLED);
    const field = await mount({ sources: [aem({ select })] });
    expect(menu(field)).to.equal(null);
    query(field, '.asset-option').click();
    await settle(field);
    expect(select.calledOnce).to.be.true;
  });

  it('waits for sources to load without explaining anything yet', async () => {
    const field = await mount({ sources: undefined });
    expect(query(field, '.asset-empty-row')).to.exist;
    expect(query(field, '.asset-source-trigger')).to.equal(null);
    expect(message(field)).to.equal(null);
  });

  it('shows nothing to select and explains why when no source is available', async () => {
    const field = await mount({ sources: [] });
    expect(query(field, '.asset-source-trigger')).to.equal(null);
    expect(message(field).textContent).to.equal('No source is available for this field.');
  });

  it('keeps an image-only source on image fields', async () => {
    const field = await mount({ assetType: 'image', sources: [imageUpload(), aem()] });
    expect(menu(field).items.map(({ id }) => id)).to.deep.equal(['upload', 'aem-assets']);
  });

  it('hides an image-only source on file fields', async () => {
    const select = sinon.fake.resolves(CANCELLED);
    const field = await mount({ assetType: 'file', sources: [imageUpload(), aem({ select })] });
    expect(menu(field)).to.equal(null);
    query(field, '.asset-option').click();
    await settle(field);
    expect(select.calledOnce).to.be.true;
  });

  it('tells the source which asset type the field takes', async () => {
    const select = sinon.fake.resolves(CANCELLED);
    const field = await mount({ assetType: 'image', sources: [aem({ select })] });
    query(field, '.asset-option').click();
    await settle(field);
    expect(select.firstCall.args[0]).to.deep.equal({ assetType: 'image' });
  });

  it('explains that files need AEM Assets when it is not set up', async () => {
    const field = await mount({ assetType: 'file', sources: [imageUpload()] });
    expect(query(field, '.asset-source-trigger')).to.equal(null);
    expect(message(field).textContent)
      .to.equal('Files can only be selected from AEM Assets, which is not set up for this site.');
  });

  it('is 64px high as a short card and expands to the preview panel for an image', async () => {
    const field = await mount();
    expect(heightOf(box(field))).to.equal(64);
    expect(field.hasAttribute('compact')).to.be.true;
    expect(query(field, '.asset-preview')).to.equal(null);
    field.value = './media_abc.png';
    await field.updateComplete;
    expect(query(field, '.asset-file-type')).to.exist;
    expect(field.hasAttribute('compact')).to.be.false;
    expect(box(field).classList.contains('has-preview')).to.be.true;
    expect(heightOf(box(field))).to.be.greaterThan(200);
  });

  it('keeps a file field a short card with a file icon, even for an image', async () => {
    const field = await mount({ assetType: 'file', value: './media_abc.png' });
    expect(query(field, '.asset-preview-icon')).to.exist;
    expect(query(field, '.asset-preview img')).to.equal(null);
    expect(box(field).classList.contains('has-preview')).to.be.false;
    expect(heightOf(box(field))).to.equal(64);
    expect(query(field, '.asset-preview').getBoundingClientRect().width).to.equal(28);
    expect(query(field, '.asset-url').textContent).to.equal('media_abc.png');
    expect(query(field, '.asset-url').title).to.equal('https://main--site--org.aem.page/media_abc.png');
  });

  it('keeps an image field a short card while its value has an error', async () => {
    const field = await mount({ value: 'not a url', error: 'The source is not valid.' });
    expect(query(field, '.asset-preview-icon')).to.exist;
    expect(box(field).classList.contains('has-preview')).to.be.false;
    expect(heightOf(box(field))).to.equal(64);
  });

  it('shows a generic file label in the panel when the picked image name has no extension', async () => {
    const select = sinon.fake.resolves({ href: 'https://x.test/hero.png', name: 'Hero' });
    const field = await mount({ sources: [aem({ select })] });
    query(field, '.asset-option').click();
    await settle(field);
    expect(query(field, '.asset-file-type').textContent).to.equal('file');
  });

  it('collapses to the short card when an image preview fails to load', async () => {
    const field = await mount({ value: 'https://x.test/missing.png' });
    const img = query(field, '.asset-preview img');
    await new Promise((resolve) => { img.addEventListener('error', resolve, { once: true }); });
    await field.updateComplete;
    expect(query(field, '.asset-preview img')).to.equal(null);
    expect(query(field, '.asset-preview-icon')).to.exist;
    expect(heightOf(box(field))).to.equal(64);
    expect(query(field, '.asset-url').textContent).to.equal('missing.png');
  });

  it('requests no preview before the preview origin is known', async () => {
    const field = await mount({ value: 'https://x.test/photo.png', previewOrigin: undefined });
    const before = query(field, '.asset-preview img');
    field.previewOrigin = 'https://main--site--org.aem.page';
    await field.updateComplete;
    expect(before).to.equal(null);
    expect(query(field, '.asset-preview img').getAttribute('src')).to.equal('https://x.test/photo.png');
  });

  it('shows the stored URL with Copy, Replace and Remove as icons in the row', async () => {
    const field = await mount({ assetType: 'file', value: 'https://x.test/files/data%20sheet.pdf' });
    const row = query(field, '.asset-row');
    expect(query(field, '.asset-url').textContent).to.equal('data sheet.pdf');
    expect(query(field, '.asset-url').title).to.equal('https://x.test/files/data sheet.pdf');
    expect(menu(field).querySelector('[slot="trigger"]').getAttribute('aria-label')).to.equal('Replace');
    expect(row.contains(menu(field))).to.be.true;
    expect(row.contains(button(field, 'Remove'))).to.be.true;
    expect(row.contains(query(field, '.asset-copy'))).to.be.true;
  });

  it('keeps the actions in the row below an image preview', async () => {
    const field = await mount({ value: './media_abc.png' });
    const row = query(field, '.asset-row');
    expect(query(field, '.asset-preview')).to.exist;
    expect(row.contains(menu(field))).to.be.true;
    expect(row.contains(button(field, 'Remove'))).to.be.true;
    expect(row.contains(query(field, '.asset-copy'))).to.be.true;
  });

  it('offers only the select action in an empty field', async () => {
    const field = await mount();
    expect(button(field, 'Replace')).to.equal(undefined);
    expect(button(field, 'Remove')).to.equal(undefined);
    expect(query(field, '.asset-copy')).to.equal(null);
  });

  it('shows the file name of an image, with the whole URL as its title', async () => {
    const href = `https://content.da.live/${'org/site/players/'.repeat(4)}.sample/racket.jpg`;
    const field = await mount({ value: href });
    const url = query(field, '.asset-url');
    expect(url.textContent).to.equal('racket.jpg');
    expect(url.title).to.equal(href);
    expect(query(field, '.asset-url-base')).to.equal(null);
  });

  it('shows the whole text of a value that has no file name', async () => {
    const field = await mount({ value: 'https://x.test/folder/' });
    expect(query(field, '.asset-url').textContent).to.equal('https://x.test/folder/');
  });

  it('keeps the URL before a query without a file name', async () => {
    const field = await mount({ value: 'https://x.test/folder/?v=1' });
    expect(query(field, '.asset-url').textContent).to.equal('https://x.test/folder/?v=1');
  });

  it('shows the file name with its delivery query, and the URL when there is no extension', async () => {
    const field = await mount({ value: 'https://x.test/as/hero.webp?preferwebp=true' });
    expect(query(field, '.asset-url').textContent).to.equal('hero.webp?preferwebp=true');
    expect(query(field, '.asset-url-tail').textContent).to.equal('.webp');
    expect(query(field, '.asset-url-query').textContent).to.equal('?preferwebp=true');
    field.value = 'https://x.test/is/image/acme/hero';
    await field.updateComplete;
    expect(query(field, '.asset-url').textContent).to.equal('https://x.test/is/image/acme/hero');
  });

  it('shows only the file name on a file field and keeps its extension visible when cut', async () => {
    const longName = `${'very-long-file-name-'.repeat(10)}final.pdf`;
    const href = `https://x.test/${'folder/'.repeat(10)}${longName}`;
    const field = await mount({ assetType: 'file', value: href });
    const url = query(field, '.asset-url');
    const stem = query(field, '.asset-url-stem');
    const tail = query(field, '.asset-url-tail');
    expect(url.textContent).to.equal(longName);
    expect(url.title).to.equal(href);
    expect(query(field, '.asset-url-base')).to.equal(null);
    expect(stem.scrollWidth).to.be.greaterThan(stem.clientWidth);
    expect(tail.textContent).to.equal('.pdf');
    expect(tail.getBoundingClientRect().right).to.be.at.most(url.getBoundingClientRect().right);
    expect(url.getBoundingClientRect().right)
      .to.be.at.most(query(field, '.asset-actions').getBoundingClientRect().left);
  });

  it('shows an AEM video player URL cut in its path, with the player name visible', async () => {
    const player = `https://delivery-p1-e1.adobeaemcloud.com/adobe/assets/urn:aaid:aem:${'a1b2'.repeat(9)}/play`;
    const field = await mount({ assetType: 'file', value: player });
    const url = query(field, '.asset-url');
    const stem = query(field, '.asset-url-stem');
    expect(url.textContent).to.equal(player);
    expect(url.title).to.equal(player);
    expect(stem.textContent).to.equal('play');
    expect(stem.getBoundingClientRect().right).to.be.at.most(url.getBoundingClientRect().right);
  });

  it('previews an image only after it has loaded', async () => {
    const href = `${window.location.origin}/img/favicons/favicon-180.png`;
    const field = await mount({ value: href });
    const img = query(field, '.asset-preview img');
    expect(img.getAttribute('src')).to.equal(href);
    expect(img.classList.contains('is-loaded')).to.be.false;
    await new Promise((resolve) => { img.addEventListener('load', resolve, { once: true }); });
    await field.updateComplete;
    expect(img.classList.contains('is-loaded')).to.be.true;
    const imgBox = img.getBoundingClientRect();
    const previewBox = query(field, '.asset-preview').getBoundingClientRect();
    expect([imgBox.width, imgBox.height]).to.deep.equal([previewBox.width, previewBox.height]);
  });

  it('resolves Media Bus previews against the preview origin once it is known', async () => {
    const field = await mount({ value: './media_a.png', previewOrigin: undefined });
    expect(query(field, '.asset-preview img')).to.equal(null);
    field.previewOrigin = 'https://main--site--example.preview.da.live';
    await field.updateComplete;
    expect(query(field, '.asset-preview img').getAttribute('src'))
      .to.equal('https://main--site--example.preview.da.live/media_a.png');
  });

  it('renders a Media Bus preview immediately after local upload', async () => {
    const previewOrigin = 'https://main--site--example.preview.da.live';
    const png = new File(['png'], 'hero.png', { type: 'image/png' });
    const select = sinon.fake.resolves({
      href: './media_upload1.png#width=1672&height=941',
      name: 'hero.png',
    });
    const field = await mount({ previewOrigin, sources: [upload({ select })] });
    answerFilePicker(field, png);

    query(field, '.asset-option').click();
    await settle(field);

    expect(field.value).to.equal('./media_upload1.png#width=1672&height=941');
    expect(query(field, '.asset-preview img').getAttribute('src'))
      .to.equal(`${previewOrigin}/media_upload1.png#width=1672&height=941`);
    expect(query(field, '.asset-url').textContent).to.equal('media_upload1.png');
    expect(query(field, '.asset-url').title)
      .to.equal('https://main--site--example.aem.page/media_upload1.png');
  });

  it('renders a Media Bus preview immediately after non-link AEM Assets selection', async () => {
    const previewOrigin = 'https://main--site--example.preview.da.live';
    const select = sinon.fake.resolves({
      href: './media_aem1.webp#width=1200&height=630',
      name: 'hero.webp',
      alt: 'A runner at dawn',
    });
    const field = await mount({
      acceptsAltText: true,
      previewOrigin,
      sources: [aem({ select })],
    });

    query(field, '.asset-option').click();
    await settle(field);

    expect(field.value).to.equal('./media_aem1.webp#width=1200&height=630');
    expect(field.altText).to.equal('A runner at dawn');
    expect(query(field, '.asset-preview img').getAttribute('src'))
      .to.equal(`${previewOrigin}/media_aem1.webp#width=1200&height=630`);
    expect(query(field, '.asset-url').textContent).to.equal('media_aem1.webp');
    expect(query(field, '.asset-url').title)
      .to.equal('https://main--site--example.aem.page/media_aem1.webp');
  });

  it('omits Media Bus dimension fragments from the row and exposes the .aem.page URL on hover and copy', async () => {
    const previewOrigin = 'https://main--site--example.preview.da.live';
    const writeText = sinon.stub(navigator.clipboard, 'writeText').resolves();
    const field = await mount({
      previewOrigin,
      value: './media_1a3609ab.png#width=1672&height=941',
    });

    const url = query(field, '.asset-url');
    query(field, '.asset-copy').click();
    await settle(field);

    expect(url.textContent).to.equal('media_1a3609ab.png');
    expect(url.title).to.equal('https://main--site--example.aem.page/media_1a3609ab.png');
    expect(writeText.calledOnceWith('https://main--site--example.aem.page/media_1a3609ab.png'))
      .to.be.true;
  });

  it('uploads the picked file and announces the new value with a change event', async () => {
    const pdf = new File(['%PDF'], 'spec.pdf', { type: 'application/pdf' });
    const select = sinon.fake.resolves({ href: 'https://x.test/spec.pdf', name: 'spec.pdf' });
    const field = await mount({ sources: [upload({ select })] });
    const input = answerFilePicker(field, pdf);
    const changes = recordChanges(field);

    query(field, '.asset-option').click();
    await settle(field);

    expect(input.accept).to.equal('image/png,application/pdf');
    expect(select.calledOnceWith(sinon.match({ file: pdf }))).to.be.true;
    expect(changes).to.deep.equal(['https://x.test/spec.pdf']);
    expect(query(field, '.asset-url').textContent).to.equal('spec.pdf');
  });

  describe('drop zone', () => {
    const png = () => new File(['png'], 'hero.png', { type: 'image/png' });

    function drag(field, type, files = [png()]) {
      const transfer = new DataTransfer();
      files.forEach((file) => transfer.items.add(file));
      const init = { dataTransfer: transfer, bubbles: true, cancelable: true, composed: true };
      const event = new DragEvent(type, init);
      box(field).dispatchEvent(event);
      return event;
    }

    it('highlights the field while a file is dragged over it and clears it on leave', async () => {
      const field = await mount();
      expect(drag(field, 'dragover').defaultPrevented).to.be.true;
      await field.updateComplete;
      expect(box(field).classList.contains('is-dragging')).to.be.true;
      drag(field, 'dragleave');
      await field.updateComplete;
      expect(box(field).classList.contains('is-dragging')).to.be.false;
    });

    it('uploads a dropped file without opening the file picker', async () => {
      const file = png();
      const select = sinon.fake.resolves({ href: 'https://x.test/hero.png', name: 'hero.png' });
      const field = await mount({ sources: [upload({ select }), aem()] });
      const input = answerFilePicker(field, undefined);
      const changes = recordChanges(field);

      drag(field, 'drop', [file]);
      await settle(field);

      expect(input.click.called).to.be.false;
      expect(select.calledOnceWith(sinon.match({ file }))).to.be.true;
      expect(changes).to.deep.equal(['https://x.test/hero.png']);
      expect(box(field).classList.contains('is-dragging')).to.be.false;
    });

    it('replaces the value of a filled field', async () => {
      const select = sinon.fake.resolves({ href: 'https://x.test/new.png', name: 'new.png' });
      const field = await mount({ value: 'https://x.test/old.png', sources: [upload({ select })] });
      drag(field, 'drop');
      await settle(field);
      expect(field.value).to.equal('https://x.test/new.png');
    });

    it('shows the error of the upload source for a dropped file it refuses', async () => {
      const select = sinon.fake.resolves({ error: 'This file type is not supported.' });
      const field = await mount({ sources: [upload({ select })] });
      drag(field, 'drop');
      await settle(field);
      expect(message(field).textContent).to.equal('This file type is not supported.');
      expect(field.value).to.not.be.ok;
    });

    it('ignores drags that carry no files', async () => {
      const field = await mount();
      const event = new DragEvent('dragover', { dataTransfer: new DataTransfer(), bubbles: true, cancelable: true });
      box(field).dispatchEvent(event);
      expect(event.defaultPrevented).to.be.false;
    });

    it('offers no drop on read-only fields', async () => {
      const field = await mount({ disabled: true });
      expect(drag(field, 'dragover').defaultPrevented).to.be.false;
    });

    it('offers no drop without an upload source', async () => {
      const field = await mount({ sources: [aem()] });
      expect(query(field, '.asset-hint')).to.equal(null);
      expect(drag(field, 'dragover').defaultPrevented).to.be.false;
    });

    it('offers no drop while a selection is pending', async () => {
      const { select, resolve } = deferredSelect();
      const field = await mount({ sources: [upload({ select })] });
      drag(field, 'drop');
      await field.updateComplete;
      expect(drag(field, 'dragover').defaultPrevented).to.be.false;

      resolve(CANCELLED);
      await settle(field);
    });

    it('marks only the fields that take drops with a dashed card', async () => {
      const droppable = await mount();
      const noUpload = await mount({ sources: [aem()] });
      const readOnly = await mount({ disabled: true });
      expect(box(droppable).classList.contains('accepts-drop')).to.be.true;
      expect(box(noUpload).classList.contains('accepts-drop')).to.be.false;
      expect(box(readOnly).classList.contains('accepts-drop')).to.be.false;
    });
  });

  it('does nothing when the file picker is cancelled', async () => {
    const select = sinon.fake.resolves(CANCELLED);
    const field = await mount({ sources: [upload({ select })] });
    answerFilePicker(field, undefined);
    const changes = recordChanges(field);
    query(field, '.asset-option').click();
    await settle(field);
    expect(select.called).to.be.false;
    expect(changes).to.deep.equal([]);
    expect(query(field, '[role="alert"]')).to.equal(null);
  });

  it('commits only a finished result and disables the actions meanwhile', async () => {
    const { select: pendingSelect, resolve } = deferredSelect();
    const field = await mount({
      value: './media_old.png',
      sources: [upload(), aem({ select: pendingSelect })],
    });
    const changes = recordChanges(field);
    await pick(field, 'aem-assets');
    expect(field.value).to.equal('./media_old.png');
    expect(button(field, 'Replace').disabled).to.be.true;
    expect(button(field, 'Remove').disabled).to.be.true;
    expect(button(field, 'Copy URL').disabled).to.be.false;

    resolve({ href: 'https://x.test/new.pdf', name: 'new.pdf' });
    await settle(field);
    expect(changes).to.deep.equal(['https://x.test/new.pdf']);
  });

  it('announces progress from a status outside the buttons and the busy group', async () => {
    const { select: pendingSelect, resolve } = deferredSelect();
    const field = await mount({ sources: [upload(), aem({ select: pendingSelect })] });
    const status = query(field, '[role="status"]');
    expect(status.textContent).to.equal('');
    await pick(field, 'aem-assets');

    expect(field.shadowRoot.querySelectorAll('[role="status"]')).to.have.lengthOf(1);
    expect(query(field, '[role="status"]')).to.equal(status);
    expect(status.textContent).to.equal('Adding asset');
    expect(status.closest('button, [aria-busy]')).to.equal(null);

    resolve(CANCELLED);
    await settle(field);
    expect(status.textContent).to.equal('');
  });

  it('disables the chosen option and shows a spinner while its selection is pending', async () => {
    const { select: pendingSelect, resolve } = deferredSelect();
    const field = await mount({ sources: [aem({ select: pendingSelect })] });
    expect(query(field, '.nx-loading-spinner')).to.equal(null);
    option(field, 'aem-assets').click();
    await field.updateComplete;
    expect(option(field, 'aem-assets').disabled).to.be.true;
    expect(option(field, 'aem-assets').querySelector('.nx-loading-spinner')).to.exist;
    // The label stays a direct child, so the button keeps its slotted icon styles.
    expect(option(field, 'aem-assets').querySelector(':scope > .asset-option-label')).to.exist;
    expect(box(field).getAttribute('aria-busy')).to.equal('true');

    resolve(CANCELLED);
    await settle(field);
    expect(option(field, 'aem-assets').disabled).to.be.false;
    expect(query(field, '.nx-loading-spinner')).to.equal(null);
  });

  it('shows a spinner on the replace button of a filled field while it is pending', async () => {
    const { select: pendingSelect, resolve } = deferredSelect();
    const field = await mount({
      value: 'https://x.test/old.png',
      sources: [upload(), aem({ select: pendingSelect })],
    });
    await pick(field, 'aem-assets');
    expect(button(field, 'Replace').querySelector('.nx-loading-spinner')).to.exist;

    resolve(CANCELLED);
    await settle(field);
    expect(query(field, '.nx-loading-spinner')).to.equal(null);
  });

  it('keeps the old value when a source cancels, reports an error or throws', async () => {
    const outcomes = [CANCELLED, { error: 'Asset unavailable' }, new Error('Network down')];
    const field = await mount({ value: 'https://x.test/old.png' });
    const changes = recordChanges(field);
    const messages = [];
    // eslint-disable-next-line no-restricted-syntax
    for (const outcome of outcomes) {
      field.sources = [upload(), aem({
        select: async () => {
          if (outcome instanceof Error) {
            throw outcome;
          }
          return outcome;
        },
      })];
      // eslint-disable-next-line no-await-in-loop
      await field.updateComplete;
      // eslint-disable-next-line no-await-in-loop
      await pick(field, 'aem-assets');
      // eslint-disable-next-line no-await-in-loop
      await settle(field);
      messages.push(query(field, '[role="alert"]')?.textContent);
    }
    expect(messages).to.deep.equal([undefined, 'Asset unavailable', 'Network down']);
    expect(changes).to.deep.equal([]);
    expect(field.value).to.equal('https://x.test/old.png');
  });

  it('rejects a result without a usable URL', async () => {
    const field = await mount({ sources: [aem({ select: async () => ({ name: 'hero.png' }) })] });
    query(field, '.asset-option').click();
    await settle(field);
    expect(query(field, '[role="alert"]').textContent).to.equal('The selected file did not return a usable URL.');
    expect(field.value).to.equal(undefined);
  });

  it('forgets an in-flight selection and its details when the value changes from outside', async () => {
    const { select: pendingSelect, resolve } = deferredSelect();
    const field = await mount({ sources: [aem({ select: pendingSelect })] });
    const changes = recordChanges(field);
    query(field, '.asset-option').click();
    await field.updateComplete;

    field.value = 'https://x.test/moved-item.pdf';
    await field.updateComplete;
    resolve({ href: 'https://x.test/late.png', name: 'late.png' });
    await settle(field);

    expect(changes).to.deep.equal([]);
    expect(field.value).to.equal('https://x.test/moved-item.pdf');
    expect(query(field, '.asset-url').textContent).to.equal('moved-item.pdf');
  });

  it('asks for confirmation and keeps the value on Cancel', async () => {
    const field = await mount({ value: './media_abc.png' });
    const focus = sinon.spy(query(field, '.asset-remove'), 'focus');
    const changes = recordChanges(field);
    button(field, 'Remove').click();
    await field.updateComplete;
    const dialog = query(field, 'nx-dialog');
    expect(dialog.title).to.equal('Remove asset?');
    expect(dialog.textContent).to.include('The asset will be removed from this field.');

    button(field, 'Cancel').click();
    await field.updateComplete;
    expect(query(field, 'nx-dialog')).to.equal(null);
    expect(changes).to.deep.equal([]);
    expect(focus.calledOnce).to.be.true;
  });

  it('calls every selection an asset when confirming removal', async () => {
    const values = ['https://x.test/spec.pdf', 'https://cdn.example.com/clip.mp4'];
    const titles = await Promise.all(values.map(async (value) => {
      const field = await mount({ value });
      button(field, 'Remove').click();
      await field.updateComplete;
      return query(field, 'nx-dialog').title;
    }));
    expect(titles).to.deep.equal(['Remove asset?', 'Remove asset?']);
  });

  it('removes only the field reference after confirmation', async () => {
    const field = await mount({ value: './media_abc.png' });
    const changes = recordChanges(field);
    button(field, 'Remove').click();
    await field.updateComplete;
    query(field, '.asset-remove-confirm').click();
    await settle(field);
    expect(query(field, 'nx-dialog')).to.equal(null);
    expect(changes).to.deep.equal([undefined]);
    expect(query(field, '.asset-empty-row')).to.exist;
    expect(field.shadowRoot.activeElement).to.equal(query(field, '.asset-source-trigger'));
  });

  describe('alt text', () => {
    const altButton = (field) => button(field, 'Edit alt text');
    const altDialog = (field) => query(field, '.asset-alt-dialog');
    const altDialogInput = (field) => query(field, '#asset-alt-input');

    async function openAltDialog(field) {
      altButton(field).click();
      await field.updateComplete;
      await altDialog(field).updateComplete;
    }

    it('offers an edit alt text button once an asset is set, if the field accepts alt text', async () => {
      const empty = await mount({ acceptsAltText: true });
      const without = await mount({ value: './media_abc.png' });
      const image = await mount({ acceptsAltText: true, value: './media_abc.png', altText: 'A hero' });
      expect(altButton(empty)).to.equal(undefined);
      expect(altButton(without)).to.equal(undefined);
      expect(altButton(image)).to.exist;
      expect(altDialog(image)).to.equal(null);
    });

    it('offers alt text whatever the file looks like', async () => {
      const field = await mount({ acceptsAltText: true, value: 'https://x.test/render?id=1' });
      expect(altButton(field)).to.exist;
    });

    it('says that a required alt text is missing', async () => {
      const field = await mount({ acceptsAltText: true, value: './media_abc.png', altRequired: true, altError: 'This field is required.' });
      expect(query(field, '.form-field-error').textContent)
        .to.equal('Alt text is required.');
      expect(query(field, '.form-field').classList.contains('has-error')).to.equal(true);
      await openAltDialog(field);
      expect(query(field, '.asset-alt-form .form-required')).to.exist;
    });

    it('shows other alt text errors as they are', async () => {
      const field = await mount({ acceptsAltText: true, value: './media_abc.png', altText: 'A hero', altError: 'Too long.' });
      expect(query(field, '.form-field-error').textContent).to.equal('Too long.');
    });

    it('edits the alt text in a dialog and saves it as a change', async () => {
      const field = await mount({ acceptsAltText: true, value: './media_abc.png', altText: 'A hero' });
      const changes = recordChanges(field);
      await openAltDialog(field);
      expect(altDialog(field).title).to.equal('Edit alt text');
      expect(altDialogInput(field).value).to.equal('A hero');
      altDialogInput(field).value = '  A runner at dawn  ';
      query(field, '.asset-alt-save').click();
      await settle(field);
      expect(field.altText).to.equal('A runner at dawn');
      expect(changes).to.deep.equal(['./media_abc.png']);
      expect(altDialog(field)).to.equal(null);
      expect(field.shadowRoot.activeElement).to.equal(altButton(field));
    });

    it('keeps the alt text when the dialog is cancelled', async () => {
      const field = await mount({ acceptsAltText: true, value: './media_abc.png', altText: 'A hero' });
      const changes = recordChanges(field);
      await openAltDialog(field);
      altDialogInput(field).value = 'Something else';
      button(field, 'Cancel').click();
      await settle(field);
      expect(field.altText).to.equal('A hero');
      expect(changes).to.deep.equal([]);
      expect(altDialog(field)).to.equal(null);
    });

    it('clears the alt text when it is saved empty', async () => {
      const field = await mount({ acceptsAltText: true, value: './media_abc.png', altText: 'A hero' });
      await openAltDialog(field);
      altDialogInput(field).value = '   ';
      query(field, '.asset-alt-save').click();
      await settle(field);
      expect(field.altText).to.equal(undefined);
    });

    it('does not edit the alt text of a read-only field', async () => {
      const field = await mount({ acceptsAltText: true, value: './media_abc.png', altText: 'A hero', disabled: true });
      expect(altButton(field).disabled).to.equal(true);
    });

    it('takes the alt text of a selected image from its source', async () => {
      const select = sinon.fake.resolves({ href: './media_new.png', name: 'new.png', alt: 'A runner' });
      const field = await mount({ acceptsAltText: true, sources: [aem({ select })] });
      query(field, '.asset-option').click();
      await settle(field);
      expect(field.altText).to.equal('A runner');
    });

    it('drops the old alt text when the image is replaced by one without', async () => {
      const select = sinon.fake.resolves({ href: './media_new.png', name: 'new.png' });
      const field = await mount({ acceptsAltText: true, value: './media_old.png', altText: 'The old image', sources: [upload({ select })] });
      answerFilePicker(field, new File(['x'], 'new.png', { type: 'image/png' }));
      button(field, 'Replace').click();
      await settle(field);
      expect(field.value).to.equal('./media_new.png');
      expect(field.altText).to.equal(undefined);
    });

    it('takes no alt text on a field without it, such as a file field', async () => {
      const select = sinon.fake.resolves({ href: './media_new.png', name: 'new.png', alt: 'A runner' });
      const field = await mount({ sources: [aem({ select })] });
      query(field, '.asset-option').click();
      await settle(field);
      expect(field.altText).to.equal(undefined);
    });

    it('clears the alt text when the asset is removed', async () => {
      const field = await mount({ acceptsAltText: true, value: './media_abc.png', altText: 'A hero' });
      button(field, 'Remove').click();
      await field.updateComplete;
      query(field, '.asset-remove-confirm').click();
      await settle(field);
      expect(field.altText ?? '').to.equal('');
      expect(altButton(field)).to.equal(undefined);
    });
  });

  describe('copying the URL', () => {
    const copyButton = (field) => query(field, '.asset-copy');

    it('offers no copy button without a value', async () => {
      const field = await mount();
      expect(copyButton(field)).to.equal(null);
    });

    it('copies the stored URL and confirms it until the pointer leaves', async () => {
      const writeText = sinon.stub(navigator.clipboard, 'writeText').resolves();
      const field = await mount({ value: 'https://x.test/files/spec.pdf' });

      copyButton(field).click();
      await settle(field);
      expect(writeText.calledOnceWith('https://x.test/files/spec.pdf')).to.be.true;
      expect(copyButton(field).getAttribute('aria-label')).to.equal('URL copied');
      expect(query(field, '.asset-status').textContent).to.equal('URL copied');

      copyButton(field).dispatchEvent(new PointerEvent('pointerleave'));
      await field.updateComplete;
      expect(copyButton(field).getAttribute('aria-label')).to.equal('Copy URL');
      expect(query(field, '.asset-status').textContent).to.equal('');
    });

    it('keeps the hidden status inside the field, so it cannot stretch an outer scroll area', async () => {
      const field = await mount({ value: 'https://x.test/files/spec.pdf' });
      expect(query(field, '.asset-status').offsetParent?.localName).to.equal('ew-form-asset');
    });

    it('drops the confirmation when focus leaves the button', async () => {
      sinon.stub(navigator.clipboard, 'writeText').resolves();
      const field = await mount({ value: 'https://x.test/files/spec.pdf' });
      copyButton(field).click();
      await settle(field);
      copyButton(field).dispatchEvent(new FocusEvent('blur'));
      await field.updateComplete;
      expect(copyButton(field).getAttribute('aria-label')).to.equal('Copy URL');
    });

    it('stays unconfirmed when the clipboard is unavailable', async () => {
      sinon.stub(navigator.clipboard, 'writeText').rejects(new Error('denied'));
      const field = await mount({ value: 'https://x.test/files/spec.pdf' });
      copyButton(field).click();
      await settle(field);
      expect(copyButton(field).getAttribute('aria-label')).to.equal('Copy URL');
    });

    it('drops the confirmation when the value changes', async () => {
      sinon.stub(navigator.clipboard, 'writeText').resolves();
      const field = await mount({ value: 'https://x.test/files/spec.pdf' });
      copyButton(field).click();
      await settle(field);
      field.value = 'https://x.test/files/other.pdf';
      await field.updateComplete;
      expect(copyButton(field).getAttribute('aria-label')).to.equal('Copy URL');
    });

    it('stays available in a read-only field', async () => {
      const field = await mount({ value: './media_abc.png', disabled: true });
      expect(copyButton(field).disabled).to.be.false;
    });
  });

  it('disables changes but shows a saved value and validation message when readonly', async () => {
    const field = await mount({ value: './media_abc.png', disabled: true, error: 'Required' });
    expect(menu(field).querySelector('[slot="trigger"]').disabled).to.be.true;
    expect(button(field, 'Remove').disabled).to.be.true;
    expect(query(field, '.form-field-error').textContent).to.equal('Required');
  });

  it('ignores a selection that finishes after the field is disconnected', async () => {
    const { select: pendingSelect, resolve } = deferredSelect();
    const field = await mount({ sources: [aem({ select: pendingSelect })] });
    const changes = recordChanges(field);
    query(field, '.asset-option').click();
    field.remove();
    resolve({ href: './media_late.png' });
    await nextTask();
    expect(changes).to.deep.equal([]);
  });
});
