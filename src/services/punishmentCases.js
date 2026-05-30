import { newPunishmentUid } from './punishmentRecords.js';
import { getStaffByDiscordId, getStaffByUsername } from '../staffStore.js';

export const CASE_STATUSES = [
  'unknown',
  'open',
  'mute',
  'tempban',
  'ban',
  'warn',
  'kick',
  'resolved',
  'closed',
];

export function parseDiscordThreadId(input) {
  const s = String(input || '').trim();
  const m = s.match(/discord(?:app)?\.com\/channels\/\d+\/\d+\/(\d+)/i);
  if (m) return m[1];
  if (/^\d{17,20}$/.test(s)) return s;
  return null;
}

/** Parent forum/text channel ID from a Discord channel URL (not a thread URL). */
export function parseDiscordChannelId(input) {
  const s = String(input || '').trim();
  const threadMatch = s.match(/discord(?:app)?\.com\/channels\/\d+\/\d+\/(\d+)/i);
  if (threadMatch) return null;
  const m = s.match(/discord(?:app)?\.com\/channels\/\d+\/(\d+)/i);
  if (m) return m[1];
  if (/^\d{17,20}$/.test(s)) return s;
  return null;
}

export function resolveDiscordAuthor(db, discordUser, member = null) {
  const discordName = member?.displayName || discordUser.globalName || discordUser.username;
  const staff = getStaffByDiscordId(db, discordUser.id);
  if (staff) {
    return {
      authorUsername: `${staff.username} (${discordName})`,
      authorRole: staff.group_slug || 'staff',
      messageType: 'discord',
      staffLinked: true,
    };
  }
  return {
    authorUsername: discordName,
    authorRole: 'discord',
    messageType: 'discord',
    staffLinked: false,
  };
}

export function resolveStaffDisplayFromDiscordId(db, client, discordId) {
  if (!discordId) return 'Discord';
  const staff = getStaffByDiscordId(db, discordId);
  const user = client?.users?.cache?.get(discordId);
  const discordName = user?.globalName || user?.username || 'Discord user';
  if (staff) return `${staff.username} (${discordName})`;
  return discordName;
}

export function resolveInitialCaseStatus(type, active) {
  const t = String(type || '').toLowerCase();
  if (!active) return 'resolved';
  if (['mute', 'tempban', 'ban', 'warn', 'kick'].includes(t)) return t;
  return 'open';
}

export function getCaseByPunishmentUid(db, punishmentUid) {
  if (!punishmentUid) return null;
  return db.prepare('SELECT * FROM punishment_cases WHERE punishment_uid = ?').get(punishmentUid);
}

export function createCaseFromPunishment(db, {
  punishmentUid,
  punishmentId,
  playerUuid,
  playerName,
  type,
  reason,
  staffUsername,
  serverId,
  expiresAt,
  active,
  source = 'panel',
  status = null,
}) {
  const uid = punishmentUid || newPunishmentUid();
  const existing = getCaseByPunishmentUid(db, uid);
  if (existing) return { caseId: existing.id, punishmentUid: uid, existing: true };

  const initialStatus = status || resolveInitialCaseStatus(type, active);
  const now = Date.now();
  db.prepare(
    `INSERT INTO punishment_cases (
      punishment_uid, punishment_id, player_uuid, player_name, type, reason,
      staff_username, server_id, expires_at, active, status, source, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    uid,
    punishmentId ?? null,
    playerUuid ?? null,
    playerName,
    type,
    reason,
    staffUsername,
    serverId || 'network',
    expiresAt ?? null,
    active ? 1 : 0,
    initialStatus,
    source || 'panel',
    now,
    now
  );
  const caseId = db.prepare('SELECT last_insert_rowid() AS id').get()?.id;
  if (caseId) {
    addCaseMessage(db, caseId, 'system', 'System', 'system', formatSystemMessage(type, playerName, staffUsername, reason));
  }
  return { caseId: caseId || null, punishmentUid: uid, existing: false };
}

export function createCaseFromForumThread(db, {
  punishmentUid,
  punishmentId,
  playerUuid,
  playerName,
  type,
  reason,
  staffUsername,
  serverId,
  expiresAt,
  active,
  source = 'discord',
  status = null,
  threadId,
  guildId,
  parentChannelId,
  creatorDiscordId,
}) {
  const uid = punishmentUid || newPunishmentUid();
  const existing = getCaseByPunishmentUid(db, uid);
  if (existing) return { caseId: existing.id, punishmentUid: uid, existing: true };

  const initialStatus = status || resolveInitialCaseStatus(type, active);
  const now = Date.now();
  db.prepare(
    `INSERT INTO punishment_cases (
      punishment_uid, punishment_id, player_uuid, player_name, type, reason,
      staff_username, server_id, expires_at, active, status, source,
      discord_thread_id, discord_guild_id, discord_parent_channel_id, discord_creator_id,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    uid,
    punishmentId ?? null,
    playerUuid ?? null,
    playerName,
    type,
    reason,
    staffUsername,
    serverId || 'network',
    expiresAt ?? null,
    active ? 1 : 0,
    initialStatus,
    source || 'discord',
    threadId,
    guildId || null,
    parentChannelId || null,
    creatorDiscordId || null,
    now,
    now
  );
  const caseId = db.prepare('SELECT last_insert_rowid() AS id').get()?.id;
  return { caseId: caseId || null, punishmentUid: uid, existing: false };
}

export function createCaseFromDiscordThread(db, {
  threadId,
  guildId,
  parentChannelId,
  creatorDiscordId,
  playerName,
  reason,
  staffUsername,
}) {
  const existing = getCaseByThreadId(db, threadId);
  if (existing) return { caseId: existing.id, existing: true, punishmentUid: existing.punishment_uid };

  const uid = newPunishmentUid();
  const now = Date.now();
  const player = String(playerName || 'Unknown player').trim().slice(0, 64) || 'Unknown player';
  const caseReason = String(reason || 'Imported from Discord thread').trim().slice(0, 500);

  db.prepare(
    `INSERT INTO punishment_cases (
      punishment_uid, punishment_id, player_uuid, player_name, type, reason,
      staff_username, server_id, expires_at, active, status, source,
      discord_thread_id, discord_guild_id, discord_parent_channel_id, discord_creator_id,
      created_at, updated_at
    ) VALUES (?, NULL, NULL, ?, 'unknown', ?, ?, 'discord', NULL, 0, 'unknown', 'discord',
      ?, ?, ?, ?, ?, ?)`
  ).run(
    uid,
    player,
    caseReason,
    staffUsername || 'Discord',
    threadId,
    guildId || null,
    parentChannelId || null,
    creatorDiscordId || null,
    now,
    now
  );
  const caseId = db.prepare('SELECT last_insert_rowid() AS id').get()?.id;
  if (caseId) {
    addCaseMessage(
      db,
      caseId,
      'system',
      'System',
      'system',
      `Discord thread linked. Punishment type is **unknown** until staff update status in the panel.`
    );
  }
  return { caseId: caseId || null, existing: false, punishmentUid: uid };
}

function formatSystemMessage(type, playerName, staff, reason) {
  return `**${String(type).toUpperCase()}** issued against **${playerName}** by **${staff}**.\nReason: ${reason}`;
}

export function addCaseMessage(db, caseId, authorUsername, authorRole, messageType, content) {
  const now = Date.now();
  db.prepare(
    `INSERT INTO punishment_case_messages (case_id, author_username, author_role, message_type, content, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(caseId, authorUsername, authorRole || 'staff', messageType || 'proof', String(content).slice(0, 4000), now);
  db.prepare('UPDATE punishment_cases SET updated_at = ? WHERE id = ?').run(now, caseId);
}

export function addCaseMessageFromDiscord(db, {
  caseId,
  authorUsername,
  authorRole,
  messageType,
  content,
  discordMessageId,
  authorDiscordId,
  attachmentsJson,
  createdAt,
}) {
  if (discordMessageId) {
    const existing = db
      .prepare('SELECT id FROM punishment_case_messages WHERE discord_message_id = ?')
      .get(discordMessageId);
    if (existing) return false;
  }
  const now = createdAt || Date.now();
  db.prepare(
    `INSERT INTO punishment_case_messages (
      case_id, author_username, author_role, message_type, content,
      discord_message_id, author_discord_id, attachments_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    caseId,
    authorUsername,
    authorRole || 'discord',
    messageType || 'discord',
    String(content || '').slice(0, 4000),
    discordMessageId ?? null,
    authorDiscordId ?? null,
    attachmentsJson ?? null,
    now
  );
  db.prepare('UPDATE punishment_cases SET updated_at = ? WHERE id = ?').run(now, caseId);
  return true;
}

export function getCaseByThreadId(db, threadId) {
  return db.prepare('SELECT * FROM punishment_cases WHERE discord_thread_id = ?').get(threadId);
}

/** Attach punishment record metadata to a case imported from Discord (e.g. forum scanner race). */
export function linkPunishmentMetadataToCase(db, caseId, meta) {
  const now = Date.now();
  db.prepare(
    `UPDATE punishment_cases SET
      punishment_uid = COALESCE(punishment_uid, ?),
      punishment_id = COALESCE(punishment_id, ?),
      player_uuid = COALESCE(player_uuid, ?),
      expires_at = COALESCE(expires_at, ?),
      source = CASE WHEN source = 'discord' AND ? IS NOT NULL THEN ? ELSE source END,
      updated_at = ?
    WHERE id = ?`
  ).run(
    meta.punishmentUid ?? null,
    meta.punishmentId ?? null,
    meta.playerUuid ?? null,
    meta.expiresAt ?? null,
    meta.source ?? null,
    meta.source ?? null,
    now,
    caseId
  );
  return db.prepare('SELECT * FROM punishment_cases WHERE id = ?').get(caseId);
}

export function getLatestDiscordMessageId(db, caseId) {
  const row = db
    .prepare(
      `SELECT discord_message_id FROM punishment_case_messages
       WHERE case_id = ? AND discord_message_id IS NOT NULL
       ORDER BY created_at DESC LIMIT 1`
    )
    .get(caseId);
  return row?.discord_message_id || null;
}

export const CASE_PUNISH_TYPES = [
  'unknown',
  'mute',
  'unmute',
  'warn',
  'kick',
  'ban',
  'tempban',
  'unban',
  'ipban',
  'ipunban',
];

export function updateCaseType(db, caseId, type) {
  const normalized = String(type || '').trim().toLowerCase();
  if (!normalized) throw new Error('Type required');
  const now = Date.now();
  db.prepare('UPDATE punishment_cases SET type = ?, updated_at = ? WHERE id = ?').run(
    normalized,
    now,
    caseId
  );
  return normalized;
}

export function updateCaseStatus(db, caseId, status) {
  const normalized = String(status || '').trim().toLowerCase();
  if (!CASE_STATUSES.includes(normalized)) {
    throw new Error(`Invalid status. Allowed: ${CASE_STATUSES.join(', ')}`);
  }
  const now = Date.now();
  db.prepare('UPDATE punishment_cases SET status = ?, updated_at = ? WHERE id = ?').run(normalized, now, caseId);
  return normalized;
}

export function linkCaseToDiscordThread(db, caseId, { threadId, guildId, parentChannelId, creatorDiscordId }) {
  const now = Date.now();
  db.prepare(
    `UPDATE punishment_cases SET
      discord_thread_id = ?,
      discord_guild_id = ?,
      discord_parent_channel_id = ?,
      discord_creator_id = COALESCE(?, discord_creator_id),
      source = CASE WHEN source = 'panel' THEN 'panel' ELSE 'discord' END,
      updated_at = ?
     WHERE id = ?`
  ).run(threadId, guildId || null, parentChannelId || null, creatorDiscordId || null, now, caseId);
}

export function listPunishmentCases(db, query = {}) {
  const limit = Math.min(100, Math.max(1, Number(query.limit) || 50));
  const offset = Math.max(0, Number(query.offset) || 0);
  const player = query.player ? String(query.player).trim() : null;

  let sql = `
    SELECT c.*,
      (SELECT COUNT(*) FROM punishment_case_messages m WHERE m.case_id = c.id) AS message_count,
      (SELECT MIN(m.created_at) FROM punishment_case_messages m WHERE m.case_id = c.id) AS first_message_at
    FROM punishment_cases c WHERE 1=1
  `;
  const params = [];
  if (player) {
    sql += ' AND (c.player_name LIKE ? COLLATE NOCASE OR c.player_uuid = ?)';
    params.push(`%${player}%`, player);
  }
  let countSql = 'SELECT COUNT(*) AS c FROM punishment_cases c WHERE 1=1';
  const countParams = [];
  if (player) {
    countSql += ' AND (c.player_name LIKE ? COLLATE NOCASE OR c.player_uuid = ?)';
    countParams.push(`%${player}%`, player);
  }
  const total = db.prepare(countSql).get(...countParams)?.c ?? 0;
  sql += ` ORDER BY COALESCE(
    (SELECT MIN(m.created_at) FROM punishment_case_messages m WHERE m.case_id = c.id),
    c.created_at
  ) DESC LIMIT ? OFFSET ?`;
  params.push(limit, offset);
  const rows = db.prepare(sql).all(...params);
  return { cases: rows, total, limit, offset };
}

export function getPunishmentCase(db, caseId) {
  const c = db.prepare('SELECT * FROM punishment_cases WHERE id = ?').get(caseId);
  if (!c) return null;
  const messages = db
    .prepare(`SELECT * FROM punishment_case_messages WHERE case_id = ? ORDER BY created_at ASC`)
    .all(caseId);
  return { case: c, messages };
}

/** Remove case and all messages from the panel database. */
export function deletePunishmentCase(db, caseId) {
  const row = db.prepare('SELECT id FROM punishment_cases WHERE id = ?').get(caseId);
  if (!row) return false;
  db.prepare('DELETE FROM punishment_case_messages WHERE case_id = ?').run(caseId);
  db.prepare('DELETE FROM punishment_cases WHERE id = ?').run(caseId);
  return true;
}

export function getCaseMessagesSince(db, caseId, since = 0) {
  return db
    .prepare(
      `SELECT * FROM punishment_case_messages WHERE case_id = ? AND created_at > ? ORDER BY created_at ASC`
    )
    .all(caseId, since);
}

export function serializeDiscordAttachments(message) {
  const items = [];
  if (message.attachments?.size) {
    for (const a of message.attachments.values()) {
      items.push({
        url: a.url,
        proxyUrl: a.proxyURL || a.url,
        name: a.name || 'attachment',
        contentType: a.contentType || null,
        width: a.width || null,
        height: a.height || null,
      });
    }
  }
  for (const e of message.embeds || []) {
    const video = e.video?.url;
    if (video) {
      items.push({
        url: video,
        proxyUrl: video,
        name: e.title || 'embed video',
        contentType: 'video/mp4',
        width: e.video?.width || null,
        height: e.video?.height || null,
      });
      continue;
    }
    const img = e.image?.url || e.thumbnail?.url;
    if (img) {
      items.push({
        url: img,
        proxyUrl: img,
        name: e.title || 'embed image',
        contentType: 'image/png',
        width: e.image?.width || e.thumbnail?.width || null,
        height: e.image?.height || e.thumbnail?.height || null,
      });
    }
  }
  return items.length ? JSON.stringify(items) : null;
}
