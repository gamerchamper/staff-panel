import {
  isPlayerBlacklisted,
  filterBlacklistedPlayers,
  filterBlacklistedChatMessages,
} from './playerBlacklist.js';

function resolveUsername(db, uuid, hint = '') {
  const h = String(hint || '').trim();
  if (h && h !== 'Unknown') return h;

  const reg = db.prepare('SELECT username FROM player_registry WHERE uuid = ?').get(uuid);
  if (reg?.username?.trim()) return reg.username.trim();

  const ip = db
    .prepare('SELECT username FROM player_ip_log WHERE uuid = ? ORDER BY ts DESC LIMIT 1')
    .get(uuid);
  if (ip?.username?.trim()) return ip.username.trim();

  const chatUuid = db
    .prepare(
      'SELECT player_name FROM chat_log WHERE player_uuid = ? AND player_name IS NOT NULL ORDER BY ts DESC LIMIT 1'
    )
    .get(uuid);
  if (chatUuid?.player_name?.trim()) return chatUuid.player_name.trim();

  if (h) return h;

  const chatName = db
    .prepare(
      'SELECT player_name FROM chat_log WHERE player_name = ? COLLATE NOCASE ORDER BY ts DESC LIMIT 1'
    )
    .get(uuid);
  if (chatName?.player_name?.trim()) return chatName.player_name.trim();

  return uuid && uuid.length > 8 ? uuid.slice(0, 8) + '…' : uuid || 'Player';
}

export function upsertPlayer(db, { uuid, username, serverId, serverName, ip }) {
  const now = Date.now();
  const name = resolveUsername(db, uuid, username);
  const existing = db.prepare('SELECT * FROM player_registry WHERE uuid = ?').get(uuid);
  if (existing) {
    db.prepare(
      'UPDATE player_registry SET username = ?, last_seen = ?, updated_at = ? WHERE uuid = ?'
    ).run(name, now, now, uuid);
  } else {
    db.prepare(
      'INSERT INTO player_registry (uuid, username, first_seen, last_seen, updated_at) VALUES (?, ?, ?, ?, ?)'
    ).run(uuid, name, now, now, now);
  }

  if (ip) {
    db.prepare(`
      INSERT INTO player_ip_log (uuid, username, ip, server_id, server_name, ts)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(uuid, name, ip, serverId || 'default', serverName || null, now);
  }
}

function enrichPlayerRow(db, row) {
  if (!row) return null;
  const uuid = row.uuid || row.username;
  const username = resolveUsername(db, row.uuid, row.username);
  let first = row.first_seen;
  let last = row.last_seen;
  const stats = db
    .prepare(`
      SELECT MIN(ts) AS first_ts, MAX(ts) AS last_ts, COUNT(*) AS msg_count
      FROM chat_log
      WHERE player_uuid = ? OR player_name = ? COLLATE NOCASE
    `)
    .get(row.uuid, username);
  const ipStats = row.uuid
    ? db
        .prepare(`
          SELECT COUNT(DISTINCT ip) AS ip_count, COUNT(*) AS join_count, MAX(ts) AS last_join
          FROM player_ip_log WHERE uuid = ?
        `)
        .get(row.uuid)
    : null;
  const punishCount = db
    .prepare('SELECT COUNT(*) AS c FROM punishments WHERE player_name = ? COLLATE NOCASE')
    .get(username);

  if (stats) {
    if (!first && stats.first_ts) first = stats.first_ts;
    if (!last && stats.last_ts) last = stats.last_ts;
  }
  if (ipStats?.last_join && (!last || ipStats.last_join > last)) last = ipStats.last_join;

  return {
    uuid,
    username,
    firstSeen: Number(first) || null,
    lastSeen: Number(last) || null,
    messageCount: Number(stats?.msg_count) || 0,
    ipCount: Number(ipStats?.ip_count) || 0,
    joinCount: Number(ipStats?.join_count) || 0,
    punishmentCount: Number(punishCount?.c) || 0,
  };
}

/** Backfill registry from chat + IP history (run on panel startup). */
export function backfillPlayerRegistry(db) {
  const fromChat = db
    .prepare(`
      SELECT player_uuid AS uuid, player_name AS username, MIN(ts) AS first_seen, MAX(ts) AS last_seen
      FROM chat_log
      WHERE player_uuid IS NOT NULL AND player_name IS NOT NULL AND TRIM(player_name) != ''
      GROUP BY player_uuid
    `)
    .all();
  for (const row of fromChat) {
    const existing = db.prepare('SELECT * FROM player_registry WHERE uuid = ?').get(row.uuid);
    const name = resolveUsername(db, row.uuid, row.username);
    const now = Date.now();
    if (existing) {
      const first = Math.min(existing.first_seen || row.first_seen, row.first_seen);
      const last = Math.max(existing.last_seen || row.last_seen, row.last_seen);
      db.prepare(
        'UPDATE player_registry SET username = ?, first_seen = ?, last_seen = ?, updated_at = ? WHERE uuid = ?'
      ).run(name, first, last, now, row.uuid);
    } else {
      db.prepare(
        'INSERT INTO player_registry (uuid, username, first_seen, last_seen, updated_at) VALUES (?, ?, ?, ?, ?)'
      ).run(row.uuid, name, row.first_seen, row.last_seen, now);
    }
  }

  const fromIp = db
    .prepare(`
      SELECT uuid, username, MIN(ts) AS first_seen, MAX(ts) AS last_seen
      FROM player_ip_log
      GROUP BY uuid
    `)
    .all();
  for (const row of fromIp) {
    upsertPlayer(db, { uuid: row.uuid, username: row.username });
    const existing = db.prepare('SELECT * FROM player_registry WHERE uuid = ?').get(row.uuid);
    if (existing) {
      const first = Math.min(existing.first_seen || row.first_seen, row.first_seen);
      const last = Math.max(existing.last_seen || row.last_seen, row.last_seen);
      db.prepare('UPDATE player_registry SET first_seen = ?, last_seen = ? WHERE uuid = ?').run(
        first,
        last,
        row.uuid
      );
    }
  }

  const fromPunish = db
    .prepare(`
      SELECT DISTINCT player_uuid AS uuid, player_name AS username
      FROM punishments
      WHERE player_uuid IS NOT NULL AND TRIM(player_uuid) != ''
    `)
    .all();
  for (const row of fromPunish) {
    upsertPlayer(db, { uuid: row.uuid, username: row.username });
  }
}

function playerMapKey(r) {
  return r.uuid || `name:${String(r.username || '').toLowerCase()}`;
}

function mergePlayerMaps(merged, rows) {
  for (const r of rows) {
    const key = playerMapKey(r);
    if (!key || key === 'name:') continue;
    const prev = merged.get(key);
    if (!prev || (r.last_seen || r.lastSeen || 0) > (prev.last_seen || prev.lastSeen || 0)) {
      merged.set(key, { ...r, _mapKey: key });
    }
  }
}

export function searchPlayers(db, query, limit = 80) {
  const q = `%${query}%`;
  const registry = db
    .prepare(`
      SELECT * FROM player_registry
      WHERE username LIKE ? OR uuid LIKE ?
      ORDER BY last_seen DESC LIMIT ?
    `)
    .all(q, q, limit);

  const chatRows = db
    .prepare(`
      SELECT player_uuid AS uuid, player_name AS username, MAX(ts) AS last_seen, MIN(ts) AS first_seen
      FROM chat_log
      WHERE (player_name LIKE ? OR player_uuid LIKE ?)
        AND player_uuid IS NOT NULL AND TRIM(player_name) != ''
      GROUP BY player_uuid
      ORDER BY last_seen DESC
      LIMIT ?
    `)
    .all(q, q, limit);

  const ipRows = db
    .prepare(`
      SELECT uuid, username, MAX(ts) AS last_seen, MIN(ts) AS first_seen
      FROM player_ip_log
      WHERE username LIKE ? OR uuid LIKE ?
      GROUP BY uuid
      ORDER BY last_seen DESC
      LIMIT ?
    `)
    .all(q, q, limit);

  const merged = new Map();
  mergePlayerMaps(merged, registry);
  mergePlayerMaps(merged, chatRows);
  mergePlayerMaps(merged, ipRows);

  const rows = [...merged.values()]
    .sort((a, b) => (b.last_seen || b.lastSeen || 0) - (a.last_seen || a.lastSeen || 0))
    .slice(0, limit)
    .map((r) => enrichPlayerRow(db, r))
    .filter(Boolean);
  return filterBlacklistedPlayers(db, rows);
}

export function listRecentPlayers(db, limit = 120) {
  const registry = db
    .prepare('SELECT * FROM player_registry ORDER BY last_seen DESC LIMIT ?')
    .all(limit * 2);

  const merged = new Map();
  mergePlayerMaps(merged, registry);

  const extra = db
    .prepare(`
      SELECT player_uuid AS uuid, player_name AS username, MAX(ts) AS last_seen, MIN(ts) AS first_seen
      FROM chat_log
      WHERE player_uuid IS NOT NULL AND TRIM(player_name) != ''
      GROUP BY player_uuid
      ORDER BY last_seen DESC
      LIMIT ?
    `)
    .all(limit * 2);
  mergePlayerMaps(merged, extra);

  const fromIp = db
    .prepare(`
      SELECT uuid, username, MAX(ts) AS last_seen, MIN(ts) AS first_seen
      FROM player_ip_log
      GROUP BY uuid
      ORDER BY last_seen DESC
      LIMIT ?
    `)
    .all(limit);
  mergePlayerMaps(merged, fromIp);

  const fromPunish = db
    .prepare(`
      SELECT player_uuid AS uuid, player_name AS username, MAX(ts) AS last_seen, MIN(ts) AS first_seen
      FROM punishments
      WHERE player_name IS NOT NULL AND TRIM(player_name) != ''
      GROUP BY player_name
      ORDER BY last_seen DESC
      LIMIT ?
    `)
    .all(limit);
  for (const row of fromPunish) {
    if (!row.uuid) {
      const byName = db.prepare('SELECT * FROM player_registry WHERE username = ? COLLATE NOCASE').get(
        row.username
      );
      if (byName) {
        mergePlayerMaps(merged, [byName]);
        continue;
      }
      row.uuid = null;
    }
    mergePlayerMaps(merged, [row]);
  }

  const rows = [...merged.values()]
    .sort((a, b) => (b.last_seen || 0) - (a.last_seen || 0))
    .slice(0, limit)
    .map((r) => enrichPlayerRow(db, r))
    .filter(Boolean);
  return filterBlacklistedPlayers(db, rows);
}

function formatChatRow(m) {
  return {
    id: m.id,
    ts: m.ts,
    server_id: m.server_id,
    server_name: m.server_name,
    player_uuid: m.player_uuid,
    player_name: m.player_name,
    display_name: m.display_name,
    prefix: m.prefix,
    suffix: m.suffix,
    primary_group: m.primary_group,
    message: m.message,
    message_legacy: m.message_legacy,
    channel: m.channel || 'global',
    recipient: m.recipient,
  };
}

export function getPlayerProfile(db, uuidOrName) {
  const lookupId = decodeURIComponent(String(uuidOrName));

  let reg = db.prepare('SELECT * FROM player_registry WHERE uuid = ?').get(lookupId);
  if (!reg) {
    reg = db.prepare('SELECT * FROM player_registry WHERE username = ? COLLATE NOCASE').get(lookupId);
  }
  if (!reg) {
    const fromChat = db
      .prepare(`
        SELECT player_uuid AS uuid, player_name AS username,
               MIN(ts) AS first_seen, MAX(ts) AS last_seen
        FROM chat_log
        WHERE player_uuid = ? OR player_name = ? COLLATE NOCASE
        GROUP BY player_uuid, player_name
        ORDER BY last_seen DESC
        LIMIT 1
      `)
      .get(lookupId, lookupId);
    if (!fromChat) {
      const fromIp = db
        .prepare(`
          SELECT uuid, username, MIN(ts) AS first_seen, MAX(ts) AS last_seen
          FROM player_ip_log
          WHERE uuid = ? OR username = ? COLLATE NOCASE
          GROUP BY uuid
          LIMIT 1
        `)
        .get(lookupId, lookupId);
      if (!fromIp) return null;
      reg = {
        uuid: fromIp.uuid,
        username: fromIp.username,
        first_seen: fromIp.first_seen,
        last_seen: fromIp.last_seen,
        updated_at: fromIp.last_seen,
      };
    } else {
      reg = {
        uuid: fromChat.uuid || uuidOrName,
        username: fromChat.username,
        first_seen: fromChat.first_seen,
        last_seen: fromChat.last_seen,
        updated_at: fromChat.last_seen,
      };
    }
    upsertPlayer(db, { uuid: reg.uuid, username: reg.username });
    reg = db.prepare('SELECT * FROM player_registry WHERE uuid = ?').get(reg.uuid) || reg;
  }

  const enriched = enrichPlayerRow(db, reg);
  if (!enriched || isPlayerBlacklisted(db, enriched.username)) return null;
  const username = enriched.username;

  const sessions = reg.uuid
    ? db.prepare(`SELECT * FROM player_ip_log WHERE uuid = ? ORDER BY ts DESC LIMIT 300`).all(reg.uuid)
    : [];

  const ipSummary = new Map();
  for (const s of sessions) {
    if (!ipSummary.has(s.ip)) {
      ipSummary.set(s.ip, { ip: s.ip, firstSeen: s.ts, lastSeen: s.ts, joinCount: 1, servers: new Set() });
    }
    const row = ipSummary.get(s.ip);
    row.joinCount++;
    row.lastSeen = Math.max(row.lastSeen, s.ts);
    row.firstSeen = Math.min(row.firstSeen, s.ts);
    if (s.server_id) row.servers.add(s.server_id);
  }
  const ips = [...ipSummary.values()].map((r) => ({
    ip: r.ip,
    firstSeen: r.firstSeen,
    lastSeen: r.lastSeen,
    joinCount: r.joinCount,
    servers: [...r.servers],
  }));

  const ipRows = reg.uuid
    ? db.prepare('SELECT DISTINCT ip FROM player_ip_log WHERE uuid = ?').all(reg.uuid)
    : [];
  const altsByIp = {};
  for (const row of ipRows) {
    const alts = db
      .prepare(`
        SELECT DISTINCT uuid, username FROM player_ip_log
        WHERE ip = ? AND uuid != ? ORDER BY username
      `)
      .all(row.ip, reg.uuid);
    if (alts.length) {
      const visible = alts
        .map((a) => ({
          uuid: a.uuid,
          username: resolveUsername(db, a.uuid, a.username),
        }))
        .filter((a) => !isPlayerBlacklisted(db, a.username));
      if (visible.length) altsByIp[row.ip] = visible;
    }
  }

  const allMessages = db
    .prepare(`
      SELECT * FROM chat_log
      WHERE player_uuid = ? OR player_name = ? COLLATE NOCASE
      ORDER BY ts DESC LIMIT 800
    `)
    .all(reg.uuid || '', username);

  const globalMessages = allMessages.filter((m) => !m.channel || m.channel === '' || m.channel === 'global');
  const privateMessages = allMessages.filter((m) => m.channel === 'pm');
  const otherMessages = allMessages.filter(
    (m) => m.channel && m.channel !== 'global' && m.channel !== 'pm'
  );

  const punishments = db
    .prepare(`
      SELECT * FROM punishments
      WHERE player_name = ? COLLATE NOCASE OR player_uuid = ?
      ORDER BY ts DESC LIMIT 100
    `)
    .all(username, reg.uuid);

  const stats = db
    .prepare(`
      SELECT
        COUNT(*) AS total_msgs,
        SUM(CASE WHEN channel = 'pm' THEN 1 ELSE 0 END) AS pm_msgs,
        COUNT(DISTINCT server_id) AS servers
      FROM chat_log
      WHERE player_uuid = ? OR player_name = ? COLLATE NOCASE
    `)
    .get(reg.uuid, username);

  const toRows = (list) => filterBlacklistedChatMessages(db, list.map(formatChatRow)).reverse();

  return {
    registry: enriched,
    ips,
    altsByIp,
    messages: toRows(globalMessages),
    privateMessages: toRows(privateMessages),
    otherMessages: toRows(otherMessages),
    allMessages: toRows(allMessages),
    sessions: sessions.map((s) => ({
      ip: s.ip,
      serverId: s.server_id,
      serverName: s.server_name,
      ts: s.ts,
      username: s.username,
    })),
    punishments: punishments.map((p) => ({
      id: p.id,
      type: p.type,
      reason: p.reason,
      staffUsername: p.staff_username,
      serverId: p.server_id,
      expiresAt: p.expires_at,
      active: !!p.active,
      ts: p.ts,
    })),
    stats: {
      totalMessages: Number(stats?.total_msgs) || 0,
      pmMessages: Number(stats?.pm_msgs) || 0,
      uniqueIps: ips.length,
      uniqueServers: Number(stats?.servers) || 0,
      altIps: Object.keys(altsByIp).length,
      punishments: punishments.length,
    },
  };
}
