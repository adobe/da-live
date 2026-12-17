import { expect } from '@esm-bundle/chai';
import {
  mentionQuery,
  insertMention,
  filterRoster,
  activeMentions,
  splitMentions,
  buildRoster,
  likelyPeople,
} from '../../../../../../blocks/canvas/comments/helpers/mentions.js';

const alice = { name: 'Alice Smith', email: 'alice@example.com' };
const bob = { name: 'Bob Jones', email: 'bob@example.com' };

describe('mentions', () => {
  describe('mentionQuery', () => {
    it('finds the @ token before the caret', () => {
      expect(mentionQuery('hey @ali', 8)).to.deep.equal({ query: 'ali', start: 4 });
      expect(mentionQuery('@', 1)).to.deep.equal({ query: '', start: 0 });
      expect(mentionQuery('hi @kim@jet2.com', 16)).to.deep.equal({ query: 'kim@jet2.com', start: 3 });
    });

    it('ignores emails and text after whitespace', () => {
      expect(mentionQuery('mail me@x.com', 13)).to.equal(null);
      expect(mentionQuery('@ali done', 9)).to.equal(null);
    });
  });

  describe('insertMention', () => {
    it('replaces the query with the name and moves the caret', () => {
      const out = insertMention({ text: 'hey @ali now', caret: 8, user: alice });
      expect(out.text).to.equal('hey @Alice Smith  now');
      expect(out.caret).to.equal(17);
    });

    it('is a no-op without an active query', () => {
      expect(insertMention({ text: 'plain', caret: 5, user: alice })).to.deep.equal({ text: 'plain', caret: 5 });
    });
  });

  describe('filterRoster', () => {
    it('matches name or email, case-insensitively, with a limit', () => {
      expect(filterRoster([alice, bob], 'BOB')).to.deep.equal([bob]);
      expect(filterRoster([alice, bob], 'example')).to.deep.equal([alice, bob]);
      expect(filterRoster([alice, bob], '', { limit: 1 })).to.deep.equal([alice]);
    });

    it('ranks name starts, then word starts, then email starts, then anywhere', () => {
      const brian = { name: 'Brian Andrews', email: 'b@example.com' };
      const joanna = { name: 'Joanna Lee', email: 'jo@example.com' };
      const andrew = { name: 'Andrew Ray', email: 'ray@example.com' };
      const sam = { name: 'Sam Ortiz', email: 'ann@example.com' };
      expect(filterRoster([brian, joanna, andrew, sam], 'an').map((u) => u.name))
        .to.deep.equal(['Andrew Ray', 'Brian Andrews', 'Sam Ortiz', 'Joanna Lee']);
    });

    it('puts likely people first, for a bare @ and among equal matches', () => {
      expect(filterRoster([alice, bob], '', { likely: ['bob@example.com'] })).to.deep.equal([bob, alice]);
      expect(filterRoster([alice, bob], 'example', { likely: ['bob@example.com'] })).to.deep.equal([bob, alice]);
    });

    it('offers a typed email only when it matches a team domain', () => {
      const typed = { email: 'kim@jet2.com', name: 'kim@jet2.com' };
      expect(filterRoster([alice], 'kim@jet2.com', { domains: ['jet2.com'] })).to.deep.equal([typed]);
      expect(filterRoster([alice], 'kim@other.com', { domains: ['jet2.com'] })).to.deep.equal([]);
      expect(filterRoster([alice], 'alice@example.com', { domains: ['example.com'] })).to.deep.equal([alice]);
    });
  });

  describe('likelyPeople', () => {
    it('orders the thread, then people here now, then recent commenters, without yourself', () => {
      const comments = [
        { id: 't1', threadId: null, author: alice, createdAt: 1 },
        { id: 'r1', threadId: 't1', author: { email: 'Me@x.com' }, mentions: [bob], createdAt: 2 },
        { id: 't2', threadId: null, author: { email: 'old@x.com' }, createdAt: 3 },
      ];
      expect(likelyPeople({ threadId: 't1', comments, present: [{ email: 'here@x.com' }], self: 'me@x.com' })).to.deep.equal(['alice@example.com', 'bob@example.com', 'here@x.com', 'old@x.com']);
      expect(likelyPeople({ comments, self: 'me@x.com' })).to.deep.equal(['old@x.com', 'alice@example.com']);
    });
  });

  describe('activeMentions', () => {
    it('drops mentions whose name was edited out and dedupes by email', () => {
      const text = 'ping @Alice Smith and @Alice Smith';
      expect(activeMentions(text, [alice, bob, alice])).to.deep.equal([alice]);
    });
  });

  describe('splitMentions', () => {
    it('splits a body into text and mention segments', () => {
      const body = 'hi @Alice Smith, cc @Bob Jones';
      expect(splitMentions(body, [alice, bob])).to.deep.equal([
        { text: 'hi ' },
        { mention: alice },
        { text: ', cc ' },
        { mention: bob },
      ]);
    });

    it('returns plain text when there are no mentions', () => {
      expect(splitMentions('just text', [])).to.deep.equal([{ text: 'just text' }]);
      expect(splitMentions('@Alice Smith', undefined)).to.deep.equal([{ text: '@Alice Smith' }]);
    });
  });

  describe('buildRoster', () => {
    it('keeps listed names, fills email-only names from known people, and sorts', () => {
      const members = [
        { email: 'pat@example.com', name: 'Pat Lee' },
        { email: 'sam@example.com', name: 'sam@example.com' },
        { email: 'zoe@example.com', name: 'zoe@example.com' },
      ];
      const people = [null, { name: 'Sam Ortiz', email: 'Sam@example.com' }, { name: 'No Email' }];
      expect(buildRoster(members, people)).to.deep.equal([
        { email: 'pat@example.com', name: 'Pat Lee' },
        { email: 'sam@example.com', name: 'Sam Ortiz' },
        { email: 'zoe@example.com', name: 'zoe@example.com' },
      ]);
    });
  });
});
