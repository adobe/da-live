import { LitElement, html, nothing } from 'da-lit';
import { getNx, sanitizeName } from '../../../scripts/utils.js';
import { getDaRsDemoState, isDaRsDemoActive, isDaRsSelected } from '../../shared/da-rs-bootstrap.js';
import { daRsSiteAdminUrl } from '../../shared/da-rs-navigation.js';
import { initIms } from '../../shared/utils.js';

const { loadStyle } = await import(`${getNx()}/utils/utils.js`);
const styles = await loadStyle(import.meta.url);

const RANDOM_MAX = 8;
const NAME_PATTERN = '[a-z0-9]+(?:-[a-z0-9]+)*';

const isSiteAdminView = () => new URLSearchParams(window.location.search).get('site-admin') === '1';

function getRandom() {
  return Math.floor(Math.random() * RANDOM_MAX);
}

export default class DaSites extends LitElement {
  static properties = {
    _recents: { state: true },
    _status: { state: true },
    _urlError: { state: true },
    _catalog: { state: true },
    _catalogError: { state: true },
    _catalogAuthRequired: { state: true },
    _orgs: { state: true },
    _selectedOrg: { state: true },
    _adminBusy: { state: true },
    _adminFeedback: { state: true },
    _provisionOrg: { state: true },
    _settingsOrg: { state: true },
    _settingsSites: { state: true },
    _settingsError: { state: true },
    _layoutSite: { state: true },
  };

  constructor() {
    super();
    this._urlError = false;
  }

  connectedCallback() {
    super.connectedCallback();
    this.shadowRoot.adoptedStyleSheets = [styles];
    this._contextChanged = () => {
      this._catalogRequest = null;
      this._orgs = undefined;
      this._catalog = undefined;
      if (isDaRsSelected()) this.loadCatalog();
      else { this._recents = this.getRecents(); this.requestUpdate(); }
    };
    window.addEventListener('popstate', this._contextChanged);
    window.addEventListener('hashchange', this._contextChanged);
    window.addEventListener('storage', this._contextChanged);
    if (isDaRsSelected()) {
      this.loadCatalog();
      return;
    }
    this._recents = this.getRecents();
  }

  disconnectedCallback() {
    this._catalogRequest = null;
    this._settingsRequest = null;
    window.removeEventListener('popstate', this._contextChanged);
    window.removeEventListener('hashchange', this._contextChanged);
    window.removeEventListener('storage', this._contextChanged);
    super.disconnectedCallback();
  }

  async loadCatalog() {
    const request = {};
    this._catalogRequest = request;
    const { href } = window.location;
    const current = () => this._catalogRequest === request
      && isDaRsSelected() && window.location.href === href;
    this._orgs = undefined;
    this._catalog = undefined;
    this._settingsRequest = null;
    this._settingsSites = undefined;
    this._catalogError = undefined;
    this._catalogAuthRequired = false;
    this._localDemoCatalog = false;
    this._localDemoCatalogStatus = undefined;
    try {
      // Wait for the shared IMS session to restore before asking the protected catalog.
      await initIms();
      if (!current()) return;
      const { listDaRsOrgs, localDaRsDemoOrg } = await import('../../shared/da-rs-api.js');
      const orgs = await listDaRsOrgs().catch((error) => {
        // The loopback demo can run without an identity verifier. Its old catalog is read-only.
        const demoOrg = current() && localDaRsDemoOrg();
        if (!demoOrg || ![401, 503].includes(error.status)) throw error;
        this._localDemoCatalog = true;
        this._localDemoCatalogStatus = error.status;
        return [{ name: demoOrg, canCreateSite: false }];
      });
      if (!current()) return;
      if (isSiteAdminView()) {
        this._orgs = orgs;
        const manageable = orgs.filter(({ canCreateSite }) => canCreateSite);
        this._provisionOrg = manageable.find(({ name }) => name === this._provisionOrg)?.name
          ?? manageable[0]?.name;
        const settingsOrg = manageable.find(({ name }) => name === this._settingsOrg)?.name
          ?? manageable[0]?.name;
        await this.loadSettingsSites(settingsOrg);
        return;
      }
      const demoOrg = localDaRsDemoOrg();
      if (demoOrg && !orgs.some(({ name }) => name === demoOrg)) {
        // The anonymous local demo can coexist with the user's authenticated orgs.
        orgs.unshift({ name: demoOrg, canCreateSite: false, localDemo: true });
      }
      this._orgs = orgs;
      const preferred = isDaRsDemoActive() ? getDaRsDemoState().config?.org : undefined;
      const selected = orgs.find(({ name }) => name === this._selectedOrg)
        || orgs.find(({ name }) => name === preferred) || orgs[0];
      this._selectedOrg = selected?.name;
      if (selected) await this.loadOrg(selected.name, request, href);
      else this._catalog = [];
    } catch (error) {
      if (!current()) return;
      this._catalogAuthRequired = error.status === 401;
      this._catalogError = error.message;
    }
  }

  async loadSettingsSites(org) {
    const request = {};
    this._settingsRequest = request;
    if (org !== this._settingsOrg) this._layoutSite = undefined;
    this._settingsOrg = org;
    this._settingsSites = undefined;
    this._settingsError = undefined;
    if (!org) return;
    const { href } = window.location;
    const current = () => this._settingsRequest === request && window.location.href === href;
    try {
      const { listDaRsCatalog } = await import('../../shared/da-rs-api.js');
      const sites = await listDaRsCatalog(org);
      if (current()) {
        this._settingsSites = sites.filter(({ canOpen, transport, contentProfile }) => (
          canOpen && transport === 'helix6' && contentProfile === 'native-da'
        ));
      }
    } catch (error) {
      if (current()) this._settingsError = error.message;
    }
  }

  async loadOrg(org, request = {}, href = window.location.href) {
    this._catalogRequest = request;
    const current = () => this._catalogRequest === request
      && isDaRsSelected() && window.location.href === href;
    this._selectedOrg = org;
    this._catalog = undefined;
    this._catalogError = undefined;
    this._catalogAuthRequired = false;
    try {
      const { listDaRsCatalog, listLocalDaRsDemoCatalog } = await import('../../shared/da-rs-api.js');
      const localDemo = this._localDemoCatalog
        || this._orgs?.some((entry) => entry.name === org && entry.localDemo);
      const listSites = localDemo ? listLocalDaRsDemoCatalog : listDaRsCatalog;
      const catalog = await listSites(org);
      if (!current()) return;
      // An explicit binding survives later navigation, so using one here would also
      // disable the demo's fail-closed discovery for unrelated sites.
      const implicitDemo = isDaRsDemoActive()
        && !new URL(href).searchParams.get('da-source');
      this._catalog = catalog.map((site) => ({
        ...site,
        inventoryOnly: implicitDemo && site.transport === 'legacy' && site.canOpen,
        href: `#/${org}/${site.name}`,
        img: `/blocks/browse/da-sites/img/cards/da-${getRandom()}.jpg`,
        style: `da-card-style-${getRandom()}`,
      }));
    } catch (error) {
      if (!current()) return;
      this._catalogAuthRequired = error.status === 401;
      this._catalogError = error.message;
    }
  }

  async signInToDemo() {
    try {
      const { loadIms, handleSignIn } = await import(`${getNx()}/utils/ims.js`);
      await loadIms();
      handleSignIn();
    } catch {
      this._catalogAuthRequired = false;
      this._catalogError = 'Could not start sign-in. Please reload and try again.';
    }
  }

  getRecents() {
    const recentSites = JSON.parse(localStorage.getItem('da-sites')) || [];
    if (recentSites.length > 0) {
      return recentSites.map((name) => (
        {
          name,
          img: `/blocks/browse/da-sites/img/cards/da-${getRandom()}.jpg`,
          style: `da-card-style-${getRandom()}`,
        }
      ));
    }
    return null;
  }

  setStatus(text, description, type = 'info') {
    this._status = text ? { type, text, description } : null;
  }

  handleRemove(site) {
    // Get the index of the site to remove
    const idx = this._recents.findIndex((recent) => recent.name === site.name);
    // Remove it from UI
    this._recents.splice(idx, 1);
    this.requestUpdate();
    // Get the localstorage sites
    const localSites = JSON.parse(localStorage.getItem('da-sites')) || [];
    // Remove it from the local store
    localSites.splice(idx, 1);
    localStorage.setItem('da-sites', JSON.stringify(localSites));
  }

  handleFlip(e, site) {
    e.preventDefault();
    e.stopPropagation();
    site.flipped = !site.flipped;
    this.requestUpdate();
  }

  parseSubdomain(siteUrl) {
    try {
      const url = new URL(siteUrl);
      if (!url.hostname.match(/hlx\.live$|aem\.live$|hlx\.page$|aem\.page$/)) {
        return null;
      }
      const helixString = url.hostname.split('.')[0];
      if (!helixString) return null;
      const [, site, org] = helixString.split('--');
      if (!site || !org) return null;
      return `#/${sanitizeName(org, false)}/${sanitizeName(site, false)}`;
    } catch (_) {
      return null;
    }
  }

  async handleGo(e) {
    e.preventDefault();
    const formData = new FormData(e.target);
    const { siteUrl } = Object.fromEntries(formData);
    if (!siteUrl) return;
    const result = this.parseSubdomain(siteUrl);
    if (result) {
      window.location = result;
    } else {
      this._urlError = true;
    }
  }

  handleShare(site) {
    const blob = new Blob([`${window.location.origin}/#/${site}`], { type: 'text/plain' });
    const data = [new ClipboardItem({ [blob.type]: blob })];
    navigator.clipboard.write(data);

    this.setStatus('Copied', 'The link was copied to the clipboard.');
    setTimeout(() => { this.setStatus(); }, 3000);
  }

  renderStatus() {
    return html`
      <div class="da-list-status">
        <div class="da-list-status-toast da-list-status-type-${this._status.type}">
          <p class="da-list-status-title">${this._status.text}</p>
          ${this._status.description ? html`<p class="da-list-status-description">${this._status.description}</p>` : nothing}
        </div>
      </div>`;
  }

  renderGo() {
    return html`
      <form class="da-site-jump" @submit=${this.handleGo}>
        <input 
            @keydown="${() => { this._urlError = false; }}"
            @change="${() => { this._urlError = false; }}" 
            type="text" name="siteUrl" 
            aria-label="Site URL"
            placeholder="https://main--site--org.aem.page" 
            class="${this._urlError ? 'error' : nothing}" 
        />
        <div class="da-form-btn-offset">
          <button aria-label="Go to site">
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 26 26">
              <path fill="currentColor"
                d="M23.09,13.67c.14-.35.14-.74,0-1.08-.07-.17-.18-.33-.31-.46l-6.62-6.62c-.55-.55-1.45-.55-2,0-.55.55-.55,1.45,0,2l4.21,4.21H4.61c-.78,0-1.41.63-1.41,1.42s.63,1.42,1.41,1.42h13.76l-4.21,4.21c-.55.55-.55,1.45,0,2,.28.28.64.41,1,.41s.72-.14,1-.41l6.62-6.62c.13-.13.23-.29.31-.46Z" />
            </svg>
          </button>
        </div>
      </form>
    `;
  }

  renderSite(site) {
    return html`
      <li class="da-site-outer">
        <div class="da-site ${site.flipped ? 'is-flipped' : ''}">
          <div class="da-site-front">
            <picture>
              <img src="${site.img}" width="480" height="672" alt="" />
            </picture>
            <div class="bg-overlay ${site.style}">
              <a href="#/${site.name}">
                <span>${site.name.split('/')[1]}</span>
                <span>${site.name.split('/')[0]}</span>
                <span class="da-site-card-action da-site-card-action-go">
                  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
                      <path fill="currentColor" d="M22.91,16.38c.1-.24.1-.51,0-.76-.05-.12-.12-.23-.21-.32l-4.63-4.63c-.39-.39-1.01-.39-1.4,0-.39.39-.39,1.01,0,1.4l2.94,2.94h-9.62c-.55,0-.99.44-.99.99s.44.99.99.99h9.62l-2.94,2.94c-.39.39-.39,1.01,0,1.4.19.19.45.29.7.29s.51-.1.7-.29l4.63-4.63c.09-.09.16-.2.21-.32Z" />
                  </svg>
                </span>
              </a>
            </div>
          </div>
          <div class="da-site-back">
            <button class="da-back-action" @click=${() => this.handleShare(site.name)}>
              <img src="/img/icons/s2-icon-share-20-n.svg" loading="lazy"/>
              <span>Share</span>
            </button>
            <button class="da-back-action" @click=${() => this.handleRemove(site)}>
              <img src="/img/icons/s2-icon-visibilityoff-20-n.svg" loading="lazy"/>
              <span>Hide</span>
            </button>
          </div>
          <button class="da-site-card-action da-site-card-action-more" @click=${(e) => this.handleFlip(e, site)} aria-label="More options">
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
                <path fill="currentColor" d="M16,17.51c.83,0,1.5-.67,1.5-1.5s-.67-1.5-1.5-1.5-1.5.67-1.5,1.5.67,1.5,1.5,1.5Z" />
                <path fill="currentColor" d="M10,17.51c.83,0,1.5-.67,1.5-1.5s-.67-1.5-1.5-1.5-1.5.67-1.5,1.5.67,1.5,1.5,1.5Z" />
                <path fill="currentColor" d="M22,17.51c.83,0,1.5-.67,1.5-1.5s-.67-1.5-1.5-1.5-1.5.67-1.5,1.5.67,1.5,1.5,1.5Z" />
            </svg>
          </button>
        </div>
      </li>
    `;
  }

  renderSites(sites) {
    return html`
      <ul class="da-sites-list">${sites.map((site) => this.renderSite(site))}</ul>
    `;
  }

  renderEmpty() {
    return html`
      <div class="da-no-site-well">
        <img src="/blocks/browse/da-sites/img/site-icon-color.svg" width="78" height="60" alt=""/>
        <div class="da-no-site-text">
          <h3>You don’t have any recent sites.</h3>
          <p>Enter the URL for your site to get started.</p>
        </div>
        ${this.renderGo()}
      </div>
    `;
  }

  renderCatalog() {
    const picker = this._orgs?.length ? html`
      <label class="da-site-org-picker">
        <span>Organization</span>
        <select @change=${(event) => this.loadOrg(event.target.value)}>
          ${this._orgs.map((org) => html`<option value=${org.name}
            ?selected=${org.name === this._selectedOrg}>${org.name}</option>`)}
        </select>
      </label>` : nothing;
    if (this._catalogAuthRequired) {
      return html`${picker}<div role="alert"><p>Sign in to view sites.</p>
        <button type="button" @click=${this.signInToDemo}>Sign in</button></div>`;
    }
    if (this._catalogError) {
      return html`${picker}<p role="alert">Unable to load sites: ${this._catalogError}</p>`;
    }
    if (!this._catalog) return html`${picker}<p>Loading sites…</p>`;
    return html`
      ${this._orgs?.length ? picker : html`<p>No organizations available.</p>`}
      ${this._selectedOrg && !this._catalog.length ? html`<p>No sites available in this organization.</p>` : nothing}
      <ul class="da-sites-list">
        ${this._catalog.map((site) => html`
          <li class="da-site-outer">
            <div class="da-site">
              <div class="da-site-front">
                <picture>
                  <img src="${site.img}" width="480" height="672" alt="" />
                </picture>
                <div class="bg-overlay ${site.style}">
                  ${site.canOpen && !site.inventoryOnly ? html`<a href="${site.href}">
                    <span>${site.title}</span><span>${site.name}</span>
                    <span>${site.contentProfile}</span>
                  </a>` : html`<div class="da-catalog-unavailable">
                    <span>${site.title}</span>${site.title === site.name ? nothing : html`<span>${site.name}</span>`}
                    ${site.contentProfile ? html`<span>${site.contentProfile} · ${site.inventoryOnly ? 'Inventory only in demo' : 'Not accessible'}</span>`
    : html`<span>Unavailable in this demo</span>`}
                  </div>`}
                </div>
              </div>
            </div>
          </li>`)}
      </ul>`;
  }

  async submitSiteAdmin(event, action) {
    event.preventDefault();
    if (this._adminBusy || !isDaRsSelected()) return;
    const form = event.currentTarget;
    const { org, name, title, previewOrigin, site } = Object.fromEntries(new FormData(form));
    const { href } = window.location;
    const current = () => window.location.href === href && isDaRsSelected();
    this._adminBusy = true;
    this._adminFeedback = undefined;
    try {
      const api = await import('../../shared/da-rs-api.js');
      if (!current()) return;
      let status;
      if (action === 'org') status = await api.createDaRsOrg(name);
      else if (action === 'site') status = await api.createDaRsSite(org, name, title, previewOrigin);
      else status = await api.setDaRsSitePreview(org, site, previewOrigin);
      if (!current()) return;
      let message;
      if (action === 'preview') message = `Saved preview origin for ${site}.`;
      else {
        form.reset();
        message = status === 201 ? `Created ${name}.` : `${name} is already provisioned.`;
      }
      this._adminFeedback = { action, message };
      if (action === 'org') {
        this._provisionOrg = name;
        await this.loadCatalog();
      } else if (org === this._settingsOrg) await this.loadSettingsSites(org);
    } catch (error) {
      if (current()) this._adminFeedback = { action, message: error.message, error: true };
    } finally {
      this._adminBusy = false;
    }
  }

  renderAdminFeedback(action) {
    const feedback = this._adminFeedback?.action === action ? this._adminFeedback : null;
    return html`<p class="da-admin-feedback ${feedback?.error ? 'da-admin-error' : ''}" role="status">${feedback?.message ?? nothing}</p>`;
  }

  renderSiteCreation(orgs) {
    if (!orgs.length) return html`<p>Create an organization to start adding sites.</p>`;
    return html`
      <form class="da-admin-form" @submit=${(event) => this.submitSiteAdmin(event, 'site')}>
        <label>Organization for new site
          <select name="org" @change=${(event) => { this._provisionOrg = event.target.value; }}>
            ${orgs.map(({ name }) => html`<option value=${name} ?selected=${name === this._provisionOrg}>${name}</option>`)}
          </select>
        </label>
        <div class="da-admin-fields">
          <label>New site name<input name="name" pattern=${NAME_PATTERN} maxlength="64" required></label>
          <label>Display title (optional)<input name="title" maxlength="256"></label>
        </div>
        <label>Preview origin (optional)
          <input type="url" name="previewOrigin" placeholder="http://localhost:3003">
        </label>
        <div class="da-admin-actions">
          <button type="submit" ?disabled=${this._adminBusy}>Create Helix 6 site</button>
        </div>
      </form>`;
  }

  renderPreviewSettings(orgs, browseUrl) {
    if (!orgs.length) return html`<p>No organizations available to configure.</p>`;
    const sites = this._settingsSites ?? [];
    const selected = sites.find(({ name }) => name === this._layoutSite) ?? sites[0];
    const openSite = new URL(browseUrl);
    if (selected) openSite.hash = `/${this._settingsOrg}/${selected.name}`;
    return html`
      <form class="da-admin-form" @submit=${(event) => this.submitSiteAdmin(event, 'preview')}>
        <label>Organization to configure
          <select name="org" @change=${(event) => this.loadSettingsSites(event.target.value)}>
            ${orgs.map(({ name }) => html`<option value=${name} ?selected=${name === this._settingsOrg}>${name}</option>`)}
          </select>
        </label>
        ${selected ? html`
          <label>Existing site
            <select name="site" @change=${(event) => {
              this._layoutSite = event.target.value;
              const site = sites.find(({ name }) => name === this._layoutSite);
              event.target.form.elements.previewOrigin.value = site?.previewOrigin ?? '';
            }}>
              ${sites.map(({ name }) => html`<option value=${name} ?selected=${name === selected.name}>${name}</option>`)}
            </select>
          </label>
          <label>Preview origin (blank to clear)
            <input type="url" name="previewOrigin" .value=${selected.previewOrigin ?? ''}>
          </label>
          <div class="da-admin-actions">
            <button type="submit" ?disabled=${this._adminBusy}>Save preview origin</button>
            <a href=${openSite.href}>Open site</a>
          </div>` : nothing}
        ${this._settingsError ? html`<p class="da-admin-error" role="alert">${this._settingsError}</p>` : nothing}
        ${!selected && !this._settingsError ? html`<p role="status">${this._settingsSites
    ? 'No configurable sites in this organization.' : 'Loading sites…'}</p>` : nothing}
      </form>`;
  }

  renderSiteAdmin() {
    const url = new URL(window.location.href);
    url.searchParams.delete('site-admin');
    const orgs = this._orgs?.filter(({ canCreateSite }) => canCreateSite) ?? [];
    const signedOut = this._catalogAuthRequired || this._localDemoCatalogStatus === 401;
    const unavailable = this._localDemoCatalogStatus === 503;
    return html`
      <section class="da-site-admin" aria-label="Site Admin">
        <header class="da-admin-heading">
          <a href=${url.href}>Back to sites</a>
          <h1>Site Admin</h1>
          <p>Create organizations and Helix 6 sites, or update an existing site’s Layout preview.</p>
        </header>
        ${signedOut ? html`<p>Sign in with Adobe to create an organization or site.</p>
          <div class="da-admin-actions"><button type="button" @click=${this.signInToDemo}>Sign in</button></div>` : nothing}
        ${unavailable ? html`<p role="alert">da-rs could not verify your Adobe session.</p>` : nothing}
        ${!signedOut && !unavailable && this._catalogError ? html`<p role="alert">Unable to load organizations: ${this._catalogError}</p>` : nothing}
        ${!this._orgs && !this._catalogError ? html`<p role="status">Loading organizations…</p>` : nothing}
        ${this._orgs && !this._localDemoCatalog ? html`
          <section class="da-admin-section" aria-labelledby="da-admin-org">
            <h2 id="da-admin-org">Create an organization</h2>
            <p>You’ll become the new organization’s first admin.</p>
            <form class="da-admin-form" @submit=${(event) => this.submitSiteAdmin(event, 'org')}>
              <label>New organization name
                <input name="name" pattern=${NAME_PATTERN} maxlength="64" required>
              </label>
              <div class="da-admin-actions">
                <button type="submit" ?disabled=${this._adminBusy}>Create organization</button>
              </div>
            </form>
            ${this.renderAdminFeedback('org')}
          </section>
          <section class="da-admin-section" aria-labelledby="da-admin-create-site">
            <h2 id="da-admin-create-site">Create a site</h2>
            <p>Choose an organization you administer. New sites use Helix 6.</p>
            ${this.renderSiteCreation(orgs)}
            ${this.renderAdminFeedback('site')}
          </section>
          <section class="da-admin-section" aria-labelledby="da-admin-configure-site">
            <h2 id="da-admin-configure-site">Configure an existing site</h2>
            <p>Choose an organization and site to update the Layout preview origin.</p>
            ${this.renderPreviewSettings(orgs, url)}
            ${this.renderAdminFeedback('preview')}
          </section>` : nothing}
      </section>`;
  }

  render() {
    if (isDaRsSelected()) {
      const adminUrl = daRsSiteAdminUrl();
      if (adminUrl && isSiteAdminView()) return this.renderSiteAdmin();
      return html`
        <div class="da-site-container">
          <div class="da-site-header">
            <h2>Sites</h2>
            ${adminUrl ? html`<button class="da-site-admin-button" type="button"
              @click=${() => window.location.assign(adminUrl)}>Site Admin</button>` : nothing}
          </div>
          ${this.renderCatalog()}
        </div>`;
    }
    return html`
      <div class="da-site-container">
        <div class="da-site-header">
          <h2>Recents</h2>
        </div>
        ${this._recents?.length > 0 ? this.renderSites(this._recents) : this.renderEmpty()}
        <div class="da-site-header">
          <h2>Sites</h2>
          ${this._recents?.length > 0 ? this.renderGo() : nothing}
        </div>
        <div class="da-site-sandbox-new">
          <a class="da-double-card da-double-card-sandbox" href="#/aem-sandbox/block-collection">
            <picture>
              <img class="da-double-card-bg" src="/blocks/browse/da-sites/img/bg-sandbox-card.avif" width="800" height="534" alt="" />
            </picture>
            <div class="da-double-card-fg">
              <img src="/blocks/browse/da-sites/img/sandbox-icon-gray.svg" width="80" height="60" alt=""/>
              <h3>Sandbox</h3>
            </div>
          </a>
          <a class="da-double-card da-double-card-add-new" href="/start">
            <picture>
              <img class="da-double-card-bg" src="/blocks/browse/da-sites/img/bg-new-card.avif" width="800" height="546" alt="" />
            </picture>
            <div class="da-double-card-fg">
              <img src="/blocks/browse/da-sites/img/add-new-icon-gray.svg" width="80" height="60" alt=""/>
              <h3>Add new</h3>
            </div>
          </a>
        </div>
      </div>
      ${this._status ? this.renderStatus() : nothing}
    `;
  }
}

customElements.define('da-sites', DaSites);
