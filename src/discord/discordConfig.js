import { PermissionFlagsBits } from 'discord.js';
import { getSetting, setSetting } from '../permissionService.js';

const KEYS = {
  token: 'discord_bot_token',
  clientId: 'discord_bot_client_id',
  guildId: 'discord_bot_guild_id',
  enabled: 'discord_bot_enabled',
};

export function maskToken(token) {
  if (!token || token.length < 8) return token ? '••••••••' : '';
  return '••••••••' + token.slice(-4);
}

/**
 * Resolved Discord config: panel DB settings override config.json when set.
 */
export function getDiscordBotConfig(db, fileConfig = {}) {
  const file = fileConfig.discord || {};
  const dbToken = getSetting(db, KEYS.token, '');
  const dbClientId = getSetting(db, KEYS.clientId, '');
  const dbGuildId = getSetting(db, KEYS.guildId, '');
  const dbEnabled = getSetting(db, KEYS.enabled, '');

  const token = dbToken || file.token || '';
  const clientId = dbClientId || file.clientId || '';
  const guildId = dbGuildId || file.guildId || '';
  const enabled =
    dbEnabled === 'true' || (dbEnabled !== 'false' && file.enabled !== false && !!token);

  return {
    enabled: enabled && !!token && !token.includes('YOUR_'),
    token,
    clientId,
    guildId,
    source: dbToken ? 'database' : file.token ? 'config' : 'none',
  };
}

export function getDiscordBotConfigPublic(db, fileConfig) {
  const cfg = getDiscordBotConfig(db, fileConfig);
  return {
    enabled: cfg.enabled,
    clientId: cfg.clientId,
    guildId: cfg.guildId,
    tokenSet: !!cfg.token && !cfg.token.includes('YOUR_'),
    tokenMasked: maskToken(cfg.token),
    source: cfg.source,
    inviteUrl: cfg.clientId ? buildBotInviteUrl(cfg.clientId) : null,
  };
}

function isMaskedOrEmptyToken(token) {
  if (!token || !String(token).trim()) return true;
  const t = String(token).trim();
  return /^[•*.\s]+$/.test(t) || t.includes('YOUR_');
}

export function saveDiscordBotConfig(db, { token, clientId, guildId, enabled }) {
  if (token != null && !isMaskedOrEmptyToken(token)) {
    setSetting(db, KEYS.token, String(token).trim());
  }
  if (clientId != null) setSetting(db, KEYS.clientId, String(clientId).trim());
  if (guildId != null) setSetting(db, KEYS.guildId, String(guildId).trim());
  if (enabled != null) setSetting(db, KEYS.enabled, enabled ? 'true' : 'false');
}

export function buildBotInviteUrl(clientId) {
  const permissions =
    PermissionFlagsBits.ViewChannel |
    PermissionFlagsBits.SendMessages |
    PermissionFlagsBits.ReadMessageHistory |
    PermissionFlagsBits.ManageChannels |
    PermissionFlagsBits.EmbedLinks |
    PermissionFlagsBits.AttachFiles |
    PermissionFlagsBits.ManageMessages |
    PermissionFlagsBits.AddReactions;

  const params = new URLSearchParams({
    client_id: clientId,
    permissions: String(permissions),
    scope: 'bot applications.commands',
  });
  return `https://discord.com/api/oauth2/authorize?${params.toString()}`;
}
