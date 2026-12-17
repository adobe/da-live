import { expect } from '@esm-bundle/chai';
import '../../../setup-nx.js';
import { getNx2Api } from '../../../../../scripts/utils.js';
import { loadSchemaByName, loadSchemas, openSiteSchemas } from '../../../../../blocks/form/utils/schemas.js';

const { source } = await getNx2Api();

// schemas.js has a module-level cache keyed by `${owner}/${repo}`. To keep
// tests isolated without exposing a reset hook, each test uses a unique
// (owner, repo) pair via this helper.
let suffix = 0;
const uniqueOrgRepo = () => {
  suffix += 1;
  return { owner: `org-${Date.now()}-${suffix}`, repo: `repo-${suffix}` };
};

// Helpers to build canned HTTP responses.
const listOk = (entries) => async () => ({ json: entries });
const listErr = (status = 500) => async () => ({ error: `HTTP ${status}`, status });

function buildSchemaHtml(json) {
  // Real schema HTML wraps the JSON in a single <code> element. parseFromString
  // tolerates fragments — the DOMParser wraps in html/body automatically.
  return `<code>${JSON.stringify(json)}</code>`;
}

const documentSchema = {
  type: 'object',
  title: 'Article',
  properties: {
    metadata: { $ref: 'https://headless.adobe.net/schemas/shared/metadata/versions/1.0.0' },
    data: { type: 'object', title: 'Data', properties: { title: { type: 'string' } } },
  },
  required: ['metadata', 'data'],
};

// Loads the schemas of a legacy site, or of a Helix 6 site with `hlx6: true`.
const load = ({ hlx6 = false, ...opts }) => loadSchemas({
  checkSite: async () => ({ hlx6 }),
  ...opts,
});

const noSchemas = { schemas: {}, outdated: new Set() };

const fetchFromMap = (byPath) => async ({ path }) => {
  if (byPath[path] === undefined) return { error: 'not found', status: 404 };
  return { html: byPath[path] };
};

describe('loadSchemas', () => {
  it('returns no schemas when owner is missing', async () => {
    const result = await loadSchemas({ repo: 'r' });
    expect(result).to.deep.equal(noSchemas);
  });

  it('returns no schemas when repo is missing', async () => {
    const result = await loadSchemas({ owner: 'o' });
    expect(result).to.deep.equal(noSchemas);
  });

  it('returns no schemas when neither owner nor repo is provided', async () => {
    const result = await loadSchemas();
    expect(result).to.deep.equal(noSchemas);
  });

  it('returns the error when the listing call errors', async () => {
    const { owner, repo } = uniqueOrgRepo();
    const result = await load({
      owner,
      repo,
      list: listErr(500),
      fetch: async () => ({ error: 'should never be called' }),
    });
    expect(result).to.deep.equal({ ...noSchemas, error: 'HTTP 500' });
  });

  it('returns the error when the site check fails', async () => {
    const { owner, repo } = uniqueOrgRepo();
    const result = await loadSchemas({
      owner,
      repo,
      list: listOk([{ name: 'project', ext: 'html', path: '/p.html' }]),
      fetch: async () => ({ html: buildSchemaHtml({ type: 'object' }) }),
      checkSite: async () => ({ error: 'Could not check the site.' }),
    });
    expect(result).to.deep.equal({ ...noSchemas, error: 'Could not check the site.' });
  });

  it('builds a map of schemas keyed by entry.name on the happy path', async () => {
    const { owner, repo } = uniqueOrgRepo();
    const { schemas } = await load({
      owner,
      repo,
      list: listOk([
        { name: 'project', ext: 'html', path: '/o/r/.da/forms/schemas/project.html' },
        { name: 'article', ext: 'html', path: '/o/r/.da/forms/schemas/article.html' },
      ]),
      fetch: fetchFromMap({
        '/o/r/.da/forms/schemas/project.html': buildSchemaHtml({ type: 'object', title: 'Project' }),
        '/o/r/.da/forms/schemas/article.html': buildSchemaHtml({ type: 'object', title: 'Article' }),
      }),
    });
    expect(Object.keys(schemas).sort()).to.deep.equal(['article', 'project']);
    expect(schemas.project).to.deep.equal({ type: 'object', title: 'Project' });
    expect(schemas.article).to.deep.equal({ type: 'object', title: 'Article' });
  });

  it('uses only the .json schemas of a Helix 6 site', async () => {
    const { owner, repo } = uniqueOrgRepo();
    const { schemas } = await load({
      owner,
      repo,
      hlx6: true,
      list: listOk([
        { name: 'article', ext: 'json', path: '/o/r/.da/forms/schemas/article.json' },
        { name: 'project', ext: 'html', path: '/o/r/.da/forms/schemas/project.html' },
      ]),
      fetch: fetchFromMap({
        '/o/r/.da/forms/schemas/article.json': JSON.stringify(documentSchema),
        '/o/r/.da/forms/schemas/project.html': buildSchemaHtml({ type: 'object', title: 'Project' }),
      }),
    });
    expect(schemas).to.deep.equal({ article: documentSchema });
  });

  it('uses only the .html schemas of a legacy site', async () => {
    const { owner, repo } = uniqueOrgRepo();
    const fetched = [];
    const { schemas } = await load({
      owner,
      repo,
      list: listOk([
        { name: 'article', ext: 'json', path: '/article.json' },
        { name: 'project', ext: 'html', path: '/project.html' },
      ]),
      fetch: async ({ path }) => {
        fetched.push(path);
        return { html: buildSchemaHtml({ type: 'object', title: 'Project' }) };
      },
    });
    expect(schemas).to.deep.equal({ project: { type: 'object', title: 'Project' } });
    expect(fetched).to.deep.equal(['/project.html']);
  });

  it('marks a Helix 6 schema of an older shape as outdated', async () => {
    const { owner, repo } = uniqueOrgRepo();
    const data = { type: 'object', title: 'Data', properties: { title: { type: 'string' } } };
    const plainMetadata = {
      type: 'object',
      properties: {
        metadata: { type: 'object', properties: { author: { type: 'string' } } },
        data,
      },
    };
    const result = await load({
      owner,
      repo,
      hlx6: true,
      list: listOk([
        { name: 'old-data', ext: 'json', path: '/o/r/.da/forms/schemas/old-data.json' },
        { name: 'old-meta', ext: 'json', path: '/o/r/.da/forms/schemas/old-meta.json' },
      ]),
      fetch: fetchFromMap({
        '/o/r/.da/forms/schemas/old-data.json': JSON.stringify(data),
        '/o/r/.da/forms/schemas/old-meta.json': JSON.stringify(plainMetadata),
      }),
    });
    expect(result.schemas).to.deep.equal({});
    expect([...result.outdated]).to.deep.equal(['old-data', 'old-meta']);
  });

  it('keeps a schema as authored, keyed by its file name', async () => {
    const { owner, repo } = uniqueOrgRepo();
    // Next to a root $ref, any keyword the form added (such as an `id`) is a schema error.
    const article = {
      title: 'Article',
      $ref: '#/$defs/Article',
      $defs: { Article: { type: 'object', properties: {} } },
    };
    const { schemas } = await load({
      owner,
      repo,
      list: listOk([{ name: 'article', ext: 'html', path: '/article.html' }]),
      fetch: async () => ({ html: buildSchemaHtml(article) }),
    });
    expect(schemas).to.deep.equal({ article });
  });

  it('keys a schema by its file name, even when the schema has an id', async () => {
    const { owner, repo } = uniqueOrgRepo();
    const { schemas } = await load({
      owner,
      repo,
      list: listOk([
        { name: 'article', ext: 'html', path: '/article.html' },
        { ext: 'html', path: '/unnamed.html' },
      ]),
      fetch: async () => ({ html: buildSchemaHtml({ id: 'other', type: 'object', title: 'Article' }) }),
    });
    expect(Object.keys(schemas)).to.deep.equal(['article']);
  });

  describe('a .html and a .json file with the same name', () => {
    const legacy = { type: 'object', title: 'Legacy' };
    const outdated = { type: 'object', title: 'Data', properties: { title: { type: 'string' } } };
    const entries = [
      { name: 'article', ext: 'html', path: '/article.html' },
      { name: 'article', ext: 'json', path: '/article.json' },
    ];

    async function loadArticle(hlx6, jsonSchema) {
      const { owner, repo } = uniqueOrgRepo();
      const result = await load({
        owner,
        repo,
        hlx6,
        list: listOk(entries),
        fetch: fetchFromMap({
          '/article.html': buildSchemaHtml(legacy),
          '/article.json': JSON.stringify(jsonSchema),
        }),
      });
      return result;
    }

    it('a Helix 6 site uses the .json file, also when it is outdated', async () => {
      const { schemas } = await loadArticle(true, documentSchema);
      expect(schemas.article).to.deep.equal(documentSchema);
      expect(await loadArticle(true, outdated)).to.deep.equal({
        schemas: {},
        outdated: new Set(['article']),
      });
    });

    it('a legacy site uses the .html file', async () => {
      expect(await loadArticle(false, documentSchema)).to.deep.equal({
        schemas: { article: legacy },
        outdated: new Set(),
      });
    });
  });

  it('skips a .json file that is not a JSON object', async () => {
    const { owner, repo } = uniqueOrgRepo();
    const { schemas } = await load({
      owner,
      repo,
      hlx6: true,
      list: listOk([
        { name: 'invalid', ext: 'json', path: '/invalid.json' },
        { name: 'null', ext: 'json', path: '/null.json' },
        { name: 'array', ext: 'json', path: '/array.json' },
        { name: 'ok', ext: 'json', path: '/ok.json' },
      ]),
      fetch: fetchFromMap({
        '/invalid.json': '{ not valid json }',
        '/null.json': 'null',
        '/array.json': '[]',
        '/ok.json': JSON.stringify(documentSchema),
      }),
    });
    expect(Object.keys(schemas)).to.deep.equal(['ok']);
  });

  it('skips a .json file that the SDK cannot check, instead of marking it as outdated', async () => {
    const { owner, repo } = uniqueOrgRepo();
    // The SDK checks a schema recursively, so a very deep schema throws.
    const depth = 100000;
    const deep = `${'{"type":"object","properties":{"a":'.repeat(depth)}{"type":"string"}${'}}'.repeat(depth)}`;
    const result = await load({
      owner,
      repo,
      hlx6: true,
      list: listOk([{ name: 'deep', ext: 'json', path: '/deep.json' }]),
      fetch: fetchFromMap({ '/deep.json': deep }),
    });
    expect(result).to.deep.equal(noSchemas);
  });

  it('builds the expected listing path: /<owner>/<repo>/.da/forms/schemas', async () => {
    const { owner, repo } = uniqueOrgRepo();
    let calledWithPath = null;
    await load({
      owner,
      repo,
      list: async ({ path }) => { calledWithPath = path; return { json: [] }; },
      fetch: async () => ({ error: 'never called' }),
    });
    expect(calledWithPath).to.equal(`/${owner}/${repo}/.da/forms/schemas`);
  });

  it('skips entries whose fetch returns an error (does not poison the result)', async () => {
    const { owner, repo } = uniqueOrgRepo();
    const { schemas } = await load({
      owner,
      repo,
      list: listOk([
        { name: 'broken', ext: 'html', path: '/broken.html' },
        { name: 'ok', ext: 'html', path: '/ok.html' },
      ]),
      fetch: async ({ path }) => {
        if (path === '/broken.html') return { error: 'gone', status: 404 };
        return { html: buildSchemaHtml({ type: 'object', title: 'OK' }) };
      },
    });
    expect(Object.keys(schemas)).to.deep.equal(['ok']);
    expect(schemas.ok.title).to.equal('OK');
  });

  it('skips entries with no <code> tag in the HTML', async () => {
    const { owner, repo } = uniqueOrgRepo();
    const { schemas } = await load({
      owner,
      repo,
      list: listOk([
        { name: 'no-code', ext: 'html', path: '/no-code.html' },
        { name: 'ok', ext: 'html', path: '/ok.html' },
      ]),
      fetch: fetchFromMap({
        '/no-code.html': '<p>just a paragraph, no code element</p>',
        '/ok.html': buildSchemaHtml({ type: 'object', title: 'OK' }),
      }),
    });
    expect(Object.keys(schemas)).to.deep.equal(['ok']);
  });

  it('skips entries with invalid JSON inside <code>', async () => {
    const { owner, repo } = uniqueOrgRepo();
    const { schemas } = await load({
      owner,
      repo,
      list: listOk([
        { name: 'malformed', ext: 'html', path: '/malformed.html' },
        { name: 'ok', ext: 'html', path: '/ok.html' },
      ]),
      fetch: fetchFromMap({
        '/malformed.html': '<code>{ not valid json }</code>',
        '/ok.html': buildSchemaHtml({ type: 'object', title: 'OK' }),
      }),
    });
    expect(Object.keys(schemas)).to.deep.equal(['ok']);
  });

  it('skips entries whose fetch returns html=undefined / empty', async () => {
    const { owner, repo } = uniqueOrgRepo();
    const { schemas } = await load({
      owner,
      repo,
      list: listOk([
        { name: 'empty', ext: 'html', path: '/empty.html' },
        { name: 'ok', ext: 'html', path: '/ok.html' },
      ]),
      fetch: async ({ path }) => {
        if (path === '/empty.html') return { html: '' };
        return { html: buildSchemaHtml({ type: 'object' }) };
      },
    });
    expect(Object.keys(schemas)).to.deep.equal(['ok']);
  });

  it('returns no schemas (not throws) when the listing returns an empty array', async () => {
    const { owner, repo } = uniqueOrgRepo();
    const result = await load({
      owner,
      repo,
      list: listOk([]),
      fetch: async () => ({ error: 'never called' }),
    });
    expect(result).to.deep.equal(noSchemas);
  });

  it('returns no schemas when the schema folder is missing (404 on a Helix 6 site)', async () => {
    const { owner, repo } = uniqueOrgRepo();
    const { list } = source;
    source.list = async () => ({ ok: false, status: 404, items: [] });
    try {
      const result = await load({ owner, repo, hlx6: true });
      expect(result).to.deep.equal(noSchemas);
    } finally {
      source.list = list;
    }
  });

  it('returns the error when the schema folder cannot be listed for another reason', async () => {
    const { owner, repo } = uniqueOrgRepo();
    const { list } = source;
    source.list = async () => ({ ok: false, status: 500, items: [] });
    try {
      const result = await load({ owner, repo, hlx6: true });
      expect(result.error).to.be.a('string');
    } finally {
      source.list = list;
    }
  });

  describe('caching', () => {
    it('does not re-fetch on a second call with the same owner/repo', async () => {
      const { owner, repo } = uniqueOrgRepo(); // same key for both calls
      let listCalls = 0;
      let fetchCalls = 0;
      const list = async () => {
        listCalls += 1;
        return { json: [{ name: 'project', ext: 'html', path: '/p.html' }] };
      };
      const fetch = async () => {
        fetchCalls += 1;
        return { html: buildSchemaHtml({ type: 'object', title: 'Project' }) };
      };

      const first = await load({ owner, repo, list, fetch });
      const second = await load({ owner, repo, list, fetch });

      expect(listCalls).to.equal(1); // listing happened once
      expect(fetchCalls).to.equal(1); // and the schema body was fetched once
      expect(second).to.equal(first); // same reference — cache returns identity
    });

    it('caches the error (no retry storm) when the listing fails', async () => {
      const { owner, repo } = uniqueOrgRepo();
      let listCalls = 0;
      const list = async () => {
        listCalls += 1;
        return { error: 'down', status: 500 };
      };

      const first = await load({ owner, repo, list, fetch: async () => ({}) });
      const second = await load({ owner, repo, list, fetch: async () => ({}) });

      expect(first).to.deep.equal({ ...noSchemas, error: 'down' });
      expect(second).to.equal(first);
      // Cached error — the failed listing is not retried.
      expect(listCalls).to.equal(1);
    });

    it('caches the error when the site check fails', async () => {
      const { owner, repo } = uniqueOrgRepo();
      let checks = 0;
      const checkSite = async () => {
        checks += 1;
        return { error: 'down' };
      };
      const list = listOk([{ name: 'project', ext: 'html', path: '/p.html' }]);
      const fetch = async () => ({ html: buildSchemaHtml({ type: 'object' }) });

      const first = await loadSchemas({ owner, repo, list, fetch, checkSite });
      const second = await loadSchemas({ owner, repo, list, fetch, checkSite });

      expect(first).to.deep.equal({ ...noSchemas, error: 'down' });
      expect(second).to.equal(first);
      expect(checks).to.equal(1);
    });

    it('caches separately per owner/repo pair', async () => {
      const a = uniqueOrgRepo();
      const b = uniqueOrgRepo();
      let listCalls = 0;
      const list = async ({ path }) => {
        listCalls += 1;
        return { json: [{ name: path.includes(a.owner) ? 'a-schema' : 'b-schema', ext: 'html', path: '/x.html' }] };
      };
      const fetch = async () => ({ html: buildSchemaHtml({ type: 'object' }) });

      const resA = await load({ owner: a.owner, repo: a.repo, list, fetch });
      const resB = await load({ owner: b.owner, repo: b.repo, list, fetch });

      expect(Object.keys(resA.schemas)).to.deep.equal(['a-schema']);
      expect(Object.keys(resB.schemas)).to.deep.equal(['b-schema']);
      expect(listCalls).to.equal(2); // listed once per (owner, repo)
    });
  });
});

describe('loadSchemaByName', () => {
  const entries = [
    { name: 'article', ext: 'html', path: '/s/article.html' },
    { name: 'product', ext: 'html', path: '/s/product.html' },
    { name: 'event', ext: 'html', path: '/s/event.html' },
  ];
  const recordingFetch = (html) => {
    const paths = [];
    const fetch = async ({ path }) => {
      paths.push(path);
      return { html };
    };
    return { fetch, paths };
  };
  const loadByName = ({ hlx6 = false, ...opts }) => loadSchemaByName({
    checkSite: async () => ({ hlx6 }),
    ...opts,
  });

  it('reads only the file of the named schema', async () => {
    const { fetch, paths } = recordingFetch(buildSchemaHtml({ type: 'object', title: 'Product' }));
    const result = await loadByName({ ...uniqueOrgRepo(), name: 'product', list: listOk(entries), fetch });
    expect(result).to.deep.equal({ schema: { type: 'object', title: 'Product' } });
    expect(paths).to.deep.equal(['/s/product.html']);
  });

  it('reads nothing for a schema the site does not have', async () => {
    const { fetch, paths } = recordingFetch(buildSchemaHtml({ type: 'object' }));
    const result = await loadByName({ ...uniqueOrgRepo(), name: 'missing', list: listOk(entries), fetch });
    expect(result).to.deep.equal({});
    expect(paths).to.deep.equal([]);
  });

  it('marks a Helix 6 schema of an older shape as outdated', async () => {
    const result = await loadByName({
      ...uniqueOrgRepo(),
      hlx6: true,
      name: 'old',
      list: listOk([{ name: 'old', ext: 'json', path: '/s/old.json' }]),
      fetch: async () => ({ html: JSON.stringify({ type: 'object', properties: {} }) }),
    });
    expect(result).to.deep.equal({ outdated: true });
  });

  it('returns the error when the schema folder cannot be listed', async () => {
    const result = await loadByName({ ...uniqueOrgRepo(), name: 'product', list: async () => ({ error: 'down' }) });
    expect(result).to.deep.equal({ error: 'down' });
  });

  it('returns the error when the schema cannot be read', async () => {
    const result = await loadByName({
      ...uniqueOrgRepo(),
      name: 'product',
      list: listOk(entries),
      fetch: async () => ({ error: 'Could not load source path.', status: 500 }),
    });
    expect(result).to.deep.equal({ error: 'Could not load source path.' });
  });

  it('reuses an earlier read of the same schema', async () => {
    const site = uniqueOrgRepo();
    const list = listOk(entries);
    const { fetch, paths } = recordingFetch(buildSchemaHtml({ type: 'object' }));
    await loadByName({ ...site, name: 'product', list, fetch });
    const result = await loadByName({ ...site, name: 'product', list, fetch });
    expect(result).to.deep.equal({ schema: { type: 'object' } });
    expect(paths).to.deep.equal(['/s/product.html']);
  });

  it('reads the schema again after a failed read', async () => {
    const site = uniqueOrgRepo();
    const list = listOk(entries);
    await loadByName({ ...site, name: 'product', list, fetch: async () => ({ error: 'down' }) });
    const { fetch, paths } = recordingFetch(buildSchemaHtml({ type: 'object' }));
    const result = await loadByName({ ...site, name: 'product', list, fetch });
    expect(result).to.deep.equal({ schema: { type: 'object' } });
    expect(paths).to.deep.equal(['/s/product.html']);
  });

  it('lets loadSchemas read only the schemas not read yet', async () => {
    const site = uniqueOrgRepo();
    const list = listOk(entries);
    const checkSite = async () => ({ hlx6: false });
    const { fetch, paths } = recordingFetch(buildSchemaHtml({ type: 'object' }));
    await loadSchemaByName({ ...site, name: 'product', list, fetch, checkSite });
    const { schemas } = await loadSchemas({ ...site, list, fetch, checkSite });
    expect(Object.keys(schemas)).to.deep.equal(['article', 'product', 'event']);
    expect(paths).to.deep.equal(['/s/product.html', '/s/article.html', '/s/event.html']);
  });

  it('finds no schema for a name of an object property, after loadSchemas', async () => {
    const site = uniqueOrgRepo();
    const list = listOk(entries);
    const checkSite = async () => ({ hlx6: false });
    const { fetch } = recordingFetch(buildSchemaHtml({ type: 'object' }));
    await loadSchemas({ ...site, list, fetch, checkSite });
    const result = await loadSchemaByName({ ...site, name: 'toString', list, fetch, checkSite });
    expect(result).to.deep.equal({});
  });

  it('uses the schemas loadSchemas already loaded, without a read', async () => {
    const site = uniqueOrgRepo();
    const list = listOk(entries);
    const checkSite = async () => ({ hlx6: false });
    const { fetch } = recordingFetch(buildSchemaHtml({ type: 'object', title: 'Any' }));
    await loadSchemas({ ...site, list, fetch, checkSite });

    const { fetch: again, paths } = recordingFetch(buildSchemaHtml({ type: 'object' }));
    const result = await loadSchemaByName({ ...site, name: 'event', list, fetch: again, checkSite });
    expect(result).to.deep.equal({ schema: { type: 'object', title: 'Any' } });
    expect(paths).to.deep.equal([]);
  });

  it('returns an error, and does not reject, when the list throws', async () => {
    const result = await loadByName({
      ...uniqueOrgRepo(),
      name: 'product',
      list: async () => { throw new Error('offline'); },
    });
    expect(result).to.deep.equal({ error: 'offline' });
  });
});

describe('openSiteSchemas', () => {
  const countingList = () => {
    const list = async () => {
      list.calls += 1;
      return { json: [{ name: 'project', ext: 'html', path: '/p.html' }] };
    };
    list.calls = 0;
    return list;
  };
  const open = (list) => openSiteSchemas({
    ...uniqueOrgRepo(),
    list,
    fetch: async () => ({ html: buildSchemaHtml({ type: 'object' }) }),
    checkSite: async () => ({ hlx6: false }),
  });

  it('starts to list the schema folder right away', () => {
    const list = countingList();
    open(list);
    expect(list.calls).to.equal(1);
  });

  it('shares the list between the document and the picker', async () => {
    const list = countingList();
    const site = open(list);
    const [named, all] = await Promise.all([site.byName('project'), site.all()]);
    expect(named).to.deep.equal({ schema: { type: 'object' } });
    expect(Object.keys(all.schemas)).to.deep.equal(['project']);
    expect(list.calls).to.equal(1);
  });
});
