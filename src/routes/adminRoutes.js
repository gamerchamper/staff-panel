import express from 'express';
import bcrypt from 'bcryptjs';
import { authenticator } from 'otplib';
import {
  audit,
  getStaffById,
  getStaffByUsername,
  renameStaffUser,
  revokeSession,
  parseUserAgent,
  persistStaffDb,
} from '../staffStore.js';
import {
  reloadPermissions,
  setSetting,
  getSettings,
  staffHasPermission,
} from '../permissionService.js';
import { parseTicketStatusesInput, ticketStatusesToText, TICKET_STATUS_SETTINGS_KEY, getTicketStatuses } from '../services/ticketStatus.js';
import { saveTicketStatusCategoryMap } from '../services/ticketStatusCategories.js';
import { parseDiscordChannelId } from '../services/punishmentCases.js';
import { parseDiscordWebhookUrl } from '../services/ticketForumArchive.js';
import {
  applyStaffIdentityUpdates,
  listStaffIdentityLinks,
} from '../services/staffIdentityLinks.js';
import { scanPunishmentForum } from '../discord/punishmentForumSync.js';
import {
  savePunishmentForumTagMap,
  savePunishmentForumTypeTagMap,
  fetchForumAvailableTags,
} from '../services/punishmentForumTags.js';
import { testPlanConnection, clearPlanCache } from '../services/playerPlan.js';
import { CASE_STATUSES, CASE_PUNISH_TYPES } from '../services/punishmentCases.js';
import {
  getPunishmentActions,
  savePunishmentActions,
  PLACEHOLDER_HELP,
  DEFAULT_PUNISHMENT_ACTIONS,
} from '../services/punishmentConfig.js';
import {
  listLinkedServers,
  createLinkedServer,
  updateLinkedServer,
  deleteLinkedServer,
  validateServerSlug,
} from '../services/linkedServers.js';
import {
  listPlayerBlacklist,
  addPlayerBlacklist,
  removePlayerBlacklist,
} from '../services/playerBlacklist.js';
import { invalidateWorldMapCache } from '../services/worldMap.js';
import {
  getPanelConfigForApi,
  readPanelConfig,
  writePanelConfig,
  normalizeConfig,
  buildBridgeConnectUrl,
  buildPluginConfigSnippet,
  buildVelocityConfigSnippet,
  getApiPublicBase,
} from '../services/panelConfig.js';
import { getDiscordLoginSettingsPublic } from '../services/discordOAuth.js';
import {
  enrichGroupRow,
  resolveParentGroupId,
  wouldCreateInheritanceCycle,
} from '../groupInheritance.js';

export function createAdminRoutes(ctx) {
  const router = express.Router();
  const { db } = ctx;
  const { requireStaff, requirePerm } = ctx.auth;

  router.use(requireStaff);

  router.get('/groups', requirePerm('staff.groups.manage'), (req, res) => {
    const groups = db.prepare('SELECT * FROM groups ORDER BY rank DESC').all();
    const links = db.prepare(`
      SELECT g.slug AS group_slug, p.slug AS perm_slug
      FROM group_permissions gp
      JOIN groups g ON g.id = gp.group_id
      JOIN permissions p ON p.id = gp.permission_id
    `).all();
    const denyLinks = db.prepare(`
      SELECT g.slug AS group_slug, p.slug AS perm_slug
      FROM group_permission_denies gd
      JOIN groups g ON g.id = gd.group_id
      JOIN permissions p ON p.id = gd.permission_id
    `).all();
    const byGroupDirect = {};
    const byGroupDenies = {};
    for (const l of links) {
      if (!byGroupDirect[l.group_slug]) byGroupDirect[l.group_slug] = [];
      byGroupDirect[l.group_slug].push(l.perm_slug);
    }
    for (const l of denyLinks) {
      if (!byGroupDenies[l.group_slug]) byGroupDenies[l.group_slug] = [];
      byGroupDenies[l.group_slug].push(l.perm_slug);
    }
    res.json({
      groups: groups.map((g) => enrichGroupRow(g, groups, byGroupDirect, byGroupDenies)),
    });
  });

  router.put('/groups/:slug', requirePerm('staff.groups.manage'), (req, res) => {
    const slug = req.params.slug;
    if (slug === 'owner') return res.status(400).json({ error: 'Cannot modify owner group' });
    const group = db.prepare('SELECT * FROM groups WHERE slug = ?').get(slug);
    if (!group) return res.status(404).json({ error: 'Group not found' });

    const { name, rank, parentGroupSlug } = req.body || {};
    const groups = db.prepare('SELECT * FROM groups').all();
    let parentGroupId = group.parent_group_id ?? null;

    if (parentGroupSlug !== undefined) {
      const slugVal = String(parentGroupSlug || '').trim();
      if (!slugVal) {
        parentGroupId = null;
      } else {
        if (slugVal === 'owner') {
          return res.status(400).json({ error: 'Cannot inherit from owner group' });
        }
        if (slugVal === slug) {
          return res.status(400).json({ error: 'A group cannot inherit from itself' });
        }
        parentGroupId = resolveParentGroupId(groups, slugVal);
        if (!parentGroupId) return res.status(400).json({ error: 'Parent group not found' });
        if (wouldCreateInheritanceCycle(groups, group.id, parentGroupId)) {
          return res.status(400).json({ error: 'That inheritance would create a cycle' });
        }
      }
    }

    const nextName = name !== undefined ? String(name).trim() : group.name;
    if (!nextName) return res.status(400).json({ error: 'Display name is required' });
    const nextRank = rank !== undefined ? Number(rank) : group.rank;

    db.prepare('UPDATE groups SET name = ?, rank = ?, parent_group_id = ? WHERE id = ?').run(
      nextName,
      Number.isFinite(nextRank) ? nextRank : group.rank,
      parentGroupId,
      group.id
    );
    reloadPermissions(db);
    audit(db, req.staff.username, 'group.update', slug);
    if (typeof db.save === 'function') db.save();
    res.json({ ok: true });
  });

  router.put('/groups/:slug/permissions', requirePerm('staff.groups.manage'), (req, res) => {
    const slug = req.params.slug;
    if (slug === 'owner') return res.status(400).json({ error: 'Cannot modify owner permissions' });
    const group = db.prepare('SELECT * FROM groups WHERE slug = ?').get(slug);
    if (!group) return res.status(404).json({ error: 'Group not found' });

    const perms = Array.isArray(req.body?.permissions) ? req.body.permissions : [];
    const denies = Array.isArray(req.body?.denies) ? req.body.denies : [];
    db.prepare('DELETE FROM group_permissions WHERE group_id = ?').run(group.id);
    db.prepare('DELETE FROM group_permission_denies WHERE group_id = ?').run(group.id);
    for (const pSlug of perms) {
      const p = db.prepare('SELECT id FROM permissions WHERE slug = ?').get(pSlug);
      if (p) {
        db.prepare('INSERT OR IGNORE INTO group_permissions (group_id, permission_id) VALUES (?, ?)').run(
          group.id,
          p.id
        );
      }
    }
    for (const pSlug of denies) {
      const p = db.prepare('SELECT id FROM permissions WHERE slug = ?').get(pSlug);
      if (p) {
        db.prepare('INSERT OR IGNORE INTO group_permission_denies (group_id, permission_id) VALUES (?, ?)').run(
          group.id,
          p.id
        );
      }
    }
    reloadPermissions(db);
    audit(db, req.staff.username, 'group.permissions', slug);
    if (typeof db.save === 'function') db.save();
    res.json({ ok: true });
  });

  router.post('/groups', requirePerm('staff.groups.manage'), (req, res) => {
    const { slug, name, rank, parentGroupSlug } = req.body || {};
    if (!slug || !name) return res.status(400).json({ error: 'slug and name required' });
    const slugNorm = String(slug).toLowerCase();
    if (['owner'].includes(slugNorm)) return res.status(400).json({ error: 'Reserved slug' });
    const groups = db.prepare('SELECT * FROM groups').all();
    let parentGroupId = null;
    const parentSlug = String(parentGroupSlug || '').trim();
    if (parentSlug) {
      if (parentSlug === 'owner') {
        return res.status(400).json({ error: 'Cannot inherit from owner group' });
      }
      parentGroupId = resolveParentGroupId(groups, parentSlug);
      if (!parentGroupId) return res.status(400).json({ error: 'Parent group not found' });
    }
    try {
      db.prepare('INSERT INTO groups (slug, name, rank, built_in, parent_group_id) VALUES (?, ?, ?, 0, ?)').run(
        slugNorm,
        name,
        Number(rank) || 10,
        parentGroupId
      );
      reloadPermissions(db);
      audit(db, req.staff.username, 'group.create', slugNorm);
      res.json({ ok: true });
    } catch {
      res.status(400).json({ error: 'Group already exists' });
    }
  });

  router.get('/permissions', requirePerm('staff.groups.manage'), (req, res) => {
    res.json({ permissions: db.prepare('SELECT * FROM permissions ORDER BY slug').all() });
  });

  router.get('/users', requirePerm('staff.users.view'), (req, res) => {
    const rows = db.prepare(`
      SELECT s.id, s.username, s.role, s.group_id, s.totp_enabled, s.discord_id, s.created_at,
             g.slug AS group_slug, g.name AS group_name
      FROM staff s
      LEFT JOIN groups g ON g.id = s.group_id
      ORDER BY s.username
    `).all();
    res.json({ users: rows });
  });

  router.post('/users', requirePerm('staff.users.manage'), (req, res) => {
    const { username, password, groupSlug } = req.body || {};
    if (!username || !password || !groupSlug) {
      return res.status(400).json({ error: 'username, password, groupSlug required' });
    }
    if (getStaffByUsername(db, username)) {
      return res.status(400).json({ error: 'User already exists' });
    }
    const group = db.prepare('SELECT id FROM groups WHERE slug = ?').get(groupSlug);
    if (!group) return res.status(400).json({ error: 'Invalid group' });

    const now = Date.now();
    const hash = bcrypt.hashSync(password, 12);
    const secret = authenticator.generateSecret();
    db.prepare(`
      INSERT INTO staff (username, password_hash, role, group_id, totp_secret, totp_enabled, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 0, ?, ?)
    `).run(username, hash, groupSlug, group.id, secret, now, now);
    audit(db, req.staff.username, 'staff.create', username);
    persistStaffDb(db);
    res.json({ ok: true });
  });

  router.patch('/users/:id', requirePerm('staff.users.manage'), (req, res) => {
    const id = Number(req.params.id);
    const target = getStaffById(db, id);
    if (!target) return res.status(404).json({ error: 'User not found' });

    const { password, groupSlug, reset2fa, username } = req.body || {};
    if (username != null && String(username).trim()) {
      try {
        renameStaffUser(db, id, username);
        audit(db, req.staff.username, 'staff.rename', `${target.username} → ${String(username).trim()}`);
      } catch (e) {
        return res.status(400).json({ error: e.message });
      }
    }
    if (groupSlug) {
      const group = db.prepare('SELECT id FROM groups WHERE slug = ?').get(groupSlug);
      if (!group) return res.status(400).json({ error: 'Invalid group' });
      db.prepare('UPDATE staff SET group_id = ?, role = ?, updated_at = ? WHERE id = ?').run(
        group.id,
        groupSlug,
        Date.now(),
        id
      );
    }
    if (password) {
      const hash = bcrypt.hashSync(password, 12);
      db.prepare('UPDATE staff SET password_hash = ?, updated_at = ? WHERE id = ?').run(hash, Date.now(), id);
    }
    if (reset2fa) {
      db.prepare('UPDATE staff SET totp_enabled = 0, updated_at = ? WHERE id = ?').run(Date.now(), id);
    }
    audit(db, req.staff.username, 'staff.update', target.username);
    persistStaffDb(db);
    res.json({ ok: true });
  });

  router.get('/users/:id/identity', requirePerm('staff.users.manage'), (req, res) => {
    if (req.groupSlug !== 'owner') {
      return res.status(403).json({ error: 'Only owners can manage staff identity links' });
    }
    const id = Number(req.params.id);
    const target = getStaffById(db, id);
    if (!target) return res.status(404).json({ error: 'User not found' });
    res.json({
      staff: {
        id: target.id,
        username: target.username,
        discordId: target.discord_id,
        minecraftUuid: target.minecraft_uuid,
        minecraftUsername: target.minecraft_username,
      },
      links: listStaffIdentityLinks(db, id),
    });
  });

  router.patch('/users/:id/identity', requirePerm('staff.users.manage'), async (req, res) => {
    if (req.groupSlug !== 'owner') {
      return res.status(403).json({ error: 'Only owners can manage staff identity links' });
    }
    const id = Number(req.params.id);
    try {
      const staff = await applyStaffIdentityUpdates(db, id, req.body || {}, {
        actorUsername: req.staff.username,
      });
      audit(db, req.staff.username, 'staff.identity', staff.username);
      persistStaffDb(db);
      res.json({
        ok: true,
        staff: {
          id: staff.id,
          username: staff.username,
          discordId: staff.discord_id,
          minecraftUuid: staff.minecraft_uuid,
          minecraftUsername: staff.minecraft_username,
        },
        links: listStaffIdentityLinks(db, id),
      });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  router.delete('/users/:id', requirePerm('staff.users.manage'), (req, res) => {
    const id = Number(req.params.id);
    if (id === req.staff.id) return res.status(400).json({ error: 'Cannot delete yourself' });
    const target = getStaffById(db, id);
    if (!target) return res.status(404).json({ error: 'User not found' });
    db.prepare('DELETE FROM staff WHERE id = ?').run(id);
    db.prepare('UPDATE sessions SET revoked = 1 WHERE staff_id = ?').run(id);
    audit(db, req.staff.username, 'staff.delete', target.username);
    persistStaffDb(db);
    res.json({ ok: true });
  });

  router.get('/panel-config', requirePerm('staff.servers.manage'), (req, res) => {
    res.json({ panel: getPanelConfigForApi(ctx.rootDir, ctx.config) });
  });

  router.put('/panel-config', requirePerm('staff.settings.manage'), (req, res) => {
    try {
      const { apiPort, panelPort, apiPublicUrl, panelPublicUrl, bridgeToken, cors, trustProxy } =
        req.body || {};
      const prev = readPanelConfig(ctx.rootDir);
      const updates = {};
      const validatePort = (p, label) => {
        const n = Number(p);
        if (!Number.isInteger(n) || n < 1024 || n > 65535) {
          throw new Error(`${label} must be between 1024 and 65535`);
        }
        return n;
      };
      if (apiPort != null) updates.apiPort = validatePort(apiPort, 'API port');
      if (panelPort != null) updates.panelPort = validatePort(panelPort, 'Panel port');
      if (apiPublicUrl != null) {
        try {
          new URL(String(apiPublicUrl).trim());
        } catch {
          return res.status(400).json({ error: 'Invalid API public URL' });
        }
        updates.apiPublicUrl = String(apiPublicUrl).trim();
      }
      if (panelPublicUrl != null) {
        try {
          new URL(String(panelPublicUrl).trim());
        } catch {
          return res.status(400).json({ error: 'Invalid panel public URL' });
        }
        updates.panelPublicUrl = String(panelPublicUrl).trim();
      }
      if (bridgeToken != null && String(bridgeToken).trim() && !/^•+$/.test(bridgeToken)) {
        updates.bridgeToken = String(bridgeToken).trim();
      }
      if (cors != null && typeof cors === 'object') {
        updates.cors = {};
        if (cors.allowedOrigins != null) updates.cors.allowedOrigins = cors.allowedOrigins;
        if (cors.allowedHostnames != null) updates.cors.allowedHostnames = cors.allowedHostnames;
      }
      if (trustProxy != null) updates.trustProxy = trustProxy;
      const next = writePanelConfig(ctx.rootDir, updates);
      Object.assign(ctx.config, normalizeConfig(next));
      ctx.bridge.bridgeToken = next.bridgeToken;
      const portChanged =
        (updates.apiPort != null && updates.apiPort !== prev.apiPort) ||
        (updates.panelPort != null && updates.panelPort !== prev.panelPort);
      audit(
        db,
        req.staff.username,
        'panel.config',
        JSON.stringify({ apiPort: next.apiPort, panelPort: next.panelPort })
      );
      res.json({
        ok: true,
        panel: getPanelConfigForApi(ctx.rootDir, next),
        requiresRestart: portChanged,
      });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  router.get('/servers', requirePerm('staff.servers.manage'), (req, res) => {
    const cfg = readPanelConfig(ctx.rootDir);
    const servers = listLinkedServers(db, ctx.bridge).map((s) => ({
      ...s,
      connectUrl: buildBridgeConnectUrl(cfg, {
        serverId: s.slug,
        serverName: s.displayName,
        bridgeType: s.bridgeType,
      }),
      pluginSnippet: buildPluginConfigSnippet(cfg, s),
      velocitySnippet: buildVelocityConfigSnippet(cfg, s),
    }));
    res.json({
      servers,
      panel: getPanelConfigForApi(ctx.rootDir, cfg),
    });
  });

  router.post('/servers', requirePerm('staff.servers.manage'), (req, res) => {
    try {
      const slug = validateServerSlug(req.body?.slug);
      const row = createLinkedServer(db, {
        slug,
        displayName: req.body?.displayName,
        chatEnabled: req.body?.chatEnabled,
        bridgeType: req.body?.bridgeType,
        notes: req.body?.notes,
        sortOrder: req.body?.sortOrder,
      });
      audit(db, req.staff.username, 'server.create', slug);
      const cfg = readPanelConfig(ctx.rootDir);
      const server = {
        slug: row.slug,
        displayName: row.display_name,
        bridgeType: row.bridge_type || 'paper',
      };
      res.json({
        ok: true,
        server: {
          slug: row.slug,
          displayName: row.display_name,
          chatEnabled: !!row.chat_enabled,
          bridgeType: row.bridge_type,
          connectUrl: buildBridgeConnectUrl(cfg, server),
          pluginSnippet: buildPluginConfigSnippet(cfg, server),
        },
      });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  router.patch('/servers/:slug', requirePerm('staff.servers.manage'), (req, res) => {
    try {
      const slug = req.params.slug;
      updateLinkedServer(db, slug, req.body || {});
      audit(db, req.staff.username, 'server.update', slug);
      res.json({ ok: true });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  router.delete('/servers/:slug', requirePerm('staff.servers.manage'), (req, res) => {
    try {
      deleteLinkedServer(db, req.params.slug, ctx.bridge);
      audit(db, req.staff.username, 'server.delete', req.params.slug);
      res.json({ ok: true });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  router.get('/settings', requirePerm('staff.settings.manage'), (req, res) => {
    const apiOrigin = getApiPublicBase(ctx.config).origin;
    res.json({
      settings: getSettings(db),
      caseStatuses: CASE_STATUSES,
      caseTypes: CASE_PUNISH_TYPES,
      discordLogin: {
        ...getDiscordLoginSettingsPublic(db, ctx.config),
        oauthCallbackUrl: `${apiOrigin}/api/auth/discord/callback`,
      },
    });
  });

  router.get('/discord/forum-tags', requirePerm('staff.settings.manage'), async (req, res) => {
    if (!ctx.discordClient?.isReady()) {
      return res.status(503).json({ error: 'Discord bot is not connected' });
    }
    const settings = getSettings(db);
    const channelInput = req.query.channelId || settings.punishmentForumChannelId;
    const channelId = parseDiscordChannelId(channelInput) || String(channelInput || '').trim();
    if (!channelId) {
      return res.status(400).json({ error: 'Set a forum channel ID first, or pass channelId' });
    }
    try {
      const tags = await fetchForumAvailableTags(ctx.discordClient, channelId);
      res.json({ tags, channelId });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  router.get('/punishment-config', requirePerm('staff.settings.manage'), (req, res) => {
    const dbServers = db.prepare('SELECT slug, display_name FROM linked_servers ORDER BY display_name').all();
    const live = ctx.bridge.list();
    const servers = new Map();
    for (const s of dbServers) {
      servers.set(s.slug, { slug: s.slug, displayName: s.display_name, online: false });
    }
    for (const s of live) {
      const m = servers.get(s.serverId) || {
        slug: s.serverId,
        displayName: s.serverName,
        online: false,
      };
      m.online = s.online;
      m.displayName = s.serverName || m.displayName;
      servers.set(s.serverId, m);
    }
    res.json({
      actions: getPunishmentActions(db),
      defaults: DEFAULT_PUNISHMENT_ACTIONS,
      placeholders: PLACEHOLDER_HELP,
      servers: [...servers.values()],
    });
  });

  router.put('/punishment-config', requirePerm('staff.settings.manage'), (req, res) => {
    try {
      const actions = Array.isArray(req.body?.actions) ? req.body.actions : [];
      const saved = savePunishmentActions(db, actions);
      audit(db, req.staff.username, 'punishment.config', `${saved.length} actions`);
      if (ctx.discordReregisterCommands) {
        ctx.discordReregisterCommands().catch((e) =>
          console.warn('[Discord] Could not refresh slash commands:', e.message)
        );
      }
      res.json({ ok: true, actions: saved });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  router.get('/player-blacklist', requirePerm('staff.settings.manage'), (req, res) => {
    res.json({ blacklist: listPlayerBlacklist(db) });
  });

  router.post('/player-blacklist', requirePerm('staff.settings.manage'), (req, res) => {
    try {
      const username = req.body?.username;
      const note = req.body?.note || '';
      const row = addPlayerBlacklist(db, username, req.staff.username, note);
      audit(db, req.staff.username, 'player.blacklist.add', row.username);
      invalidateWorldMapCache();
      res.json({ ok: true, entry: { username: row.username, addedBy: row.added_by, addedAt: row.added_at, note: row.note } });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  router.delete('/player-blacklist/:username', requirePerm('staff.settings.manage'), (req, res) => {
    try {
      removePlayerBlacklist(db, req.params.username);
      audit(db, req.staff.username, 'player.blacklist.remove', req.params.username);
      invalidateWorldMapCache();
      res.json({ ok: true });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  router.patch('/settings', requirePerm('staff.settings.manage'), (req, res) => {
    const body = req.body || {};
    if (body.inventoryEnabled != null) {
      setSetting(db, 'inventory_enabled', body.inventoryEnabled ? 'true' : 'false');
    }
    if (body.chatAutoRefresh != null) {
      setSetting(db, 'chat_auto_refresh', body.chatAutoRefresh ? 'true' : 'false');
    }
    if (body.chatRefreshSeconds != null) {
      setSetting(db, 'chat_refresh_seconds', String(Math.max(1, Number(body.chatRefreshSeconds) || 2)));
    }
    if (body.chatDefaultServer != null) {
      setSetting(db, 'chat_default_server', String(body.chatDefaultServer || '').trim());
    }
    if (body.filesDefaultServer != null) {
      setSetting(db, 'files_default_server', String(body.filesDefaultServer || '').trim());
    }
    if (body.ipAllowlistEnabled != null) {
      setSetting(db, 'ip_allowlist_enabled', body.ipAllowlistEnabled ? 'true' : 'false');
    }
    if (body.ipAllowlist != null) {
      setSetting(db, 'ip_allowlist', String(body.ipAllowlist || ''));
    }
    if (body.sessionTtlHours != null) {
      setSetting(db, 'session_ttl_hours', String(Math.max(0.25, Number(body.sessionTtlHours) || 1)));
    }
    if (body.publicPunishmentsEnabled != null) {
      setSetting(db, 'public_punishments_enabled', body.publicPunishmentsEnabled ? 'true' : 'false');
    }
    if (body.publicPunishmentsHideStaff != null) {
      setSetting(db, 'public_punishments_hide_staff', body.publicPunishmentsHideStaff ? 'true' : 'false');
    }
    if (body.punishmentForumAutoSync != null) {
      setSetting(db, 'discord_punishment_forum_enabled', body.punishmentForumAutoSync ? 'true' : 'false');
    }
    if (body.punishmentForumChannelId != null) {
      const id =
        parseDiscordChannelId(body.punishmentForumChannelId) ||
        String(body.punishmentForumChannelId || '').trim();
      setSetting(db, 'discord_punishment_forum_channel_id', id);
    }
    if (body.punishmentForumScanMinutes != null) {
      setSetting(
        db,
        'discord_punishment_forum_scan_minutes',
        String(Math.max(1, Math.min(60, Number(body.punishmentForumScanMinutes) || 3)))
      );
    }
    if (body.punishmentForumTagMap != null) {
      try {
        savePunishmentForumTagMap(db, body.punishmentForumTagMap);
      } catch (e) {
        return res.status(400).json({ error: e.message });
      }
    }
    if (body.punishmentForumTypeTagMap != null) {
      try {
        savePunishmentForumTypeTagMap(db, body.punishmentForumTypeTagMap);
      } catch (e) {
        return res.status(400).json({ error: e.message });
      }
    }
    if (body.discordLoginEnabled != null) {
      setSetting(db, 'discord_login_enabled', body.discordLoginEnabled ? 'true' : 'false');
    }
    if (body.discordLoginAllowRegister != null) {
      setSetting(db, 'discord_login_allow_register', body.discordLoginAllowRegister ? 'true' : 'false');
    }
    if (body.discordLoginAllowPassword != null) {
      setSetting(db, 'discord_login_allow_password', body.discordLoginAllowPassword ? 'true' : 'false');
    }
    if (body.discordLoginRegisterGroup != null) {
      const slug = String(body.discordLoginRegisterGroup || 'helper').trim() || 'helper';
      const group = db.prepare('SELECT id FROM groups WHERE slug = ?').get(slug);
      if (!group) return res.status(400).json({ error: `Invalid group: ${slug}` });
      setSetting(db, 'discord_login_register_group', slug);
    }
    if (body.discordLoginRequiredRoleId != null) {
      setSetting(db, 'discord_login_required_role_id', String(body.discordLoginRequiredRoleId || '').trim());
    }
    if (body.discordLoginWhitelistEnabled != null) {
      setSetting(db, 'discord_login_whitelist_enabled', body.discordLoginWhitelistEnabled ? 'true' : 'false');
    }
    if (body.discordLoginUserIdWhitelist != null) {
      setSetting(db, 'discord_login_user_id_whitelist', String(body.discordLoginUserIdWhitelist || ''));
    }
    if (body.discordOauthClientSecret != null) {
      const secret = String(body.discordOauthClientSecret || '').trim();
      const masked = /^[•*.\s]+$/.test(secret) || secret.includes('YOUR_');
      if (secret && !masked) {
        setSetting(db, 'discord_oauth_client_secret', secret);
      }
    }
    if (body.playerPlanEnabled != null) {
      setSetting(db, 'playerplan_enabled', body.playerPlanEnabled ? 'true' : 'false');
      clearPlanCache();
    }
    if (body.playerPlanBaseUrl != null) {
      setSetting(db, 'playerplan_base_url', String(body.playerPlanBaseUrl || '').trim().replace(/\/+$/, ''));
      clearPlanCache();
    }
    if (body.playerPlanServerName != null) {
      setSetting(db, 'playerplan_server_name', String(body.playerPlanServerName || '').trim());
      clearPlanCache();
    }
    if (body.ticketAutoReplyEnabled != null) {
      setSetting(db, 'ticket_auto_reply_enabled', body.ticketAutoReplyEnabled ? 'true' : 'false');
    }
    if (body.ticketAutoReplyMessage != null) {
      setSetting(db, 'ticket_auto_reply_message', String(body.ticketAutoReplyMessage || '').trim());
    }
    if (body.ticketAiAutoReplyDefaultEnabled != null) {
      setSetting(
        db,
        'ticket_ai_auto_reply_default_enabled',
        body.ticketAiAutoReplyDefaultEnabled ? 'true' : 'false'
      );
    }
    if (body.ticketAiAutoReplyKeepRespondingDefault != null) {
      setSetting(
        db,
        'ticket_ai_auto_reply_keep_responding_default',
        body.ticketAiAutoReplyKeepRespondingDefault ? 'true' : 'false'
      );
    }
    if (body.ticketArchiveForumChannelId != null) {
      const id =
        parseDiscordChannelId(body.ticketArchiveForumChannelId) ||
        String(body.ticketArchiveForumChannelId || '').trim();
      setSetting(db, 'discord_ticket_archive_forum_channel_id', id);
    }
    if (body.ticketArchiveWebhookUrl != null) {
      const url = String(body.ticketArchiveWebhookUrl || '').trim();
      if (url && !parseDiscordWebhookUrl(url)) {
        return res.status(400).json({
          error:
            'Invalid ticket archive webhook URL. Use the full URL from Discord → channel → Integrations → Webhooks.',
        });
      }
      setSetting(db, 'discord_ticket_archive_webhook_url', url);
    }
    let savedTicketStatuses = null;
    if (body.ticketStatuses != null) {
      try {
        savedTicketStatuses = parseTicketStatusesInput(body.ticketStatuses, { requireRequired: true });
        setSetting(db, TICKET_STATUS_SETTINGS_KEY, ticketStatusesToText(savedTicketStatuses));
      } catch (e) {
        return res.status(400).json({ error: e.message });
      }
    }
    if (body.ticketStatusCategoryMap != null) {
      try {
        const allowed =
          savedTicketStatuses || getTicketStatuses(db);
        saveTicketStatusCategoryMap(db, body.ticketStatusCategoryMap, allowed);
      } catch (e) {
        return res.status(400).json({ error: e.message });
      }
    }
    if (body.economyMonitorEnabled != null) {
      setSetting(db, 'economy_monitor_enabled', body.economyMonitorEnabled ? 'true' : 'false');
    }
    if (body.economySnapshotMinutes != null) {
      const m = Math.max(5, Math.min(60, Number(body.economySnapshotMinutes) || 10));
      setSetting(db, 'economy_snapshot_minutes', String(m));
    }
    if (body.worldGeoAutoEnabled != null) {
      setSetting(db, 'world_geo_auto_enabled', body.worldGeoAutoEnabled ? 'true' : 'false');
    }
    if (body.worldGeoAutoIntervalMinutes != null) {
      const m = Math.max(1, Math.min(60, Number(body.worldGeoAutoIntervalMinutes) || 5));
      setSetting(db, 'world_geo_auto_interval_minutes', String(m));
    }
    if (body.worldGeoAutoBatchSize != null) {
      const n = Math.max(1, Math.min(45, Number(body.worldGeoAutoBatchSize) || 20));
      setSetting(db, 'world_geo_auto_batch_size', String(n));
    }
    audit(db, req.staff.username, 'settings.update', JSON.stringify(body));
    if (ctx.restartPunishmentForumScanner) {
      try {
        ctx.restartPunishmentForumScanner();
      } catch (e) {
        console.warn('[Punishment forum] Reschedule:', e.message);
      }
    }
    if (body.ticketStatuses != null && ctx.discordReregisterCommands) {
      ctx.discordReregisterCommands().catch((e) =>
        console.warn('[Discord] Could not refresh slash commands:', e.message)
      );
    }
    const updated = getSettings(db);
    if (
      updated.punishmentForumAutoSync &&
      updated.punishmentForumChannelId &&
      ctx.discordClient?.isReady()
    ) {
      scanPunishmentForum(ctx.discordClient, db).catch((e) =>
        console.warn('[Punishment forum] Initial scan:', e.message)
      );
    }
    res.json({ settings: updated });
  });

  router.post('/settings/playerplan-test', requirePerm('staff.settings.manage'), async (req, res) => {
    try {
      const settings = getSettings(db);
      const baseUrl = String(req.body?.baseUrl || settings.playerPlanBaseUrl || '').trim();
      const serverName = String(req.body?.serverName ?? settings.playerPlanServerName ?? '').trim();
      const testPlayer = String(req.body?.testPlayer || '').trim();
      const result = await testPlanConnection({ baseUrl, serverName, testPlayer });
      res.json(result);
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  router.get('/sessions', requirePerm('staff.sessions.view'), (req, res) => {
    const rows = db.prepare(`
      SELECT s.*, st.username
      FROM sessions s
      JOIN staff st ON st.id = s.staff_id
      ORDER BY s.last_seen DESC
      LIMIT 200
    `).all();
    res.json({
      sessions: rows.map((r) => ({
        id: r.id,
        username: r.username,
        ip: r.ip,
        browser: r.browser,
        os: r.os,
        userAgent: r.user_agent,
        createdAt: r.created_at,
        lastSeen: r.last_seen,
        revoked: !!r.revoked,
        current: r.session_token === req.tokenPayload?.sessionToken,
      })),
    });
  });

  router.post('/sessions/:id/revoke', requirePerm('staff.sessions.view'), (req, res) => {
    if (!staffHasPermission(req.groupSlug, 'staff.users.manage')) {
      return res.status(403).json({ error: 'Permission denied' });
    }
    revokeSession(db, Number(req.params.id));
    audit(db, req.staff.username, 'session.revoke', req.params.id);
    res.json({ ok: true });
  });

  router.get('/login-logs', requirePerm('staff.logins.view'), (req, res) => {
    const limit = Math.min(500, Number(req.query.limit) || 100);
    const rows = db.prepare('SELECT * FROM login_logs ORDER BY ts DESC LIMIT ?').all(limit);
    res.json({ logs: rows });
  });

  return router;
}
