import { setSetting, getSetting } from '../permissionService.js';
import { parseDiscordChannelId } from './punishmentCases.js';
import { normalizeTicketStatus } from './ticketStatus.js';

export const TICKET_STATUS_CATEGORY_MAP_KEY = 'ticket_status_category_map';

export function parseTicketStatusCategoryMap(raw) {
  if (!raw) return {};
  let parsed = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return {};
    }
  }
  if (Array.isArray(parsed)) {
    const out = {};
    for (const row of parsed) {
      const status = normalizeTicketStatus(row?.status);
      const categoryId =
        parseDiscordChannelId(row?.categoryId) || String(row?.categoryId || '').trim();
      if (status && categoryId) out[status] = categoryId;
    }
    return out;
  }
  if (typeof parsed !== 'object') return {};
  const out = {};
  for (const [key, value] of Object.entries(parsed)) {
    const status = normalizeTicketStatus(key);
    const categoryId = parseDiscordChannelId(value) || String(value || '').trim();
    if (status && categoryId) out[status] = categoryId;
  }
  return out;
}

export function ticketStatusCategoryMapToEntries(map) {
  return Object.entries(parseTicketStatusCategoryMap(map)).map(([status, categoryId]) => ({
    status,
    categoryId,
  }));
}

export function getTicketStatusCategoryMap(db) {
  return parseTicketStatusCategoryMap(getSetting(db, TICKET_STATUS_CATEGORY_MAP_KEY, '{}'));
}

export function getCategoryIdForTicketStatus(db, status) {
  const map = getTicketStatusCategoryMap(db);
  return map[normalizeTicketStatus(status)] || null;
}

/**
 * @param {object} db
 * @param {Array<{status:string,categoryId:string}>|object} entries
 * @param {string[]|null} allowedStatuses — when set, drop mappings for unknown statuses
 */
export function saveTicketStatusCategoryMap(db, entries, allowedStatuses = null) {
  const allowed = allowedStatuses
    ? new Set(allowedStatuses.map((s) => normalizeTicketStatus(s)).filter(Boolean))
    : null;
  const map = parseTicketStatusCategoryMap(entries);
  const pruned = {};
  for (const [status, categoryId] of Object.entries(map)) {
    if (allowed && !allowed.has(status)) continue;
    pruned[status] = categoryId;
  }
  setSetting(db, TICKET_STATUS_CATEGORY_MAP_KEY, JSON.stringify(pruned));
  return pruned;
}
