import { expect } from '@esm-bundle/chai';
import { permissionEntries, teamDiff, syncRows } from '../../../../blocks/permissions/team-sheet.js';

describe('team sheet', () => {
  describe('permissionEntries', () => {
    const rules = [
      { path: '/ + **', groups: 'org-wide@a.com', actions: 'read' },
      { path: 'CONFIG', groups: 'admin@a.com', actions: 'write' },
      { path: '/s/ + **', groups: 'Writer@a.com, ORG1/authors', actions: 'write' },
      { path: '/s/blog/ + **', groups: 'writer@a.com, blog@a.com', actions: 'read' },
      { path: '/s/CONFIG', groups: 'config@a.com', actions: 'write' },
      { path: '/s/secret/ + **', groups: 'blocked@a.com', actions: '' },
      { path: '/other/ + **', groups: 'other@a.com', actions: 'write' },
      { path: '/s/ + **', groups: 'bot@techacct.adobe.com', actions: 'write' },
    ];

    it('collects read and write entries for the site and the whole org, deduped', () => {
      expect(permissionEntries(rules, 's')).to.deep.equal([
        'org-wide@a.com', 'Writer@a.com', 'ORG1/authors', 'blog@a.com',
      ]);
    });

    it('ignores config, none, other sites and technical accounts', () => {
      const entries = permissionEntries(rules, 's');
      ['admin@a.com', 'config@a.com', 'blocked@a.com', 'other@a.com', 'bot@techacct.adobe.com']
        .forEach((entry) => expect(entries).to.not.include(entry));
    });
  });

  describe('teamDiff and syncRows', () => {
    const rows = [
      { entry: 'keep@a.com' },
      { entry: 'gone@a.com', source: 'permissions' },
      { entry: 'manual@a.com', source: 'manual' },
      { entry: '' },
    ];
    const entries = ['KEEP@a.com', 'new@a.com'];

    it('adds missing entries and removes every row without access, hand-added ones included', () => {
      expect(teamDiff(rows, entries)).to.deep.equal({ add: ['new@a.com'], remove: ['gone@a.com', 'manual@a.com'] });
    });

    it('writes exactly the entries with access', () => {
      expect(syncRows(entries)).to.deep.equal([{ entry: 'KEEP@a.com' }, { entry: 'new@a.com' }]);
    });
  });
});
