/** Dynamic group/permission resolution from database. */

import { parseAllowlist } from './services/ipAllowlist.js';
import { parseTicketStatusesInput, ticketStatusesToText } from './services/ticketStatus.js';
import {
  getTicketStatusCategoryMap,
  ticketStatusCategoryMapToEntries,
} from './services/ticketStatusCategories.js';
import { buildEffectiveMap } from './groupInheritance.js';

let cache = { groups: [], permissions: [], byGroupDirect: {}, byGroupDenies: {}, byGroup: {} };

export function reloadPermissions(db) {
  const groups = db.prepare('SELECT * FROM groups ORDER BY rank DESC').all();
  const permissions = db.prepare('SELECT * FROM permissions').all();
  const links = db.prepare('SELECT group_id, permission_id FROM group_permissions').all();
  const denyLinks = db.prepare('SELECT group_id, permission_id FROM group_permission_denies').all();
  const permById = Object.fromEntries(permissions.map((p) => [p.id, p.slug]));
  const byGroupDirect = {};
  const byGroupDenies = {};
  for (const g of groups) {
    byGroupDirect[g.slug] = links
      .filter((l) => l.group_id === g.id)
      .map((l) => permById[l.permission_id])
      .filter(Boolean);
    byGroupDenies[g.slug] = denyLinks
      .filter((l) => l.group_id === g.id)
      .map((l) => permById[l.permission_id])
      .filter(Boolean);
  }
  const byGroup = buildEffectiveMap(groups, byGroupDirect, byGroupDenies);
  cache = { groups, permissions, byGroupDirect, byGroupDenies, byGroup };
}

export function getGroupSlug(db, staffRow) {
  if (staffRow.group_slug) return staffRow.group_slug;
  if (staffRow.group_id) {
    const g = db.prepare('SELECT slug FROM groups WHERE id = ?').get(staffRow.group_id);
    return g?.slug ?? 'helper';
  }
  return staffRow.role ?? 'helper';
}

export function staffHasPermission(groupSlug, permission) {
  if (groupSlug === 'owner') return true;
  const perms = cache.byGroup[groupSlug] ?? [];
  return perms.includes(permission);
}

export function listPermissionsForGroup(groupSlug) {
  if (groupSlug === 'owner') {
    return cache.permissions.map((p) => p.slug);
  }
  return cache.byGroup[groupSlug] ?? [];
}

export function getSettings(db) {
  const rows = db.prepare('SELECT key, value FROM panel_settings').all();
  const out = {};
  for (const r of rows) out[r.key] = r.value;
  return {
    inventoryEnabled: out.inventory_enabled !== 'false',
    chatRefreshSeconds: Math.max(1, Number(out.chat_refresh_seconds) || 2),
    chatAutoRefresh: out.chat_auto_refresh !== 'false',
    chatDefaultServer: String(out.chat_default_server || '').trim(),
    filesDefaultServer: String(out.files_default_server || '').trim(),
    ipAllowlistEnabled: out.ip_allowlist_enabled === 'true',
    ipAllowlist: parseAllowlist(out.ip_allowlist || ''),
    ipAllowlistRaw: String(out.ip_allowlist || ''),
    sessionTtlHours: Math.max(0.25, Number(out.session_ttl_hours) || 1),
    publicPunishmentsEnabled: out.public_punishments_enabled !== 'false',
    publicPunishmentsHideStaff: out.public_punishments_hide_staff !== 'false',
    shareLinksEnabled: out.share_links_enabled !== 'false',
    shareLinksTtlHours: Math.max(1, Math.min(720, Number(out.share_links_ttl_hours) || 168)),
    worldGeoAutoEnabled: out.world_geo_auto_enabled !== 'false',
    worldGeoAutoIntervalMinutes: Math.max(1, Math.min(60, Number(out.world_geo_auto_interval_minutes) || 5)),
    worldGeoAutoBatchSize: Math.max(1, Math.min(45, Number(out.world_geo_auto_batch_size) || 20)),
    punishmentForumAutoSync: out.discord_punishment_forum_enabled === 'true',
    punishmentForumChannelId: String(out.discord_punishment_forum_channel_id || '').trim(),
    punishmentForumScanMinutes: Math.max(
      1,
      Math.min(60, Number(out.discord_punishment_forum_scan_minutes) || 3)
    ),
    punishmentForumLastScanAt: Number(out.discord_punishment_forum_last_scan_at) || 0,
    punishmentForumLastScanCount: Number(out.discord_punishment_forum_last_scan_count) || 0,
    punishmentForumTagMap: parseForumTagMapRaw(out.discord_punishment_forum_tag_map),
    punishmentForumTypeTagMap: parseForumTagMapRaw(out.discord_punishment_forum_type_tag_map),
    discordLoginEnabled: out.discord_login_enabled === 'true',
    discordLoginAllowRegister: out.discord_login_allow_register === 'true',
    discordLoginAllowPassword: out.discord_login_allow_password !== 'false',
    discordLoginRegisterGroup: String(out.discord_login_register_group || 'helper').trim() || 'helper',
    discordLoginRequiredRoleId: String(out.discord_login_required_role_id || '').trim(),
    discordLoginWhitelistEnabled: out.discord_login_whitelist_enabled === 'true',
    discordLoginUserIdWhitelistRaw: String(out.discord_login_user_id_whitelist || ''),
    discordOauthClientSecretSet: !!String(out.discord_oauth_client_secret || '').trim(),
    playerPlanEnabled: out.playerplan_enabled === 'true',
    playerPlanBaseUrl: String(out.playerplan_base_url || '').trim(),
    playerPlanServerName: String(out.playerplan_server_name || '').trim(),
    ticketAutoReplyEnabled: out.ticket_auto_reply_enabled === 'true',
    ticketAutoReplyMessage: String(out.ticket_auto_reply_message || '').trim(),
    ticketAiAutoReplyDefaultEnabled: out.ticket_ai_auto_reply_default_enabled === 'true',
    ticketAiAutoReplyKeepRespondingDefault:
      out.ticket_ai_auto_reply_keep_responding_default === 'true',
    ticketArchiveForumChannelId: String(out.discord_ticket_archive_forum_channel_id || '').trim(),
    ticketArchiveWebhookUrl: String(out.discord_ticket_archive_webhook_url || '').trim(),
    ticketStatuses: parseTicketStatusesInput(out.ticket_status_presets || ''),
    ticketStatusesRaw: ticketStatusesToText(out.ticket_status_presets || ''),
    ticketStatusCategoryMap: ticketStatusCategoryMapToEntries(getTicketStatusCategoryMap(db)),
    economyMonitorEnabled: out.economy_monitor_enabled !== 'false',
    economySnapshotMinutes: Math.max(5, Math.min(60, Number(out.economy_snapshot_minutes) || 10)),
  };
}

function parseForumTagMapRaw(raw) {
  try {
    const parsed = JSON.parse(raw || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function getSetting(db, key, defaultValue = '') {
  const row = db.prepare('SELECT value FROM panel_settings WHERE key = ?').get(key);
  return row?.value ?? defaultValue;
}

export function setSetting(db, key, value) {
  db.prepare(
    'INSERT INTO panel_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(key, String(value));
}
