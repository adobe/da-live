import { expect } from '@esm-bundle/chai';
import { spy } from 'sinon';
import { setNx } from '../../../../../../scripts/utils.js';
import { getMatchContext } from '../../../../../../blocks/browse/da-browse/search/utils.js';

setNx('/test/fixtures/nx', { hostname: 'example.com' });
await import('../../../../../../blocks/browse/da-browse/da-browse-tools/da-browse-tools.js');

describe('browse search tools', () => {
  let panel;

  beforeEach(async () => {
    panel = document.createElement('da-browse-tools');
    panel.searchState = {
      request: {},
      scope: '/org/site/products',
      term: 'old',
      matchCase: true,
      count: 2,
      loading: false,
      canWrite: true,
    };
    panel.searchState.items = [{
      path: '/org/site/products/a.html',
      name: 'a.html',
      matchContext: { filenameMatch: false, snippets: [{ text: 'old', matches: [] }] },
    }];
    document.body.append(panel);
    await panel.updateComplete;
  });

  afterEach(() => panel.remove());

  const review = async () => {
    await panel.updateComplete;
    panel.shadowRoot.querySelector('#replace-btn').click();
    await panel.updateComplete;
  };

  function result({ path = '/org/site/products/page.html', text = 'old' } = {}) {
    return {
      path,
      name: path.split('/').pop(),
      matchContext: getMatchContext({
        text,
        filename: path.split('/').pop(),
        term: panel.searchState.term,
        caseSensitive: panel.searchState.matchCase,
      }),
    };
  }

  async function setResults(items) {
    panel.searchState = { ...panel.searchState, items, count: items.length };
    await panel.updateComplete;
  }

  it('shows highlighted source and literal replacement previews without rendering markup', async () => {
    panel.searchState = { ...panel.searchState, matchCase: false };
    const text = '<p>Old old OLD</p>';
    await setResults([result({ text })]);
    const before = panel.shadowRoot.querySelector('[data-preview="match"]');
    expect(before.textContent).to.equal(text);
    expect([...before.querySelectorAll('mark')].map((mark) => mark.textContent))
      .to.deep.equal(['Old', 'old', 'OLD']);
    expect(before.querySelector('p')).to.be.null;
    expect(before.querySelector('del, ins')).to.be.null;
    const replacement = '$& <img src=x> old';
    const input = panel.shadowRoot.querySelector('#replacement');
    input.value = replacement;
    input.dispatchEvent(new Event('input'));
    await panel.updateComplete;
    const after = panel.shadowRoot.querySelector('[data-preview="match"]');
    expect(panel.shadowRoot.querySelectorAll('pre')).to.have.length(1);
    expect(panel.shadowRoot.querySelector('.browse-match-label')).to.be.null;
    expect(after.textContent).to.equal(text.replaceAll(/old/giu, (match) => match + replacement));
    expect([...after.querySelectorAll('del')].map((match) => match.textContent))
      .to.deep.equal(['Old', 'old', 'OLD']);
    expect([...after.querySelectorAll('ins')].map((match) => match.textContent))
      .to.deep.equal([replacement, replacement, replacement]);
    [...after.querySelectorAll('del')].forEach((match) => {
      expect(match.nextElementSibling.tagName).to.equal('INS');
      expect(match.nextElementSibling.textContent).to.equal(replacement);
    });
    expect(after.querySelector('mark')).to.be.null;
    expect(after.getAttribute('aria-label')).to.contain('deleted text followed by inserted text');
    expect(after.querySelector('img, p')).to.be.null;
    await setResults([result({ text: '<script>old</script><img src=x onerror=bad()>' })]);
    expect(panel.shadowRoot.querySelector('[data-preview="match"]').querySelector('script, img'))
      .to.be.null;
  });

  it('groups context by filename as results stream without a preview picker', async () => {
    const first = result();
    const filename = result({ path: '/org/site/products/old.html', text: 'unrelated' });
    await setResults([first, filename]);
    expect(panel.shadowRoot.querySelector('select')).to.be.null;
    expect(panel.shadowRoot.querySelectorAll('[data-match-file]')).to.have.length(1);
    const filenameGroup = panel.shadowRoot.querySelector('[data-match-group="filename"]');
    expect(filenameGroup.textContent).to.contain('No matching content to replace.');
    expect(filenameGroup.querySelectorAll('li')).to.have.length(1);
    expect(filenameGroup.querySelector('[data-preview="match"]')).to.be.null;
    const third = result({ path: '/org/site/products/third.html', text: 'old third' });
    panel.searchState = { ...panel.searchState, loading: true };
    await setResults([first, filename, third]);
    expect(panel.shadowRoot.querySelectorAll('[data-match-file]')).to.have.length(2);
    panel.searchState = { ...panel.searchState, request: {}, items: [third, first, filename] };
    await panel.updateComplete;
    expect(panel.shadowRoot.querySelector('h4').textContent).to.equal(third.name);
    expect(panel.shadowRoot.querySelector('[data-preview="match"]').textContent).to.equal('old third');
    panel.searchState = {
      ...panel.searchState,
      request: undefined,
      term: undefined,
      items: undefined,
      count: 0,
    };
    await panel.updateComplete;
    expect(panel.shadowRoot.querySelector('.browse-match-context')).to.be.null;
    expect(panel.shadowRoot.querySelector('[data-preview="match"]')).to.be.null;
  });

  it('labels omitted matches and shows a fallback when source context is unavailable', async () => {
    await setResults([result({ text: `${'x'.repeat(200)}old`.repeat(5) })]);
    expect(panel.shadowRoot.querySelectorAll('[data-preview="match"]')).to.have.length(3);
    expect(panel.shadowRoot.textContent).to.contain('+2 more matches in this file');
    await setResults([{ path: '/org/site/products/legacy.html', name: 'legacy' }]);
    expect(panel.shadowRoot.textContent).to.contain('Source context is unavailable');
  });

  it('limits grouped context to three files while keeping the full result count', async () => {
    const items = Array.from({ length: 5 }, (_, index) => result({ path: `/org/site/products/page${index}.html` }));
    await setResults(items);
    expect(panel.shadowRoot.querySelectorAll('[data-match-file]')).to.have.length(3);
    expect(panel.shadowRoot.textContent).to.contain('Showing context for 3 of 5 results');
    expect(panel.searchState.count).to.equal(5);
  });

  it('focuses Find on opening and emits controlled edits and explicit searches', async () => {
    panel.searchState = { ...panel.searchState, term: undefined, draft: '' };
    await panel.updateComplete;
    const input = panel.shadowRoot.querySelector('#find');
    const changed = spy();
    const searched = spy();
    panel.addEventListener('findchange', changed);
    panel.addEventListener('search-submit', searched);
    input.value = 'new query';
    input.dispatchEvent(new Event('input'));
    expect(changed.calledOnce).to.be.true;
    expect(changed.firstCall.args[0].detail).to.deep.equal({ value: 'new query' });
    expect(panel.searchState.draft).to.equal('');
    expect(searched.called).to.be.false;
    panel.searchState = { ...panel.searchState, draft: 'new query' };
    await panel.updateComplete;
    panel.shadowRoot.querySelector('.browse-search-form')
      .dispatchEvent(new Event('submit', { cancelable: true }));
    expect(searched.calledOnce).to.be.true;
    expect(searched.firstCall.args[0].detail).to.deep.equal({ value: 'new query' });
    expect(searched.firstCall.args[0].composed).to.be.true;
  });

  it('invalidates confirmation and hides stale context when Find changes', async () => {
    await setResults([result()]);
    await review();
    const requested = spy();
    panel.addEventListener('replacerequest', requested);
    const input = panel.shadowRoot.querySelector('#find');
    input.value = 'new';
    input.dispatchEvent(new Event('input'));
    panel.searchState = { ...panel.searchState, draft: 'new' };
    await review();
    await panel.updateComplete;
    expect(requested.called).to.be.false;
    expect(panel.shadowRoot.querySelector('.browse-match-context')).to.be.null;
    expect(panel.shadowRoot.querySelector('#replace-btn').disabled).to.be.true;
  });

  it('allows read-only searches but blocks Find controls while replacement is active', async () => {
    panel.searchState = { ...panel.searchState, canWrite: false };
    await panel.updateComplete;
    expect(panel.shadowRoot.querySelector('#find-btn').disabled).to.be.false;
    expect(panel.shadowRoot.querySelector('#replace-btn').disabled).to.be.true;
    panel.searchState = { ...panel.searchState, replacement: { loading: true } };
    await panel.updateComplete;
    const searched = spy();
    panel.addEventListener('search-submit', searched);
    expect(panel.shadowRoot.querySelector('#find').disabled).to.be.true;
    expect(panel.shadowRoot.querySelector('#find-btn').disabled).to.be.true;
    panel.shadowRoot.querySelector('.browse-search-form')
      .dispatchEvent(new Event('submit', { cancelable: true }));
    expect(searched.called).to.be.false;
  });

  it('emits controlled case changes without mutating the supplied settings', async () => {
    const changed = spy();
    panel.addEventListener('matchcasechange', changed);
    panel.shadowRoot.querySelector('#match-case').click();
    expect(changed.calledOnce).to.be.true;
    expect(changed.firstCall.args[0].detail).to.deep.equal({ matchCase: false });
    expect(changed.firstCall.args[0].composed).to.be.true;
    expect(panel.searchState.matchCase).to.be.true;
  });

  it('asks for confirmation before requesting a replacement', async () => {
    const requested = spy();
    panel.addEventListener('replacerequest', requested);
    const input = panel.shadowRoot.querySelector('#replacement');
    input.value = '$& literal';
    input.dispatchEvent(new Event('input'));
    await review();
    expect(requested.called).to.be.false;
    const dialog = panel.shadowRoot.querySelector('da-confirm-dialog');
    expect(dialog.title).to.equal('Replace in 1 file');
    expect(dialog.textContent).to.contain('$& literal');
    dialog.action.click();
    await panel.updateComplete;
    expect(requested.calledOnce).to.be.true;
    expect(requested.firstCall.args[0].detail).to.deep.equal({ replacement: '$& literal' });
    expect(panel.shadowRoot.querySelector('da-confirm-dialog')).to.be.null;
  });

  it('says that files the search could not read are not changed', async () => {
    panel.searchState = { ...panel.searchState, unread: { files: 2, folders: 1, busy: true } };
    panel._replacement = 'new';
    await review();
    const dialog = panel.shadowRoot.querySelector('da-confirm-dialog');
    expect(dialog.textContent).to.contain("The search couldn't read 2 files and 1 folder, so matches there won't be replaced.");
  });

  it('does not replace when the confirmation is dismissed', async () => {
    const requested = spy();
    panel.addEventListener('replacerequest', requested);
    panel._replacement = 'new';
    await review();
    panel.shadowRoot.querySelector('da-confirm-dialog').dispatchEvent(new Event('close'));
    await panel.updateComplete;
    expect(requested.called).to.be.false;
    expect(panel.shadowRoot.querySelector('da-confirm-dialog')).to.be.null;
  });

  it('shows a spinner on Find while searching and lets Clear cancel', async () => {
    await setResults([result()]);
    panel.searchState = { ...panel.searchState, loading: true };
    await panel.updateComplete;
    const find = panel.shadowRoot.querySelector('#find-btn');
    expect(find.disabled).to.be.true;
    expect(find.getAttribute('aria-busy')).to.equal('true');
    expect(find.querySelector('.nx-loading-spinner')).to.exist;
    expect(panel.shadowRoot.querySelector('#clear-btn').disabled).to.be.false;
    panel.searchState = { ...panel.searchState, loading: false };
    await panel.updateComplete;
    expect(panel.shadowRoot.querySelector('#find-btn .nx-loading-spinner')).to.be.null;
  });

  it('enables Replace only when the replacement is filled and clears both fields', async () => {
    await setResults([result()]);
    const submit = () => panel.shadowRoot.querySelector('#replace-btn');
    expect(submit().disabled).to.be.true;
    await review();
    const input = panel.shadowRoot.querySelector('#replacement');
    input.value = 'new';
    input.dispatchEvent(new Event('input'));
    await panel.updateComplete;
    expect(submit().disabled).to.be.false;
    const cleared = spy();
    panel.addEventListener('findchange', cleared);
    panel.shadowRoot.querySelector('#clear-btn').click();
    await panel.updateComplete;
    expect(cleared.firstCall.args[0].detail).to.deep.equal({ value: '' });
    expect(panel._replacement).to.equal('');
    expect(submit().disabled).to.be.true;
  });

  it('invalidates pending confirmation for new searches and replacement edits', async () => {
    await review();
    const input = panel.shadowRoot.querySelector('#replacement');
    input.value = 'new';
    input.dispatchEvent(new Event('input'));
    await panel.updateComplete;
    await review();
    panel.searchState = { ...panel.searchState, request: {}, term: 'other' };
    await panel.updateComplete;
  });

  it('blocks writes during search, replacement, errors, and without write permission', async () => {
    const defaults = panel.searchState;
    const requested = spy();
    panel.addEventListener('replacerequest', requested);
    panel._replacement = 'x';
    for (const state of [
      { loading: true }, { replacement: { loading: true } },
      { error: 'Search failed' }, { canWrite: false }, { count: 0, items: [] }, { term: undefined },
    ]) {
      panel.searchState = { ...defaults, ...state };
      // eslint-disable-next-line no-await-in-loop
      await panel.updateComplete;
      expect(panel.shadowRoot.querySelector('#replace-btn').disabled).to.be.true;
      // eslint-disable-next-line no-await-in-loop
      await review();
      expect(requested.called).to.be.false;
    }
  });

  it('reports replacement results and individual failures instead of silently succeeding', async () => {
    await setResults([result()]);
    panel.searchState = {
      ...panel.searchState,
      replacement: {
        replaced: 1,
        skipped: 1,
        errors: [{ path: '/org/site/denied.html', error: 'Could not save file (403).' }],
      },
    };
    await panel.updateComplete;
    expect(panel.shadowRoot.textContent).to.contain('1 file had no matching text.');
    expect(panel.shadowRoot.querySelector('[role="alert"]').textContent).to.contain('403');
  });

  it('Closes the tools panel on Escape unless a confirmation is open', async () => {
    const closed = spy();
    document.addEventListener('nx-panel-close', closed);
    try {
      panel._confirming = true;
      panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      expect(closed.called).to.be.false;
      panel._confirming = false;
      panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      expect(closed.calledOnce).to.be.true;
      expect(closed.firstCall.args[0].detail.section).to.equal('tools');
    } finally {
      document.removeEventListener('nx-panel-close', closed);
    }
  });
});
