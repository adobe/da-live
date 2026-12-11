import { expect } from '@esm-bundle/chai';
import '../../../setup-nx.js';
import { getNx2Api } from '../../../../../scripts/utils.js';
import { loadSchemas } from '../../../../../blocks/form/utils/schemas.js';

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

// Marks a site as Helix 6 for the nx2 site check, so its reads run on the site pacer without a
// ping. Returns the cleanup.
const HLX6_KEY = 'hlx6-upgrade';
function markHelix6({ owner, repo }) {
  const sites = JSON.parse(localStorage.getItem(HLX6_KEY)) ?? {};
  localStorage.setItem(HLX6_KEY, JSON.stringify({ ...sites, [`/${owner}/${repo}`]: true }));
  return () => {
    const current = JSON.parse(localStorage.getItem(HLX6_KEY)) ?? {};
    delete current[`/${owner}/${repo}`];
    localStorage.setItem(HLX6_KEY, JSON.stringify(current));
  };
}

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

  it('reports each schema as it loads, starting from the listed file names', async () => {
    const { owner, repo } = uniqueOrgRepo();
    const reports = [];
    let releaseArticle;
    const articleRead = new Promise((resolve) => { releaseArticle = resolve; });
    const loading = load({
      owner,
      repo,
      list: listOk([
        { name: 'project', ext: 'html', path: '/project.html' },
        { name: 'article', ext: 'html', path: '/article.html' },
      ]),
      fetch: async ({ path }) => {
        if (path === '/article.html') await articleRead;
        return { html: buildSchemaHtml({ type: 'object', title: path }) };
      },
      onProgress: (progress) => reports.push(progress),
    });
    await new Promise((resolve) => { setTimeout(resolve); });
    releaseArticle();
    await loading;

    expect(reports.map(({ schemas, pending }) => [Object.keys(schemas), pending])).to.deep.equal([
      [[], ['project', 'article']],
      [['project'], ['article']],
      [['project', 'article'], []],
    ]);
    reports.length = 0;
    await load({ owner, repo, onProgress: (progress) => reports.push(progress) });
    expect(reports).to.deep.equal([]);
  });

  it('reads the first 20 schemas at once, and paces the rest', async () => {
    const { owner, repo } = uniqueOrgRepo();
    const entries = Array.from({ length: 22 }, (_, i) => ({ name: `s${i}`, ext: 'html', path: `/s${i}.html` }));
    const bursts = {};
    await load({
      owner,
      repo,
      list: listOk(entries),
      fetch: async ({ path, burst }) => {
        bursts[path] = burst;
        return { html: buildSchemaHtml({ type: 'object' }) };
      },
    });
    expect(entries.filter(({ path }) => bursts[path]).map(({ name }) => name))
      .to.deep.equal(entries.slice(0, 20).map(({ name }) => name));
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
    const site = uniqueOrgRepo();
    const unmark = markHelix6(site);
    const { list } = source;
    source.list = async () => ({ ok: false, status: 404, items: [] });
    try {
      const result = await load({ ...site, hlx6: true });
      expect(result).to.deep.equal(noSchemas);
    } finally {
      source.list = list;
      unmark();
    }
  });

  it('returns the error when the schema folder cannot be listed for another reason', async () => {
    const site = uniqueOrgRepo();
    const unmark = markHelix6(site);
    const { list } = source;
    source.list = async () => ({ ok: false, status: 500, items: [] });
    try {
      const result = await load({ ...site, hlx6: true });
      expect(result.error).to.be.a('string');
    } finally {
      source.list = list;
      unmark();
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

    it('does not cache a rate limited listing, so the next load retries it', async () => {
      const { owner, repo } = uniqueOrgRepo();
      let listCalls = 0;
      const list = async () => {
        listCalls += 1;
        return listCalls === 1
          ? { error: 'Could not list path.', status: 429 }
          : { json: [{ name: 'project', ext: 'html', path: '/p.html' }] };
      };
      const fetch = async () => ({ html: buildSchemaHtml({ type: 'object' }) });

      const first = await load({ owner, repo, list, fetch });
      const second = await load({ owner, repo, list, fetch });

      expect(first).to.deep.equal({ ...noSchemas, error: 'The site is busy.', busy: true });
      expect(Object.keys(second.schemas)).to.deep.equal(['project']);
      expect(listCalls).to.equal(2);
    });

    it('reports the site busy, not a partial list, when a schema read is rate limited', async () => {
      const { owner, repo } = uniqueOrgRepo();
      const list = listOk([
        { name: 'a', ext: 'html', path: '/a.html' },
        { name: 'b', ext: 'html', path: '/b.html' },
      ]);
      let busy = true;
      const fetch = async ({ path }) => {
        if (path === '/b.html' && busy) return { error: 'Could not load source path.', status: 429 };
        return { html: buildSchemaHtml({ type: 'object' }) };
      };

      const first = await load({ owner, repo, list, fetch });
      busy = false;
      const second = await load({ owner, repo, list, fetch });

      expect(first).to.deep.equal({ ...noSchemas, error: 'The site is busy.', busy: true });
      expect(Object.keys(second.schemas)).to.deep.equal(['a', 'b']);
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
