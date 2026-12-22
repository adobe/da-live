import '../../setup-nx.js';
import { expect } from '@esm-bundle/chai';
import aemAssets, {
  validateRepositoryId,
  validateHost,
  validateBasePath,
  validateMimeRenditions,
  validateImageModifiers,
} from '../../../../blocks/config/panels/aem-assets.js';
import { validateRow } from '../../../../blocks/config/panels/prepare.js';
import {
  rowStates, rowErrors, rowsToSave, cellText, listColumns, cleanRow, mergeRows,
} from '../../../../blocks/config/editors/rows.js';
import plugins, { validateRow as validatePlugin } from '../../../../blocks/config/panels/plugins.js';
import { validateBlock, validateTemplate, validateIcon, validatePlaceholder } from '../../../../blocks/config/panels/library.js';
import { validateRow as validateApp } from '../../../../blocks/config/panels/apps.js';
import translation, { validateOption, validateLanguage } from '../../../../blocks/config/panels/translation.js';
import experienceWorkspace from '../../../../blocks/config/panels/experience-workspace.js';
import editorConfig, { validateRow as validateEditorPath, browseFolder } from '../../../../blocks/config/panels/editor-config.js';
import { getConfiguredEditor } from '../../../../blocks/shared/da-file-item/edit-path.js';
import sheetEditor from '../../../../blocks/config/panels/sheet-editor.js';

const multi = (name, rows) => ({ [name]: { data: rows }, ':names': [name], ':type': 'multi-sheet' });
const ok = (fn, values) => values.forEach((v) => expect(fn(v), v).to.equal(null));
const bad = (fn, values) => values.forEach((v) => expect(fn(v), v).to.be.a('string'));

describe('aem-assets panel', () => {
  it('exposes every key da-nx reads, with linkAsImage in the flags sheet', () => {
    expect(aemAssets.fields.map((f) => f.key)).to.deep.equal([
      'aem.repositoryId', 'aem.assets.prod.origin', 'aem.assets.prod.basepath', 'aem.assets.image.type',
      'aem.assets.image.linkAsImage', 'aem.assets.disableLocalUpload', 'aem.asset.dm.delivery', 'aem.asset.smartcrop.select',
      'aem.asset.dm.approvedonly', 'aem.asset.mime.renditions', 'aem.asset.image.modifiers',
    ]);
    const sheets = Object.fromEntries(aemAssets.fields.filter((f) => f.sheet)
      .map((f) => [f.key, f.sheet]));
    expect(sheets).to.deep.equal({ 'aem.assets.image.linkAsImage': 'flags' });
  });

  it('offers runtime values and defaults for the new settings', () => {
    const byKey = (key) => aemAssets.fields.find((f) => f.key === key);
    const values = (key) => byKey(key).options.map((o) => o.value);
    // da-nx: linkAsImage is on only for `true`; approvedonly filters unless `off`.
    expect([values('aem.assets.image.linkAsImage'), byKey('aem.assets.image.linkAsImage').emptyLabel])
      .to.deep.equal([['true', 'false'], 'Default (off)']);
    expect([values('aem.asset.dm.approvedonly'), byKey('aem.asset.dm.approvedonly').emptyLabel])
      .to.deep.equal([['on', 'off'], 'Default (on)']);
    // da-nx: disableLocalUpload blocks uploads only for `true`.
    expect([values('aem.assets.disableLocalUpload'), byKey('aem.assets.disableLocalUpload').emptyLabel])
      .to.deep.equal([['false', 'true'], 'Default (allowed)']);
  });

  it('validates image modifiers as a query string', () => {
    ok(validateImageModifiers, ['quality=85', 'quality=85&width=1200', '?quality=85&width=1200', 'flag=']);
    bad(validateImageModifiers, ['quality', 'quality 85', 'a=1&&b=2', 'a=1&', 'https://x.com/i.jpg?a=1', '=1']);
  });

  it('validates the repository id', () => {
    ok(validateRepositoryId, ['author-p1-e2.adobeaemcloud.com', 'delivery-p123-e456.adobeaemcloud.com']);
    bad(validateRepositoryId, ['https://author-p1-e2.adobeaemcloud.com', 'publish-p1-e2.adobeaemcloud.com', 'author-p1']);
  });

  it('validates hosts without protocol', () => {
    ok(validateHost, ['assets.example.com', 'delivery-p1-e2.adobeaemcloud.com']);
    bad(validateHost, ['https://assets.example.com', 'localhost', 'a b.com']);
  });

  it('validates base paths', () => {
    ok(validateBasePath, ['/adobe/assets', 'customer/assets']);
    bad(validateBasePath, ['https://x.com/adobe/assets', 'adobe assets']);
  });

  it('validates mime rendition pairs', () => {
    ok(validateMimeRenditions, ['image/vnd.adobe.photoshop:avif', 'image/*:original, video/*:play']);
    bad(validateMimeRenditions, ['image/jpeg', 'avif', 'image/jpeg:avif,', 'image/jpeg:aviff']);
  });
});

describe('experience-workspace panel', () => {
  it('edits the ew.* flags in the flags sheet', () => {
    expect(experienceWorkspace.fields.map((f) => f.key)).to.deep.equal([
      'ew.enabled', 'ew.disableChat', 'ew.canvasDefaultView', 'ew.canvasDefaultPanel',
    ]);
  });

  it('links to the setup app for the site', () => {
    expect(experienceWorkspace.setup.url('o', 's')).to.match(/\/ew-setup\/ew-setup#\/o\/s$/);
  });
});

describe('editor-config panel', () => {
  const savedRule = { key: 'editor.path', value: '/org/site/forms/**=https://da.live/form#' };
  const save = (rows, sheetRows) => rowsToSave(editorConfig, multi('data', sheetRows), rows, 'data');

  it('reads rules with the editor parser into path, editor, icon and type fields', () => {
    const { items } = rowStates(editorConfig, {
      own: multi('data', [
        savedRule,
        { key: 'editor.path', value: ' /org/site/stories = /form# | /i.svg#icon | A|B ' },
      ]),
      inherited: null,
      pending: null,
      sheet: 'data',
    });
    const [plain, extended] = items.map(({ row }) => listColumns(editorConfig)
      .map((column) => cellText(column, row)));
    expect(plain).to.deep.equal(['/org/site/forms/**', 'da.live/form#', '', '']);
    expect(extended).to.deep.equal(['/org/site/stories', '/form#', '/i.svg#icon', 'A|B']);
  });

  it('accepts wildcard paths from the org down and image URLs, but not SVG symbol references', () => {
    expect(validateEditorPath({
      path: '/org/site/forms/foo*/**',
      editor: 'https://da.live/form#',
      icon: 'https://main--site--org.aem.page/icons/story.png',
      label: 'Structured content',
    })).to.deep.equal({});
    expect(validateEditorPath({ path: '/org/*/forms', editor: '/form#', icon: '/img/i.svg#icon' })).to.deep.equal({});
    expect(validateEditorPath({ path: 'org/site/forms', editor: '/form#' })).to.have.keys('path');
    expect(validateEditorPath({ path: '/org/site/foo**bar', editor: '/form#' })).to.have.keys('path');
    expect(validateEditorPath({ path: '/org/site/forms', editor: 'form#' })).to.have.keys('editor');
    ['icon.svg', '#icon'].forEach((icon) => {
      expect(validateEditorPath({ path: '/org/site/forms', editor: '/form#', icon })).to.have.keys('icon');
    });
  });

  it('shows full /org/site paths in its placeholder and examples', () => {
    const [path] = editorConfig.columns;
    expect(path.placeholder).to.equal('/org/site/forms/');
    expect(path.hint).to.include('trailing slash').and.include('/org/site/forms/foo*')
      .and.include('/org/site/**/forms/');
  });

  it('accepts site-root paths and keeps editors with further = as entered', () => {
    const row = editorConfig.readRow({ key: 'editor.path', value: '/org/site/=https://example.com/editor?token=a=b' });
    expect([row.path, row.editor]).to.deep.equal(['/org/site/', 'https://example.com/editor?token=a=b']);
    expect(validateEditorPath(row)).to.deep.equal({});
    expect(save([{ path: '/org/site/blog/', editor: '/form?source=a=b#' }], [])).to.deep.equal([
      { key: 'editor.path', value: '/org/site/blog/=/form?source=a=b#' },
    ]);
  });

  it('browses from the folders before a wildcard or a last segment that may be a document', () => {
    expect(['/org/site/docs/', '/org/site/a/log', '/org/site/forms/foo*', '/org/site/**/forms/**',
      '/org/*/forms', '/org', 'org/site/docs/', ''].map(browseFolder)).to.deep.equal([
      '/org/site/docs', '/org/site/a', '/org/site/forms', '/org/site', '/org', '', '', '',
    ]);
  });

  it('maps a browsed folder with a trailing slash, so similarly named siblings stay unmapped', () => {
    const { pathFor, mappedFolder } = editorConfig.folderPicker;
    const rule = `${pathFor('/org/site/docs')}=https://da.live/form#`;
    expect(getConfiguredEditor('/org/site/docs/article.html', [rule], '/sheet')).to.equal('https://da.live/form#');
    expect(getConfiguredEditor('/org/site/docs-archive/article.html', [rule], '/sheet')).to.equal('/sheet');
    expect(['/org/site/docs/', '/org/site/', '/org/site/docs', '/org/site/*/'].map(mappedFolder))
      .to.deep.equal(['/org/site/docs', '/org/site', '', '']);
  });

  it('flags two mappings for one path, and treats different editors for it as a save conflict', () => {
    const [mine, theirs] = ['/form#', 'https://example.com/editor']
      .map((editor) => editorConfig.readRow({ key: 'editor.path', value: `/org/site/docs/=${editor}` }));
    const merge = (rows) => mergeRows(editorConfig, { base: [], mine: [mine], theirs: rows });
    expect(rowErrors(editorConfig, [mine], { index: null, row: theirs })).to.have.keys('path');
    expect([merge([theirs]), merge([mine])]).to.deep.equal([{ conflict: true }, { rows: [mine] }]);
  });

  it('writes edited fields and keeps other data-sheet rows intact', () => {
    const other = { key: 'aem.repositoryId', value: 'author-p1-e2.adobeaemcloud.com' };
    const editedRule = {
      ...editorConfig.readRow(savedRule),
      icon: '/img/icons/s2-icon-filetext-20-n.svg#icon',
      label: 'Story',
    };
    expect(save([editedRule], [other, savedRule])).to.deep.equal([
      other,
      { key: 'editor.path', value: '/org/site/forms/**=https://da.live/form#|/img/icons/s2-icon-filetext-20-n.svg#icon|Story' },
    ]);
  });

  it('writes unchanged rows back byte for byte, with their extra columns', () => {
    const rows = [
      { key: 'editor.path', value: ' /org/site/a = /form# ', comment: 'kept', path: 'mine' },
      { key: 'editor.path', value: '/form#', note: 1 },
    ];
    const read = rows.map((row) => editorConfig.readRow(row));
    expect(read[1]).to.include({ path: '/form#' });
    expect(save(read, rows)).to.deep.equal(rows);
  });

  it('keeps extra columns, even ones named like a field, when a row is edited', () => {
    const row = { key: 'editor.path', value: '/org/site/a=/form#', comment: 'kept', path: 'mine' };
    const edited = { ...editorConfig.readRow(row), editor: '/edit#' };
    expect(save([edited], [row])).to.deep.equal([
      { key: 'editor.path', value: '/org/site/a=/edit#', comment: 'kept', path: 'mine' },
    ]);
  });

  it('treats an untouched row as unchanged after the dialog cleans it', () => {
    const row = editorConfig.readRow(savedRule);
    expect(cleanRow(row)).to.deep.equal(row);
  });
});

describe('sheet-editor panel', () => {
  it('turns rich text cells on with `true`, so a site `false` can override an org `true`', () => {
    const [field, ...rest] = sheetEditor.fields;
    expect([field.key, field.options.map((o) => o.value), field.emptyLabel, rest.length])
      .to.deep.equal(['editor.sheetRichText', ['true', 'false'], 'Default (off)', 0]);
  });
});

describe('prepare panel', () => {
  it('requires a title and a URL path, unless the title is a built-in action', () => {
    expect(validateRow({})).to.have.keys('title', 'path');
    expect(validateRow({ title: 'Schedule Publish' })).to.deep.equal({});
    expect(validateRow({ title: 'Mine', path: 'https://x.com/p.html' })).to.deep.equal({});
    expect(validateRow({ title: 'Mine', path: '/tools/p.html' })).to.deep.equal({});
    expect(validateRow({ title: 'Mine', path: 'tools/p.html' })).to.have.keys('path');
  });

  it('checks icon URLs and single-word refs', () => {
    const base = { title: 'Mine', path: 'https://x.com/p.html' };
    expect(validateRow({ ...base, icon: 'icon.svg' })).to.have.keys('icon');
    ['/img/i.svg#i', '#i', 'http://content.da.live/o/s/i.svg#i'].forEach((icon) => {
      expect(validateRow({ ...base, icon }), icon).to.deep.equal({});
    });
    expect(validateRow({ ...base, ref: 'u a t' })).to.have.keys('ref');
    expect(validateRow({ ...base, icon: 'https://x.com/i.svg', ref: 'uat' })).to.deep.equal({});
  });
});

describe('apps panel', () => {
  it('requires a title and a URL or path, and checks image and ref', () => {
    expect(validateApp({})).to.have.keys('title', 'path');
    expect(validateApp({ title: 'A', path: 'https://da.live/app/o/s/tools/a' })).to.deep.equal({});
    expect(validateApp({ title: 'A', path: '/app/o/s/tools/a', image: '/img/a.jpg', ref: 'dev' })).to.deep.equal({});
    expect(validateApp({ title: 'A', path: 'tools/a' })).to.have.keys('path');
    expect(validateApp({ title: 'A', path: '/a', image: 'a.jpg', ref: 'a b' })).to.have.keys('image', 'ref');
  });
});

describe('plugins panel', () => {
  const BLOCKS = { title: 'Blocks', path: 'https://x.com/blocks.json' };
  const TOOL = { title: 'My Tool', path: '/tools/my-tool.html' };

  it('offers the opening modes the editors understand', () => {
    const opensIn = plugins.columns.find((c) => c.key === 'experience');
    expect(opensIn.options.map((o) => o.value)).to.deep.equal(['dialog', 'fullsize-dialog', 'window']);
  });

  it('validates title, comma-separated paths, icon and ref, and reserves library names', () => {
    expect(validatePlugin({})).to.have.keys('title', 'path');
    expect(validatePlugin({ title: 'Templates', path: '/t' })).to.have.keys('title');
    expect(validatePlugin({ title: 'A', path: '/a.html, https://b.com/b.html' })).to.deep.equal({});
    expect(validatePlugin({ title: 'A', path: '/a, b' })).to.have.keys('path');
    expect(validatePlugin({ title: 'A', path: '/a', icon: 'i.svg', ref: 'u a' })).to.have.keys('icon', 'ref');
  });

  it('only lists plugin rows of the library sheet', () => {
    const scoped = { own: multi('library', [BLOCKS, TOOL]), inherited: null, pending: null };
    const { items } = rowStates(plugins, { ...scoped, sheet: 'library' });
    expect(items.map((i) => i.row)).to.deep.equal([TOOL]);
  });

  it('matches org and site plugins by name, ignoring case and spaces', () => {
    const site = { ...TOOL, title: 'my tool', ref: 'uat' };
    const scoped = { own: multi('library', [site]), inherited: multi('library', [TOOL]), pending: null };
    const { items } = rowStates(plugins, { ...scoped, sheet: 'library' });
    expect(items).to.deep.equal([{ row: site, index: 0, overrides: true }]);
    expect(rowErrors(plugins, [TOOL, site], { index: 1, row: site })).to.have.keys('title');
  });

  it('keeps the library entries it does not own when saving', () => {
    const json = multi('library', [BLOCKS, TOOL]);
    expect(rowsToSave(plugins, json, [], 'library')).to.deep.equal([BLOCKS]);
    expect(rowsToSave(plugins, json, [TOOL], 'library')).to.deep.equal([BLOCKS, TOOL]);
  });
});

describe('library panels', () => {
  it('validates blocks and templates', () => {
    expect(validateBlock({})).to.have.keys('name', 'path');
    expect(validateBlock({ name: 'Cards', path: 'cards' })).to.have.keys('path');
    expect(validateBlock({ name: 'Cards', path: 'https://content.da.live/o/s/library/blocks/cards' })).to.deep.equal({});
    expect(validateTemplate({})).to.have.keys('key', 'value');
    expect(validateTemplate({ key: 'Article', value: '/library/templates/article' })).to.deep.equal({});
  });

  it('keeps icon keys insertable as :key:', () => {
    expect(validateIcon({})).to.have.keys('key');
    expect(validateIcon({ key: 'my icon' })).to.have.keys('key');
    expect(validateIcon({ key: 'adobe-logo', icon: 'logo.svg' })).to.have.keys('icon');
    expect(validateIcon({ key: 'adobe_logo', icon: '/icons/adobe.svg' })).to.deep.equal({});
  });

  it('requires a placeholder key', () => {
    expect(validatePlaceholder({ Text: 'x' })).to.have.keys('Key');
    expect(validatePlaceholder({ Key: 'read more' })).to.deep.equal({});
  });
});

describe('translation panel', () => {
  const part = (id) => translation.parts.find((p) => p.id === id);

  it('describes every part without docs or storage, which live in the registry', () => {
    expect(translation.parts.map((p) => p.id)).to.deep.equal([
      'settings', 'options', 'languages', 'custom-doc-rules', 'dnt-content-rules', 'dnt-sheet-rules', 'dnt',
    ]);
    expect(translation.parts.every((p) => !p.docs && !p.sheet)).to.equal(true);
    expect(translation.parts.map((p) => p.name)).to.deep.equal([
      'Settings', 'Service options', 'Languages', 'Document block rules', 'Do-not-translate text',
      'Sheet value rules', 'Excluded sheets and columns',
    ]);
  });

  it('offers each da-nx translation connector under the name the runtime resolves', () => {
    const service = part('settings').fields.find((f) => f.key === 'translation.service.name');
    const names = service.options.map((o) => o.value);
    expect(names).to.deep.equal(['Google', 'DeepL', 'GLaaS', 'GlobalLink', 'Lionbridge', 'Smartling', 'Trados']);
    // da-nx loads connectors/<name lowercased, spaces as hyphens>/index.js.
    expect(names.map((n) => n.toLowerCase().replaceAll(' ', '-')))
      .to.deep.equal(['google', 'deepl', 'glaas', 'globallink', 'lionbridge', 'smartling', 'trados']);
  });

  it('splits the config tab between settings and service options', () => {
    const options = part('options');
    expect(options.owns({ key: 'translation.service.prod.origin' })).to.equal(true);
    expect(options.owns({ key: 'translation.service.name' })).to.equal(false);
    const json = { config: { data: [{ key: 'translation.service.name', value: 'Smartling' }] }, ':names': ['config'], ':type': 'multi-sheet' };
    const saved = rowsToSave(options, json, [{ key: 'a', value: 'b' }], 'config');
    expect(saved).to.deep.equal([{ key: 'translation.service.name', value: 'Smartling' }, { key: 'a', value: 'b' }]);
    expect(validateOption({ key: 'translation.service.name', value: 'x' }).key).to.include('Settings');
    const url = (key, value) => validateOption({ key, value }).value ?? null;
    expect(url('translation.service.prod.origin', 'https://translate.da.live/google')).to.equal(null);
    // eslint-disable-next-line no-script-url
    expect(url('translation.service.prod.link', 'javascript:alert(1)')).to.include('https://');
    expect(url('translation.service.stage.authEndpoint', 'http://api.example.com')).to.include('https://');
    expect(url('translation.service.prod.clientId', 'anything')).to.equal(null);
    const [, value] = listColumns(options);
    expect(cellText(value, { key: 'translation.service.prod.clientSecret', value: 'shh' })).to.equal('••••••••');
    expect(cellText(value, { key: 'translation.service.prod.origin', value: 'https://x' })).to.equal('https://x');
  });

  it('accepts the language actions da-nx reads, including Skip, and requires at least one', () => {
    const lang = (actions) => validateLanguage({ name: 'German', code: 'de', location: '/de', actions }, []);
    ['Translate', 'Skip, Translate', 'skip', 'Copy, Rollout, Skip', ' translate , ROLLOUT ']
      .forEach((actions) => expect(lang(actions), actions).to.deep.equal({}));
    expect(lang('').actions).to.equal('Enter at least one action, e.g. Translate.');
    expect(lang(undefined).actions).to.equal('Enter at least one action, e.g. Translate.');
    ['publish', 'Translate, publish', 'Translate,', 'Translate,,Copy'].forEach((actions) => {
      expect(lang(actions).actions, actions).to.equal('Use Translate, Copy, Rollout or Skip, comma-separated.');
    });
    expect(part('languages').columns.find((c) => c.key === 'actions').required).to.equal(true);
  });

  it('lists the main language columns and keeps the rest to the dialog', () => {
    expect(listColumns(part('languages')).map((c) => c.key)).to.deep.equal(['name', 'code', 'location', 'actions', 'locales']);
  });

  it('validates languages', () => {
    const en = { name: 'English', code: 'en', location: '/en', actions: 'Translate' };
    expect(validateLanguage({ ...en, actions: 'Translate, rollout' }, [])).to.deep.equal({});
    expect(validateLanguage({ name: 'German', code: 'de', location: 'de', actions: 'Copy' }, []).location).to.include('/de');
    expect(validateLanguage({ ...en, 'source language': 'English' }, [])['source language']).to.include('itself');
    const de = { name: 'German', code: 'de', location: '/de', actions: 'Translate' };
    expect(validateLanguage({ ...de, 'source language': 'French' }, [en])['source language']).to.include('another');
    expect(validateLanguage({ ...de, 'source language': 'English' }, [en])).to.deep.equal({});
  });

  it('identifies do-not-translate rows by all their columns', () => {
    const rules = part('custom-doc-rules');
    const rows = [{ block: 'metadata', rule: 'dnt col 1' }];
    expect(rowErrors(rules, rows, { index: null, row: { block: 'metadata', rule: 'dnt col 2' } })).to.deep.equal({});
    expect(rowErrors(rules, rows, { index: null, row: { block: 'metadata', rule: 'dnt col 1' } }).block).to.include('already listed');
    expect(rowErrors(rules, rows, { index: null, row: { block: 'metadata' } }).rule).to.include('rule');
  });
});
