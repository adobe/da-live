import { expect } from '@esm-bundle/chai';
import '../../../setup-nx.js';
import '../../../../../blocks/form/views/editor.js';
import { NAV_ORIGIN } from '../../../../../blocks/form/events.js';

const tick = () => new Promise((resolve) => { setTimeout(resolve); });

const richTextNode = (extra = {}) => ({
  kind: 'string',
  pointer: '/data/body',
  label: 'Body',
  semanticType: 'rich-text',
  value: '<p>hi</p>',
  ...extra,
});

const mediaNode = (extra = {}) => ({
  kind: 'object',
  pointer: '/data/heroImage',
  label: 'Hero image',
  sharedSchemaName: 'image',
  children: [
    { kind: 'string', key: 'src', pointer: '/data/heroImage/src', label: 'Source' },
    { kind: 'string', key: 'alt', pointer: '/data/heroImage/alt', label: 'Alt text' },
  ],
  ...extra,
});

function objectRoot(children) {
  return { kind: 'object', pointer: '/data', label: 'Data', children };
}

async function mountEditor(root) {
  const el = document.createElement('ew-form-fields');
  el.editor = {};
  el.onSelect = () => {};
  el.assetSources = [];
  el.state = { model: { root } };
  el.nav = {};
  document.body.append(el);
  await el.updateComplete;
  await tick();
  await el.updateComplete;
  return el;
}

describe('ew-form-fields primitive controls', () => {
  it('loads the rich-text field only once a form renders one', async () => {
    await mountEditor(objectRoot([{ kind: 'string', pointer: '/data/title', label: 'Title', value: 'x' }]));
    expect(customElements.get('ew-form-rich-text')).to.equal(undefined);
    const formEditor = await mountEditor(objectRoot([richTextNode()]));
    await customElements.whenDefined('ew-form-rich-text');
    const field = formEditor.shadowRoot.querySelector('ew-form-rich-text');
    await field.updateComplete;
    expect(field.shadowRoot.querySelector('.form-rich-text-content')).to.exist;
  });

  it('renders a textarea for a long-text string node', async () => {
    const root = objectRoot([
      { kind: 'string', pointer: '/data/body', label: 'Body', semanticType: 'long-text', value: 'hi' },
    ]);
    const el = await mountEditor(root);
    expect(el.shadowRoot.querySelector('ew-form-textarea')).to.exist;
    expect(el.shadowRoot.querySelector('ew-form-input')).to.equal(null);
  });

  it('renders a rich-text editor for a rich-text string node', async () => {
    const formEditor = await mountEditor(objectRoot([richTextNode()]));
    const field = formEditor.shadowRoot.querySelector('[data-pointer="/data/body"]');
    expect(field.tagName).to.equal('EW-FORM-RICH-TEXT');
    expect(field.value).to.equal('<p>hi</p>');
    expect(formEditor.shadowRoot.querySelector('form-textarea')).to.equal(null);
  });

  it('commits a rich-text value immediately on change', async () => {
    const formEditor = await mountEditor(objectRoot([richTextNode()]));
    const calls = [];
    formEditor.editor = { setField: (pointer, value) => calls.push([pointer, value]) };
    const field = formEditor.shadowRoot.querySelector('ew-form-rich-text');
    field.value = '<p>bye</p>';
    field.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    expect(formEditor._inputTimers.has('/data/body')).to.equal(true);
    field.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
    expect(formEditor._inputTimers.has('/data/body')).to.equal(false);
    expect(calls).to.deep.equal([['/data/body', '<p>bye</p>']]);
  });

  it('clears an emptied rich-text value on change', async () => {
    const formEditor = await mountEditor(objectRoot([richTextNode()]));
    const calls = [];
    formEditor.editor = { setField: (pointer, value) => calls.push([pointer, value]) };
    const field = formEditor.shadowRoot.querySelector('ew-form-rich-text');
    field.value = '';
    field.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
    expect(calls).to.deep.equal([['/data/body', undefined]]);
  });

  it('stretches a rich-text item to fill an array row', async () => {
    const root = objectRoot([
      {
        kind: 'array',
        pointer: '/data/notes',
        label: 'Notes',
        itemLabel: 'Note',
        items: [richTextNode({ pointer: '/data/notes/0', label: 'Note', value: '<p>a</p>' })],
      },
    ]);
    const formEditor = await mountEditor(root);
    const field = formEditor.shadowRoot.querySelector('.form-array-item-input-row > ew-form-rich-text');
    expect(field).to.exist;
    expect(getComputedStyle(field).flexGrow).to.equal('1');
  });

  it('renders a single-line input for a plain string node', async () => {
    const root = objectRoot([
      { kind: 'string', pointer: '/data/title', label: 'Title', value: 'x' },
    ]);
    const el = await mountEditor(root);
    expect(el.shadowRoot.querySelector('ew-form-input')).to.exist;
    expect(el.shadowRoot.querySelector('ew-form-textarea')).to.equal(null);
  });

  it('renders an asset object as one file field with its src and alt text', async () => {
    const root = objectRoot([
      mediaNode({ value: { src: './media_example.png', alt: 'A hero' } }),
    ]);
    const el = await mountEditor(root);
    const fields = el.shadowRoot.querySelectorAll('ew-form-asset');
    expect(fields.length).to.equal(1);
    expect(fields[0].value).to.equal('./media_example.png');
    expect(fields[0].altText).to.equal('A hero');
    expect(el.shadowRoot.querySelector('ew-form-input')).to.equal(null);
    expect(el.shadowRoot.querySelector('fieldset[data-pointer="/data/heroImage"]')).to.equal(null);
  });

  it('marks the selected asset field as active', async () => {
    const el = await mountEditor(objectRoot([mediaNode({ value: { src: './media_example.png' } })]));
    const field = el.shadowRoot.querySelector('ew-form-asset');
    expect(field.hasAttribute('active')).to.equal(false);

    el.nav = { pointer: field.dataset.pointer, origin: NAV_ORIGIN.EDITOR, seq: 1 };
    await el.updateComplete;
    expect(field.hasAttribute('active')).to.equal(true);
  });

  it('shows a missing-file error reported on the asset src', async () => {
    const el = await mountEditor(objectRoot([mediaNode({ value: { alt: 'A hero' } })]));
    el.state = {
      model: { root: objectRoot([mediaNode({ value: { alt: 'A hero' } })]) },
      validation: { errors: { '/data/heroImage/src': { message: 'Required' } } },
    };
    await el.updateComplete;
    expect(el.shadowRoot.querySelector('ew-form-asset').error).to.equal('Required');
  });

  it('passes the asset type, a required alt text and its error to the field', async () => {
    const node = mediaNode({ value: { src: './media_example.png' } });
    node.children[1] = { ...node.children[1], required: true };
    const el = await mountEditor(objectRoot([node]));
    el.state = {
      model: { root: objectRoot([node]) },
      validation: { errors: { '/data/heroImage/alt': { message: 'Required' } } },
    };
    await el.updateComplete;
    const field = el.shadowRoot.querySelector('ew-form-asset');
    expect(field.assetType).to.equal('image');
    expect(field.acceptsAltText).to.equal(true);
    expect(field.altRequired).to.equal(true);
    expect(field.altError).to.equal('Required');
    expect(field.error ?? '').to.equal('');
  });

  it('passes a file type without a preview or an alt text', async () => {
    const node = mediaNode({
      sharedSchemaName: 'file',
      value: { src: './spec.pdf' },
      children: [{ kind: 'string', key: 'src', pointer: '/data/heroImage/src', label: 'Source' }],
    });
    const el = await mountEditor(objectRoot([node]));
    const field = el.shadowRoot.querySelector('ew-form-asset');
    expect(field.assetType).to.equal('file');
    expect(field.acceptsAltText).to.equal(false);
    expect(field.altRequired).to.equal(false);
  });

  it('saves the asset object when the file changes, keeping its alt text', async () => {
    const calls = [];
    const node = mediaNode({ value: { src: './old.png', alt: 'A hero' } });
    const el = await mountEditor(objectRoot([node]));
    el.editor = { setField: (pointer, value) => calls.push({ pointer, value }) };
    const field = el.shadowRoot.querySelector('ew-form-asset');
    field.value = './new.png';
    field.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
    expect(calls).to.deep.equal([
      { pointer: '/data/heroImage', value: { src: './new.png', alt: 'A hero' } },
    ]);
  });

  it('clears the asset when its file is removed', async () => {
    const calls = [];
    const node = mediaNode({ value: { src: './old.png', alt: 'A hero' } });
    const el = await mountEditor(objectRoot([node]));
    el.editor = { setField: (pointer, value) => calls.push({ pointer, value }) };
    const field = el.shadowRoot.querySelector('ew-form-asset');
    field.value = '';
    field.altText = '';
    field.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
    expect(calls).to.deep.equal([{ pointer: '/data/heroImage', value: undefined }]);
  });

  it('saves an alt text edit at once', async () => {
    const calls = [];
    const node = mediaNode({ value: { src: './a.png' } });
    const el = await mountEditor(objectRoot([node]));
    el.editor = { setField: (pointer, value) => calls.push({ pointer, value }) };
    const field = el.shadowRoot.querySelector('ew-form-asset');
    field.altText = 'A hero';
    field.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
    expect(calls).to.deep.equal([
      { pointer: '/data/heroImage', value: { src: './a.png', alt: 'A hero' } },
    ]);
  });

  it('renders an asset array item as a single file row', async () => {
    const item = mediaNode({ pointer: '/data/gallery/0', value: { src: './a.png' } });
    item.children = item.children.map((c) => ({ ...c, pointer: `/data/gallery/0/${c.key}` }));
    const root = objectRoot([{
      kind: 'array',
      pointer: '/data/gallery',
      label: 'Gallery',
      itemLabel: 'Image',
      items: [item],
    }]);
    const el = await mountEditor(root);
    const fields = el.shadowRoot.querySelectorAll('ew-form-asset');
    expect(fields.length).to.equal(1);
    expect(fields[0].dataset.pointer ?? fields[0].getAttribute('data-pointer')).to.equal('/data/gallery/0');
    expect(fields[0].value).to.equal('./a.png');
  });

  it('skips a shared schema without a field, alone and as an array item', async () => {
    const video = (pointer) => ({
      kind: 'object',
      pointer,
      label: 'Video',
      sharedSchemaName: 'video',
      value: { src: './clip.mp4' },
      children: [{ kind: 'string', key: 'src', pointer: `${pointer}/src`, label: 'Source' }],
    });
    const el = await mountEditor(objectRoot([
      video('/data/clip'),
      { kind: 'array', pointer: '/data/clips', label: 'Clips', items: [video('/data/clips/0')] },
    ]));
    expect(el.shadowRoot.querySelector('[data-pointer="/data/clip"]')).to.equal(null);
    expect(el.shadowRoot.querySelector('ew-form-input')).to.equal(null);
  });

  it('passes the preview origin to the file field while keeping the stored value', async () => {
    const root = objectRoot([
      mediaNode({ value: { src: './media_example.png' } }),
    ]);
    const el = await mountEditor(root);
    el.previewOrigin = 'https://main--site--example.preview.da.live';
    await el.updateComplete;
    const field = el.shadowRoot.querySelector('ew-form-asset');
    expect(field.value).to.equal('./media_example.png');
    expect(field.previewOrigin).to.equal('https://main--site--example.preview.da.live');
  });

  it('previews a newly selected Media Bus image once the model stores it', async () => {
    const previewOrigin = 'https://main--site--example.preview.da.live';
    const imageNode = mediaNode();
    const el = await mountEditor(objectRoot([imageNode]));
    el.editor = {
      setField: (pointer, value) => {
        el.state = { model: { root: objectRoot([{ ...imageNode, value }]) } };
        expect(value).to.deep.equal({ src: './media_new.png' });
      },
    };
    el.previewOrigin = previewOrigin;
    el.assetSources = [{
      id: 'test-source',
      label: 'Test source',
      select: async () => ({ href: './media_new.png', name: 'new.png', type: 'image/png' }),
    }];
    await el.updateComplete;
    const field = el.shadowRoot.querySelector('ew-form-asset');
    field.shadowRoot.querySelector('.asset-source-trigger').click();
    await new Promise((done) => { setTimeout(done, 0); });
    await el.updateComplete;
    await field.updateComplete;
    expect(field.value).to.equal('./media_new.png');
    expect(field.shadowRoot.querySelector('.asset-preview img').getAttribute('src'))
      .to.equal(`${previewOrigin}/media_new.png`);
  });

  it('still renders the file field while sources load', async () => {
    const root = objectRoot([mediaNode()]);
    const el = await mountEditor(root);
    el.assetSources = undefined;
    await el.updateComplete;
    const field = el.shadowRoot.querySelector('ew-form-asset');
    expect(field).to.exist;
    expect(el.shadowRoot.querySelector('ew-form-input')).to.equal(null);
    await field.updateComplete;
    expect(field.shadowRoot.querySelector('.asset-source-trigger')).to.equal(null);
    expect(field.shadowRoot.querySelector('.asset-empty-row')).to.exist;
  });

  it('renders a date widget for a string node with format date', async () => {
    const root = objectRoot([
      { kind: 'string', pointer: '/data/when', label: 'When', format: 'date', value: '2026-08-14' },
    ]);
    const el = await mountEditor(root);
    const field = el.shadowRoot.querySelector('[data-pointer="/data/when"]');
    expect(field.tagName).to.equal('EW-FORM-DATE');
    expect(el.shadowRoot.querySelector('ew-form-input')).to.equal(null);
    expect(field.value).to.equal('2026-08-14');
  });

  it('renders a time widget for a string node with format time', async () => {
    const root = objectRoot([
      { kind: 'string', pointer: '/data/opens', label: 'Opens', format: 'time', value: '09:00' },
    ]);
    const el = await mountEditor(root);
    const field = el.shadowRoot.querySelector('[data-pointer="/data/opens"]');
    expect(field.tagName).to.equal('EW-FORM-DATE');
    expect(field.type).to.equal('time');
    expect(field.value).to.equal('09:00');
  });

  it('renders a datetime widget for a string node with format date-time', async () => {
    const iso = '2026-08-14T09:30:00.000Z';
    const root = objectRoot([
      { kind: 'string', pointer: '/data/start', label: 'Start', format: 'date-time', value: iso },
    ]);
    const el = await mountEditor(root);
    const field = el.shadowRoot.querySelector('[data-pointer="/data/start"]');
    expect(field.tagName).to.equal('EW-FORM-DATE');
    expect(field.type).to.equal('datetime');
    expect(field.value).to.equal(iso);
  });

  it('surfaces the SDK format error on the date widget', async () => {
    const root = objectRoot([
      { kind: 'string', pointer: '/data/when', label: 'When', format: 'date' },
    ]);
    const el = document.createElement('ew-form-fields');
    el.editor = {};
    el.onSelect = () => {};
    el.nav = {};
    el.state = {
      model: { root },
      validation: { errors: { '/data/when': { message: 'Must be a valid date (YYYY-MM-DD).' } } },
    };
    document.body.append(el);
    await el.updateComplete;
    const field = el.shadowRoot.querySelector('[data-pointer="/data/when"]');
    expect(field.error).to.equal('Must be a valid date (YYYY-MM-DD).');
  });

  it('stretches a long-text item to fill an array row', async () => {
    const root = objectRoot([
      {
        kind: 'array',
        pointer: '/data/figures',
        label: 'Key Figures',
        itemLabel: 'Figure',
        items: [
          { kind: 'string', pointer: '/data/figures/0', label: 'Figure', semanticType: 'long-text', value: 'Alan Turing' },
        ],
      },
    ]);
    const el = await mountEditor(root);
    const textarea = el.shadowRoot.querySelector('.form-array-item-input-row > ew-form-textarea');
    expect(textarea).to.exist;
    // flex:1 is what makes it take the row width beside the action menu.
    expect(getComputedStyle(textarea).flexGrow).to.equal('1');
  });
});

describe('ew-form-fields outline jumps', () => {
  const groupRoot = () => objectRoot([
    { kind: 'string', pointer: '/data/title', label: 'Title', value: '' },
    {
      kind: 'object',
      pointer: '/data/hero',
      label: 'Hero',
      children: [{ kind: 'string', pointer: '/data/hero/heading', label: 'Heading', value: '' }],
    },
  ]);

  async function scrolledBy(origin) {
    const editor = await mountEditor(groupRoot());
    const group = editor.shadowRoot.querySelector('.form-node[data-pointer="/data/hero"]');
    let scrolled = false;
    group.scrollIntoView = () => { scrolled = true; };
    editor.nav = { pointer: '/data/hero', origin, seq: 1 };
    await editor.updateComplete;
    editor.remove();
    return scrolled;
  }

  it('scrolls a group the outline jumps to into view', async () => {
    expect(await scrolledBy(NAV_ORIGIN.OUTLINE)).to.equal(true);
  });

  it('leaves the scroll alone for selections made in the editor', async () => {
    expect(await scrolledBy(NAV_ORIGIN.EDITOR)).to.equal(false);
  });

  it('selects the field the author focuses or clicks, and the group from its title', async () => {
    const root = groupRoot();
    root.children.push({
      kind: 'array',
      pointer: '/data/tags',
      label: 'Tags',
      items: [{ kind: 'string', pointer: '/data/tags/0', label: 'Tag', value: '' }],
    });
    const editor = await mountEditor(root);
    const selected = [];
    editor.onSelect = (pointer) => selected.push(pointer);
    const find = (selector) => editor.shadowRoot.querySelector(selector);

    find('[data-pointer="/data/hero/heading"]').shadowRoot.querySelector('input')
      .dispatchEvent(new FocusEvent('focusin', { bubbles: true, composed: true }));
    find('ew-form-input[data-pointer="/data/title"]').click();
    find('ew-form-input[data-pointer="/data/tags/0"]').click();
    find('.form-node[data-pointer="/data/hero"] legend').click();

    expect(selected).to.deep.equal(['/data/hero/heading', '/data/title', '/data/tags/0', '/data/hero']);
    editor.remove();
  });

  it('scrolls to and focuses the field an extension selects, keeping the selection on it', async () => {
    const editor = await mountEditor(groupRoot());
    const selected = [];
    editor.onSelect = (pointer) => selected.push(pointer);
    const field = editor.shadowRoot.querySelector('[data-pointer="/data/hero/heading"]');
    let scrolled = false;
    field.scrollIntoView = () => { scrolled = true; };
    editor.nav = { pointer: '/data/hero/heading', origin: NAV_ORIGIN.EXTENSION, seq: 1 };
    await editor.updateComplete;

    expect(scrolled).to.equal(true);
    expect(field.shadowRoot.activeElement ?? field.shadowRoot.querySelector('input')).to.exist;
    expect(editor.shadowRoot.activeElement).to.equal(field);
    expect(selected).to.deep.equal([]);
    editor.remove();
  });

  it('shows the field an extension selects without focus, leaving the focus where it is', async () => {
    const editor = await mountEditor(groupRoot());
    const field = editor.shadowRoot.querySelector('[data-pointer="/data/hero/heading"]');
    let scrolled = false;
    field.scrollIntoView = () => { scrolled = true; };
    editor.nav = { pointer: '/data/hero/heading', origin: NAV_ORIGIN.EXTENSION, focus: false, seq: 1 };
    await editor.updateComplete;

    expect(scrolled).to.equal(true);
    expect(editor.shadowRoot.activeElement).to.equal(null);
    expect(field.hasAttribute('active')).to.equal(true);

    editor.nav = { pointer: '/data/hero', origin: NAV_ORIGIN.EDITOR, seq: 2 };
    await editor.updateComplete;
    expect(field.hasAttribute('active')).to.equal(false);
    editor.remove();
  });

  it('clears the selection without scrolling when an extension selects the whole document', async () => {
    const editor = await mountEditor(groupRoot());
    const field = editor.shadowRoot.querySelector('[data-pointer="/data/hero/heading"]');
    editor.nav = { pointer: '/data/hero/heading', origin: NAV_ORIGIN.EXTENSION, focus: false, seq: 1 };
    await editor.updateComplete;
    const root = editor.shadowRoot.querySelector('[data-pointer="/data"]');
    let scrolled = false;
    root.scrollIntoView = () => { scrolled = true; };
    editor.nav = { pointer: '/data', origin: NAV_ORIGIN.EXTENSION, focus: false, seq: 2 };
    await editor.updateComplete;

    expect(scrolled).to.equal(false);
    expect(field.hasAttribute('active')).to.equal(false);
    editor.remove();
  });
});

describe('ew-form-fields pending input', () => {
  it('applies pending typing at once, for one field or all of them', async () => {
    const root = objectRoot([
      { kind: 'string', pointer: '/data/a', label: 'A', value: '' },
      { kind: 'string', pointer: '/data/b', label: 'B', value: '' },
    ]);
    const editor = await mountEditor(root);
    const written = [];
    editor.editor = { setField: (pointer, value) => written.push([pointer, value]) };
    const [a, b] = root.children;
    editor._onTextInput(a, { target: { value: 'one' } });
    editor._onTextInput(b, { target: { value: 'two' } });

    editor.flushPendingInput('/data/b');
    expect(written).to.deep.equal([['/data/b', 'two']]);
    editor.flushPendingInput('/data/b');
    editor.flushPendingInput();
    expect(written).to.deep.equal([['/data/b', 'two'], ['/data/a', 'one']]);
    expect(editor._inputTimers.size).to.equal(0);
    editor.remove();
  });
});

describe('ew-form-fields schema issues', () => {
  async function issuesText(schemaIssues) {
    const el = await mountEditor(objectRoot([]));
    el.state = { model: { root: objectRoot([]) }, schemaIssues };
    await el.updateComplete;
    await tick();
    await el.updateComplete;
    return [...el.shadowRoot.querySelectorAll('.schema-issues-list li')].map((li) => li.textContent.replace(/\s+/g, ' ').trim());
  }

  it('lists each issue with its pointer and the SDK message', async () => {
    const message = 'External reference "https://example.com/asset.json" is not supported.';
    const text = await issuesText([{ reason: 'external-ref', pointer: '/data/logo', message }]);
    expect(text).to.deep.equal([`/data/logo — ${message}`]);
  });
});

describe('ew-form-fields schema issues dialog', () => {
  const warning = { severity: 'warning', reason: 'missing-document-schema', pointer: '', message: 'w' };
  const error = { severity: 'error', reason: 'unsupported-composition', pointer: '/data/x', details: { keyword: 'oneOf' }, message: 'e' };

  async function dialogItems(schemaIssues) {
    const el = await mountEditor(objectRoot([]));
    el.state = { model: el.state.model, schemaIssues };
    // The dialog opens in `updated`, so it renders an update later.
    await el.updateComplete;
    await el.updateComplete;
    const items = el.shadowRoot.querySelector('nx-dialog')
      ? [...el.shadowRoot.querySelectorAll('.schema-issues-list li')].map((li) => li.textContent)
      : null;
    el.remove();
    return items;
  }

  it('stays closed for schema warnings, such as a data schema without metadata and data', async () => {
    expect(await dialogItems([warning])).to.equal(null);
  });

  it('lists only the errors', async () => {
    const items = await dialogItems([warning, error]);
    expect(items).to.have.lengthOf(1);
    expect(items[0]).to.contain('/data/x');
  });

  it('treats an issue without a severity as an error', async () => {
    const noSeverity = { ...error };
    delete noSeverity.severity;
    const items = await dialogItems([noSeverity]);
    expect(items).to.have.lengthOf(1);
  });

  it('closes when a new set of issues has only warnings', async () => {
    const el = await mountEditor(objectRoot([]));
    const settle = async (schemaIssues) => {
      el.state = { model: el.state.model, schemaIssues };
      await el.updateComplete;
      await el.updateComplete;
      return !!el.shadowRoot.querySelector('nx-dialog');
    };
    expect(await settle([error])).to.equal(true);
    expect(await settle([warning])).to.equal(false);
    el.remove();
  });
});
