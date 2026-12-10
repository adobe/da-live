import { expect } from '@esm-bundle/chai';
import '../../../setup-nx.js';
import {
  isEmptyDocumentHtml,
  isStructuredContentHtml,
  loadFormContext,
} from '../../../../../blocks/form/utils/context.js';

// ─── Fixtures ──────────────────────────────────────────────────────────────

const emptyDocHtml = '<body><main><div></div></main></body>';
const docWithContentHtml = '<body><main><div><p>stuff</p></div></main></body>';

function scHtml({ schemaName = 'project', title = 'Hello', name = '<p>Alice</p>', blocks = '' } = {}) {
  return `
    <body>
      <main>
        <div>
          <div class="da-form">
            <div><div><p>x-schema-name</p></div><div><p>${schemaName}</p></div></div>
            <div><div><p>title</p></div><div><p>${title}</p></div></div>
          </div>
          <div class="${schemaName}">
            <div><div><p>name</p></div><div>${name}</div></div>
          </div>
          ${blocks}
        </div>
      </main>
    </body>
  `;
}

const validDetails = {
  owner: 'adobe',
  repo: 'demo',
  fullpath: '/adobe/demo/page.html',
  sourceUrl: 'https://content.example/page.html',
  name: 'page',
  extension: '.html',
  hlx6: false,
};

// ─── Pure detectors ────────────────────────────────────────────────────────

describe('isEmptyDocumentHtml', () => {
  it('returns true for an empty main > div', () => {
    expect(isEmptyDocumentHtml(emptyDocHtml)).to.equal(true);
  });

  it('returns false when the main > div has children', () => {
    expect(isEmptyDocumentHtml(docWithContentHtml)).to.equal(false);
  });

  it('returns false when main > div has only text content', () => {
    expect(isEmptyDocumentHtml('<body><main><div>some text</div></main></body>'))
      .to.equal(false);
  });

  it('returns false when there is no main > div', () => {
    expect(isEmptyDocumentHtml('<body><main></main></body>')).to.equal(false);
    expect(isEmptyDocumentHtml('<body></body>')).to.equal(false);
  });

  it('returns false for non-string input', () => {
    expect(isEmptyDocumentHtml(null)).to.equal(false);
    expect(isEmptyDocumentHtml(undefined)).to.equal(false);
    expect(isEmptyDocumentHtml(42)).to.equal(false);
  });
});

describe('isStructuredContentHtml', () => {
  it('returns true when da-form has title + x-schema-name rows', () => {
    expect(isStructuredContentHtml(scHtml())).to.equal(true);
  });

  it('returns false without a da-form block', () => {
    expect(isStructuredContentHtml(emptyDocHtml)).to.equal(false);
    expect(isStructuredContentHtml(docWithContentHtml)).to.equal(false);
  });

  it('returns false when da-form is missing the x-schema-name row', () => {
    const html = `
      <body><main><div>
        <div class="da-form">
          <div><div><p>title</p></div><div><p>Hello</p></div></div>
        </div>
      </div></main></body>
    `;
    expect(isStructuredContentHtml(html)).to.equal(false);
  });

  it('returns false when da-form is missing the title row', () => {
    const html = `
      <body><main><div>
        <div class="da-form">
          <div><div><p>x-schema-name</p></div><div><p>project</p></div></div>
        </div>
      </div></main></body>
    `;
    expect(isStructuredContentHtml(html)).to.equal(false);
  });

  it('returns false for null / empty / non-string input', () => {
    expect(isStructuredContentHtml(null)).to.equal(false);
    expect(isStructuredContentHtml('')).to.equal(false);
    expect(isStructuredContentHtml(undefined)).to.equal(false);
  });
});

// ─── loadFormContext — full state-machine coverage ─────────────────────────

// Helper: build a stubbed fetchHtml that returns a canned result.
const htmlOk = (html) => async () => ({ html });
const htmlFail = (status) => async () => ({ error: `HTTP ${status}`, status });
const htmlNoStatus = () => async () => ({ error: 'network down' });

// Helper: build a stubbed fetchSchemas. Like `loadSchemas`, it returns the schemas keyed by
// schemaName and the names of the outdated schemas.
const schemasOk = (schemas = {}, outdated = []) => async () => ({
  schemas,
  outdated: new Set(outdated),
});
const schemasFailed = () => async () => ({
  schemas: {},
  outdated: new Set(),
  error: 'Could not check the site.',
});

describe('loadFormContext', () => {
  describe('not a document (non-html path)', () => {
    it('blocks with not-document without details', async () => {
      const result = await loadFormContext({
        details: undefined,
        fetchHtml: htmlOk(''), // never called
        fetchSchemas: schemasOk({ project: '<schema-html/>' }),
      });
      expect(result.status).to.equal('blocked');
      expect(result.blocker.type).to.equal('not-document');
      // Still surfaces the loaded schemas in withBase for the UI.
      expect(result.schemas).to.deep.equal({ project: '<schema-html/>' });
    });
  });

  describe('load failures', () => {
    it('blocks with no-access on 401 from the source fetch', async () => {
      const result = await loadFormContext({
        details: validDetails,
        fetchHtml: htmlFail(401),
        fetchSchemas: schemasOk(),
      });
      expect(result.status).to.equal('blocked');
      expect(result.blocker.type).to.equal('no-access');
    });

    it('blocks with no-access on 403', async () => {
      const result = await loadFormContext({
        details: validDetails,
        fetchHtml: htmlFail(403),
        fetchSchemas: schemasOk(),
      });
      expect(result.blocker.type).to.equal('no-access');
    });

    it('blocks with not-document on 404', async () => {
      const result = await loadFormContext({
        details: validDetails,
        fetchHtml: htmlFail(404),
        fetchSchemas: schemasOk(),
      });
      expect(result.blocker.type).to.equal('not-document');
    });

    it('blocks with load-failed on 5xx (status carried through)', async () => {
      const result = await loadFormContext({
        details: validDetails,
        fetchHtml: htmlFail(500),
        fetchSchemas: schemasOk(),
      });
      expect(result.blocker.type).to.equal('load-failed');
      expect(result.blocker.status).to.equal(500);
    });

    it('blocks with load-failed when the schemas of the site cannot be loaded', async () => {
      const empty = await loadFormContext({
        details: validDetails,
        fetchHtml: htmlOk(emptyDocHtml),
        fetchSchemas: schemasFailed(),
      });
      expect(empty.status).to.equal('blocked');
      expect(empty.blocker).to.deep.equal({ type: 'load-failed' });

      const existing = await loadFormContext({
        details: validDetails,
        fetchHtml: htmlOk(scHtml()),
        fetchSchemas: schemasFailed(),
      });
      expect(existing.status).to.equal('blocked');
      expect(existing.blocker).to.deep.equal({ type: 'load-failed' });
    });

    it('blocks with site-busy when the source or the schemas are rate limited', async () => {
      const source = await loadFormContext({
        details: validDetails,
        fetchHtml: htmlFail(429),
        fetchSchemas: schemasOk(),
      });
      expect(source.blocker).to.deep.equal({ type: 'site-busy' });

      const schemas = await loadFormContext({
        details: validDetails,
        fetchHtml: htmlOk(emptyDocHtml),
        fetchSchemas: async () => ({ ...await schemasFailed()(), busy: true }),
      });
      expect(schemas.blocker).to.deep.equal({ type: 'site-busy' });
    });

    it('blocks with the error of the document before the error of the schemas', async () => {
      const result = await loadFormContext({
        details: validDetails,
        fetchHtml: htmlFail(403),
        fetchSchemas: schemasFailed(),
      });
      expect(result.blocker.type).to.equal('no-access');
    });

    it('blocks with load-failed (no status) when fetch returns a generic error', async () => {
      const result = await loadFormContext({
        details: validDetails,
        fetchHtml: htmlNoStatus(),
        fetchSchemas: schemasOk(),
      });
      expect(result.blocker.type).to.equal('load-failed');
      expect(result.blocker.status).to.equal(undefined);
    });
  });

  describe('empty document — schema selection routing', () => {
    it('routes to select-schema when the document is empty AND schemas exist', async () => {
      const result = await loadFormContext({
        details: validDetails,
        fetchHtml: htmlOk(emptyDocHtml),
        fetchSchemas: schemasOk({ project: '<schema-html/>' }),
      });
      expect(result.status).to.equal('select-schema');
      expect(Object.keys(result.schemas)).to.deep.equal(['project']);
    });

    it('offers no outdated schema for a new page', async () => {
      const result = await loadFormContext({
        details: validDetails,
        fetchHtml: htmlOk(emptyDocHtml),
        fetchSchemas: schemasOk({ project: '<schema-html/>' }, ['old']),
      });
      expect(result.status).to.equal('select-schema');
      expect(Object.keys(result.schemas)).to.deep.equal(['project']);
    });

    it('routes to outdated-schemas when every schema is outdated', async () => {
      const result = await loadFormContext({
        details: validDetails,
        fetchHtml: htmlOk(emptyDocHtml),
        fetchSchemas: schemasOk({}, ['old']),
      });
      expect(result.status).to.equal('outdated-schemas');
      expect(result.schemas).to.deep.equal({});
    });

    it('routes to no-schemas when the document is empty AND no schemas exist', async () => {
      const result = await loadFormContext({
        details: validDetails,
        fetchHtml: htmlOk(emptyDocHtml),
        fetchSchemas: schemasOk({}),
      });
      expect(result.status).to.equal('no-schemas');
    });
  });

  describe('schemas that are still loading', () => {
    // Reports a list of schemas that loads one by one, like `loadSchemas`.
    const schemasLoading = (names) => async ({ onProgress }) => {
      const schemas = {};
      const report = (pending) => {
        onProgress({ schemas: { ...schemas }, outdated: new Set(), pending });
      };
      report(names);
      names.forEach((name, i) => {
        schemas[name] = { title: name };
        report(names.slice(i + 1));
      });
      return { schemas, outdated: new Set() };
    };

    it('lists the schemas of an empty document while they load', async () => {
      const updates = [];
      const result = await loadFormContext({
        details: validDetails,
        fetchHtml: htmlOk(emptyDocHtml),
        fetchSchemas: async (options) => {
          // The document reads first, so every progress report is sent.
          await new Promise((resolve) => { setTimeout(resolve); });
          return schemasLoading(['project', 'article'])(options);
        },
        onUpdate: (context) => updates.push(context),
      });
      expect(updates.map(({ status, schemas, pending }) => [status, Object.keys(schemas), pending]))
        .to.deep.equal([
          ['select-schema', [], ['project', 'article']],
          ['select-schema', ['project'], ['article']],
          ['select-schema', ['project', 'article'], []],
        ]);
      expect(updates[0].displayPath).to.equal('/adobe/demo/page');
      expect(result.status).to.equal('select-schema');
    });

    it('does not list the schemas of a document that has content', async () => {
      const updates = [];
      const result = await loadFormContext({
        details: validDetails,
        fetchHtml: htmlOk(scHtml({ schemaName: 'project' })),
        fetchSchemas: schemasLoading(['project']),
        onUpdate: (context) => updates.push(context),
      });
      expect(updates).to.deep.equal([]);
      expect(result.status).to.equal('ready');
    });
  });

  describe('non-form content', () => {
    it('blocks with not-form-content when HTML lacks a da-form block', async () => {
      const result = await loadFormContext({
        details: validDetails,
        fetchHtml: htmlOk(docWithContentHtml),
        fetchSchemas: schemasOk({ project: '<schema-html/>' }),
      });
      expect(result.status).to.equal('blocked');
      expect(result.blocker.type).to.equal('not-form-content');
    });
  });

  describe('schema-name mismatches', () => {
    it('blocks with missing-schema when the document references a schema that is not in the registry', async () => {
      const result = await loadFormContext({
        details: validDetails,
        fetchHtml: htmlOk(scHtml({ schemaName: 'unknown-schema' })),
        fetchSchemas: schemasOk({ project: '<schema-html/>' }), // 'unknown-schema' not present
      });
      expect(result.status).to.equal('blocked');
      expect(result.blocker.type).to.equal('missing-schema');
      expect(result.blocker.schemaName).to.equal('unknown-schema');
      // The parsed JSON is still surfaced so the UI can render diagnostics.
      expect(result.json?.metadata?.schemaName).to.equal('unknown-schema');
    });
  });

  describe('outdated schema', () => {
    it('blocks a page whose schema is in an older format', async () => {
      const result = await loadFormContext({
        details: validDetails,
        fetchHtml: htmlOk(scHtml({ schemaName: 'project' })),
        fetchSchemas: schemasOk({}, ['project']),
      });
      expect(result.status).to.equal('blocked');
      expect(result.blocker).to.deep.equal({ type: 'outdated-schema', schemaName: 'project' });
      expect(result.schemas).to.deep.equal({});
    });
  });

  describe('happy path', () => {
    it("returns status='ready' with the loaded schema + json when everything resolves", async () => {
      const schemaHtml = '<schema-html/>';
      const result = await loadFormContext({
        details: validDetails,
        fetchHtml: htmlOk(scHtml({ schemaName: 'project' })),
        fetchSchemas: schemasOk({ project: schemaHtml }),
      });
      expect(result.status).to.equal('ready');
      expect(result.schemaName).to.equal('project');
      expect(result.schema).to.equal(schemaHtml);
      expect(result.json?.metadata?.schemaName).to.equal('project');
      expect(result.json?.data?.name).to.equal('Alice');
    });
  });

  describe('rich text', () => {
    it('reads the markup from its own block without the schema', async () => {
      const html = scHtml({
        name: '<p>self://rich-text#name-1</p>',
        blocks: '<div class="name name-1"><div><div><p>Hi <strong>Alice</strong></p></div></div></div>',
      });
      const result = await loadFormContext({
        details: validDetails,
        fetchHtml: htmlOk(html),
        fetchSchemas: schemasOk({ project: { type: 'object' } }),
      });
      expect(result.status).to.equal('ready');
      expect(result.json?.data?.name).to.equal('<p>Hi <strong>Alice</strong></p>');
    });
  });

  describe('displayPath normalization', () => {
    it('strips a trailing .html from the display path on every result shape', async () => {
      const result = await loadFormContext({
        details: validDetails,
        fetchHtml: htmlOk(scHtml()),
        fetchSchemas: schemasOk({ project: '<schema-html/>' }),
      });
      expect(result.displayPath).to.equal('/adobe/demo/page');
    });
  });

  describe('json document (Helix 6)', () => {
    const jsonDetails = {
      ...validDetails,
      fullpath: '/adobe/demo/product.json',
      sourceUrl: 'https://content.example/product.json',
      name: 'product',
      extension: '.json',
      hlx6: true,
    };
    const textOk = (text) => async () => ({ text });
    const noHtml = () => { throw new Error('a .json document is not read as HTML'); };
    const load = (fetchJson, fetchSchemas = schemasOk({ product: '<schema-html/>' })) => (
      loadFormContext({ details: jsonDetails, fetchJson, fetchHtml: noHtml, fetchSchemas })
    );

    it('reads the JSON as is and returns ready', async () => {
      const doc = { metadata: { schemaName: 'product', title: 'Mug' }, data: { name: 'Mug' } };
      const result = await load(textOk(JSON.stringify(doc)));
      expect(result.status).to.equal('ready');
      expect(result.schemaName).to.equal('product');
      expect(result.json).to.deep.equal(doc);
      expect(result.displayPath).to.equal('/adobe/demo/product');
    });

    it('routes a new (404) document to schema selection', async () => {
      expect((await load(htmlFail(404))).status).to.equal('select-schema');
    });

    it('routes an empty text to schema selection', async () => {
      expect((await load(textOk(''))).status).to.equal('select-schema');
    });

    it('routes an empty object to schema selection', async () => {
      expect((await load(textOk('{}'))).status).to.equal('select-schema');
    });

    it('blocks with not-form-content without a schemaName', async () => {
      const sheet = JSON.stringify({ ':type': 'sheet', data: [] });
      expect((await load(textOk(sheet))).blocker.type).to.equal('not-form-content');
    });

    it('blocks with not-form-content for invalid JSON', async () => {
      expect((await load(textOk('{ nope'))).blocker.type).to.equal('not-form-content');
    });

    it('blocks with missing-schema for a schema that is not in the registry', async () => {
      const doc = { metadata: { schemaName: 'other' }, data: {} };
      const result = await load(textOk(JSON.stringify(doc)));
      expect(result.blocker).to.deep.equal({ type: 'missing-schema', schemaName: 'other' });
    });

    it('blocks with no-access when the document cannot be read', async () => {
      expect((await load(htmlFail(403))).blocker.type).to.equal('no-access');
    });

    it('blocks with load-failed when the schemas of the site cannot be loaded', async () => {
      expect((await load(textOk('{}'), schemasFailed())).blocker.type).to.equal('load-failed');
    });
  });
});
