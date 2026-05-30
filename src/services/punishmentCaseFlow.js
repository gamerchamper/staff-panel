import { createPunishmentForumCase } from '../discord/punishmentCaseHandler.js';
import { getPunishmentForumConfig } from '../discord/punishmentForumSync.js';
import { createCaseFromPunishment } from './punishmentCases.js';

/**
 * After a punishment record exists, create the case on Discord first (forum post + tags),
 * then import into the panel. Falls back to panel-only when Discord is unavailable.
 */
export async function finalizePunishmentCase(ctx, meta) {
  if (!meta) return null;

  const { db, discordClient } = ctx;
  const source = meta.source || 'ingame';

  if (meta.duplicate && meta.caseId) {
    const row = db
      .prepare('SELECT discord_thread_id FROM punishment_cases WHERE id = ?')
      .get(meta.caseId);
    if (row?.discord_thread_id) {
      return { caseId: meta.caseId, threadId: row.discord_thread_id, existing: true };
    }
  } else if (meta.duplicate) {
    return null;
  }

  const cfg = getPunishmentForumConfig(db);
  if (discordClient?.isReady?.() && cfg.channelId) {
    try {
      const out = await createPunishmentForumCase(discordClient, db, {
        punishmentUid: meta.punishmentUid,
        punishmentId: meta.punishmentId,
        playerUuid: meta.playerUuid,
        playerName: meta.playerName,
        type: meta.type,
        reason: meta.reason,
        staffUsername: meta.staffUsername,
        staff: meta.staff,
        serverId: meta.serverId,
        expiresAt: meta.expiresAt,
        active: meta.active,
        source,
      });
      if (out) return out;
    } catch (e) {
      console.warn(`[Punishment cases] ${source} Discord case:`, e.message);
    }
  }

  if (meta.caseId) {
    return { caseId: meta.caseId, panelOnly: true };
  }

  const caseRow = createCaseFromPunishment(db, {
    punishmentUid: meta.punishmentUid,
    punishmentId: meta.punishmentId,
    playerUuid: meta.playerUuid,
    playerName: meta.playerName,
    type: meta.type,
    reason: meta.reason,
    staffUsername: meta.staffUsername,
    serverId: meta.serverId,
    expiresAt: meta.expiresAt,
    active: meta.active,
    source,
  });
  return { caseId: caseRow.caseId, panelOnly: true };
}
