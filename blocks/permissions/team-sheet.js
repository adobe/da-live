import { readSource, saveSource } from '../config/api.js';
import { firstSheetName, getRows, setRows } from '../config/sheets.js';

const TEAM_SHEET = '/.da/team.json';

const key = (value) => String(value ?? '').trim().toLowerCase();
const compactPath = (path) => String(path ?? '').replace(/\s/g, '');
const isTechnicalAccount = (entry) => key(entry).endsWith('@techacct.adobe.com');

function coversSiteContent(path, site) {
  const compact = compactPath(path);
  if (compact === '/+**') return true;
  return compact.startsWith(`/${site}/`) && !compact.endsWith('/CONFIG');
}

export function permissionEntries(rules, site) {
  const entries = new Map();
  rules
    .filter((rule) => (rule.actions === 'read' || rule.actions === 'write')
      && coversSiteContent(rule.path, site))
    .flatMap((rule) => String(rule.groups ?? '').split(','))
    .map((entry) => entry.trim())
    .filter((entry) => entry && !isTechnicalAccount(entry))
    .forEach((entry) => {
      if (!entries.has(key(entry))) entries.set(key(entry), entry);
    });
  return [...entries.values()];
}

export function teamDiff(rows, entries) {
  const wanted = new Set(entries.map(key));
  const present = new Set(rows.map((row) => key(row.entry)));
  return {
    add: entries.filter((entry) => !present.has(key(entry))),
    remove: rows.map((row) => row.entry).filter((entry) => key(entry) && !wanted.has(key(entry))),
  };
}

export const syncRows = (entries) => entries.map((entry) => ({ entry }));

export async function readTeamRows(org, site) {
  const result = await readSource(org, site, TEAM_SHEET);
  if (result.status === 404) return { status: 'missing', rows: [] };
  if (!result.ok || !result.data) return { status: 'error', rows: [] };
  return { status: 'ok', rows: getRows(result.data, firstSheetName(result.data)) };
}

export function syncTeamSheet(org, site, entries) {
  return saveSource(org, site, TEAM_SHEET, (json) => {
    const sheet = firstSheetName(json);
    return setRows(json, syncRows(entries), sheet);
  });
}
