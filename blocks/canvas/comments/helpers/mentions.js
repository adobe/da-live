const QUERY_RE = /(?:^|\s)@([^\s@]*(?:@[^\s@]*)?)$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function mentionQuery(text, caret) {
  const match = text.slice(0, caret).match(QUERY_RE);
  if (!match) return null;
  return { query: match[1], start: caret - match[1].length - 1 };
}

export function insertMention({ text, caret, user }) {
  const found = mentionQuery(text, caret);
  if (!found) return { text, caret };
  const label = `@${user.name} `;
  return {
    text: `${text.slice(0, found.start)}${label}${text.slice(caret)}`,
    caret: found.start + label.length,
  };
}

function matchRank(user, q) {
  const name = user.name.toLowerCase();
  const email = user.email.toLowerCase();
  if (name.startsWith(q)) return 0;
  if (name.split(/\s+/).some((word) => word.startsWith(q))) return 1;
  if (email.startsWith(q)) return 2;
  if (name.includes(q) || email.includes(q)) return 3;
  return -1;
}

function typedEmail(users, q, domains) {
  if (!EMAIL_RE.test(q) || users.some((u) => u.email.toLowerCase() === q)) return [];
  const domain = q.split('@')[1];
  return domains.includes(domain) ? [{ email: q, name: q }] : [];
}

export function filterRoster(users, query, { limit = 6, likely = [], domains = [] } = {}) {
  const q = query.trim().toLowerCase();
  const closeness = (user) => {
    const index = likely.indexOf(user.email.toLowerCase());
    return index === -1 ? likely.length : index;
  };
  const ranked = users
    .map((user) => ({ user, rank: q ? matchRank(user, q) : 0 }))
    .filter(({ rank }) => rank !== -1)
    .sort((a, b) => a.rank - b.rank || closeness(a.user) - closeness(b.user))
    .map(({ user }) => user);
  return [...ranked, ...typedEmail(users, q, domains)].slice(0, limit);
}

export function likelyPeople({ threadId, comments = [], present = [], self }) {
  const inThread = comments
    .filter((c) => threadId && (c.id === threadId || c.threadId === threadId))
    .flatMap((c) => [c.author, ...(c.mentions ?? [])]);
  const commenters = [...comments]
    .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
    .map((c) => c.author);
  const emails = [...inThread, ...present, ...commenters]
    .map((person) => person?.email?.toLowerCase())
    .filter((email) => email && email !== self?.toLowerCase());
  return [...new Set(emails)];
}

export function activeMentions(text, mentions = []) {
  const seen = new Set();
  return mentions.filter((m) => {
    if (seen.has(m.email) || !text.includes(`@${m.name}`)) return false;
    seen.add(m.email);
    return true;
  });
}

export function splitMentions(body = '', mentions = []) {
  if (!mentions.length) return [{ text: body }];
  const names = [...mentions].sort((a, b) => b.name.length - a.name.length);
  const pattern = new RegExp(`@(${names.map((m) => escapeRegExp(m.name)).join('|')})`, 'g');
  const segments = [];
  let last = 0;
  body.replace(pattern, (match, name, offset) => {
    if (offset > last) segments.push({ text: body.slice(last, offset) });
    segments.push({ mention: mentions.find((m) => m.name === name) });
    last = offset + match.length;
    return match;
  });
  if (last < body.length) segments.push({ text: body.slice(last) });
  return segments;
}

export function buildRoster(members, people = []) {
  const names = new Map(people
    .filter((person) => person?.email && person.name)
    .map((person) => [person.email.toLowerCase(), person.name]));
  return members
    .map(({ email, name }) => ({
      email,
      name: name && name !== email ? name : names.get(email) ?? email,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
