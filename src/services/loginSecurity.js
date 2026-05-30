import { createHmac, randomBytes, timingSafeEqual } from 'crypto';
import { getSetting } from '../permissionService.js';

const WINDOW_15M = 15 * 60 * 1000;
const WINDOW_1H = 60 * 60 * 1000;
const WINDOW_24H = 24 * 60 * 60 * 1000;

/** Per-IP login POST timestamps (sliding minute window). */
const recentAttemptsByIp = new Map();

/** Challenge issuance rate per IP. */
const challengeIssuedByIp = new Map();

const BOT_UA_PATTERNS = [
  /curl\//i,
  /wget\//i,
  /python-requests/i,
  /aiohttp/i,
  /go-http-client/i,
  /java\//i,
  /libwww-perl/i,
  /scrapy/i,
  /headless/i,
  /phantomjs/i,
  /selenium/i,
  /puppeteer/i,
  /playwright/i,
  /bot\b/i,
  /spider/i,
  /crawler/i,
];

function safeTimingEqual(a, b) {
  try {
    const ba = Buffer.from(String(a));
    const bb = Buffer.from(String(b));
    if (ba.length !== bb.length) return false;
    return timingSafeEqual(ba, bb);
  } catch {
    return false;
  }
}

export function getLoginSecurityConfig(config = {}, db = null) {
  const file = config.loginSecurity || {};
  const fromDb = (key, fallback = '') =>
    db ? String(getSetting(db, key, fallback) || '').trim() : fallback;
  const turnstileSiteKey = fromDb('login_turnstile_site_key', file.turnstileSiteKey || '');
  const turnstileSecretKey = fromDb('login_turnstile_secret_key', file.turnstileSecretKey || '');
  return {
    enabled: db ? getSetting(db, 'login_security_enabled', 'true') !== 'false' : true,
    minFormFillMs: Math.max(600, Number(file.minFormFillMs) || 1200),
    maxFormFillMs: Math.max(60000, Number(file.maxFormFillMs) || 30 * 60 * 1000),
    turnstileSiteKey,
    turnstileSecretKey,
    requireTurnstile: !!(turnstileSiteKey && turnstileSecretKey),
    maxAttemptsPerMinute: Math.max(3, Number(file.maxAttemptsPerMinute) || 8),
    ipFailures15m: Math.max(5, Number(file.ipFailures15m) || 12),
    ipFailures1h: Math.max(10, Number(file.ipFailures1h) || 25),
    ipFailures24h: Math.max(20, Number(file.ipFailures24h) || 60),
    userFailures15m: Math.max(3, Number(file.userFailures15m) || 6),
    lockout15mMs: Number(file.lockout15mMs) || 15 * 60 * 1000,
    lockout1hMs: Number(file.lockout1hMs) || 60 * 60 * 1000,
    lockout24hMs: Number(file.lockout24hMs) || 24 * 60 * 60 * 1000,
  };
}

export function getLoginSecurityPublic(config, db) {
  const s = getLoginSecurityConfig(config, db);
  return {
    enabled: s.enabled,
    minFormFillMs: s.minFormFillMs,
    turnstileSiteKey: s.turnstileSiteKey || null,
    requireTurnstile: s.requireTurnstile,
  };
}

export function createLoginChallenge(sessionSecret) {
  const nonce = randomBytes(18).toString('hex');
  const issuedAt = Date.now();
  const payload = `${issuedAt}.${nonce}`;
  const sig = createHmac('sha256', sessionSecret).update(payload).digest('hex');
  return {
    challenge: `${payload}.${sig}`,
    issuedAt,
    expiresAt: issuedAt + 10 * 60 * 1000,
  };
}

export function verifyLoginChallenge(sessionSecret, challenge, maxAgeMs = 10 * 60 * 1000) {
  const raw = String(challenge || '').trim();
  const parts = raw.split('.');
  if (parts.length !== 3) return { ok: false, reason: 'invalid_challenge' };
  const [issuedAtStr, nonce, sig] = parts;
  const issuedAt = Number(issuedAtStr);
  if (!Number.isFinite(issuedAt) || !nonce || !sig) return { ok: false, reason: 'invalid_challenge' };
  const payload = `${issuedAtStr}.${nonce}`;
  const expected = createHmac('sha256', sessionSecret).update(payload).digest('hex');
  if (!safeTimingEqual(sig, expected)) return { ok: false, reason: 'invalid_challenge' };
  const age = Date.now() - issuedAt;
  if (age < 0 || age > maxAgeMs) return { ok: false, reason: 'challenge_expired' };
  return { ok: true, issuedAt };
}

function countFailures(db, { ip, username, sinceMs }) {
  const since = Date.now() - sinceMs;
  let sql = 'SELECT COUNT(*) AS c FROM login_logs WHERE success = 0 AND ts > ?';
  const params = [since];
  if (ip) {
    sql += ' AND ip = ?';
    params.push(ip);
  }
  if (username) {
    sql += ' AND LOWER(username) = LOWER(?)';
    params.push(username);
  }
  return db.prepare(sql).get(...params)?.c || 0;
}

function pruneSlidingWindow(map, key, windowMs, now = Date.now()) {
  const list = map.get(key) || [];
  const kept = list.filter((t) => now - t < windowMs);
  if (kept.length) map.set(key, kept);
  else map.delete(key);
  return kept;
}

function recordSlidingAttempt(map, key, windowMs) {
  const now = Date.now();
  const kept = pruneSlidingWindow(map, key, windowMs, now);
  kept.push(now);
  map.set(key, kept);
  return kept.length;
}

function detectSuspiciousUserAgent(ua) {
  const s = String(ua || '').trim();
  if (!s || s.length < 12) return 'missing_or_short_ua';
  for (const re of BOT_UA_PATTERNS) {
    if (re.test(s)) return 'bot_user_agent';
  }
  return null;
}

function computeLockout(failures, cfg) {
  if (failures >= cfg.ipFailures24h) {
    return { locked: true, retryAfterSec: Math.ceil(cfg.lockout24hMs / 1000), tier: '24h' };
  }
  if (failures >= cfg.ipFailures1h) {
    return { locked: true, retryAfterSec: Math.ceil(cfg.lockout1hMs / 1000), tier: '1h' };
  }
  if (failures >= cfg.ipFailures15m) {
    return { locked: true, retryAfterSec: Math.ceil(cfg.lockout15mMs / 1000), tier: '15m' };
  }
  return { locked: false, retryAfterSec: 0, tier: null };
}

export function checkLoginRateLimit(db, config, { ip, username }) {
  const cfg = getLoginSecurityConfig(config, db);
  if (!cfg.enabled) return { allowed: true };

  const ipKey = ip || 'unknown';
  const attemptsLastMin = recordSlidingAttempt(recentAttemptsByIp, ipKey, 60 * 1000);
  if (attemptsLastMin > cfg.maxAttemptsPerMinute) {
    return {
      allowed: false,
      status: 429,
      error: 'Too many sign-in attempts. Please wait a minute and try again.',
      retryAfterSec: 60,
      reason: 'rate_limit_minute',
    };
  }

  const ipFail15 = countFailures(db, { ip, sinceMs: WINDOW_15M });
  const ipFail1h = countFailures(db, { ip, sinceMs: WINDOW_1H });
  const ipFail24 = countFailures(db, { ip, sinceMs: WINDOW_24H });
  const ipLock = computeLockout(Math.max(ipFail15, ipFail1h, ipFail24), cfg);
  if (ipLock.locked) {
    return {
      allowed: false,
      status: 429,
      error: `Too many failed sign-in attempts from your network. Try again in ${Math.ceil(ipLock.retryAfterSec / 60)} minutes.`,
      retryAfterSec: ipLock.retryAfterSec,
      reason: `ip_lockout_${ipLock.tier}`,
    };
  }

  if (username) {
    const userFail15 = countFailures(db, { username, sinceMs: WINDOW_15M });
    if (userFail15 >= cfg.userFailures15m) {
      return {
        allowed: false,
        status: 429,
        error: 'This account has had too many failed sign-in attempts. Try again later.',
        retryAfterSec: Math.ceil(cfg.lockout15mMs / 1000),
        reason: 'username_lockout',
      };
    }
  }

  return { allowed: true };
}

export function checkChallengeIssuanceRate(ip) {
  const ipKey = ip || 'unknown';
  const count = recordSlidingAttempt(challengeIssuedByIp, ipKey, WINDOW_1H);
  if (count > 80) {
    return {
      allowed: false,
      status: 429,
      error: 'Too many requests. Try again later.',
      retryAfterSec: 3600,
    };
  }
  return { allowed: true };
}

async function verifyTurnstile(secret, token, ip) {
  if (!secret || !token) return false;
  try {
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        secret,
        response: token,
        remoteip: ip || undefined,
      }),
    });
    const data = await res.json().catch(() => ({}));
    return !!data.success;
  } catch {
    return false;
  }
}

/**
 * Validate anti-bot signals on password login body.
 */
export async function validateLoginSecurity(db, config, sessionSecret, req, body) {
  const cfg = getLoginSecurityConfig(config, db);
  const ip =
    req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket?.remoteAddress || null;
  const meta = { ip, userAgent: req.headers['user-agent'] || '' };

  if (!cfg.enabled) return { ok: true, meta };

  const rate = checkLoginRateLimit(db, config, { ip, username: body?.username });
  if (!rate.allowed) {
    return { ok: false, status: rate.status, error: rate.error, retryAfterSec: rate.retryAfterSec, reason: rate.reason, meta };
  }

  const honeypot = String(body?.website || body?._hp || '').trim();
  if (honeypot) {
    return {
      ok: false,
      status: 403,
      error: 'Sign-in blocked. Refresh the page and try again.',
      reason: 'honeypot',
      meta,
    };
  }

  const challengeCheck = verifyLoginChallenge(sessionSecret, body?.challenge || body?._challenge);
  if (!challengeCheck.ok) {
    return {
      ok: false,
      status: 403,
      error: 'Sign-in session expired. Refresh the page and try again.',
      reason: challengeCheck.reason,
      meta,
    };
  }

  const formLoadedAt = Number(body?.formLoadedAt ?? body?._formLoadedAt);
  const fillMs = Number.isFinite(formLoadedAt) ? Date.now() - formLoadedAt : -1;
  if (!Number.isFinite(formLoadedAt) || fillMs < cfg.minFormFillMs) {
    return {
      ok: false,
      status: 403,
      error: 'Sign-in blocked. Wait a moment after the page loads, then try again.',
      reason: 'form_too_fast',
      meta,
    };
  }
  if (fillMs > cfg.maxFormFillMs) {
    return {
      ok: false,
      status: 403,
      error: 'Sign-in session expired. Refresh the page and try again.',
      reason: 'form_too_slow',
      meta,
    };
  }

  const uaReason = detectSuspiciousUserAgent(meta.userAgent);
  if (uaReason) {
    return {
      ok: false,
      status: 403,
      error: 'Sign-in blocked from this client.',
      reason: uaReason,
      meta,
    };
  }

  if (cfg.requireTurnstile) {
    const token = String(body?.turnstileToken || body?.['cf-turnstile-response'] || '').trim();
    const valid = await verifyTurnstile(cfg.turnstileSecretKey, token, ip);
    if (!valid) {
      return {
        ok: false,
        status: 403,
        error: 'Complete the security check before signing in.',
        reason: 'turnstile_failed',
        meta,
      };
    }
  }

  return { ok: true, meta, cfg };
}

export function failureBackoffMs(db, config, { ip, username }) {
  const cfg = getLoginSecurityConfig(config, db);
  const ipFails = countFailures(db, { ip, sinceMs: WINDOW_15M });
  const userFails = username ? countFailures(db, { username, sinceMs: WINDOW_15M }) : 0;
  const n = Math.max(ipFails, userFails);
  return Math.min(4000, 400 + n * 350);
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
