import { ChannelType } from 'discord.js';
import { getSetting, setSetting } from '../permissionService.js';
import { parseDiscordChannelId } from '../services/punishmentCases.js';
import { linkDiscordThread } from './punishmentCaseHandler.js';
import { getCaseByThreadId } from '../services/punishmentCases.js';
import { syncCaseFromThreadTagsByCaseId } from '../services/punishmentForumTags.js';

const KEYS = {
  enabled: 'discord_punishment_forum_enabled',
  channelId: 'discord_punishment_forum_channel_id',
  scanMinutes: 'discord_punishment_forum_scan_minutes',
};

export function getPunishmentForumConfig(db) {
  return {
    enabled: getSetting(db, KEYS.enabled, 'false') === 'true',
    channelId: String(getSetting(db, KEYS.channelId, '') || '').trim(),
    scanMinutes: Math.max(1, Math.min(60, Number(getSetting(db, KEYS.scanMinutes, '3')) || 3)),
  };
}

export function savePunishmentForumConfig(db, { enabled, channelId, scanMinutes }) {
  if (enabled != null) setSetting(db, KEYS.enabled, enabled ? 'true' : 'false');
  if (channelId != null) {
    const id = parseDiscordChannelId(channelId) || String(channelId || '').trim();
    setSetting(db, KEYS.channelId, id);
  }
  if (scanMinutes != null) {
    setSetting(db, KEYS.scanMinutes, String(Math.max(1, Math.min(60, Number(scanMinutes) || 3))));
  }
  return getPunishmentForumConfig(db);
}

async function collectThreadsFromParent(channel) {
  const threadIds = new Set();

  if (channel.isThread?.()) {
    threadIds.add(channel.id);
    return threadIds;
  }

  const hasThreadManager = channel.threads && typeof channel.threads.fetchActive === 'function';
  if (!hasThreadManager) {
    throw new Error('Channel must be a forum or a text channel that supports threads');
  }

  const isForum =
    channel.type === ChannelType.GuildForum || channel.type === ChannelType.GuildMedia;

  try {
    const active = await channel.threads.fetchActive({ limit: 100 });
    for (const t of active.threads.values()) threadIds.add(t.id);
  } catch (e) {
    if (!isForum) throw e;
  }

  try {
    let before;
    for (let page = 0; page < 15; page++) {
      const opts = { limit: 100 };
      if (before) opts.before = before;
      const archived = await channel.threads.fetchArchived(opts);
      for (const t of archived.threads.values()) threadIds.add(t.id);
      if (!archived.hasMore || archived.threads.size === 0) break;
      before = archived.threads.last()?.id;
    }
  } catch {
    /* some channel types only support active */
  }

  return threadIds;
}

/**
 * Scan configured forum/channel and sync every thread into punishment cases.
 */
export async function scanPunishmentForum(client, db, { fullSync = false } = {}) {
  const cfg = getPunishmentForumConfig(db);
  if (!cfg.enabled || !cfg.channelId) {
    return { scanned: 0, created: 0, synced: 0, skipped: true };
  }

  const channel = await client.channels.fetch(cfg.channelId).catch(() => null);
  if (!channel) throw new Error('Configured Discord channel not found (check ID and bot access)');

  const threadIds = await collectThreadsFromParent(channel);
  let created = 0;
  let synced = 0;

  for (const threadId of threadIds) {
    try {
      const { created: wasCreated } = await linkDiscordThread(client, db, threadId, {
        lightScan: !fullSync,
      });
      if (wasCreated) created++;
      else synced++;
    } catch (e) {
      console.warn(`[Punishment forum] Thread ${threadId}:`, e.message);
    }
  }

  setSetting(db, 'discord_punishment_forum_last_scan_at', String(Date.now()));
  setSetting(db, 'discord_punishment_forum_last_scan_count', String(threadIds.size));

  return { scanned: threadIds.size, created, synced, skipped: false };
}

let scanTimer = null;

export function startPunishmentForumScanner(client, ctx) {
  const { db } = ctx;

  const runScan = async () => {
    const cfg = getPunishmentForumConfig(db);
    if (!cfg.enabled || !cfg.channelId || !client.isReady()) return;
    try {
      const result = await scanPunishmentForum(client, db);
      if (!result.skipped && result.scanned > 0) {
        console.log(
          `[Punishment forum] Scanned ${result.scanned} thread(s): ${result.created} new case(s), ${result.synced} updated`
        );
      }
    } catch (e) {
      console.warn('[Punishment forum] Scan failed:', e.message);
    }
  };

  const reschedule = () => {
    if (scanTimer) {
      clearInterval(scanTimer);
      scanTimer = null;
    }
    const cfg = getPunishmentForumConfig(db);
    if (!cfg.enabled || !cfg.channelId) return;
    runScan();
    scanTimer = setInterval(runScan, cfg.scanMinutes * 60 * 1000);
  };

  ctx.restartPunishmentForumScanner = reschedule;
  reschedule();

  return () => {
    if (scanTimer) clearInterval(scanTimer);
    scanTimer = null;
  };
}

export function registerPunishmentForumHandlers(client, ctx) {
  const { db } = ctx;

  client.on('threadCreate', async (thread) => {
    const cfg = getPunishmentForumConfig(db);
    if (!cfg.enabled || !cfg.channelId) return;
    if (thread.parentId !== cfg.channelId) return;
    try {
      const { created, case: caseRow } = await linkDiscordThread(client, db, thread.id, {});
      console.log(
        `[Punishment forum] New thread ${thread.name} → case #${caseRow?.id}${created ? ' (created)' : ''}`
      );
    } catch (e) {
      console.warn('[Punishment forum] threadCreate:', e.message);
    }
  });

  client.on('threadUpdate', async (oldThread, newThread) => {
    const cfg = getPunishmentForumConfig(db);
    if (!cfg.enabled || !cfg.channelId) return;
    if (!newThread.isThread?.() || newThread.parentId !== cfg.channelId) return;

    const oldTags = [...(oldThread.appliedTags || [])].sort().join(',');
    const newTags = [...(newThread.appliedTags || [])].sort().join(',');
    if (oldTags === newTags) return;

    const caseRow = getCaseByThreadId(db, newThread.id);
    if (!caseRow) return;

    try {
      const synced = syncCaseFromThreadTagsByCaseId(db, caseRow.id, newThread);
      const parts = [];
      if (synced.status) parts.push(`status ${synced.status}`);
      if (synced.type) parts.push(`type ${synced.type}`);
      if (parts.length) {
        console.log(
          `[Punishment forum] Thread ${newThread.id} tags → case #${caseRow.id} ${parts.join(', ')}`
        );
      }
    } catch (e) {
      console.warn('[Punishment forum] threadUpdate:', e.message);
    }
  });
}
