/** Network-scope punishments that must be enforced on the Velocity proxy. */
const NETWORK_SYNC_TYPES = new Set(['ban', 'tempban', 'unban', 'ipban', 'ipunban', 'kick']);

const BAN_TYPES = new Set(['ban', 'tempban', 'ipban']);

function findVelocityId(bridge) {
  return bridge.findVelocityId?.() || null;
}

let velocityPunishUpgradeLogged = false;

function logVelocityPunishUpgradeOnce(bridge, velocityId) {
  if (velocityPunishUpgradeLogged) return;
  velocityPunishUpgradeLogged = true;
  const live = bridge.get(velocityId);
  const ver = live?.serverInfo?.pluginVersion || 'unknown';
  console.warn(
    `[punishment-sync] Velocity proxy (v${ver}) does not support network punish sync. ` +
      'Install StaffBridgeVelocity-1.0.3+ on the proxy and restart it.'
  );
}

function shouldSyncType(type) {
  return NETWORK_SYNC_TYPES.has(String(type || '').trim());
}

/**
 * Push a punishment to the Velocity proxy (local plugin store + kick if online).
 * @param {import('../mcBridgeManager.js').McBridgeManager} bridge
 * @param {object} record
 * @param {{ banKickText?: string, kickMessage?: string, bridgeOpts?: object }} [opts]
 */
export async function syncPunishmentToVelocity(bridge, record, opts = {}) {
  const velocityId = findVelocityId(bridge);
  if (!velocityId) return { synced: false, reason: 'no_velocity' };

  const type = String(record.type || '').trim();
  if (!shouldSyncType(type)) return { synced: false, reason: 'not_network_type' };

  const payload = {
    type,
    playerName: record.playerName && record.playerName !== '—' ? record.playerName : '',
    reason: record.reason || 'Staff action',
    staffUsername: record.staffUsername || 'panel',
    expiresAt: record.expiresAt ?? null,
    ip: record.ip ?? null,
    punishmentUid: record.punishmentUid ?? null,
    banKickText: opts.banKickText ?? record.banKickText ?? null,
    kickMessage: opts.kickMessage ?? record.kickMessage ?? null,
    source: 'panel_sync',
  };

  if (!bridge.velocitySupportsAction?.(velocityId, 'punish')) {
    logVelocityPunishUpgradeOnce(bridge, velocityId);
    return { synced: false, reason: 'velocity_plugin_outdated' };
  }

  try {
    await bridge.request('punish', payload, velocityId, opts.bridgeOpts || {});
    return { synced: true, velocityId };
  } catch (e) {
    const msg = String(e.message || '');
    if (msg.includes('not supported on Velocity')) {
      logVelocityPunishUpgradeOnce(bridge, velocityId);
      return { synced: false, reason: 'velocity_plugin_outdated' };
    }
    console.warn('[punishment-sync] Velocity sync failed:', msg);
    return { synced: false, reason: msg };
  }
}

/**
 * After Velocity reconnects, re-apply active network bans from the panel database.
 */
export async function syncActiveNetworkBansToVelocity(db, bridge, bridgeOpts = {}) {
  const velocityId = findVelocityId(bridge);
  if (!velocityId) return { synced: 0 };

  const now = Date.now();
  const rows = db
    .prepare(
      `SELECT punishment_uid, player_name, player_uuid, ip, type, reason, staff_username, expires_at
       FROM punishments
       WHERE active = 1
         AND type IN ('ban', 'tempban', 'ipban')
         AND (expires_at IS NULL OR expires_at > ?)
       ORDER BY ts ASC`
    )
    .all(now);

  let synced = 0;
  for (const row of rows) {
    const r = await syncPunishmentToVelocity(
      bridge,
      {
        type: row.type,
        playerName: row.player_name,
        playerUuid: row.player_uuid,
        ip: row.ip,
        reason: row.reason,
        staffUsername: row.staff_username,
        expiresAt: row.expires_at,
        punishmentUid: row.punishment_uid,
      },
      { bridgeOpts }
    );
    if (r.synced) synced += 1;
  }
  return { synced, total: rows.length };
}

export { shouldSyncType, NETWORK_SYNC_TYPES, BAN_TYPES };
