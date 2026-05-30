import { randomUUID } from 'crypto';
import { staffHasPermission, getSettings } from '../permissionService.js';
import { audit, resolveStaffForIngame } from '../staffStore.js';
import { upsertPlayer } from './playerProfile.js';
import { getActionById, applyPlaceholders } from './punishmentConfig.js';
import { newPunishmentUid } from './punishmentRecords.js';
import { getCaseByPunishmentUid } from './punishmentCases.js';
import { syncPunishmentToVelocity, NETWORK_SYNC_TYPES } from './punishmentSync.js';

const NETWORK_TYPES = new Set(['ban', 'tempban', 'unban', 'ipban', 'ipunban', 'kick']);

function resolvePunishTargets(bridge, serverId, bridgeType) {
  if (serverId) return [serverId];
  const online = bridge.list().filter((s) => s.online);
  const velocity = online.find((s) => s.bridgeType === 'velocity');
  const papers = online.filter((s) => s.bridgeType !== 'velocity');
  if (NETWORK_TYPES.has(bridgeType)) {
    const ids = [];
    if (velocity) ids.push(velocity.serverId);
    for (const p of papers) ids.push(p.serverId);
    return [...new Set(ids)];
  }
  if (velocity) {
    return [velocity.serverId, ...papers.map((p) => p.serverId)];
  }
  return papers.map((p) => p.serverId);
}

async function executeOnBridges(bridge, action, payload, serverId, bridgeOpts) {
  const targets = resolvePunishTargets(bridge, serverId, action.bridgeType);
  if (!targets.length) throw new Error('No Minecraft servers connected');

  const velocityId = targets.find((id) => bridge.get(id)?.bridgeType === 'velocity');
  const paperIds = targets.filter((id) => id !== velocityId);

  let lastResult = null;
  let banKickText = payload.banKickText ?? null;
  let kickMessage = payload.kickMessage ?? null;
  const errors = [];

  for (const targetId of paperIds) {
    try {
      const paperPayload = { ...payload, banKickText, kickMessage };
      lastResult = await bridge.request('punish', paperPayload, targetId, bridgeOpts);
      if (lastResult?.banKickText) banKickText = lastResult.banKickText;
      if (lastResult?.kickMessage) kickMessage = lastResult.kickMessage;
    } catch (e) {
      errors.push(`${targetId}: ${e.message}`);
    }
  }

  if (velocityId) {
    try {
      const velPayload = { ...payload, banKickText, kickMessage, source: 'panel' };
      lastResult = await bridge.request('punish', velPayload, velocityId, bridgeOpts);
    } catch (e) {
      errors.push(`${velocityId}: ${e.message}`);
    }
  }

  if (!lastResult && errors.length) {
    throw new Error(errors.join('; '));
  }
  return { result: lastResult, targets, errors, banKickText, kickMessage };
}

function lookupPlayerIp(db, playerName, playerUuid) {
  if (playerUuid) {
    const row = db
      .prepare(
        `SELECT ip FROM player_ip_log WHERE uuid = ? ORDER BY ts DESC LIMIT 1`
      )
      .get(playerUuid);
    if (row?.ip) return row.ip;
  }
  const row = db
    .prepare(
      `SELECT ip FROM player_ip_log WHERE username = ? COLLATE NOCASE ORDER BY ts DESC LIMIT 1`
    )
    .get(playerName);
  return row?.ip || null;
}

export async function applyPunishment(db, bridge, staff, groupSlug, type, body) {
  const action = getActionById(db, type);
  if (!action) throw new Error(`Unknown punishment action: ${type}`);

  if (!staffHasPermission(groupSlug, action.permission)) {
    throw new Error('Permission denied');
  }

  const playerName = String(body.playerName || '').trim();
  const reason = String(body.reason || 'No reason provided').trim().slice(0, 500);
  const durationMinutes = body.durationMinutes != null ? Number(body.durationMinutes) : null;
  let ip = body.ip != null ? String(body.ip).trim() : null;
  const serverId =
    body.serverId != null && body.serverId !== '' ? String(body.serverId) : action.serverId;

  if (action.bridgeType === 'ipban' || action.bridgeType === 'ipunban') {
    if (!ip && playerName) {
      ip = lookupPlayerIp(db, playerName, body.playerUuid || null);
    }
    if (!ip) throw new Error('IP address required (or player must have a known IP in records)');
  } else if (!playerName) {
    throw new Error('Player name required');
  }

  if (action.needsDuration && (!durationMinutes || durationMinutes <= 0)) {
    throw new Error('Duration (minutes) is required for this action');
  }

  const expiresAt =
    durationMinutes && durationMinutes > 0 ? Date.now() + durationMinutes * 60 * 1000 : null;

  const serverBridge = serverId ? bridge.get(serverId) : null;
  const serverName = serverBridge?.serverName || serverId || 'network';

  const placeholderCtx = {
    playerName,
    reason,
    staffUsername: staff.username,
    durationMinutes,
    expiresAt,
    serverId: serverId || '',
    serverName,
    ip: ip || '',
  };

  let result = { message: 'OK', playerUuid: null };
  const bridgeOpts = { filesDefaultServer: getSettings(db).filesDefaultServer };
  const punishmentUid = newPunishmentUid();

  if (action.mode === 'console') {
    for (const tmpl of action.commands) {
      const command = applyPlaceholders(tmpl, placeholderCtx);
      if (!command) continue;
      const cmdResult = await bridge.request(
        'console_command',
        { command, staffUsername: staff.username },
        serverId,
        bridgeOpts
      );
      result = { ...result, ...cmdResult, message: cmdResult.message || 'Command sent' };
    }
    if (NETWORK_SYNC_TYPES.has(action.bridgeType)) {
      await syncPunishmentToVelocity(
        bridge,
        {
          type: action.bridgeType,
          playerName: playerName || ip || '—',
          reason,
          staffUsername: staff.username,
          expiresAt,
          ip: ip || null,
          punishmentUid,
        },
        { bridgeOpts }
      );
    }
  } else {
    const payload = {
      type: action.bridgeType,
      playerName,
      reason,
      staffUsername: staff.username,
      expiresAt,
      ip: ip || null,
      punishmentUid,
    };
    const exec = await executeOnBridges(bridge, action, payload, serverId, bridgeOpts);
    result = {
      ...result,
      ...exec.result,
      appliedTo: exec.targets,
      bridgeErrors: exec.errors,
      banKickText: exec.banKickText,
    };
  }

  const historyType = action.historyType || action.id;
  const isDeactivate = !!action.deactivates;

  db.prepare(`
    INSERT INTO punishments (
      punishment_uid, server_id, player_uuid, player_name, ip, type, reason,
      staff_username, expires_at, active, ts
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    punishmentUid,
    serverId || 'network',
    result.playerUuid ?? body.playerUuid ?? null,
    playerName || ip || '—',
    ip,
    historyType,
    reason,
    staff.username,
    expiresAt,
    isDeactivate ? 0 : 1,
    Date.now()
  );

  if (action.deactivates) {
    if (action.deactivates === 'ban') {
      db.prepare(`
        UPDATE punishments SET active = 0
        WHERE active = 1 AND type IN ('ban', 'tempban')
          AND (player_name = ? COLLATE NOCASE OR ip = ?)
      `).run(playerName || '', ip || '');
    } else {
      db.prepare(`
        UPDATE punishments SET active = 0
        WHERE active = 1 AND type = ?
          AND (player_name = ? COLLATE NOCASE OR ip = ?)
      `).run(action.deactivates, playerName || '', ip || '');
    }
  }

  audit(db, staff.username, `punish.${action.id}`, `${playerName || ip}: ${reason}`);

  const insertRow = db.prepare('SELECT last_insert_rowid() AS id').get();
  const punishmentId = insertRow?.id ?? null;

  return {
    ...result,
    punishmentUid,
    punishmentId,
    type: historyType,
    reason,
    playerName: playerName || ip || '—',
    playerUuid: result.playerUuid ?? body.playerUuid ?? null,
    staffUsername: staff.username,
    staff,
    serverId: serverId || 'network',
    expiresAt,
    active: !isDeactivate,
  };
}

const DEACTIVATE_TYPES = {
  unmute: 'mute',
  unban: 'ban',
  ipunban: 'ipban',
};

export function recordPunishmentFromBridge(db, data) {
  const type = String(data.type || '').trim();
  if (!type) return null;

  const playerName = String(data.playerName || data.player || '').trim() || '—';
  const playerUuid = data.playerUuid || data.uuid || null;
  const ip = data.ip || null;
  const reason = String(data.reason || 'Staff action').slice(0, 500);
  const staffMcName = String(data.staffUsername || data.staff || 'ingame');
  const staffUuid = data.staffUuid || data.staff_uuid || null;
  const resolvedStaff = resolveStaffForIngame(db, { staffUsername: staffMcName, staffUuid });
  const staffUsername = resolvedStaff?.username || staffMcName;
  const serverId = data.serverId || 'network';
  const expiresAt = data.expiresAt != null ? Number(data.expiresAt) : null;
  const punishmentUid = data.punishmentUid || newPunishmentUid();
  const isDeactivate = type in DEACTIVATE_TYPES || type === 'unban';
  const historyType = type === 'unban' ? 'unban' : type;

  const existingCase = getCaseByPunishmentUid(db, punishmentUid);
  if (existingCase) {
    return {
      punishmentUid,
      punishmentId: existingCase.punishment_id,
      staff: resolvedStaff,
      staffUsername,
      playerName: existingCase.player_name || playerName,
      playerUuid: existingCase.player_uuid || playerUuid,
      type: historyType,
      reason: existingCase.reason || reason,
      serverId,
      expiresAt: existingCase.expires_at ?? expiresAt,
      active: !!existingCase.active,
      source: 'ingame',
      caseId: existingCase.id,
      duplicate: !!existingCase.discord_thread_id,
    };
  }

  const existingPunish = db
    .prepare('SELECT id FROM punishments WHERE punishment_uid = ?')
    .get(punishmentUid);

  let punishmentId = existingPunish?.id ?? null;
  if (!existingPunish) {
    db.prepare(`
      INSERT INTO punishments (
        punishment_uid, server_id, player_uuid, player_name, ip, type, reason,
        staff_username, expires_at, active, ts
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      punishmentUid,
      serverId,
      playerUuid,
      playerName,
      ip,
      historyType,
      reason,
      staffUsername,
      expiresAt,
      isDeactivate ? 0 : 1,
      data.ts || Date.now()
    );
    punishmentId = db.prepare('SELECT last_insert_rowid() AS id').get()?.id ?? null;

    const deactivateType = DEACTIVATE_TYPES[type];
    if (type === 'unban') {
      db.prepare(`
        UPDATE punishments SET active = 0
        WHERE active = 1 AND type IN ('ban', 'tempban')
          AND (player_name = ? COLLATE NOCASE OR ip = ?)
      `).run(playerName === '—' ? '' : playerName, ip || '');
    } else if (deactivateType) {
      db.prepare(`
        UPDATE punishments SET active = 0
        WHERE active = 1 AND type = ?
          AND (player_name = ? COLLATE NOCASE OR ip = ?)
      `).run(deactivateType, playerName === '—' ? '' : playerName, ip || '');
    }

    if (playerUuid && playerName && playerName !== '—') {
      upsertPlayer(db, {
        uuid: playerUuid,
        username: playerName,
        serverId: data.serverId,
        serverName: data.serverName,
      });
    }
  }

  if (resolvedStaff) {
    audit(db, resolvedStaff.username, `punish.${historyType}`, `${playerName}: ${reason} (ingame)`);
  }

  return {
    punishmentUid,
    punishmentId,
    staff: resolvedStaff,
    staffUsername,
    playerName,
    playerUuid,
    type: historyType,
    reason,
    serverId,
    expiresAt,
    active: !isDeactivate,
    source: 'ingame',
    duplicate: false,
  };
}

export function listPunishmentRecords(db, query = {}) {
  const limit = Math.min(500, Math.max(1, Number(query.limit) || 100));
  const offset = Math.max(0, Number(query.offset) || 0);
  const player = query.player ? String(query.player).trim() : null;
  const type = query.type ? String(query.type).trim() : null;
  const active = query.active;

  let sql = 'SELECT * FROM punishments WHERE 1=1';
  const params = [];
  if (player) {
    sql += ' AND (player_name LIKE ? COLLATE NOCASE OR player_uuid = ? OR ip LIKE ?)';
    params.push(`%${player}%`, player, `%${player}%`);
  }
  if (type) {
    sql += ' AND type = ?';
    params.push(type);
  }
  if (active === '1' || active === 'true') {
    sql += ' AND active = 1';
  } else if (active === '0' || active === 'false') {
    sql += ' AND active = 0';
  }
  const countRow = db.prepare(sql.replace('SELECT *', 'SELECT COUNT(*) AS c')).get(...params);
  const total = countRow?.c ?? 0;
  sql += ' ORDER BY ts DESC LIMIT ? OFFSET ?';
  params.push(limit, offset);
  const rows = db.prepare(sql).all(...params);
  return { records: rows, total, limit, offset };
}
