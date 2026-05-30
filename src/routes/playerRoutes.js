import express from 'express';
import { searchPlayers, listRecentPlayers, getPlayerProfile } from '../services/playerProfile.js';
import { buildPlayerLookup } from '../services/playerLookup.js';
import { lookupIpsGeo } from '../services/ipGeo.js';
import { buildWorldMapData, geocodePendingJoinIps, searchWorldMapPlayers } from '../services/worldMap.js';
import {
  canViewWorldPlayerNames,
  redactWorldMapPayload,
  redactWorldMapSearchResults,
} from '../services/worldMapAccess.js';
import { getSettings } from '../permissionService.js';
import {
  canViewPlayerIps,
  redactLookupPayload,
  redactPlayerListEntry,
  redactPlayerProfilePayload,
} from '../services/playerIpAccess.js';
import {
  buildPlayerComprehension,
  buildComprehensionLeaderboard,
} from '../services/playerComprehension.js';
import { savePlayerDiscordProfile, getPlayerDiscordProfile } from '../services/playerDiscordProfile.js';
import { buildPlayerTimeline } from '../services/playerTimeline.js';
import { getComprehensionHistory } from '../services/comprehensionHistory.js';
import {
  getPlayerPlanSettings,
  fetchPlanPlayerAnalytics,
  fetchPlanPlayersTable,
  fetchPlanServerOverview,
} from '../services/playerPlan.js';
import { audit } from '../staffStore.js';

export function createPlayerRoutes(ctx) {
  const router = express.Router();
  const { db, config, dataDir } = ctx;
  const { requireStaff, requirePerm } = ctx.auth;

  router.use(requireStaff);

  router.get('/lookup', requirePerm('players.lookup'), (req, res) => {
    const username = String(req.query.username || req.query.q || '').trim();
    if (username.length < 2) {
      return res.status(400).json({ error: 'Enter at least 2 characters' });
    }
    const settings = getSettings(db);
    const serverParam = req.query.server;
    const serverFilter =
      serverParam === undefined || serverParam === null
        ? undefined
        : String(serverParam).trim() || 'all';
    const canViewIp = canViewPlayerIps(req.groupSlug);
    const data = buildPlayerLookup(db, username, {
      serverFilter,
      defaultChatServer: settings.chatDefaultServer,
    });
    if (!data) return res.status(404).json({ error: 'No records found for this player' });
    if (canViewIp && (data.ips?.length || data.stats?.ips > 0)) {
      audit(db, req.staff.username, 'players.ip.view', username);
    }
    res.json(redactLookupPayload(data, canViewIp));
  });

  router.get('/comprehension/history', requirePerm('players.comprehension'), (req, res) => {
    const username = String(req.query.username || req.query.q || '').trim();
    if (username.length < 2) return res.status(400).json({ error: 'username required' });
    res.json({ history: getComprehensionHistory(db, username) });
  });

  router.get('/timeline', requirePerm('players.lookup'), (req, res) => {
    const username = String(req.query.username || req.query.q || '').trim();
    if (username.length < 2) {
      return res.status(400).json({ error: 'Enter at least 2 characters' });
    }
    const settings = getSettings(db);
    const serverParam = req.query.server;
    const serverFilter =
      serverParam === undefined || serverParam === null
        ? undefined
        : String(serverParam).trim() || 'all';
    const data = buildPlayerTimeline(db, username, {
      serverFilter,
      defaultChatServer: settings.chatDefaultServer,
    });
    if (!data) return res.status(404).json({ error: 'No records found for this player' });
    res.json(data);
  });

  router.get('/comprehension/leaderboard', requirePerm('players.comprehension'), async (req, res) => {
    try {
      const settings = getSettings(db);
      const refresh = req.query.refresh === '1' || req.query.refresh === 'true';
      const data = await buildComprehensionLeaderboard(db, {
        settings,
        config,
        dataDir,
        discordClient: ctx.discordClient,
        refresh,
        staffUsername: req.staff?.username,
        defaultChatServer: settings.chatDefaultServer,
      });
      res.json(data);
    } catch (e) {
      const status = /enable playerplan/i.test(e.message) ? 400 : 500;
      res.status(status).json({ error: e.message });
    }
  });

  router.get('/comprehension', requirePerm('players.comprehension'), async (req, res) => {
    try {
      const username = String(req.query.username || req.query.q || '').trim();
      if (username.length < 2) {
        return res.status(400).json({ error: 'Enter at least 2 characters' });
      }
      const settings = getSettings(db);
      const serverParam = req.query.server;
      const serverFilter =
        serverParam === undefined || serverParam === null
          ? undefined
          : String(serverParam).trim() || 'all';
      const data = await buildPlayerComprehension(db, username, {
        serverFilter,
        defaultChatServer: settings.chatDefaultServer,
        settings,
        discordClient: ctx.discordClient,
        config,
        staffUsername: req.staff?.username,
      });
      if (!data) return res.status(404).json({ error: 'No records found for this player' });
      const canViewIp = canViewPlayerIps(req.groupSlug);
      if (canViewIp && data.geo?.entries?.length) {
        audit(db, req.staff.username, 'players.ip.view', `comprehension:${username}`);
      }
      if (!canViewIp && data.geo?.entries) {
        data.geo.entries = data.geo.entries.map((e) => ({ ...e, ip: undefined }));
      }
      res.json(data);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  router.get('/analytics/server-overview', requirePerm('players.comprehension'), async (req, res) => {
    try {
      const settings = getSettings(db);
      const planCfg = getPlayerPlanSettings(settings);
      if (!planCfg.configured) {
        return res.status(400).json({
          error: 'Enable PlayerPlan in Settings with a base URL first.',
          configured: false,
        });
      }
      const overview = await fetchPlanServerOverview(planCfg);
      res.json({ configured: true, overview: overview || { available: false } });
    } catch (e) {
      res.status(500).json({ error: e.message, configured: true });
    }
  });

  router.get('/analytics/players-table', requirePerm('players.comprehension'), async (req, res) => {
    try {
      const settings = getSettings(db);
      const planCfg = getPlayerPlanSettings(settings);
      if (!planCfg.configured) {
        return res.status(400).json({
          error: 'Enable PlayerPlan in Settings with a base URL first.',
          configured: false,
        });
      }
      const table = await fetchPlanPlayersTable(planCfg);
      res.json({ configured: true, table });
    } catch (e) {
      res.status(500).json({ error: e.message, configured: true });
    }
  });

  router.get('/analytics', requirePerm('players.comprehension'), async (req, res) => {
    try {
      const username = String(req.query.username || req.query.q || req.query.player || '').trim();
      if (username.length < 2) {
        return res.status(400).json({ error: 'Enter at least 2 characters' });
      }
      const settings = getSettings(db);
      const planCfg = getPlayerPlanSettings(settings);
      if (!planCfg.configured) {
        return res.status(400).json({
          error: 'Enable PlayerPlan in Settings with a base URL first.',
          configured: false,
        });
      }
      const plan = await fetchPlanPlayerAnalytics(planCfg, username);
      if (!plan?.available || !plan.player) {
        return res.status(404).json({ error: 'Player not found in Plan analytics' });
      }
      const canViewIp = canViewPlayerIps(req.groupSlug);
      if (!canViewIp && plan.raw?.connections) {
        plan.raw.connections = (plan.raw.connections || []).map((c) => ({
          ...c,
          ip: undefined,
        }));
        plan.player.connections = (plan.player.connections || []).map((c) => ({
          ...c,
          ip: undefined,
        }));
      }
      if (canViewIp) audit(db, req.staff.username, 'players.analytics', username);
      res.json({ configured: true, plan });
    } catch (e) {
      const status = /enable playerplan/i.test(e.message) ? 400 : 500;
      res.status(status).json({ error: e.message });
    }
  });

  router.put('/discord-profile', requirePerm('players.comprehension'), (req, res) => {
    try {
      const uuid = String(req.body?.uuid || '').trim();
      const minecraftUsername = String(req.body?.minecraftUsername || req.body?.username || '').trim();
      if (!uuid && !minecraftUsername) {
        return res.status(400).json({ error: 'uuid or minecraftUsername required' });
      }
      let resolvedUuid = uuid;
      if (!resolvedUuid && minecraftUsername) {
        const row = db
          .prepare('SELECT uuid FROM player_registry WHERE username = ? COLLATE NOCASE')
          .get(minecraftUsername);
        resolvedUuid = row?.uuid;
      }
      if (!resolvedUuid) {
        return res.status(404).json({ error: 'Player not found in registry — need at least one join/chat log' });
      }
      const profile = savePlayerDiscordProfile(
        db,
        resolvedUuid,
        {
          minecraftUsername,
          discordUsername: req.body?.discordUsername,
          discordNickname: req.body?.discordNickname,
          discordUserId: req.body?.discordUserId,
          useMcUsernameMatch: req.body?.useMcUsernameMatch,
          excludeAutoDiscordMatch: req.body?.excludeAutoDiscordMatch,
          clearDiscordUserId: req.body?.clearDiscordUserId === true,
        },
        req.staff?.username
      );
      audit(
        db,
        req.staff.username,
        'players.discord_profile',
        `${minecraftUsername || resolvedUuid}: ${JSON.stringify({
          discordUsername: profile?.discord_username,
          discordUserId: profile?.discord_user_id,
        })}`
      );
      res.json({ ok: true, profile });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  router.get('/discord-profile', requirePerm('players.comprehension'), (req, res) => {
    const uuid = String(req.query.uuid || '').trim();
    if (!uuid) return res.status(400).json({ error: 'uuid required' });
    const profile = getPlayerDiscordProfile(db, uuid);
    res.json({ profile });
  });

  router.use(requirePerm('players.profile'));

  router.post('/geo/lookup', requirePerm('players.view_ip'), async (req, res) => {
    try {
      const ips = Array.isArray(req.body?.ips) ? req.body.ips : [];
      if (ips.length) {
        audit(db, req.staff.username, 'players.ip.view', `geo:${ips.length} ip(s)`);
      }
      const results = await lookupIpsGeo(db, ips);
      res.json({ results });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  router.get('/world-map', requirePerm('world.view'), async (req, res) => {
    try {
      const geocode = req.query.geocode === '1' || req.query.geocode === 'true';
      const maxLookups = geocode
        ? Math.min(250, Math.max(1, Number(req.query.maxLookups) || 60))
        : 0;
      const serverFilter = req.query.server != null ? String(req.query.server).trim() : '';
      const settings = getSettings(db);
      const data = await buildWorldMapData(db, {
        geocode,
        maxLookups,
        serverFilter,
        preferredServerId: settings.chatDefaultServer || '',
      });
      res.json(redactWorldMapPayload(data, canViewWorldPlayerNames(req.groupSlug)));
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  router.post('/world-map/geocode', requirePerm('world.view'), async (req, res) => {
    try {
      const limit = Math.min(250, Math.max(1, Number(req.body?.limit) || 80));
      const result = await geocodePendingJoinIps(db, { limit });
      res.json(result);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  router.get('/world-map/search', requirePerm('world.view'), (req, res) => {
    try {
      const q = String(req.query.q || req.query.username || '').trim();
      if (q.length < 2) {
        return res.status(400).json({ error: 'Enter at least 2 characters' });
      }
      const serverFilter = req.query.server != null ? String(req.query.server).trim() : '';
      const settings = getSettings(db);
      const canViewNames = canViewWorldPlayerNames(req.groupSlug);
      const results = searchWorldMapPlayers(db, q, {
        serverFilter,
        preferredServerId: settings.chatDefaultServer || '',
      });
      res.json({
        query: q,
        canViewPlayerNames: canViewNames,
        results: redactWorldMapSearchResults(results, canViewNames),
      });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  router.get('/', (req, res) => {
    const q = req.query.q ? String(req.query.q).trim() : '';
    const limit = Math.min(200, Number(req.query.limit) || 120);
    const canViewIp = canViewPlayerIps(req.groupSlug);
    const raw = q ? searchPlayers(ctx.db, q, limit) : listRecentPlayers(ctx.db, limit);
    const players = raw.map((p) => redactPlayerListEntry(p, canViewIp));
    res.json({ players, total: players.length });
  });

  router.get('/:id', (req, res) => {
    const profile = getPlayerProfile(ctx.db, req.params.id);
    if (!profile) return res.status(404).json({ error: 'Player not found' });
    const canViewIp = canViewPlayerIps(req.groupSlug);
    if (canViewIp && profile.ips?.length) {
      audit(db, req.staff.username, 'players.ip.view', `profile:${profile.registry?.username || req.params.id}`);
    }
    res.json(
      redactPlayerProfilePayload(
        {
          player: profile.registry,
          stats: profile.stats,
          ips: profile.ips,
          altsByIp: profile.altsByIp,
          messages: profile.messages,
          privateMessages: profile.privateMessages,
          otherMessages: profile.otherMessages,
          allMessages: profile.allMessages,
          sessions: profile.sessions,
          punishments: profile.punishments,
        },
        canViewIp
      )
    );
  });

  return router;
}
