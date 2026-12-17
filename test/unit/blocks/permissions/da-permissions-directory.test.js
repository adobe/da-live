import { expect } from '@esm-bundle/chai';

const { setNx } = await import('../../../../scripts/utils.js');
setNx('/test/fixtures/nx', { hostname: 'example.com' });

window.fetch = async () => new Response(JSON.stringify({ orgs: [] }), { status: 200 });
await import('../../../../blocks/permissions/da-permissions-directory/da-permissions-directory.js');

async function mount(team) {
  const el = document.createElement('da-permissions-directory');
  document.body.append(el);
  await el.updateComplete;
  el._team = team;
  await el.updateComplete;
  return el;
}

describe('da-permissions-directory team card', () => {
  afterEach(() => document.querySelectorAll('da-permissions-directory').forEach((el) => el.remove()));

  it('names who is out of sync', async () => {
    const el = await mount({ status: 'ok', add: ['ann@example.com', 'ORG@AdobeOrg/Authors'], remove: ['bo@example.com'] });
    const terms = [...el.shadowRoot.querySelectorAll('.team-changes dt')].map((dt) => dt.textContent);
    const lists = [...el.shadowRoot.querySelectorAll('.team-changes dd')].map((dd) => dd.textContent);
    expect(terms).to.deep.equal(["Can't be mentioned yet", 'Can still be mentioned without access']);
    expect(lists).to.deep.equal(['ann@example.com, ORG@AdobeOrg/Authors', 'bo@example.com']);
  });

  it('lists nobody when in sync or while syncing', async () => {
    const el = await mount({ status: 'ok', add: [], remove: [] });
    expect(el.shadowRoot.querySelector('.team-changes')).to.be.null;
    el._team = { status: 'syncing', add: ['ann@example.com'], remove: [] };
    await el.updateComplete;
    expect(el.shadowRoot.querySelector('.team-changes')).to.be.null;
  });
});
