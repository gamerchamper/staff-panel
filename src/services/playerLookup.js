import { getPlayerProfile } from './playerProfile.js';
import { isPlayerBlacklisted } from './playerBlacklist.js';
import {
  preparePlayerChatMessages,
  listChatServersForMessages,
  filterChatByServer,
} from './chatDedup.js';

function formatPunishment(row) {
  return {
    id: row.id,
    type: row.type,
    reason: row.reason,
    staff: row.staff_username || row.staff || '—',
    serverId: row.server_id,
    createdAt: row.ts ?? row.created_at,
    expiresAt: row.expires_at,
    active: row.active === 1 || row.active === true,
    ip: row.ip || null,
  };
}

function formatCase(row) {
  return {
    id: row.id,
    playerName: row.player_name,
    type: row.type,
    status: row.status,
    reason: row.reason,
    staffUsername: row.staff_username,
    createdAt: row.created_at,
    messageCount: row.message_count ?? 0,
    discordThreadId: row.discord_thread_id || null,
  };
}

function formatTicket(row, matchReasons = []) {
  return {
    id: row.id,
    ticketNumber: row.ticket_number,
    status: row.status,
    openerName: row.opener_name,
    openerMcName: row.opener_mc_name,
    subject: row.subject,
    openedAt: row.opened_at,
    closedAt: row.closed_at,
    matchReasons: [...matchReasons],
  };
}

function formatTicketMessageHit(row) {
  return {
    id: row.id,
    ticketId: row.ticket_id,
    ticketNumber: row.ticket_number,
    ticketStatus: row.status,
    subject: row.subject,
    openerName: row.opener_name,
    authorName: row.author_name,
    authorType: row.author_type,
    content: row.content,
    ts: row.ts,
  };
}

function lookupLikePatterns(raw, username) {
  const patterns = new Set();
  const add = (s) => {
    const t = String(s || '').trim();
    if (t.length >= 2) patterns.add(`%${t}%`);
  };
  add(raw);
  add(username);
  return [...patterns];
}

function ticketMatchReason(row, like) {
  const needle = like.slice(1, -1).toLowerCase();
  const reasons = [];
  if (row.opener_name && row.opener_name.toLowerCase().includes(needle)) reasons.push('opener');
  if (row.opener_mc_name && row.opener_mc_name.toLowerCase().includes(needle)) reasons.push('mc name');
  if (row.subject && row.subject.toLowerCase().includes(needle)) reasons.push('subject');
  return reasons;
}

/** Tickets linked to player (opener/subject) or any message mentioning them — all statuses. */
function loadLookupTickets(db, patterns) {
  const ticketsMap = new Map();

  const mergeTicket = (row, reasons) => {
    const id = row.id;
    const prev = ticketsMap.get(id);
    if (prev) {
      for (const r of reasons) {
        if (!prev.matchReasons.includes(r)) prev.matchReasons.push(r);
      }
      return;
    }
    ticketsMap.set(id, formatTicket(row, reasons));
  };

  for (const like of patterns) {
    const openerRows = db
      .prepare(
        `
        SELECT * FROM tickets
        WHERE opener_name LIKE ? COLLATE NOCASE
           OR opener_mc_name LIKE ? COLLATE NOCASE
           OR subject LIKE ? COLLATE NOCASE
      `
      )
      .all(like, like, like);
    for (const row of openerRows) {
      const reasons = ticketMatchReason(row, like);
      mergeTicket(row, reasons.length ? reasons : ['ticket']);
    }

    const viaMessages = db
      .prepare(
        `
        SELECT DISTINCT t.* FROM tickets t
        INNER JOIN ticket_messages m ON m.ticket_id = t.id
        WHERE m.content LIKE ? COLLATE NOCASE
      `
      )
      .all(like);
    for (const row of viaMessages) {
      mergeTicket(row, ['message']);
    }
  }

  return [...ticketsMap.values()].sort((a, b) => (b.openedAt || 0) - (a.openedAt || 0)).slice(0, 50);
}

function loadTicketMessageHits(db, patterns, limit = 100) {
  const seen = new Set();
  const hits = [];
  for (const like of patterns) {
    const rows = db
      .prepare(
        `
        SELECT m.id, m.ticket_id, m.author_type, m.author_name, m.content, m.ts,
               t.ticket_number, t.status, t.subject, t.opener_name
        FROM ticket_messages m
        INNER JOIN tickets t ON t.id = m.ticket_id
        WHERE m.content LIKE ? COLLATE NOCASE
        ORDER BY m.ts DESC
        LIMIT ?
      `
      )
      .all(like, limit);
    for (const row of rows) {
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      hits.push(formatTicketMessageHit(row));
    }
  }
  hits.sort((a, b) => (b.ts || 0) - (a.ts || 0));
  return hits.slice(0, limit);
}

function formatChatRow(m) {
  return {
    id: m.id,
    ts: m.ts,
    server_id: m.server_id,
    server_name: m.server_name,
    player_name: m.player_name,
    player_uuid: m.player_uuid,
    message: m.message,
    message_legacy: m.message_legacy,
    channel: m.channel || 'global',
    recipient: m.recipient,
  };
}

function loadRawChat(db, like, uuid, raw) {
  return db
    .prepare(
      `
      SELECT * FROM chat_log
      WHERE player_name LIKE ? COLLATE NOCASE OR player_uuid = ?
      ORDER BY ts DESC LIMIT 400
    `
    )
    .all(like, uuid || raw)
    .reverse()
    .map(formatChatRow);
}

function loadLinkedServerTypes(db) {
  const rows = db.prepare('SELECT slug, bridge_type FROM linked_servers').all();
  const types = Object.fromEntries(rows.map((r) => [r.slug, r.bridge_type || 'paper']));
  const live = db
    .prepare(
      `SELECT DISTINCT server_id FROM chat_log WHERE server_id IS NOT NULL AND TRIM(server_id) != '' LIMIT 50`
    )
    .all();
  for (const r of live) {
    if (r.server_id && !types[r.server_id]) types[r.server_id] = 'paper';
  }
  return types;
}

/**
 * Full cross-database player lookup by username or UUID.
 * @param {{ serverFilter?: string, defaultChatServer?: string }} opts
 */
export function buildPlayerLookup(db, query, opts = {}) {
  const raw = String(query || '').trim();
  if (!raw || raw.length < 2) return null;
  if (isPlayerBlacklisted(db, raw)) return null;

  const defaultChatServer = String(opts.defaultChatServer || '').trim();
  let serverFilter = opts.serverFilter;
  if (serverFilter === undefined || serverFilter === null) {
    serverFilter = defaultChatServer || 'all';
  } else {
    serverFilter = String(serverFilter).trim() || 'all';
  }

  const serverTypes = loadLinkedServerTypes(db);
  const linkedServers = Object.entries(serverTypes).map(([slug, bridgeType]) => ({
    slug,
    bridgeType,
  }));

  const profile = getPlayerProfile(db, raw);
  const username = profile?.registry?.username || raw;
  const uuid = profile?.registry?.uuid || null;
  const like = `%${raw}%`;

  const punishments = db
    .prepare(
      `
      SELECT * FROM punishments
      WHERE player_name LIKE ? COLLATE NOCASE
         OR player_uuid = ?
         OR (? != '' AND ip LIKE ?)
      ORDER BY ts DESC LIMIT 80
    `
    )
    .all(like, uuid || raw, raw, like)
    .map(formatPunishment);

  const cases = db
    .prepare(
      `
      SELECT c.*,
        (SELECT COUNT(*) FROM punishment_case_messages m WHERE m.case_id = c.id) AS message_count
      FROM punishment_cases c
      WHERE c.player_name LIKE ? COLLATE NOCASE OR c.player_uuid = ?
      ORDER BY c.created_at DESC LIMIT 40
    `
    )
    .all(like, uuid || raw)
    .map(formatCase);

  const ticketPatterns = lookupLikePatterns(raw, username);
  const tickets = loadLookupTickets(db, ticketPatterns);
  const ticketMessageHits = loadTicketMessageHits(db, ticketPatterns);

  let rawChat = profile?.allMessages?.map((m) => formatChatRow(m)) || [];
  if (!rawChat.length) rawChat = loadRawChat(db, like, uuid, raw);

  const chatServers = listChatServersForMessages(rawChat, linkedServers);
  const chatMessages = preparePlayerChatMessages(rawChat, {
    serverFilter,
    preferredServerId: defaultChatServer,
    serverTypes,
  }).slice(-120);

  const filteredForStats = filterChatByServer(rawChat, serverFilter);
  const chatStats = {
    total: filteredForStats.length,
    pm: filteredForStats.filter((m) => m.channel === 'pm').length,
    servers: new Set(filteredForStats.map((m) => m.server_id)).size,
  };

  const registry = profile?.registry || {
    uuid,
    username: raw,
    firstSeen:
      chatMessages[0]?.ts ||
      punishments[punishments.length - 1]?.createdAt ||
      null,
    lastSeen:
      chatMessages[chatMessages.length - 1]?.ts ||
      punishments[0]?.createdAt ||
      cases[0]?.createdAt ||
      null,
    messageCount: chatStats.total,
    punishmentCount: punishments.length,
  };

  const hasData =
    profile ||
    punishments.length ||
    cases.length ||
    tickets.length ||
    ticketMessageHits.length ||
    rawChat.length;

  if (!hasData) return null;

  return {
    query: raw,
    player: registry,
    stats: {
      chatMessages: chatStats.total,
      pmMessages: chatStats.pm,
      servers: chatStats.servers,
      punishments: punishments.length,
      cases: cases.length,
      tickets: tickets.length,
      ticketMentions: ticketMessageHits.length,
      ips: profile?.ips?.length || 0,
    },
    ips: profile?.ips || [],
    altsByIp: profile?.altsByIp || {},
    sessions: profile?.sessions?.slice(0, 50) || [],
    punishments,
    cases,
    tickets,
    ticketMessageHits,
    chatMessages,
    chatServers,
    chatServerFilter: serverFilter,
    defaultChatServer,
    nameVariants: collectNameVariants(db, raw, uuid, username),
  };
}

function collectNameVariants(db, raw, uuid, username) {
  const names = new Set();
  if (username) names.add(username);
  if (raw) names.add(raw);
  const rows = db
    .prepare(
      `
      SELECT DISTINCT player_name AS n FROM chat_log
      WHERE player_name LIKE ? COLLATE NOCASE OR player_uuid = ?
      UNION
      SELECT DISTINCT player_name FROM punishments
      WHERE player_name LIKE ? COLLATE NOCASE
      UNION
      SELECT DISTINCT opener_mc_name AS n FROM tickets
      WHERE opener_mc_name LIKE ? COLLATE NOCASE AND TRIM(opener_mc_name) != ''
      UNION
      SELECT DISTINCT opener_name AS n FROM tickets
      WHERE opener_name LIKE ? COLLATE NOCASE
      LIMIT 20
    `
    )
    .all(`%${raw}%`, uuid || raw, `%${raw}%`, `%${raw}%`, `%${raw}%`);
  for (const r of rows) {
    if (r.n?.trim()) names.add(r.n.trim());
  }
  return [...names];
}
