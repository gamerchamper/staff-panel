/**
 * Failed Attempts tab: banned join attempts and muted chat attempts only.
 */

const MUTE_THROTTLE_MS = 45_000;

/** Event types stored and listed in the Failed Attempts feed. */
export const FAILED_ATTEMPT_TYPES = new Set(['join_denied', 'mute_blocked']);

/** @type {Record<string, { label: string, icon: string, accent: string }>} */
export const EVENT_META = {
  join_denied: { label: 'Join blocked', icon: 'block', accent: 'deny' },
  mute_blocked: { label: 'Muted chat blocked', icon: 'volume_off', accent: 'mute' },
};

/**
 * @param {import('sql.js').Database} db
 * @param {object} row
 */
export function recordModerationEvent(db, row) {
  const eventType = String(row.event_type || row.type || '').trim();
  if (!eventType || !FAILED_ATTEMPT_TYPES.has(eventType)) return null;

  const playerName = String(row.player_name || row.playerName || row.player || '—').trim() || '—';
  const ts = row.ts != null ? Number(row.ts) : Date.now();

  if (eventType === 'mute_blocked') {
    const recent = db
      .prepare(
        `SELECT id FROM moderation_events
         WHERE event_type = 'mute_blocked' AND player_name = ? COLLATE NOCASE AND ts > ?`
      )
      .get(playerName, Date.now() - MUTE_THROTTLE_MS);
    if (recent) return null;
  }

  db.prepare(`
    INSERT INTO moderation_events (
      event_type, player_uuid, player_name, ip, server_id, server_name,
      punishment_type, reason, staff_username, message_preview, detail_json, ts
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    eventType,
    row.player_uuid || row.playerUuid || row.uuid || null,
    playerName,
    row.ip || null,
    row.server_id || row.serverId || null,
    row.server_name || row.serverName || null,
    row.punishment_type || row.punishmentType || row.punishType || null,
    row.reason != null ? String(row.reason).slice(0, 500) : null,
    row.staff_username || row.staffUsername || row.staff || null,
    row.message_preview || row.messagePreview
      ? String(row.message_preview || row.messagePreview).slice(0, 300)
      : null,
    row.detail_json || row.detailJson || null,
    ts
  );

  const idRow = db.prepare('SELECT last_insert_rowid() AS id').get();
  return idRow?.id ?? null;
}

/**
 * @param {import('sql.js').Database} db
 * @param {object} opts
 */
export function listModerationFeed(db, opts = {}) {
  const limit = Math.min(200, Math.max(1, Number(opts.limit) || 80));
  const offset = Math.max(0, Number(opts.offset) || 0);
  const eventType = opts.type ? String(opts.type).trim() : null;
  const player = opts.player ? String(opts.player).trim() : null;

  let sql = `SELECT * FROM moderation_events WHERE event_type IN ('join_denied', 'mute_blocked')`;
  const params = [];
  if (eventType && FAILED_ATTEMPT_TYPES.has(eventType)) {
    sql += ' AND event_type = ?';
    params.push(eventType);
  }
  if (player) {
    sql += ' AND (player_name LIKE ? COLLATE NOCASE OR player_uuid = ?)';
    params.push(`%${player}%`, player);
  }
  const countRow = db.prepare(sql.replace('SELECT *', 'SELECT COUNT(*) AS c')).get(...params);
  const total = countRow?.c ?? 0;
  sql += ' ORDER BY ts DESC LIMIT ? OFFSET ?';
  params.push(limit, offset);
  const rows = db.prepare(sql).all(...params);

  return {
    events: rows.map(formatFeedRow),
    total,
    limit,
    offset,
  };
}

function formatFeedRow(row) {
  const type = row.event_type;
  const meta = EVENT_META[type] || { label: type, icon: 'info', accent: 'default' };
  return {
    id: row.id,
    eventType: type,
    label: meta.label,
    icon: meta.icon,
    accent: meta.accent,
    playerName: row.player_name,
    playerUuid: row.player_uuid,
    ip: row.ip,
    serverId: row.server_id,
    serverName: row.server_name,
    punishmentType: row.punishment_type,
    reason: row.reason,
    staffUsername: row.staff_username,
    messagePreview: row.message_preview,
    detail: row.detail_json ? safeJson(row.detail_json) : null,
    ts: row.ts,
  };
}

function safeJson(raw) {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}
