import { expect } from '@esm-bundle/chai';
import { setNx, getNx, getNxEWFlags } from '../../../../scripts/utils.js';

setNx('/test/fixtures/nx', { hostname: 'example.com' });
const { PANEL_EVENT, setPanelMocks } = await import(`${getNx()}/utils/panel.js`);
const { CHAT_EVENT, setAoChat } = await import(`${getNx()}/utils/chat.js`);
const { setChatAvailability } = await getNxEWFlags();
const { getPlaceholder, parseSite } = await import('../../../../blocks/browse/landing-chat/landing-chat.js');

const waitFor = async (check) => {
  for (let i = 0; i < 50; i += 1) {
    if (check()) return;
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => { setTimeout(resolve, 10); });
  }
  throw new Error('Timed out waiting for the landing chat');
};

describe('landing chat', () => {
  let el;
  let registered;
  let unregistered;
  let panelEvents;
  let aoContexts;
  const onPanel = ({ type, detail }) => panelEvents.push([type, detail.section]);
  const input = () => el.shadowRoot.querySelector('nx-ao-input');

  const mount = (sites = ['org/frescopaco']) => {
    localStorage.setItem('da-sites', JSON.stringify(sites));
    el = document.createElement('da-landing-chat');
    document.body.append(el);
  };

  const selectSite = (value) => {
    const detail = { value };
    document.dispatchEvent(new CustomEvent('site-select', { bubbles: true, composed: true, detail }));
  };

  beforeEach(() => {
    registered = [];
    unregistered = 0;
    panelEvents = [];
    aoContexts = [];
    setPanelMocks({
      register: (...args) => {
        registered.push(args);
        return () => { unregistered += 1; };
      },
    });
    setChatAvailability(async ({ site }) => site !== 'disabled');
    setAoChat(async ({ context }) => {
      aoContexts.push(context);
      return true;
    });
    document.addEventListener(PANEL_EVENT.OPEN, onPanel);
    document.addEventListener(PANEL_EVENT.CLOSE, onPanel);
  });

  afterEach(() => {
    el?.remove();
    document.removeEventListener(PANEL_EVENT.OPEN, onPanel);
    document.removeEventListener(PANEL_EVENT.CLOSE, onPanel);
    setPanelMocks();
    setAoChat(async () => false);
    setChatAvailability(async () => false);
    localStorage.removeItem('da-sites');
  });

  it('parses sites and names the site in the placeholder', () => {
    expect(parseSite('org/site')).to.deep.equal({ org: 'org', site: 'site' });
    expect(parseSite('org')).to.equal(undefined);
    expect(parseSite(undefined)).to.equal(undefined);
    expect(getPlaceholder({ site: 'frescopaco' }))
      .to.equal('Ask a question, share an idea, or add a task for Frescopaco.');
  });

  it('uses the most recent site and pins the input and panel to it', async () => {
    mount();
    await waitFor(input);
    const context = { org: 'org', site: 'frescopaco' };
    expect(input().context).to.deep.equal(context);
    expect(input().getAttribute('placeholder')).to.include('Frescopaco');
    expect(aoContexts).to.deep.equal([context]);
    expect(registered).to.have.length(1);
    expect(registered[0][0]).to.equal('chat');
    expect(registered[0][1]).to.include({ position: 'before', width: '400px' });
  });

  it('shows nothing without a recent site', async () => {
    mount([]);
    await waitFor(() => panelEvents.length);
    expect(input()).to.equal(null);
    expect(registered).to.deep.equal([]);
    expect(panelEvents).to.deep.equal([[PANEL_EVENT.CLOSE, 'chat']]);
  });

  it('opens the panel when the input sends a message', async () => {
    mount();
    await waitFor(input);
    const sent = new CustomEvent(CHAT_EVENT.MESSAGE_SENT, { bubbles: true, composed: true });
    input().dispatchEvent(sent);
    expect(panelEvents).to.deep.equal([[PANEL_EVENT.OPEN, 'chat']]);
  });

  it('follows the site picker and hides the chat for sites without it', async () => {
    mount();
    await waitFor(input);
    selectSite('org/disabled');
    await waitFor(() => !input() && panelEvents.length);
    expect(panelEvents).to.deep.equal([[PANEL_EVENT.CLOSE, 'chat']]);
    expect(unregistered).to.equal(1);

    selectSite('org/other');
    await waitFor(input);
    expect(input().context).to.deep.equal({ org: 'org', site: 'other' });
  });

  it('stops listening and releases the panel when removed', async () => {
    mount();
    await waitFor(input);
    el.remove();
    expect(unregistered).to.equal(1);
    selectSite('org/other');
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    expect(registered).to.have.length(1);
  });
});
