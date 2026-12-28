import { expect } from '@esm-bundle/chai';
import { formatDate } from '../../../../../blocks/shared/utils.js';
import {
  formatVersions, buildDisplayItems, entryKey, formatUser, toAemPath, formatLogEvents,
  getCompareArea,
} from '../../../../../blocks/shared/version/helpers.js';

const TIME_OPTS = { hour: 'numeric', minute: '2-digit' };
const DATE_OPTS = { year: 'numeric', month: 'short', day: 'numeric' };

const ver = (overrides = {}) => ({ isVersion: true, date: 'Jan 1', time: '10:00', users: [], ...overrides });

const auditGroup = (audits = [{ date: 'Jan 1', time: '09:00', users: [] }]) => ({ date: 'Jan 1', audits });

describe('entryKey', () => {
  it('uses the legacy version URL before the version ID', () => {
    expect(entryKey(ver({ url: '/versionsource/org/page.html', versionId: 'version-1' })))
      .to.equal('/versionsource/org/page.html');
  });

  it('uses the version ID for versions without a URL', () => {
    expect(entryKey(ver({ versionId: 'version-1' }))).to.equal('version-1');
  });

  it('keeps the entry itself as the fallback identity', () => {
    const entry = ver();
    expect(entryKey(entry)).to.equal(entry);
  });

  it('keeps an audit group key stable when newer audits are added', () => {
    const oldest = { timestamp: 1000 };
    expect(entryKey(auditGroup([oldest]))).to.equal('audit-1000');
    expect(entryKey(auditGroup([{ timestamp: 2000 }, oldest]))).to.equal('audit-1000');
  });

  it('preserves a zero timestamp', () => {
    expect(entryKey(auditGroup([{ timestamp: 0 }]))).to.equal('audit-0');
  });

  it('uses date and time when the audit timestamp is missing', () => {
    expect(entryKey(auditGroup())).to.equal('audit-Jan 1-09:00');
  });
});

describe('Versions helper', () => {
  it('Format user returns the plain email for a human', () => {
    expect(formatUser({ email: 'jane@example.com' })).to.equal('jane@example.com');
  });

  it('Format user appends (agent) when isAgentic is set', () => {
    expect(formatUser({ email: 'jane@example.com', isAgentic: true }))
      .to.equal('jane@example.com (agent)');
  });

  it('Format date', () => {
    const { date: d, time: t } = formatDate(1709205071123);

    expect(d).to.equal(new Date(1709205071123).toLocaleDateString([], DATE_OPTS));
    expect(t).to.equal(new Date(1709205071123).toLocaleTimeString([], TIME_OPTS));
  });

  it('Format date of now', () => {
    let before = formatDate();
    let now = new Date();
    let after = formatDate();

    if (JSON.stringify(before) !== JSON.stringify(after)) {
      // We just hit a point where there is a changeover, so try again
      before = formatDate();
      now = new Date();
      after = formatDate();
    }

    expect(before).to.deep.equal(after);
    const expectedDate = now.toLocaleDateString(undefined, DATE_OPTS);
    const expectedTime = now.toLocaleTimeString(undefined, TIME_OPTS);
    expect(expectedDate).to.equal(after.date);
    expect(expectedTime).to.equal(after.time);
  });

  it('Format versions', () => {
    const versions = [{
      url: '/versionsource/joey/abc.html',
      users: [{ email: 'anonymous' }],
      timestamp: 1715594886177,
      path: 'da-aem-boilerplate/blah7.html',
    }, {
      users: [{ email: 'furb@acme.com' }, { email: 'anonymous' }],
      timestamp: 1715766906908,
      path: 'da-aem-boilerplate/blah7.html',
    }, {
      users: [{ email: 'anonymous' }],
      timestamp: 1715701875589,
      path: 'da-aem-boilerplate/blah7.html',
    }, {
      users: [{ email: 'joe@acme.com' }],
      timestamp: 1715766405165,
      path: 'da-aem-boilerplate/blah7.html',
    }, {
      url: '/versionsource/joey/ghi.html',
      users: [{ email: 'joe@acme.com' }],
      timestamp: 1715766894180,
      path: 'da-aem-boilerplate/blah7.html',
      label: 'hello',
    }, {
      url: '/versionsource/joey/def.html',
      users: [{ email: 'anonymous' }],
      timestamp: 1715594902707,
      path: 'da-aem-boilerplate/blah7.html',
    }];

    const formatted = formatVersions(versions);

    const expected = [{
      // Audit AFTER the version (newer, same day)
      date: new Date(1715766906908).toLocaleDateString([], DATE_OPTS),
      audits: [{
        date: new Date(1715766906908).toLocaleDateString([], DATE_OPTS),
        time: new Date(1715766906908).toLocaleTimeString([], TIME_OPTS),
        users: [{ email: 'furb@acme.com' }, { email: 'anonymous' }],
        timestamp: 1715766906908,
        path: 'da-aem-boilerplate/blah7.html',
        isVersion: false,
      }],
    }, {
      date: new Date(1715766894180).toLocaleDateString([], DATE_OPTS),
      time: new Date(1715766894180).toLocaleTimeString([], TIME_OPTS),
      url: '/versionsource/joey/ghi.html',
      users: [{ email: 'joe@acme.com' }],
      timestamp: 1715766894180,
      path: 'da-aem-boilerplate/blah7.html',
      label: 'hello',
      isVersion: true,
    }, {
      // Audit BEFORE the version (older, same day — separate group)
      date: new Date(1715766405165).toLocaleDateString([], DATE_OPTS),
      audits: [{
        date: new Date(1715766405165).toLocaleDateString([], DATE_OPTS),
        time: new Date(1715766405165).toLocaleTimeString([], TIME_OPTS),
        users: [{ email: 'joe@acme.com' }],
        timestamp: 1715766405165,
        path: 'da-aem-boilerplate/blah7.html',
        isVersion: false,
      }],
    }, {
      date: new Date(1715701875589).toLocaleDateString([], DATE_OPTS),
      audits: [{
        date: new Date(1715701875589).toLocaleDateString([], DATE_OPTS),
        time: new Date(1715701875589).toLocaleTimeString([], TIME_OPTS),
        users: [{ email: 'anonymous' }],
        timestamp: 1715701875589,
        path: 'da-aem-boilerplate/blah7.html',
        isVersion: false,
      }],
    }, {
      date: new Date(1715594902707).toLocaleDateString([], DATE_OPTS),
      time: new Date(1715594902707).toLocaleTimeString([], TIME_OPTS),
      url: '/versionsource/joey/def.html',
      users: [{ email: 'anonymous' }],
      timestamp: 1715594902707,
      path: 'da-aem-boilerplate/blah7.html',
      isVersion: true,
    }, {
      date: new Date(1715594886177).toLocaleDateString([], DATE_OPTS),
      time: new Date(1715594886177).toLocaleTimeString([], TIME_OPTS),
      url: '/versionsource/joey/abc.html',
      users: [{ email: 'anonymous' }],
      timestamp: 1715594886177,
      path: 'da-aem-boilerplate/blah7.html',
      isVersion: true,
    }];

    expect(formatted).to.deep.equal(expected);
  });

  it('Does not group audit entries across a labelled version on the same day', () => {
    // All three entries are on 2024-05-18 UTC, but the version sits between the two audits:
    // ts_after (12:00) | ts_version (11:00, labelled) | ts_before (10:00)
    const TS_AFTER = 1716033600000;
    const TS_VERSION = 1716030000000;
    const TS_BEFORE = 1716026400000;

    const versions = [{
      users: [{ email: 'after@acme.com' }],
      timestamp: TS_AFTER,
      path: 'org/repo/doc.html',
    }, {
      url: '/versionsource/org/v1.html',
      users: [{ email: 'tagger@acme.com' }],
      timestamp: TS_VERSION,
      path: 'org/repo/doc.html',
      label: 'v1',
    }, {
      users: [{ email: 'before@acme.com' }],
      timestamp: TS_BEFORE,
      path: 'org/repo/doc.html',
    }];

    const formatted = formatVersions(versions);

    expect(formatted).to.have.length(3);

    // First block: audit group AFTER the version
    expect(formatted[0].isVersion).to.be.undefined;
    expect(formatted[0].audits).to.have.length(1);
    expect(formatted[0].audits[0].users[0].email).to.equal('after@acme.com');

    // Second block: the labelled version
    expect(formatted[1].isVersion).to.be.true;
    expect(formatted[1].label).to.equal('v1');

    // Third block: audit group BEFORE the version (same date, but separate group)
    expect(formatted[2].isVersion).to.be.undefined;
    expect(formatted[2].audits).to.have.length(1);
    expect(formatted[2].audits[0].users[0].email).to.equal('before@acme.com');
  });

  it('Normalizes hlx6 (.versions) records to the canonical version shape', () => {
    const versions = [{
      version: '01KVB6GVE75R432GPNZ8AVADFG',
      'doc-last-modified': '2026-06-12T18:58:32.000Z',
      'doc-path-hint': '/hello.html',
      'doc-last-modified-by': 'CPEYER@ADOBE.COM',
      'version-date': '2026-06-17T16:27:09.000Z',
      'version-by': 'CPEYER@ADOBE.COM',
      'version-comment': 'test',
    }, {
      version: '01KVB6GVE75R432GPNZ8AVADAA',
      'version-date': '2026-06-15T10:00:00.000Z',
      'version-by': 'someone@acme.com',
    }];

    const formatted = formatVersions(versions);

    // Every hlx6 record is a restorable version (no audit grouping).
    expect(formatted).to.have.length(2);

    // Sorted newest-first by version-date.
    const [first, second] = formatted;
    expect(first.isVersion).to.be.true;
    expect(first.versionId).to.equal('01KVB6GVE75R432GPNZ8AVADFG');
    expect(first.label).to.equal('test');
    expect(first.users).to.deep.equal([{ email: 'CPEYER@ADOBE.COM' }]);
    expect(first.timestamp).to.equal(Date.parse('2026-06-17T16:27:09.000Z'));
    expect(first.url).to.be.undefined;

    // A record with no comment is still a version, just unlabelled.
    expect(second.isVersion).to.be.true;
    expect(second.versionId).to.equal('01KVB6GVE75R432GPNZ8AVADAA');
    expect(second.label).to.be.undefined;
  });

  it('Collapses duplicate hlx6 records sharing the same versionId', () => {
    const versions = [{
      version: '01KVB6GVE75R432GPNZ8AVADFG',
      'version-date': '2026-06-17T16:27:09.000Z',
      'version-by': 'someone@acme.com',
      'version-comment': 'Test',
    }, {
      version: '01KVB6GVE75R432GPNZ8AVADFG',
      'version-date': '2026-06-17T16:27:09.000Z',
      'version-by': 'someone@acme.com',
      'version-comment': 'Test',
    }];

    const formatted = formatVersions(versions);

    expect(formatted).to.have.length(1);
    expect(formatted[0].versionId).to.equal('01KVB6GVE75R432GPNZ8AVADFG');
  });

  it('Collapses duplicate hlx5 version records sharing the same url', () => {
    const versions = [{
      url: '/versionsource/joey/abc.html',
      users: [{ email: 'anonymous' }],
      timestamp: 1715594886177,
      label: 'Test',
    }, {
      url: '/versionsource/joey/abc.html',
      users: [{ email: 'anonymous' }],
      timestamp: 1715594886177,
      label: 'Test',
    }];

    const formatted = formatVersions(versions);

    expect(formatted).to.have.length(1);
    expect(formatted[0].url).to.equal('/versionsource/joey/abc.html');
  });
});

describe('buildDisplayItems', () => {
  it('merges adjacent audit groups into one expand/collapse entry', () => {
    const result = buildDisplayItems([auditGroup(), auditGroup()]);
    expect(result).to.have.lengthOf(1);
    expect(result[0].audits).to.have.lengthOf(2);
  });

  it('a version between two audit groups prevents them from merging', () => {
    const result = buildDisplayItems([auditGroup(), ver(), auditGroup()]);
    expect(result).to.have.lengthOf(3);
    expect(result[0].audits).to.have.lengthOf(1);
    expect(result[2].audits).to.have.lengthOf(1);
  });

  it('collects trailing audit groups that follow the last version', () => {
    const result = buildDisplayItems([ver(), auditGroup(), auditGroup()]);
    expect(result).to.have.lengthOf(2);
    expect(result[1].audits).to.have.lengthOf(2);
  });

  it('passes through a list of only versions unchanged', () => {
    const v1 = ver();
    const v2 = ver();
    const result = buildDisplayItems([v1, v2]);
    expect(result).to.deep.equal([v1, v2]);
  });
});

describe('toAemPath', () => {
  it('maps DA doc paths to admin web paths', () => {
    expect(toAemPath('/org/site/a/b.html')).to.equal('/a/b');
    expect(toAemPath('/org/site/index.html')).to.equal('/');
    expect(toAemPath('/org/site/a/index.html')).to.equal('/a/');
    expect(toAemPath('/org/site/data.json')).to.equal('/data.json');
  });
});

describe('formatLogEvents', () => {
  const log = (overrides) => ({ path: '/a', user: 'u@x.com', timestamp: 1000, ...overrides });

  it('keeps preview/publish lifecycle events for the doc and labels them', () => {
    const events = formatLogEvents([
      log({ route: 'preview', method: 'POST' }),
      log({ route: 'preview', method: 'DELETE' }),
      log({ route: 'live', method: 'POST' }),
      log({ route: 'live', method: 'DELETE', timestamp: '2024-01-01T00:00:00.000Z' }),
    ], '/org/site/a.html');
    expect(events.map((e) => e.action)).to.deep.equal(['Previewed', 'Unpreviewed', 'Published', 'Unpublished']);
    expect(events[3].timestamp).to.equal(Date.parse('2024-01-01T00:00:00.000Z'));
    expect(events[0].users).to.deep.equal([{ email: 'u@x.com' }]);
  });

  it('drops other paths, other routes, and failed requests; matches bulk paths', () => {
    const events = formatLogEvents([
      log({ route: 'live', method: 'DELETE', path: '/b' }),
      log({ route: 'code', method: 'POST' }),
      log({ route: 'live', method: 'DELETE', status: 404 }),
      log({ route: 'live', method: 'POST', path: undefined, paths: ['/b', '/a'] }),
    ], '/org/site/a.html');
    expect(events).to.have.lengthOf(1);
    expect(events[0].action).to.equal('Published');
  });
});

describe('getCompareArea', () => {
  const mountedElements = [];

  afterEach(() => {
    while (mountedElements.length) mountedElements.pop().remove();
  });

  const mountElement = (element) => {
    document.body.append(element);
    mountedElements.push(element);
    return element;
  };

  it('returns the editor element and the open chat panel when both exist', () => {
    const editor = mountElement(document.createElement('div'));
    const chat = document.createElement('aside');
    chat.className = 'panel';
    chat.dataset.position = 'before';
    mountElement(chat);

    const area = getCompareArea(editor);

    expect(area).to.deep.equal([editor, chat]);
  });

  it('returns only the editor element when no chat panel is visible', () => {
    const editor = mountElement(document.createElement('div'));
    const hiddenChat = document.createElement('aside');
    hiddenChat.className = 'panel';
    hiddenChat.dataset.position = 'before';
    hiddenChat.hidden = true;
    mountElement(hiddenChat);

    const area = getCompareArea(editor);

    expect(area).to.deep.equal([editor]);
  });

  it('returns an empty list without an editor element even when chat is open', () => {
    const chat = document.createElement('aside');
    chat.className = 'panel';
    chat.dataset.position = 'before';
    mountElement(chat);

    const area = getCompareArea(null);

    expect(area).to.deep.equal([]);
  });
});
