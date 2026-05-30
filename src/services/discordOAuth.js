import { createHmac, randomBytes, timingSafeEqual } from 'crypto';
import { authenticator } from 'otplib';
import bcrypt from 'bcryptjs';
import { getSetting } from '../permissionService.js';
import { getDiscordBotConfig } from '../discord/discordConfig.js';
import {
  getStaffByUsername,
  getStaffByDiscordId,
  setDiscordLink,
  clearDiscordLinkByDiscordId,
} from '../staffStore.js';
import { getPanelPublicBase, getApiPublicBase } from './panelConfig.js';

const DISCORD_API = 'https://discord.com/api';
const OAUTH_SCOPES = ['identify', 'guilds.members.read'];

export function getDiscordLoginSettings(db, fileConfig = {}) {
  const bot = getDiscordBotConfig(db, fileConfig);
  const secret = resolveClientSecret(db, fileConfig);
  const enabled = getSetting(db, 'discord_login_enabled', 'false') === 'true';
  const clientId = bot.clientId;
  const configured = enabled && !!clientId && !!secret;

  return {
    enabled,
    configured,
    clientId: clientId || null,
    guildId: bot.guildId || null,
    allowRegister: getSetting(db, 'discord_login_allow_register', 'false') === 'true',
    allowPasswordFallback: getSetting(db, 'discord_login_allow_password', 'true') === 'true',
    registerGroupSlug: getSetting(db, 'discord_login_register_group', 'helper') || 'helper',
    requiredRoleId: String(getSetting(db, 'discord_login_required_role_id', '') || '').trim(),
    whitelistEnabled: getSetting(db, 'discord_login_whitelist_enabled', 'false') === 'true',
    userIdWhitelist: parseDiscordUserIdWhitelist(
      getSetting(db, 'discord_login_user_id_whitelist', '')
    ),
    redirectUri: resolveRedirectUri(fileConfig),
    clientSecret: secret,
  };
}

/** Parse Discord snowflake user IDs (one per line, comma, or semicolon). */
export function parseDiscordUserIdWhitelist(raw) {
  return String(raw || '')
    .split(/[\n,;]+/)
    .map((s) => s.trim().replace(/[<@!>]/g, ''))
    .filter((id) => /^\d{17,20}$/.test(id));
}

export function isDiscordUserIdWhitelisted(cfg, discordUserId) {
  if (!cfg.whitelistEnabled) return true;
  const id = String(discordUserId || '').trim();
  if (!cfg.userIdWhitelist?.length) return false;
  return cfg.userIdWhitelist.includes(id);
}

export function getDiscordLoginSettingsPublic(db, fileConfig = {}) {
  const s = getDiscordLoginSettings(db, fileConfig);
  const api = getApiPublicBase(fileConfig);
  return {
    enabled: s.enabled,
    configured: s.configured,
    allowRegister: s.allowRegister,
    allowPasswordFallback: s.allowPasswordFallback,
    registerGroupSlug: s.registerGroupSlug,
    requiredRoleId: s.requiredRoleId,
    redirectUri: s.redirectUri,
    clientSecretSet: !!s.clientSecret,
    loginUrl: `${api.origin}/api/auth/discord/start`,
  };
}

function resolveClientSecret(db, fileConfig) {
  const fromDb = getSetting(db, 'discord_oauth_client_secret', '');
  if (fromDb && !fromDb.includes('YOUR_')) return fromDb;
  const fromFile = fileConfig.discord?.clientSecret || '';
  if (fromFile && !fromFile.includes('YOUR_')) return fromFile;
  return '';
}

function resolveRedirectUri(fileConfig) {
  const override = fileConfig.discord?.oauthRedirectUri;
  if (override && String(override).trim()) return String(override).trim();
  const api = getApiPublicBase(fileConfig);
  return `${api.origin}/api/auth/discord/callback`;
}

export function buildDiscordAuthorizeUrl(cfg, state) {
  const params = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: cfg.redirectUri,
    response_type: 'code',
    scope: OAUTH_SCOPES.join(' '),
    state,
    prompt: 'consent',
  });
  return `${DISCORD_API}/oauth2/authorize?${params.toString()}`;
}

export function signOAuthState(sessionSecret, payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = createHmac('sha256', sessionSecret).update(body).digest('base64url');
  return `${body}.${sig}`;
}

export function verifyOAuthState(sessionSecret, token, maxAgeMs = 600000) {
  if (!token || typeof token !== 'string') return null;
  const i = token.lastIndexOf('.');
  if (i < 1) return null;
  const body = token.slice(0, i);
  const sig = token.slice(i + 1);
  const expected = createHmac('sha256', sessionSecret).update(body).digest('base64url');
  try {
    if (expected.length !== sig.length || !timingSafeEqual(Buffer.from(expected), Buffer.from(sig))) {
      return null;
    }
  } catch {
    return null;
  }
  let payload;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!payload?.n || Date.now() - Number(payload.t) > maxAgeMs) return null;
  return payload;
}

export async function exchangeCodeForToken(cfg, code) {
  const body = new URLSearchParams({
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    grant_type: 'authorization_code',
    code,
    redirect_uri: cfg.redirectUri,
  });

  const res = await fetch(`${DISCORD_API}/oauth2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error_description || data.error || 'Discord token exchange failed');
  }
  return data;
}

export async function fetchDiscordUser(accessToken) {
  const res = await fetch(`${DISCORD_API}/users/@me`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error('Could not load Discord profile');
  return data;
}

export async function fetchGuildMember(accessToken, guildId, userId) {
  const res = await fetch(`${DISCORD_API}/users/@me/guilds/${guildId}/member/${userId}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (res.status === 404) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || 'Could not verify server membership');
  return data;
}

export function memberHasRole(member, roleId) {
  if (!roleId) return true;
  if (!member?.roles) return false;
  return member.roles.includes(roleId);
}

export function pickStaffUsername(db, discordUser) {
  const raw = String(discordUser.global_name || discordUser.username || 'staff')
    .replace(/[^a-zA-Z0-9_]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 24);
  const base = raw || 'staff';
  if (!getStaffByUsername(db, base)) return base;
  const suffix = String(discordUser.username || '').slice(0, 8) || discordUser.id?.slice(-4) || 'x';
  const alt = `${base}_${suffix}`.slice(0, 32);
  if (!getStaffByUsername(db, alt)) return alt;
  return `staff_${discordUser.id}`.slice(0, 32);
}

export function createStaffFromDiscord(db, { username, discordId, groupSlug }) {
  const group = db.prepare('SELECT id FROM groups WHERE slug = ?').get(groupSlug);
  if (!group) throw new Error(`Invalid group: ${groupSlug}`);
  const now = Date.now();
  const hash = bcrypt.hashSync(randomBytes(32).toString('hex'), 12);
  const secret = authenticator.generateSecret();
  db.prepare(`
    INSERT INTO staff (username, password_hash, role, group_id, totp_secret, totp_enabled, discord_id, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)
  `).run(username, hash, groupSlug, group.id, secret, discordId, now, now);
  return getStaffByDiscordId(db, discordId);
}

export async function resolveStaffForDiscordLogin(db, cfg, discordUser, member) {
  if (!isDiscordUserIdWhitelisted(cfg, discordUser.id)) {
    if (cfg.whitelistEnabled && !cfg.userIdWhitelist?.length) {
      throw new Error('Discord login whitelist is enabled but no user IDs are configured');
    }
    throw new Error('Your Discord account is not allowed to sign in to the staff panel');
  }
  if (cfg.guildId && !member) {
    throw new Error('You must be a member of the configured Discord server to sign in');
  }
  if (!memberHasRole(member, cfg.requiredRoleId)) {
    throw new Error('You do not have the required Discord role to access the staff panel');
  }

  let staff = getStaffByDiscordId(db, discordUser.id);
  if (staff) return staff;

  const byName = getStaffByUsername(db, discordUser.username);
  if (byName && !byName.discord_id) {
    clearDiscordLinkByDiscordId(db, discordUser.id);
    setDiscordLink(db, byName.id, discordUser.id);
    return getStaffByDiscordId(db, discordUser.id);
  }

  if (!cfg.allowRegister) {
    throw new Error(
      'No staff account is linked to this Discord user. Ask an owner to add your Discord ID or enable registration.'
    );
  }

  const username = pickStaffUsername(db, discordUser);
  clearDiscordLinkByDiscordId(db, discordUser.id);
  staff = createStaffFromDiscord(db, {
    username,
    discordId: discordUser.id,
    groupSlug: cfg.registerGroupSlug,
  });
  return staff;
}

export function createLoginExchange(db, { staffId, sessionToken = null, needs2fa = false }) {
  const code = randomBytes(24).toString('hex');
  const expiresAt = Date.now() + 300000;
  db.prepare(`
    INSERT INTO oauth_exchange_codes (code, staff_id, session_token, needs_2fa, expires_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(code, staffId, sessionToken, needs2fa ? 1 : 0, expiresAt);
  return code;
}

export function consumeLoginExchange(db, code) {
  const row = db.prepare('SELECT * FROM oauth_exchange_codes WHERE code = ?').get(code);
  if (!row || row.expires_at < Date.now()) return null;
  db.prepare('DELETE FROM oauth_exchange_codes WHERE code = ?').run(code);
  return row;
}

export function panelRedirectUrl(fileConfig, query = '') {
  const panel = getPanelPublicBase(fileConfig);
  const q = query ? (query.startsWith('?') ? query : `?${query}`) : '';
  return `${panel.origin}/${q}`;
}

export function pruneExpiredOAuthExchanges(db) {
  db.prepare('DELETE FROM oauth_exchange_codes WHERE expires_at < ?').run(Date.now());
}
