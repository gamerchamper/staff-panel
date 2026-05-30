import express from 'express';
import path from 'path';
import { randomBytes } from 'crypto';
import multer from 'multer';
import { DISCORD_MAX_FILE_BYTES, DISCORD_MAX_FILES_PER_MESSAGE } from '../discord/discordUploadLimits.js';
import { audit, clearDiscordLink, clearMinecraftLink } from '../staffStore.js';
import { applyPunishment, listPunishmentRecords } from '../services/punishments.js';
import { getSettings, staffHasPermission } from '../permissionService.js';
import { canViewPlayerIps, redactPunishmentRecords } from '../services/playerIpAccess.js';
import { listActionsForStaff } from '../services/punishmentConfig.js';
import { listArchiveDays, readArchiveDay } from '../services/chatArchive.js';
import { getLines, listServers, mergeLines, ensureServer, getPluginConsoleSinceId, notePluginConsoleIds } from '../services/consoleStore.js';
import {
  getLiveOrDbLines,
  hydrateConsoleBuffer,
  listConsoleSessions,
  getConsoleFromDb,
  persistConsoleLine,
} from '../services/consolePersist.js';
import { filterBlacklistedChatMessages } from '../services/playerBlacklist.js';
import {
  listPunishmentCases,
  getPunishmentCase,
  getCaseMessagesSince,
  updateCaseStatus,
  updateCaseType,
  parseDiscordThreadId,
} from '../services/punishmentCases.js';
import {
  linkDiscordThread,
  syncCaseMessagesFromDiscord,
  syncCaseMessagesIncremental,
  formatCaseMessagesForApi,
  ensureDiscordThreadForCase,
  sendCasePanelMessageToDiscord,
  deletePunishmentCaseFromPanel,
  enrichPunishmentCasesForApi,
  resolveCaseAuthorAvatarUrl,
} from '../discord/punishmentCaseHandler.js';
import { scanPunishmentForum } from '../discord/punishmentForumSync.js';
import {
  applyCaseStatusToDiscordThread,
  applyCaseTypeToDiscordThread,
  getSelectableCaseStatuses,
  getSelectableCaseTypes,
  assertStatusMappedToForumTag,
  assertTypeMappedToForumTag,
} from '../services/punishmentForumTags.js';
import { finalizePunishmentCase } from '../services/punishmentCaseFlow.js';
import { buildPunishmentLeaderboard } from '../services/punishmentLeaderboard.js';
import { listModerationFeed } from '../services/moderationFeed.js';
import { buildStaffOverview } from '../services/staffOverview.js';
import { globalPlayerSearch } from '../services/globalPlayerSearch.js';
import {
  listRarityCatalog,
  upsertRarityItem,
  deleteRarityItem,
  listInventoryAnomalies,
  snapshotOnlinePlayerInventories,
  recordInventorySnapshot,
} from '../services/inventoryEconomy.js';
import {
  getOllamaStatus,
  ollamaOptsFromConfig,
  promptOllama,
  generatePlayerComprehensionAssessment,
  restartOllama,
} from '../services/ollamaAi.js';
import { avatarUrlForId, avatarUrlForUser } from '../discord/discordAvatars.js';
import { buildStaffProfile } from '../services/staffProfile.js';

const caseMessageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: DISCORD_MAX_FILE_BYTES, files: DISCORD_MAX_FILES_PER_MESSAGE },
});

export function createApiRoutes(ctx) {
  const ollama = () => ollamaOptsFromConfig(ctx.config);
  const router = express.Router();
  const { db, bridge } = ctx;
  const { requireStaff, requirePerm } = ctx.auth;

  router.use(requireStaff);

  router.get('/status', (req, res) => {
    const servers = bridge.list();
    res.json({
      bridgeConnected: bridge.anyOnline(),
      servers,
      serverName: ctx.config.minecraft?.serverName,
      settings: getSettings(db),
    });
  });

  router.get('/permissions', (req, res) => {
    res.json({ groupSlug: req.groupSlug, permissions: req.permissions });
  });

  router.get('/ai/status', requirePerm('ai.view'), async (_req, res) => {
    res.json(await getOllamaStatus(ollama()));
  });

  router.post('/ai/restart', requirePerm('ai.view'), async (_req, res) => {
    try {
      const status = await restartOllama(ollama());
      res.json({ ok: true, status });
    } catch (e) {
      res.status(503).json({ error: e.message });
    }
  });

  router.post('/ai/prompt', requirePerm('ai.view'), async (req, res) => {
    try {
      const prompt = String(req.body?.prompt || '').trim();
      const system = String(req.body?.system || '').trim();
      const context = req.body?.context ?? null;
      if (!prompt) return res.status(400).json({ error: 'Prompt required' });
      const status = await getOllamaStatus({ ...ollama(), autoSetup: false });
      if (!status.connected || !status.modelAvailable) {
        const error = status.setupInProgress
          ? `Local AI is still setting up (${status.setupStep || 'starting'})`
          : status.reason || 'Ollama unavailable';
        return res.status(503).json({ error, status });
      }
      const result = await promptOllama({ ...ollama(), prompt, system, context });
      res.json({ ...result, status });
    } catch (e) {
      res.status(503).json({ error: e.message });
    }
  });

  router.post('/ai/player-comprehension', requirePerm('ai.view'), async (req, res) => {
    try {
      const data = req.body?.data;
      const contextFilters = req.body?.contextFilters ?? null;
      if (!data || typeof data !== 'object') {
        return res.status(400).json({ error: 'Comprehension data required' });
      }
      const status = await getOllamaStatus({ ...ollama(), autoSetup: false });
      if (!status.connected || !status.modelAvailable) {
        const error = status.setupInProgress
          ? `Local AI is still setting up (${status.setupStep || 'starting'})`
          : status.reason || 'Ollama unavailable';
        return res.status(503).json({ error, status });
      }
      const result = await generatePlayerComprehensionAssessment(data, { ...ollama(), contextFilters });
      res.json({ ...result, status });
    } catch (e) {
      res.status(503).json({ error: e.message });
    }
  });

  router.get('/online-players', requirePerm('players.view'), async (req, res) => {
    const serverId = req.query.server || null;
    try {
      const data = await bridge.request('players', {}, serverId);
      res.json(data);
    } catch (e) {
      res.status(503).json({ error: e.message });
    }
  });

  router.get('/chat/days', requirePerm('chat.view'), (req, res) => {
    const dataDir = path.join(ctx.rootDir, ctx.config.dataDir || 'data');
    const days = listArchiveDays(dataDir);
    res.json({ days });
  });

  router.get('/chat/history', requirePerm('chat.view'), async (req, res) => {
    const date = String(req.query.date || '');
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return res.status(400).json({ error: 'date=YYYY-MM-DD required' });
    }
    const dataDir = path.join(ctx.rootDir, ctx.config.dataDir || 'data');
    const rows = await readArchiveDay(dataDir, date, {
      serverId: req.query.server ? String(req.query.server) : null,
      player: req.query.player ? String(req.query.player) : null,
      query: req.query.q ? String(req.query.q) : null,
    });
    res.json({ date, messages: filterBlacklistedChatMessages(db, rows) });
  });

  router.get('/chat', requirePerm('chat.view'), (req, res) => {
    const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 100));
    const player = req.query.player ? String(req.query.player) : null;
    const serverId = req.query.server ? String(req.query.server) : null;
    const sinceId = req.query.sinceId ? Number(req.query.sinceId) : null;
    const since = req.query.since ? Number(req.query.since) : null;

    let sql = `
      SELECT c.* FROM chat_log c
      LEFT JOIN linked_servers s ON s.slug = c.server_id
      WHERE COALESCE(s.chat_enabled, 1) = 1
    `;
    const params = [];
    if (serverId) {
      sql += ' AND c.server_id = ?';
      params.push(serverId);
    }
    if (player) {
      sql += ' AND c.player_name LIKE ?';
      params.push(`%${player}%`);
    }
    if (Number.isFinite(sinceId) && sinceId > 0) {
      sql += ' AND c.id > ?';
      params.push(sinceId);
    } else if (Number.isFinite(since) && since > 0) {
      sql += ' AND c.ts > ?';
      params.push(since);
    }
    sql += ' ORDER BY c.ts DESC LIMIT ?';
    params.push(limit);

    const rows = db.prepare(sql).all(...params);
    res.json({ messages: filterBlacklistedChatMessages(db, rows.reverse()) });
  });

  router.get('/players/global-search', requirePerm('players.lookup'), async (req, res) => {
    try {
      const q = String(req.query.q || req.query.username || '').trim();
      const data = await globalPlayerSearch(db, bridge, q);
      if (data.error) return res.status(400).json({ error: data.error });
      res.json(data);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  router.get('/inventory/:player', requirePerm('inventory.view'), async (req, res) => {
    const settings = getSettings(db);
    if (!settings.inventoryEnabled) {
      return res.status(403).json({ error: 'Inventory viewing is disabled' });
    }
    try {
      const data = await bridge.request('inventory', { playerName: req.params.player });
      if (settings.economyMonitorEnabled !== false && data?.slots) {
        recordInventorySnapshot(db, {
          uuid: data.uuid,
          username: data.player || req.params.player,
          serverId: data.serverId,
          slots: data.slots,
        });
      }
      res.json(data);
    } catch (e) {
      res.status(503).json({ error: e.message });
    }
  });

  router.get('/economy/anomalies', requirePerm('economy.view'), (req, res) => {
    const limit = Math.min(100, Number(req.query.limit) || 40);
    res.json({ anomalies: listInventoryAnomalies(db, { limit, unackOnly: req.query.unack === '1' }) });
  });

  router.post('/economy/anomalies/:id/ack', requirePerm('economy.view'), (req, res) => {
    db.prepare('UPDATE inventory_anomalies SET acknowledged = 1 WHERE id = ?').run(req.params.id);
    res.json({ ok: true });
  });

  router.get('/economy/rarity-catalog', requirePerm('economy.view'), (req, res) => {
    res.json({ items: listRarityCatalog(db) });
  });

  router.post('/economy/rarity-catalog', requirePerm('economy.manage'), (req, res) => {
    try {
      const item = upsertRarityItem(db, req.body, req.staff?.username);
      res.json({ ok: true, item });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  router.delete('/economy/rarity-catalog/:key', requirePerm('economy.manage'), (req, res) => {
    const removed = deleteRarityItem(db, decodeURIComponent(req.params.key));
    if (!removed) return res.status(404).json({ error: 'Catalog entry not found' });
    res.json({ ok: true });
  });

  router.post('/economy/snapshot-run', requirePerm('economy.view'), async (req, res) => {
    try {
      const result = await snapshotOnlinePlayerInventories(db, bridge);
      res.json(result);
    } catch (e) {
      res.status(503).json({ error: e.message });
    }
  });

  router.get('/punishment-actions', requireStaff, (req, res) => {
    const actions = listActionsForStaff(db, req.groupSlug);
    res.json({ actions });
  });

  router.get('/punishments', requirePerm('punish.history'), (req, res) => {
    const data = listPunishmentRecords(db, req.query);
    const canViewIp = canViewPlayerIps(req.groupSlug);
    res.json({
      punishments: redactPunishmentRecords(data.records, canViewIp),
      total: data.total,
      limit: data.limit,
      offset: data.offset,
    });
  });

  router.get('/moderation-feed', requirePerm('moderation.feed.view'), (req, res) => {
    const data = listModerationFeed(db, req.query);
    const canViewIp = canViewPlayerIps(req.groupSlug);
    if (!canViewIp) {
      data.events = data.events.map((e) => ({ ...e, ip: null }));
    }
    res.json(data);
  });

  router.get('/punishment-cases', requirePerm('punish.history'), async (req, res) => {
    const data = listPunishmentCases(db, req.query);
    data.cases = await enrichPunishmentCasesForApi(db, ctx.discordClient, data.cases, 40);
    res.json(data);
  });

  router.get('/staff-profile/me', async (req, res) => {
    try {
      const profile = await buildStaffProfile(db, ctx.config, req.staff.username, {
        discordClient: ctx.discordClient,
        viewer: req.staff,
      });
      if (!profile) return res.status(404).json({ error: 'Profile not found' });
      res.json(profile);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  router.get('/staff-profile/:username', async (req, res) => {
    try {
      const username = String(req.params.username || '').trim();
      const profile = await buildStaffProfile(db, ctx.config, username, {
        discordClient: ctx.discordClient,
        viewer: req.staff,
      });
      if (!profile) return res.status(404).json({ error: 'Staff not found' });
      res.json(profile);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  router.get('/punishment-leaderboard', requirePerm('leaderboard.view'), async (req, res) => {
    const data = buildPunishmentLeaderboard(db);
    const client = ctx.discordClient;
    const leaders = [];
    for (const row of data.leaders) {
      let avatarUrl = null;
      if (row.discordId && client?.isReady()) {
        let user = client.users.cache.get(row.discordId);
        if (!user) user = await client.users.fetch(row.discordId).catch(() => null);
        if (user) avatarUrl = avatarUrlForUser(user, 128);
      }
      if (!avatarUrl && row.discordId) {
        avatarUrl = avatarUrlForId(row.discordId, null, 128);
      }
      leaders.push({ ...row, avatarUrl });
    }
    res.json({ ...data, leaders });
  });

  router.get('/punishment-cases/:id/messages', requirePerm('punish.history'), async (req, res) => {
    const caseId = Number(req.params.id);
    const data = getPunishmentCase(db, caseId);
    if (!data) return res.status(404).json({ error: 'Case not found' });

    if (ctx.discordClient?.isReady() && data.case.discord_thread_id) {
      try {
        await syncCaseMessagesIncremental(ctx.discordClient, db, caseId);
      } catch (e) {
        console.warn('[Punishment cases] Incremental sync:', e.message);
      }
    }

    const since = Number(req.query.since) || 0;
    const raw = since > 0 ? getCaseMessagesSince(db, caseId, since) : data.messages;
    if (ctx.discordClient) {
      for (const uid of raw.map((m) => m.author_discord_id).filter(Boolean)) {
        await ctx.discordClient.users.fetch(uid).catch(() => null);
      }
    }
    const caseRow = db.prepare('SELECT discord_guild_id FROM punishment_cases WHERE id = ?').get(caseId);
    const messages = ctx.discordClient
      ? await formatCaseMessagesForApi(raw, ctx.discordClient, caseRow?.discord_guild_id)
      : raw.map((m) => ({
          id: m.id,
          authorUsername: m.author_username,
          authorRole: m.author_role,
          messageType: m.message_type,
          content: m.content,
          createdAt: m.created_at,
          avatarUrl: null,
          attachments: [],
        }));

    res.json({
      messages,
      maxTs: messages.length ? Math.max(...messages.map((m) => m.createdAt)) : since,
    });
  });

  router.get('/punishment-cases/:id', requirePerm('punish.history'), async (req, res) => {
    const caseId = Number(req.params.id);
    let data = getPunishmentCase(db, caseId);
    if (!data) return res.status(404).json({ error: 'Case not found' });

    if (ctx.discordClient?.isReady() && data.case.discord_thread_id) {
      try {
        const full = req.query.sync === 'full';
        if (full) await syncCaseMessagesFromDiscord(ctx.discordClient, db, caseId);
        else await syncCaseMessagesIncremental(ctx.discordClient, db, caseId);
        for (const uid of data.messages.map((m) => m.author_discord_id).filter(Boolean)) {
          await ctx.discordClient.users.fetch(uid).catch(() => null);
        }
        data = getPunishmentCase(db, caseId);
      } catch (e) {
        console.warn('[Punishment cases] Discord sync:', e.message);
      }
    }

    const messages = ctx.discordClient
      ? await formatCaseMessagesForApi(data.messages, ctx.discordClient, data.case.discord_guild_id)
      : data.messages.map((m) => {
          let attachments = [];
          if (m.attachments_json) {
            try {
              attachments = JSON.parse(m.attachments_json);
            } catch {
              attachments = [];
            }
          }
          return {
            id: m.id,
            authorUsername: m.author_username,
            authorRole: m.author_role,
            messageType: m.message_type,
            content: m.content,
            createdAt: m.created_at,
            avatarUrl: null,
            attachments,
          };
        });

    const caseRow = {
      ...data.case,
      authorAvatarUrl: await resolveCaseAuthorAvatarUrl(db, ctx.discordClient, data.case, 48),
    };

    const statuses = getSelectableCaseStatuses(db, data.case.status);
    const punishTypes = getSelectableCaseTypes(db, data.case.type);

    res.json({
      case: caseRow,
      messages,
      statuses,
      punishTypes,
      forumTagMapped: {
        statuses: statuses.length > 0,
        types: punishTypes.length > 0,
      },
    });
  });

  router.patch('/punishment-cases/:id/type', requirePerm('punish.history'), async (req, res) => {
    const caseId = Number(req.params.id);
    const caseRow = db.prepare('SELECT * FROM punishment_cases WHERE id = ?').get(caseId);
    if (!caseRow) return res.status(404).json({ error: 'Case not found' });
    try {
      const normalized = assertTypeMappedToForumTag(db, req.body?.type);
      const type = updateCaseType(db, caseId, normalized);
      if (ctx.discordClient?.isReady() && caseRow.discord_thread_id) {
        const refreshed = db.prepare('SELECT * FROM punishment_cases WHERE id = ?').get(caseId);
        await applyCaseTypeToDiscordThread(ctx.discordClient, db, refreshed || caseRow, type).catch(
          (e) => console.warn('[Punishment cases] Discord type tag sync:', e.message)
        );
      }
      audit(db, req.staff.username, 'punish.case.type', `case #${caseId} → ${type}`);
      res.json({ ok: true, type });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  router.post('/punishment-cases/scan-forum', requirePerm('punish.history'), async (req, res) => {
    if (!ctx.discordClient?.isReady()) {
      return res.status(503).json({ error: 'Discord bot is not connected' });
    }
    try {
      const result = await scanPunishmentForum(ctx.discordClient, db, { fullSync: true });
      res.json({ ok: true, ...result });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  router.post('/punishment-cases/link-discord', requirePerm('punish.history'), async (req, res) => {
    if (!ctx.discordClient?.isReady()) {
      return res.status(503).json({ error: 'Discord bot is not connected' });
    }
    const threadInput = req.body?.threadId || req.body?.threadUrl || req.body?.url;
    const threadId = parseDiscordThreadId(threadInput) || threadInput;
    if (!threadId) return res.status(400).json({ error: 'threadId or Discord thread URL required' });

    try {
      const { case: caseRow, created } = await linkDiscordThread(ctx.discordClient, db, threadId, {
        playerName: req.body?.playerName,
        reason: req.body?.reason,
        caseId: req.body?.caseId,
      });
      audit(db, req.staff.username, 'punish.case.link', `case #${caseRow.id} thread ${caseRow.discord_thread_id}`);
      res.json({ ok: true, created, case: caseRow });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  router.delete('/punishment-cases/:id', requirePerm('punish.history'), async (req, res) => {
    const caseId = Number(req.params.id);
    const existing = db.prepare('SELECT id, discord_thread_id FROM punishment_cases WHERE id = ?').get(caseId);
    if (!existing) return res.status(404).json({ error: 'Case not found' });
    const force = req.query.force === '1' || req.query.force === 'true' || req.body?.force === true;
    const canDelete = staffHasPermission(req.groupSlug, 'punish.case.delete');
    const canForceDelete = staffHasPermission(req.groupSlug, 'punish.case.delete.force');
    if (force) {
      if (!canForceDelete && !canDelete) {
        return res.status(403).json({ error: 'Missing permission: punish.case.delete.force' });
      }
    } else if (!canDelete) {
      return res.status(403).json({ error: 'Missing permission: punish.case.delete' });
    }
    const deleteDiscord = !force && req.body?.deleteDiscord !== false;
    try {
      const result = await deletePunishmentCaseFromPanel(ctx.discordClient, db, caseId, {
        deleteDiscord,
        force,
      });
      audit(
        db,
        req.staff.username,
        force ? 'punish.case.delete.force' : 'punish.case.delete',
        `case #${caseId}${result.discordDeleted ? ' + Discord thread' : result.discordSkipped ? ' (panel only)' : ''}`
      );
      res.json({ ok: true, ...result });
    } catch (e) {
      const status = String(e.message || '').includes('not connected') ? 503 : 400;
      res.status(status).json({ error: e.message });
    }
  });

  router.patch('/punishment-cases/:id/status', requirePerm('punish.history'), async (req, res) => {
    const caseId = Number(req.params.id);
    const caseRow = db.prepare('SELECT * FROM punishment_cases WHERE id = ?').get(caseId);
    if (!caseRow) return res.status(404).json({ error: 'Case not found' });
    try {
      const normalized = assertStatusMappedToForumTag(db, req.body?.status);
      const status = updateCaseStatus(db, caseId, normalized);
      if (ctx.discordClient?.isReady() && caseRow.discord_thread_id) {
        await applyCaseStatusToDiscordThread(ctx.discordClient, db, caseRow, status).catch((e) =>
          console.warn('[Punishment cases] Discord tag sync:', e.message)
        );
      }
      audit(db, req.staff.username, 'punish.case.status', `case #${caseId} → ${status}`);
      res.json({ ok: true, status });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  router.post(
    '/punishment-cases/:id/messages',
    requireStaff,
    (req, res, next) => {
      caseMessageUpload.array('files', DISCORD_MAX_FILES_PER_MESSAGE)(req, res, (err) => {
        if (!err) return next();
        if (err.code === 'LIMIT_FILE_SIZE') {
          return res.status(400).json({ error: 'A file exceeds Discord\'s 25 MB upload limit' });
        }
        if (err.code === 'LIMIT_FILE_COUNT') {
          return res.status(400).json({ error: `Maximum ${DISCORD_MAX_FILES_PER_MESSAGE} files per message` });
        }
        return res.status(400).json({ error: err.message || 'Upload failed' });
      });
    },
    async (req, res) => {
    const canDoc =
      req.groupSlug === 'owner' ||
      ['punish.history', 'punish.mute', 'punish.ban', 'punish.tempban', 'punish.kick', 'punish.warn'].some((p) =>
        staffHasPermission(req.groupSlug, p)
      );
    if (!canDoc) return res.status(403).json({ error: 'Permission denied' });
    const caseId = Number(req.params.id);
    const content = String(req.body?.content || '').trim();
    const files = req.files || [];
    if (!content && !files.length) return res.status(400).json({ error: 'Message or attachment required' });
    const existing = db.prepare('SELECT id FROM punishment_cases WHERE id = ?').get(caseId);
    if (!existing) return res.status(404).json({ error: 'Case not found' });
    try {
      if (!ctx.discordClient?.isReady()) {
        return res.status(503).json({ error: 'Discord bot is not connected — cannot send to thread' });
      }
      const sendResult = await sendCasePanelMessageToDiscord(
        ctx.discordClient,
        db,
        caseId,
        req.staff,
        content,
        'proof',
        files
      );
      const latest = getPunishmentCase(db, caseId);
      const lastMsg = latest?.messages?.[latest.messages.length - 1];
      const formatted =
        lastMsg && ctx.discordClient
          ? (await formatCaseMessagesForApi([lastMsg], ctx.discordClient, latest.case.discord_guild_id))[0]
        : lastMsg
          ? {
              id: lastMsg.id,
              authorUsername: lastMsg.author_username,
              authorRole: lastMsg.author_role,
              messageType: lastMsg.message_type,
              content: lastMsg.content,
              createdAt: lastMsg.created_at,
              avatarUrl: null,
              attachments: [],
            }
          : null;
      res.json({
        ok: true,
        message: formatted,
        sentToDiscord: true,
        displayName: sendResult.displayName,
        usedDiscordIdentity: sendResult.usedDiscordIdentity ?? false,
      });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  }
  );

  router.post('/punish/:type', async (req, res) => {
    try {
      const result = await applyPunishment(db, bridge, req.staff, req.groupSlug, req.params.type, req.body);
      let caseOut = null;
      try {
        caseOut = await finalizePunishmentCase(ctx, {
          ...result,
          source: 'panel',
        });
      } catch (e) {
        console.warn('[Punishment cases] Case finalize:', e.message);
      }
      res.json({
        ok: true,
        result: {
          ...result,
          caseId: caseOut?.caseId ?? null,
          threadId: caseOut?.threadId ?? null,
        },
      });
    } catch (e) {
      const code = e.message === 'Permission denied' ? 403 : 400;
      res.status(code).json({ error: e.message });
    }
  });

  router.post('/command', requirePerm('discord.command'), async (req, res) => {
    const command = String(req.body?.command || '').trim();
    if (!command) return res.status(400).json({ error: 'Command required' });
    if (command.startsWith('/')) {
      return res.status(400).json({ error: 'Do not include leading slash' });
    }
    try {
      const result = await bridge.request('command', {
        command,
        staffUsername: req.staff.username,
      });
      audit(db, req.staff.username, 'mc.command', command);
      res.json({ ok: true, result });
    } catch (e) {
      res.status(503).json({ error: e.message });
    }
  });

  router.get('/discord/status', requireStaff, async (req, res) => {
    const discordId = req.staff.discord_id ? String(req.staff.discord_id).trim() : '';
    let discordTag = null;
    if (discordId && ctx.discordClient?.isReady()) {
      const user = await ctx.discordClient.users.fetch(discordId).catch(() => null);
      if (user) discordTag = user.globalName || user.username;
    }
    res.json({
      linked: !!discordId,
      discordId: discordId || null,
      discordTag,
      panelUsername: req.staff.username,
      canSendToDiscord: !!(ctx.discordClient?.isReady() && getSettings(db).punishmentForumChannelId),
    });
  });

  router.post('/discord/unlink', requirePerm('discord.link'), (req, res) => {
    clearDiscordLink(db, req.staff.id);
    audit(db, req.staff.username, 'discord.unlink', '');
    res.json({ ok: true, linked: false });
  });

  router.post('/discord/link-code', requirePerm('discord.link'), (req, res) => {
    const code = randomBytes(4).toString('hex').toUpperCase();
    const expires = Date.now() + 10 * 60 * 1000;
    db.prepare('DELETE FROM link_codes WHERE staff_id = ?').run(req.staff.id);
    db.prepare('INSERT INTO link_codes (code, staff_id, expires_at) VALUES (?, ?, ?)').run(
      code,
      req.staff.id,
      expires
    );
    res.json({ code, expiresInMinutes: 10 });
  });

  router.get('/minecraft/status', requireStaff, (req, res) => {
    const mcUuid = req.staff.minecraft_uuid ? String(req.staff.minecraft_uuid).trim() : '';
    const mcName = req.staff.minecraft_username ? String(req.staff.minecraft_username).trim() : '';
    res.json({
      linked: !!mcUuid,
      minecraftUuid: mcUuid || null,
      minecraftUsername: mcName || null,
      panelUsername: req.staff.username,
    });
  });

  router.post('/minecraft/unlink', requirePerm('discord.link'), (req, res) => {
    clearMinecraftLink(db, req.staff.id);
    audit(db, req.staff.username, 'minecraft.unlink', '');
    res.json({ ok: true, linked: false });
  });

  router.get('/console/servers', requirePerm('console.view'), (req, res) => {
    const live = bridge.list();
    const linkedTypes = Object.fromEntries(
      db.prepare('SELECT slug, display_name, bridge_type FROM linked_servers').all().map((r) => [
        r.slug,
        { bridgeType: r.bridge_type || 'paper', displayName: r.display_name },
      ])
    );
    for (const s of live) {
      ensureServer(s.serverId, s.serverName);
      hydrateConsoleBuffer(db, s.serverId, s.serverName);
    }
    const stored = listServers();
    const merged = new Map();
    for (const s of stored) {
      const meta = linkedTypes[s.serverId];
      merged.set(s.serverId, {
        ...s,
        bridgeType: meta?.bridgeType || 'paper',
        serverName: meta?.displayName || s.serverName,
      });
    }
    for (const s of live) {
      const meta = linkedTypes[s.serverId];
      merged.set(s.serverId, {
        serverId: s.serverId,
        serverName: meta?.displayName || s.serverName,
        bridgeType: s.bridgeType || meta?.bridgeType || 'paper',
        online: s.online,
        pluginVersion: s.pluginVersion || null,
        capabilities: s.capabilities || null,
        lineCount: merged.get(s.serverId)?.lineCount ?? 0,
      });
    }
    const dbServers = db
      .prepare('SELECT DISTINCT server_id AS serverId FROM console_log ORDER BY server_id')
      .all();
    for (const s of dbServers) {
      if (!merged.has(s.serverId)) {
        const meta = linkedTypes[s.serverId];
        merged.set(s.serverId, {
          serverId: s.serverId,
          serverName: meta?.displayName || s.serverId,
          bridgeType: meta?.bridgeType || 'paper',
          online: false,
          lineCount: 0,
        });
      }
    }
    res.json({ servers: [...merged.values()] });
  });

  router.get('/console/sessions', requirePerm('console.view'), (req, res) => {
    const serverId = String(req.query.server || '');
    if (!serverId) return res.status(400).json({ error: 'server query required' });
    const sessions = listConsoleSessions(db, serverId);
    res.json({ sessions });
  });

  async function syncLiveConsoleFromBridge(serverId) {
    const live = bridge.get(serverId);
    if (!live?.isOnline()) return false;
    try {
      const pluginSinceId = getPluginConsoleSinceId(serverId);
      let rawLines = await fetchPluginConsoleHistory(serverId, pluginSinceId);
      if (!rawLines.length && pluginSinceId > 0) {
        rawLines = await fetchPluginConsoleHistory(serverId, 0);
      }
      if (!rawLines.length) return true;
      notePluginConsoleIds(serverId, rawLines);
      const lines = rawLines.map((l) => ({
        level: l.level,
        message: l.message,
        ts: l.ts,
      }));
      mergeLines(serverId, live.serverName, lines);
      for (const line of lines) {
        persistConsoleLine(db, serverId, live.serverName, line);
      }
      return true;
    } catch (e) {
      console.warn(`[console] bridge sync failed for ${serverId}:`, e.message);
      return false;
    }
  }

  async function fetchPluginConsoleHistory(serverId, pluginSinceId) {
    const historyPayload = { limit: 500 };
    if (pluginSinceId > 0) historyPayload.sinceId = pluginSinceId;
    const data = await bridge.request('console_history', historyPayload, serverId);
    return data.lines || [];
  }

  router.get('/console', requirePerm('console.view'), async (req, res) => {
    const serverId = String(req.query.server || '');
    if (!serverId) return res.status(400).json({ error: 'server query required' });
    const sinceId = Number(req.query.sinceId) || 0;
    const since = Number(req.query.since) || 0;
    const day = req.query.day ? String(req.query.day) : null;
    const limit = Math.min(5000, Number(req.query.limit) || 2000);

    if (day) {
      const lines = getConsoleFromDb(db, serverId, { day, limit }).map((l) => ({
        id: l.id,
        level: l.level,
        message: l.message,
        ts: l.ts,
      }));
      return res.json({ lines, serverId, day, archived: true });
    }

    const cursorId = sinceId > 0 ? sinceId : 0;

    if (bridge.velocityNeedsUpgrade?.(serverId)) {
      const fallback = getLiveOrDbLines(db, serverId, cursorId, limit);
      if (fallback.length) return res.json({ lines: fallback, serverId });
      const live = bridge.get(serverId);
      const ver = live?.serverInfo?.pluginVersion || 'unknown';
      return res.status(503).json({
        error:
          `StaffBridgeVelocity on the proxy is outdated (v${ver}). Install StaffBridgeVelocity-1.0.2+ and restart the proxy.`,
      });
    }

    await syncLiveConsoleFromBridge(serverId);

    const lines = getLiveOrDbLines(db, serverId, cursorId, limit);
    if (lines.length) {
      return res.json({ lines, serverId });
    }

    const live = bridge.get(serverId);
    if (live?.bridgeType === 'velocity') {
      return res.status(503).json({
        error:
          'Velocity proxy console unavailable. Update StaffBridgeVelocity to 1.0.2+ and restart the proxy.',
      });
    }
    if (live?.isOnline()) {
      return res.json({ lines: [], serverId });
    }
    res.status(503).json({ error: `Server '${serverId}' is not connected` });
  });

  function fsRouteMeta(resolved) {
    if (!resolved?.routed) return {};
    return {
      routedFrom: resolved.requestedServerId,
      routedTo: resolved.serverId,
      routedToName: resolved.backendServerName,
    };
  }

  router.get('/server/fs', requirePerm('server.files.view'), async (req, res) => {
    const serverId = String(req.query.server || '');
    const op = String(req.query.op || 'list');
    const filePath = String(req.query.path || '');
    if (!serverId) return res.status(400).json({ error: 'server required' });
    const settings = getSettings(db);
    try {
      if (op === 'list') {
        const resolved = bridge.resolveBridgeServerId(serverId, 'fs_list', {
          filesDefaultServer: settings.filesDefaultServer,
        });
        const data = await bridge.request('fs_list', { path: filePath }, serverId, {
          filesDefaultServer: settings.filesDefaultServer,
        });
        return res.json({ ...data, ...fsRouteMeta(resolved) });
      }
      if (op === 'read') {
        const resolved = bridge.resolveBridgeServerId(serverId, 'fs_read', {
          filesDefaultServer: settings.filesDefaultServer,
        });
        const data = await bridge.request('fs_read', { path: filePath }, serverId, {
          filesDefaultServer: settings.filesDefaultServer,
        });
        return res.json({ ...data, ...fsRouteMeta(resolved) });
      }
      return res.status(400).json({ error: 'Invalid op' });
    } catch (e) {
      res.status(503).json({ error: e.message });
    }
  });

  router.put('/server/fs', requirePerm('server.files.edit'), async (req, res) => {
    const serverId = String(req.body?.serverId || '');
    const filePath = String(req.body?.path || '');
    const content = String(req.body?.content ?? '');
    if (!serverId || !filePath) return res.status(400).json({ error: 'serverId and path required' });
    const settings = getSettings(db);
    try {
      const resolved = bridge.resolveBridgeServerId(serverId, 'fs_write', {
        filesDefaultServer: settings.filesDefaultServer,
      });
      const data = await bridge.request('fs_write', { path: filePath, content }, serverId, {
        filesDefaultServer: settings.filesDefaultServer,
      });
      audit(db, req.staff.username, 'server.file.write', `${serverId}:${filePath}`);
      res.json({ ...data, ...fsRouteMeta(resolved) });
    } catch (e) {
      res.status(503).json({ error: e.message });
    }
  });

  router.post('/console', requirePerm('console.send'), async (req, res) => {
    const serverId = String(req.body?.serverId || '');
    const command = String(req.body?.command || '').trim();
    if (!serverId) return res.status(400).json({ error: 'serverId required' });
    if (!command) return res.status(400).json({ error: 'command required' });
    if (bridge.velocityNeedsUpgrade?.(serverId)) {
      const live = bridge.get(serverId);
      const ver = live?.serverInfo?.pluginVersion || 'unknown';
      return res.status(503).json({
        error:
          `StaffBridgeVelocity on the proxy is outdated (v${ver}). Copy StaffBridgeVelocity-1.0.2.jar to the Velocity plugins folder, remove older StaffBridgeVelocity JARs, and restart the proxy.`,
      });
    }
    const cmd = command.startsWith('/') ? command.slice(1) : command;
    try {
      await bridge.request(
        'console_command',
        { command: cmd, staffUsername: req.staff.username },
        serverId
      );
      audit(db, req.staff.username, 'console.command', `${serverId}: ${cmd}`);
      res.json({ ok: true });
    } catch (e) {
      res.status(503).json({ error: e.message });
    }
  });

  router.get('/overview', requirePerm('overview.view'), (req, res) => {
    try {
      res.json(buildStaffOverview(db, bridge));
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  router.get('/audit', requirePerm('audit.view'), (req, res) => {
    const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 150));
    const offset = Math.max(0, Number(req.query.offset) || 0);
    const action = req.query.action ? String(req.query.action).trim() : '';
    let sql = 'SELECT * FROM audit_log';
    const params = [];
    if (action) {
      sql += ' WHERE action LIKE ?';
      params.push(`${action}%`);
    }
    sql += ' ORDER BY ts DESC LIMIT ? OFFSET ?';
    params.push(limit, offset);
    const rows = db.prepare(sql).all(...params);
    const totalRow = action
      ? db.prepare('SELECT COUNT(*) AS c FROM audit_log WHERE action LIKE ?').get(`${action}%`)
      : db.prepare('SELECT COUNT(*) AS c FROM audit_log').get();
    res.json({ audit: rows, total: totalRow?.c ?? rows.length, limit, offset });
  });

  return router;
}
