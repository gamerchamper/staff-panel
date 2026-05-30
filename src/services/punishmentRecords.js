import { randomUUID } from 'crypto';
import { getSettings } from '../permissionService.js';

function rowToPublicRecord(row, hideStaff) {
  return {
    id: row.punishment_uid || row.id,
    playerName: row.player_name,
    playerUuid: row.player_uuid || null,
    type: row.type,
    reason: row.reason,
    serverId: row.server_id || null,
    active: !!row.active,
    expiresAt: row.expires_at || null,
    createdAt: row.ts,
    ip: row.ip ? maskIp(row.ip) : null,
    staff: hideStaff ? 'Staff' : row.staff_username,
  };
}

function maskIp(ip) {
  const parts = String(ip).split('.');
  if (parts.length === 4) {
    return `${parts[0]}.${parts[1]}.xxx.xxx`;
  }
  return 'hidden';
}

export function listPublicPunishmentRecords(db, query = {}) {
  const settings = getSettings(db);
  if (!settings.publicPunishmentsEnabled) {
    return { enabled: false, records: [], total: 0 };
  }

  const limit = Math.min(100, Math.max(1, Number(query.limit) || 50));
  const offset = Math.max(0, Number(query.offset) || 0);
  const player = query.player ? String(query.player).trim() : null;
  const type = query.type ? String(query.type).trim() : null;
  const activeOnly = query.active === '1' || query.active === 'true';

  let sql = 'SELECT * FROM punishments WHERE 1=1';
  const params = [];
  if (player) {
    sql += ' AND (player_name LIKE ? COLLATE NOCASE OR player_uuid = ?)';
    params.push(`%${player}%`, player);
  }
  if (type) {
    sql += ' AND type = ?';
    params.push(type);
  }
  if (activeOnly) {
    sql += ' AND active = 1 AND (expires_at IS NULL OR expires_at > ?)';
    params.push(Date.now());
  }
  const countSql = sql.replace('SELECT *', 'SELECT COUNT(*) AS c');
  const total = db.prepare(countSql).get(...params)?.c ?? 0;

  sql += ' ORDER BY ts DESC LIMIT ? OFFSET ?';
  params.push(limit, offset);

  const rows = db.prepare(sql).all(...params);
  return {
    enabled: true,
    records: rows.map((r) => rowToPublicRecord(r, settings.publicPunishmentsHideStaff)),
    total,
    limit,
    offset,
  };
}

export function expireStalePunishments(db) {
  const now = Date.now();
  const r = db
    .prepare(
      `UPDATE punishments SET active = 0
       WHERE active = 1 AND expires_at IS NOT NULL AND expires_at <= ?`
    )
    .run(now);
  return r.changes ?? 0;
}

export function newPunishmentUid() {
  return randomUUID();
}
