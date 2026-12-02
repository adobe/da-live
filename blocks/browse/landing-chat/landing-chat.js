import { LitElement, html, nothing } from 'da-lit';
import { getNx, getNx2 } from '../../../scripts/utils.js';
import { getChatAvailability, getChatPanelContent } from '../../shared/chat-panel.js';

const { loadStyle } = await import(`${getNx()}/utils/utils.js`);
const { PANEL_EVENT, registerPanelSection, wasPanelOpen } = await import(`${getNx()}/utils/panel.js`);
const { CHAT_EVENT, useAoChat } = await import(`${getNx()}/utils/chat.js`);

const style = await loadStyle(import.meta.url);

const SITE_SELECT_EVENT = 'site-select';
const MESSAGE_SENT_EVENT = CHAT_EVENT.MESSAGE_SENT || 'nx-chat-message-sent';

function toggleChatPanel(open) {
  const type = open ? PANEL_EVENT.OPEN : PANEL_EVENT.CLOSE;
  document.dispatchEvent(new CustomEvent(type, { detail: { section: 'chat' } }));
}

const openChatPanel = () => toggleChatPanel(true);

export function parseSite(value) {
  const [org, site] = value?.split('/') ?? [];
  return org && site ? { org, site } : undefined;
}

export function getPlaceholder({ site }) {
  const name = site.charAt(0).toUpperCase() + site.slice(1);
  return `Ask a question, share an idea, or add a task for ${name}.`;
}

async function getInitialSite() {
  if (customElements.get('nx-siteselector')) {
    const { getSelectedSite } = await import(`${getNx2()}/blocks/siteselector/siteselector.js`);
    const selected = getSelectedSite();
    if (selected) return selected;
  }
  try {
    const [recent] = JSON.parse(localStorage.getItem('da-sites') || '[]');
    return typeof recent === 'string' ? recent : undefined;
  } catch {
    return undefined;
  }
}

async function isChatEnabled(context) {
  if (!await getChatAvailability(context)) return false;
  return useAoChat({ context });
}

export default class DaLandingChat extends LitElement {
  static properties = { _context: { state: true } };

  _onSiteSelect = ({ detail }) => this._setSite(detail?.value ?? '');

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [style];
    document.addEventListener(SITE_SELECT_EVENT, this._onSiteSelect);
    this.addEventListener(MESSAGE_SENT_EVENT, openChatPanel);
    getInitialSite().then((value) => {
      if (this.isConnected && this._site === undefined) this._setSite(value ?? '');
    });
  }

  disconnectedCallback() {
    document.removeEventListener(SITE_SELECT_EVENT, this._onSiteSelect);
    this.removeEventListener(MESSAGE_SENT_EVENT, openChatPanel);
    this._request = undefined;
    this._site = undefined;
    this._unregisterPanel?.();
    this._unregisterPanel = undefined;
    super.disconnectedCallback();
  }

  async _setSite(value) {
    if (value === this._site) return;
    this._site = value;
    const request = {};
    this._request = request;
    this._context = undefined;
    const context = parseSite(value);
    try {
      const enabled = context && await isChatEnabled(context);
      if (this._request !== request) return;
      if (!enabled) {
        this._disableChat();
        return;
      }
      await import(`${getNx()}/blocks/chat-ao/input.js`);
      if (this._request !== request) return;
      this._enableChat(context);
    } catch (error) {
      if (this._request === request) this._disableChat();
      // eslint-disable-next-line no-console
      console.warn('Could not load the landing chat.', error);
    }
  }

  _enableChat(context) {
    this._unregisterPanel = registerPanelSection('chat', {
      position: 'before',
      width: '400px',
      getContent: getChatPanelContent({ context }),
    });
    const chat = document.querySelector('aside.panel[data-section="chat"] nx-chat-ao');
    if (chat) chat.context = context;
    if (wasPanelOpen('chat')) openChatPanel();
    this._context = context;
  }

  _disableChat() {
    toggleChatPanel(false);
    this._unregisterPanel?.();
    this._unregisterPanel = undefined;
  }

  render() {
    if (!this._context) return nothing;
    return html`<nx-ao-input
      .context=${this._context}
      placeholder=${getPlaceholder(this._context)}></nx-ao-input>`;
  }
}

customElements.define('da-landing-chat', DaLandingChat);
