import { expect } from '@esm-bundle/chai';
import { setNx } from '../../../../../scripts/utils.js';

const nextFrame = () => new Promise((r) => { setTimeout(r, 0); });

describe('da-link-dialog', () => {
  before(async () => {
    setNx('/test/fixtures/nx', { hostname: 'example.com' });
    await import('../../../../../blocks/shared/da-link-dialog/da-link-dialog.js');
  });

  let el;

  afterEach(() => {
    el?.remove();
    el = null;
  });

  async function mount(props = {}) {
    el = document.createElement('da-link-dialog');
    Object.assign(el, props);
    document.body.appendChild(el);
    await el.updateComplete;
    await nextFrame();
    return el;
  }

  it('is defined as a custom element', async () => {
    await mount();
    expect(customElements.get('da-link-dialog')).to.exist;
  });

  it('renders nothing when open is false (default)', async () => {
    await mount({ open: false });
    expect(el.shadowRoot.querySelector('nx-dialog')).to.be.null;
  });

  it('renders the form when open is true', async () => {
    await mount({ open: true });
    expect(el.shadowRoot.querySelector('.link-form')).to.exist;
    expect(el.shadowRoot.querySelector('input[name="link-href"]')).to.exist;
    expect(el.shadowRoot.querySelector('input[name="link-text"]')).to.exist;
  });

  it('does not render the Title field by default', async () => {
    await mount({ open: true });
    expect(el.shadowRoot.querySelector('input[name="link-title"]')).to.be.null;
  });

  it('renders and pre-fills the Title field when show-title is set', async () => {
    await mount({ open: true, showTitle: true, anchorTitle: 'My title' });
    const titleInput = el.shadowRoot.querySelector('input[name="link-title"]');
    expect(titleInput).to.exist;
    expect(titleInput.value).to.equal('My title');
  });

  it('pre-fills href and text inputs from properties', async () => {
    await mount({ open: true, href: 'https://example.com', text: 'Example' });
    const hrefInput = el.shadowRoot.querySelector('input[name="link-href"]');
    const textInput = el.shadowRoot.querySelector('input[name="link-text"]');
    expect(hrefInput.value).to.equal('https://example.com');
    expect(textInput.value).to.equal('Example');
  });

  it('emits da-link-submit with href and text when Save is clicked', async () => {
    await mount({ open: true });
    let detail = null;
    el.addEventListener('da-link-submit', (e) => { detail = e.detail; });

    el.shadowRoot.querySelector('input[name="link-href"]').value = 'https://test.com';
    el.shadowRoot.querySelector('input[name="link-text"]').value = 'Test';
    el.shadowRoot.querySelector('.nx-form-btn-primary').click();
    await nextFrame();

    expect(detail).to.deep.equal({ href: 'https://test.com', text: 'Test' });
  });

  it('includes trimmed title in da-link-submit when show-title is set', async () => {
    await mount({ open: true, showTitle: true });
    let detail = null;
    el.addEventListener('da-link-submit', (e) => { detail = e.detail; });
    el.shadowRoot.querySelector('input[name="link-href"]').value = 'https://test.com';
    el.shadowRoot.querySelector('input[name="link-text"]').value = 'Test';
    el.shadowRoot.querySelector('input[name="link-title"]').value = '  Tooltip  ';
    el.shadowRoot.querySelector('.nx-form-btn-primary').click();
    await nextFrame();
    expect(detail).to.deep.equal({ href: 'https://test.com', text: 'Test', title: 'Tooltip' });
  });

  it('emits da-link-submit with a relative path', async () => {
    await mount({ open: true });
    let detail = null;
    el.addEventListener('da-link-submit', (e) => { detail = e.detail; });

    el.shadowRoot.querySelector('input[name="link-href"]').value = '/about';
    el.shadowRoot.querySelector('.nx-form-btn-primary').click();
    await nextFrame();

    expect(detail).to.deep.equal({ href: '/about', text: '' });
  });

  it('does not emit da-link-submit for dangerous URL protocols', async () => {
    await mount({ open: true });
    let fired = false;
    el.addEventListener('da-link-submit', () => { fired = true; });

    for (const url of [`${'javascript'}:alert(1)`, 'data:text/html,x', 'vbscript:foo']) {
      el.shadowRoot.querySelector('input[name="link-href"]').value = url;
      el.shadowRoot.querySelector('.nx-form-btn-primary').click();
      await nextFrame();
    }

    expect(fired).to.be.false;
  });

  it('shows an error message when Save is clicked with an empty URL', async () => {
    await mount({ open: true });
    el.shadowRoot.querySelector('input[name="link-href"]').value = '';
    el.shadowRoot.querySelector('.nx-form-btn-primary').click();
    await el.updateComplete;

    expect(el._urlError).to.equal('URL is required');
    expect(el.shadowRoot.querySelector('.nx-input-error-msg')).to.exist;
  });

  it('shows an error message for dangerous URL protocols', async () => {
    await mount({ open: true });
    el.shadowRoot.querySelector('input[name="link-href"]').value = `${'javascript'}:alert(1)`;
    el.shadowRoot.querySelector('.nx-form-btn-primary').click();
    await el.updateComplete;

    expect(el._urlError).to.equal('Invalid URL protocol');
    expect(el.shadowRoot.querySelector('.nx-input-error-msg')).to.exist;
  });

  it('clears the error when the URL input is changed', async () => {
    await mount({ open: true });
    el.shadowRoot.querySelector('.nx-form-btn-primary').click();
    await el.updateComplete;
    expect(el._urlError).to.equal('URL is required');

    el.shadowRoot.querySelector('input[name="link-href"]').dispatchEvent(new Event('input'));
    await el.updateComplete;
    expect(el._urlError).to.equal('');
  });

  it('shows a Browse button only when a browse handler is set', async () => {
    await mount({ open: true });
    expect(el.shadowRoot.querySelector('.link-browse')).to.be.null;
    el.browse = async () => undefined;
    await el.updateComplete;
    expect(el.shadowRoot.querySelector('.link-browse').getAttribute('aria-label')).to.equal('Browse');
  });

  it('puts a browsed URL into the URL field and keeps the other fields', async () => {
    await mount({ open: true, showTitle: true, browse: async () => '/docs/page' });
    el.shadowRoot.querySelector('input[name="link-text"]').value = 'Text';
    el.shadowRoot.querySelector('input[name="link-title"]').value = 'Tip';
    await el._onBrowse(new Event('click'));
    const input = (name) => el.shadowRoot.querySelector(`input[name="${name}"]`).value;
    expect(input('link-href')).to.equal('/docs/page');
    expect(input('link-text')).to.equal('Text');
    expect(input('link-title')).to.equal('Tip');
  });

  it('browses from the typed URL and keeps it when browsing is cancelled', async () => {
    let given;
    await mount({ open: true, browse: async (href) => { given = href; } });
    el.shadowRoot.querySelector('input[name="link-href"]').value = ' /typed ';
    await el._onBrowse(new Event('click'));
    expect(given).to.equal('/typed');
    expect(el.shadowRoot.querySelector('input[name="link-href"]').value).to.equal(' /typed ');
  });

  it('emits close when Cancel button is clicked', async () => {
    await mount({ open: true });
    let cancelled = false;
    el.addEventListener('close', () => { cancelled = true; });
    el.shadowRoot.querySelector('.nx-form-btn-secondary').click();
    await nextFrame();
    expect(cancelled).to.be.true;
  });

  it('clears _urlError when the dialog closes', async () => {
    await mount({ open: true });
    el.shadowRoot.querySelector('.nx-form-btn-primary').click();
    await el.updateComplete;
    expect(el._urlError).to.equal('URL is required');

    el.shadowRoot.querySelector('nx-dialog').dispatchEvent(new CustomEvent('close', { bubbles: true, composed: true }));
    await el.updateComplete;
    expect(el._urlError).to.equal('');
  });
});
