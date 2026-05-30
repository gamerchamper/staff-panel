import express from 'express';
import { randomBytes } from 'crypto';
import { checkPassword, signToken, verifyTotp, totpQrDataUrl, staffFromRequest } from '../auth.js';
import {
  getStaffByUsername,
  getStaffById,
  getStaffByDiscordId,
  enableTotp,
  disableTotp,
  audit,
  logLoginAttempt,
  createSession,
  parseUserAgent,
  revokeSession,
} from '../staffStore.js';
import { listPermissionsForGroup, getGroupSlug, getSettings } from '../permissionService.js';
import { formatStaffUserPublic } from '../services/staffProfile.js';
import { checkPanelAccess } from '../services/ipAllowlist.js';
import { isSessionValid } from '../staffStore.js';
import { listBlacklistUsernames } from '../services/playerBlacklist.js';
import {
  getDiscordLoginSettings,
  getDiscordLoginSettingsPublic,
  buildDiscordAuthorizeUrl,
  signOAuthState,
  verifyOAuthState,
  exchangeCodeForToken,
  fetchDiscordUser,
  fetchGuildMember,
  resolveStaffForDiscordLogin,
  createLoginExchange,
  consumeLoginExchange,
  panelRedirectUrl,
  pruneExpiredOAuthExchanges,
} from '../services/discordOAuth.js';
import {
  createLoginChallenge,
  getLoginSecurityPublic,
  checkLoginRateLimit,
  checkChallengeIssuanceRate,
  validateLoginSecurity,
  failureBackoffMs,
  sleep,
} from '../services/loginSecurity.js';

export function createAuthRoutes(ctx) {
  const router = express.Router();
  const { db, config } = ctx;

  function clientMeta(req) {
    const ua = req.headers['user-agent'] || '';
    const parsed = parseUserAgent(ua);
    return {
      ip: req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket.remoteAddress || null,
      userAgent: ua,
      ...parsed,
    };
  }

  function cookieSecure() {
    return (
      config.apiPublicUrl?.startsWith('https') === true ||
      config.panelPublicUrl?.startsWith('https') === true
    );
  }

  function issueSessionResponse(req, res, staff, meta, extra = {}) {
    const panelSettings = getSettings(db);
    const sessionToken = createSession(db, staff.id, meta);
    const groupSlug = getGroupSlug(db, staff);
    const token = signToken(
      staff,
      config.sessionSecret,
      sessionToken,
      groupSlug,
      panelSettings.sessionTtlHours
    );
    const sessionMaxAgeMs = Math.round(panelSettings.sessionTtlHours * 3600 * 1000);

    logLoginAttempt(db, { staffId: staff.id, username: staff.username, success: true, ...meta });

    res.cookie('staff_token', token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: cookieSecure(),
      maxAge: sessionMaxAgeMs,
    });
    audit(db, staff.username, extra.auditAction || 'login', extra.auditDetail || `${meta.ip} ${meta.browser}/${meta.os}`);
    res.json({
      token,
      user: formatStaffUserPublic(staff, groupSlug),
      permissions: listPermissionsForGroup(groupSlug),
      playerBlacklist: listBlacklistUsernames(db),
    });
  }

  function redirectLoginError(fileConfig, message) {
    return panelRedirectUrl(fileConfig, `discord_error=${encodeURIComponent(message)}`);
  }

  router.get('/discord/config', (req, res) => {
    pruneExpiredOAuthExchanges(db);
    res.json({
      ...getDiscordLoginSettingsPublic(db, config),
      loginSecurity: getLoginSecurityPublic(config, db),
    });
  });

  router.get('/login/challenge', (req, res) => {
    const meta = clientMeta(req);
    const ipCheck = checkPanelAccess(getSettings(db), req);
    if (!ipCheck.allowed) {
      return res.status(403).json({ error: ipCheck.message });
    }
    const issue = checkChallengeIssuanceRate(meta.ip);
    if (!issue.allowed) {
      res.setHeader('Retry-After', String(issue.retryAfterSec || 3600));
      return res.status(issue.status || 429).json({ error: issue.error });
    }
    const { challenge, expiresAt } = createLoginChallenge(config.sessionSecret);
    res.json({
      challenge,
      expiresAt,
      formLoadedAt: Date.now(),
      loginSecurity: getLoginSecurityPublic(config, db),
    });
  });

  router.get('/discord/start', (req, res) => {
    const meta = clientMeta(req);
    const ipCheck = checkPanelAccess(getSettings(db), req);
    if (!ipCheck.allowed) {
      return res.redirect(redirectLoginError(config, ipCheck.message));
    }
    const rate = checkLoginRateLimit(db, config, { ip: meta.ip });
    if (!rate.allowed) {
      return res.redirect(redirectLoginError(config, rate.error));
    }

    const cfg = getDiscordLoginSettings(db, config);
    if (!cfg.enabled || !cfg.configured) {
      return res.redirect(redirectLoginError(config, 'Discord login is not enabled'));
    }
    if (!cfg.guildId) {
      return res.redirect(redirectLoginError(config, 'Discord server ID is not configured'));
    }

    const state = signOAuthState(config.sessionSecret, {
      n: cryptoRandom(),
      t: Date.now(),
    });
    res.redirect(buildDiscordAuthorizeUrl(cfg, state));
  });

  router.get('/discord/callback', async (req, res) => {
    const ipCheck = checkPanelAccess(getSettings(db), req);
    if (!ipCheck.allowed) {
      return res.redirect(redirectLoginError(config, ipCheck.message));
    }

    const cfg = getDiscordLoginSettings(db, config);
    const { code, state, error, error_description: errorDesc } = req.query || {};

    if (error) {
      return res.redirect(redirectLoginError(config, String(errorDesc || error)));
    }
    if (!code || !state) {
      return res.redirect(redirectLoginError(config, 'Missing Discord authorization'));
    }
    if (!verifyOAuthState(config.sessionSecret, String(state))) {
      return res.redirect(redirectLoginError(config, 'Invalid or expired login state'));
    }
    if (!cfg.enabled || !cfg.configured) {
      return res.redirect(redirectLoginError(config, 'Discord login is not enabled'));
    }

    const meta = clientMeta(req);

    try {
      const tokenData = await exchangeCodeForToken(cfg, String(code));
      const discordUser = await fetchDiscordUser(tokenData.access_token);
      let member = null;
      if (cfg.guildId) {
        member = await fetchGuildMember(tokenData.access_token, cfg.guildId, discordUser.id);
      }
      const existingBefore = getStaffByDiscordId(db, discordUser.id);
      const staff = await resolveStaffForDiscordLogin(db, cfg, discordUser, member);
      const created = !existingBefore && cfg.allowRegister && getStaffByDiscordId(db, discordUser.id);

      if (staff.totp_enabled) {
        const exchangeCode = createLoginExchange(db, { staffId: staff.id, needs2fa: true });
        return res.redirect(panelRedirectUrl(config, `discord_2fa=${exchangeCode}`));
      }

      const sessionToken = createSession(db, staff.id, meta);
      const exchangeCode = createLoginExchange(db, { staffId: staff.id, sessionToken, needs2fa: false });
      logLoginAttempt(db, { staffId: staff.id, username: staff.username, success: true, ...meta });
      audit(
        db,
        staff.username,
        created ? 'login.discord.register' : 'login.discord',
        `${meta.ip} discord:${discordUser.id}`
      );
      return res.redirect(panelRedirectUrl(config, `discord_code=${exchangeCode}`));
    } catch (e) {
      logLoginAttempt(db, {
        username: 'discord',
        success: false,
        ...meta,
        detail: e.message,
      });
      return res.redirect(redirectLoginError(config, e.message));
    }
  });

  router.post('/discord/complete', async (req, res) => {
    const ipCheck = checkPanelAccess(getSettings(db), req);
    if (!ipCheck.allowed) {
      return res.status(403).json({ error: ipCheck.message, ip: ipCheck.ip });
    }

    const meta = clientMeta(req);
    const rate = checkLoginRateLimit(db, config, { ip: meta.ip });
    if (!rate.allowed) {
      if (rate.retryAfterSec) res.setHeader('Retry-After', String(rate.retryAfterSec));
      return res.status(rate.status || 429).json({ error: rate.error, retryAfterSec: rate.retryAfterSec });
    }

    const { code, totp } = req.body || {};
    if (!code) return res.status(400).json({ error: 'Missing login code' });

    const row = consumeLoginExchange(db, String(code));
    if (!row) return res.status(400).json({ error: 'Login code expired or invalid' });

    const staff = getStaffById(db, row.staff_id);
    if (!staff) return res.status(400).json({ error: 'Staff account not found' });

    if (row.needs_2fa) {
      if (!totp || !verifyTotp(staff.totp_secret, String(totp))) {
        await sleep(failureBackoffMs(db, config, { ip: meta.ip, username: staff.username }));
        logLoginAttempt(db, {
          staffId: staff.id,
          username: staff.username,
          success: false,
          ...meta,
          detail: 'Invalid 2FA',
        });
        const after = checkLoginRateLimit(db, config, { ip: meta.ip, username: staff.username });
        if (!after.allowed) {
          if (after.retryAfterSec) res.setHeader('Retry-After', String(after.retryAfterSec));
          return res.status(after.status || 429).json({
            error: after.error,
            retryAfterSec: after.retryAfterSec,
            requires2fa: true,
          });
        }
        return res.status(401).json({ error: 'Invalid 2FA code', requires2fa: true });
      }
      return issueSessionResponse(req, res, staff, meta, {
        auditAction: 'login.discord',
        auditDetail: `${meta.ip} discord+2fa`,
      });
    }

    if (!row.session_token || !isSessionValid(db, row.session_token)) {
      return res.status(400).json({ error: 'Session expired — try signing in again' });
    }

    const panelSettings = getSettings(db);
    const groupSlug = getGroupSlug(db, staff);
    const token = signToken(
      staff,
      config.sessionSecret,
      row.session_token,
      groupSlug,
      panelSettings.sessionTtlHours
    );
    const sessionMaxAgeMs = Math.round(panelSettings.sessionTtlHours * 3600 * 1000);

    res.cookie('staff_token', token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: cookieSecure(),
      maxAge: sessionMaxAgeMs,
    });

    res.json({
      token,
      user: formatStaffUserPublic(staff, groupSlug),
      permissions: listPermissionsForGroup(groupSlug),
      playerBlacklist: listBlacklistUsernames(db),
    });
  });

  router.post('/login', async (req, res) => {
    const body = req.body || {};
    const { username, password, totp } = body;
    const ipCheck = checkPanelAccess(getSettings(db), req);
    if (!ipCheck.allowed) {
      return res.status(403).json({ error: ipCheck.message, ip: ipCheck.ip });
    }

    const security = await validateLoginSecurity(db, config, config.sessionSecret, req, body);
    if (!security.ok) {
      logLoginAttempt(db, {
        username: String(username || '').trim() || '(unknown)',
        success: false,
        ...security.meta,
        detail: `Blocked: ${security.reason || 'security'}`,
      });
      if (security.retryAfterSec) res.setHeader('Retry-After', String(security.retryAfterSec));
      return res.status(security.status || 403).json({
        error: security.error,
        retryAfterSec: security.retryAfterSec,
      });
    }
    const meta = security.meta;

    const dc = getDiscordLoginSettings(db, config);
    if (dc.enabled && dc.configured && !dc.allowPasswordFallback) {
      return res.status(403).json({
        error: 'Password sign-in is disabled. Use Discord to sign in.',
        discordLogin: true,
      });
    }

    if (!username || !password) {
      return res.status(400).json({ error: 'Username and password required' });
    }
    const uname = String(username).trim();
    const staff = getStaffByUsername(db, uname);
    if (!staff || !checkPassword(password, staff.password_hash)) {
      await sleep(failureBackoffMs(db, config, { ip: meta.ip, username: uname }));
      logLoginAttempt(db, { username: uname, success: false, ...meta, detail: 'Invalid credentials' });
      const rate = checkLoginRateLimit(db, config, { ip: meta.ip, username: uname });
      if (!rate.allowed) {
        if (rate.retryAfterSec) res.setHeader('Retry-After', String(rate.retryAfterSec));
        return res.status(rate.status || 429).json({
          error: rate.error,
          retryAfterSec: rate.retryAfterSec,
        });
      }
      return res.status(401).json({ error: 'Invalid credentials' });
    }
    if (staff.totp_enabled) {
      if (!totp) {
        return res.json({ requires2fa: true, username: staff.username });
      }
      if (!verifyTotp(staff.totp_secret, String(totp))) {
        await sleep(failureBackoffMs(db, config, { ip: meta.ip, username: uname }));
        logLoginAttempt(db, {
          staffId: staff.id,
          username: uname,
          success: false,
          ...meta,
          detail: 'Invalid 2FA',
        });
        const rate = checkLoginRateLimit(db, config, { ip: meta.ip, username: uname });
        if (!rate.allowed) {
          if (rate.retryAfterSec) res.setHeader('Retry-After', String(rate.retryAfterSec));
          return res.status(rate.status || 429).json({
            error: rate.error,
            retryAfterSec: rate.retryAfterSec,
          });
        }
        return res.status(401).json({ error: 'Invalid 2FA code' });
      }
    }

    return issueSessionResponse(req, res, staff, meta);
  });

  router.get('/me', (req, res) => {
    const payload = staffFromRequest(req, config.sessionSecret);
    if (!payload) return res.status(401).json({ error: 'Unauthorized' });
    if (payload.sessionToken && !isSessionValid(db, payload.sessionToken)) {
      return res.status(401).json({ error: 'Session revoked' });
    }
    const staff = getStaffById(db, payload.sub) || getStaffByUsername(db, payload.username);
    if (!staff) return res.status(401).json({ error: 'Unauthorized' });
    const groupSlug = getGroupSlug(db, staff);
    const discordId = staff.discord_id ? String(staff.discord_id).trim() : '';
    res.json({
      user: formatStaffUserPublic(staff, groupSlug),
      permissions: listPermissionsForGroup(groupSlug),
      settings: getSettings(db),
      playerBlacklist: listBlacklistUsernames(db),
      discordLogin: getDiscordLoginSettingsPublic(db, config),
    });
  });

  router.post('/logout', (req, res) => {
    const payload = staffFromRequest(req, config.sessionSecret);
    if (payload?.sessionToken) {
      const row = db.prepare('SELECT id FROM sessions WHERE session_token = ?').get(payload.sessionToken);
      if (row) revokeSession(db, row.id);
    }
    res.clearCookie('staff_token');
    res.json({ ok: true });
  });

  router.get('/2fa/setup', async (req, res) => {
    const payload = staffFromRequest(req, config.sessionSecret);
    if (!payload) return res.status(401).json({ error: 'Unauthorized' });
    const staff = getStaffByUsername(db, payload.username);
    if (!staff) return res.status(401).json({ error: 'Unauthorized' });
    const qr = await totpQrDataUrl(staff.username, staff.totp_secret, config.minecraft?.serverName || 'Staff Panel');
    res.json({
      secret: staff.totp_secret,
      qr,
      manualKey: staff.totp_secret,
      instructions:
        'Scan with Google Authenticator, Authy, or any TOTP app. No external service signup required.',
    });
  });

  router.post('/2fa/enable', (req, res) => {
    const payload = staffFromRequest(req, config.sessionSecret);
    if (!payload) return res.status(401).json({ error: 'Unauthorized' });
    const staff = getStaffByUsername(db, payload.username);
    if (!staff) return res.status(401).json({ error: 'Unauthorized' });
    const { totp } = req.body || {};
    if (!totp || !verifyTotp(staff.totp_secret, String(totp))) {
      return res.status(400).json({ error: 'Enter a valid code from your authenticator app first' });
    }
    enableTotp(db, staff.id);
    audit(db, staff.username, '2fa.enable', null);
    res.json({ ok: true });
  });

  router.post('/2fa/disable', (req, res) => {
    const payload = staffFromRequest(req, config.sessionSecret);
    if (!payload) return res.status(401).json({ error: 'Unauthorized' });
    const staff = getStaffByUsername(db, payload.username);
    if (!staff) return res.status(401).json({ error: 'Unauthorized' });
    if (!staff.totp_enabled) {
      return res.status(400).json({ error: '2FA is not enabled on this account' });
    }
    const { totp } = req.body || {};
    if (!totp || !verifyTotp(staff.totp_secret, String(totp))) {
      return res.status(400).json({ error: 'Enter a valid code from your authenticator app' });
    }
    disableTotp(db, staff.id);
    audit(db, staff.username, '2fa.disable', null);
    res.json({ ok: true });
  });

  return router;
}

function cryptoRandom() {
  return randomBytes(16).toString('hex');
}
