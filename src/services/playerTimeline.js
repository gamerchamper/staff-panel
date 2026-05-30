/**
 * Unified chronological timeline for a player across panel data sources.
 */

import { buildPlayerLookup } from './playerLookup.js';

const TOXIC_TERMS = [
  'trash',
  'noob',
  'ez',
  'hack',
  'cheater',
  'kys',
  'idiot',
  'stupid',
  'toxic',
  'racist',
];

function chatIsHighlight(text) {
  const low = String(text || '').toLowerCase();
  if (!low.trim()) return null;
  if (TOXIC_TERMS.some((t) => low.includes(t))) return 'toxicity';
  if (/\b(staff|admin|mod|moderator)\b/.test(low)) return 'staff';
  if (/\b(ban|report|appeal|mute)\b/.test(low)) return 'moderation';
  return null;
}

/**
 * @param {object} db
 * @param {string} query username or UUID
 * @param {{ serverFilter?: string, defaultChatServer?: string }} opts
 */
export function buildPlayerTimeline(db, query, opts = {}) {
  const lookup = buildPlayerLookup(db, query, opts);
  if (!lookup) return null;

  const events = [];
  const username = lookup.player?.username || lookup.query;

  for (const p of lookup.punishments || []) {
    events.push({
      type: 'punishment',
      category: 'punishment',
      ts: p.createdAt,
      title: `${p.type}${p.active ? ' (active)' : ''}`,
      detail: p.reason,
      meta: { staff: p.staff, serverId: p.serverId },
    });
  }

  for (const c of lookup.cases || []) {
    events.push({
      type: 'case',
      category: 'case',
      ts: c.createdAt,
      title: `Case #${c.id} — ${c.type}`,
      detail: c.reason,
      meta: { status: c.status, staff: c.staffUsername },
    });
  }

  for (const t of lookup.tickets || []) {
    events.push({
      type: 'ticket',
      category: 'ticket',
      ts: t.openedAt,
      title: `Ticket ${t.ticketNumber}`,
      detail: t.subject,
      meta: { status: t.status },
    });
  }

  for (const m of lookup.chatMessages || []) {
    const cat = chatIsHighlight(m.message || m.message_legacy);
    if (!cat) continue;
    events.push({
      type: 'chat',
      category: cat,
      ts: m.ts,
      title: `Chat (${m.channel || 'global'})`,
      detail: String(m.message || m.message_legacy || '').slice(0, 200),
      meta: { serverId: m.server_id },
    });
  }

  const uuid = lookup.player?.uuid;
  if (uuid) {
    const joins = db
      .prepare(
        `
        SELECT ip, server_id, server_name, ts FROM player_ip_log
        WHERE uuid = ? ORDER BY ts DESC LIMIT 25
      `
      )
      .all(uuid);
    for (const j of joins) {
      events.push({
        type: 'join',
        category: 'session',
        ts: j.ts,
        title: 'Server join',
        detail: j.server_name || j.server_id || 'server',
        meta: { ip: j.ip },
      });
    }
  }

  events.sort((a, b) => Number(b.ts) - Number(a.ts));

  const cutoff = Date.now() - 180 * 86_400_000;
  const filtered = events.filter((e) => Number(e.ts) >= cutoff).slice(0, 100);

  return {
    generatedAt: Date.now(),
    query: lookup.query,
    player: lookup.player,
    eventCount: filtered.length,
    events: filtered,
    sources: {
      punishments: (lookup.punishments || []).length,
      cases: (lookup.cases || []).length,
      tickets: (lookup.tickets || []).length,
      chatHighlights: filtered.filter((e) => e.type === 'chat').length,
      joins: filtered.filter((e) => e.type === 'join').length,
    },
  };
}
