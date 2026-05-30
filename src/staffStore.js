import fs from 'fs';
import bcrypt from 'bcryptjs';
import { authenticator } from 'otplib';
import { randomBytes } from 'crypto';

export function bootstrapStaffFromFile(db, filePath) {
  const existingCount = db.prepare('SELECT COUNT(*) AS c FROM staff').get()?.c ?? 0;
  if (existingCount > 0) {
    return {
      imported: 0,
      message: `Staff accounts loaded from database (${existingCount} account(s))`,
    };
  }
  if (!fs.existsSync(filePath)) {
    return { imported: 0, message: 'staff-users.txt not found' };
  }
  const text = fs.readFileSync(filePath, 'utf8');
  let imported = 0;
  const now = Date.now();

  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const parts = trimmed.split(':');
    if (parts.length < 3) continue;
    const [username, password, roleSlug] = parts;
    const exists = db.prepare('SELECT id FROM staff WHERE username = ?').get(username);
    if (exists) continue;

    const group = db.prepare('SELECT id FROM groups WHERE slug = ?').get(roleSlug);
    const groupId = group?.id ?? db.prepare('SELECT id FROM groups WHERE slug = ?').get('helper')?.id;

    const hash = bcrypt.hashSync(password, 12);
    const secret = authenticator.generateSecret();
    db.prepare(`
      INSERT INTO staff (username, password_hash, role, group_id, totp_secret, totp_enabled, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 0, ?, ?)
    `).run(username, hash, roleSlug, groupId ?? null, secret, now, now);
    imported++;
  }
  if (typeof db.save === 'function') db.save();
  return { imported, message: `Imported ${imported} staff account(s) from staff-users.txt` };
}

/** Flush panel.db immediately after staff account changes. */
export function persistStaffDb(db) {
  if (typeof db.save === 'function') db.save();
}

export function getStaffByUsername(db, username) {
  return db.prepare(`
    SELECT s.*, g.slug AS group_slug, g.name AS group_name
    FROM staff s
    LEFT JOIN groups g ON g.id = s.group_id
    WHERE s.username = ?
  `).get(username);
}

export function getStaffById(db, id) {
  return db.prepare(`
    SELECT s.*, g.slug AS group_slug, g.name AS group_name
    FROM staff s
    LEFT JOIN groups g ON g.id = s.group_id
    WHERE s.id = ?
  `).get(id);
}

export function getStaffByDiscordId(db, discordId) {
  return db.prepare(`
    SELECT s.*, g.slug AS group_slug, g.name AS group_name
    FROM staff s
    LEFT JOIN groups g ON g.id = s.group_id
    WHERE s.discord_id = ?
  `).get(discordId);
}

export function getStaffByMinecraftUuid(db, uuid) {
  if (!uuid) return null;
  return db.prepare(`
    SELECT s.*, g.slug AS group_slug, g.name AS group_name
    FROM staff s
    LEFT JOIN groups g ON g.id = s.group_id
    WHERE s.minecraft_uuid = ?
  `).get(String(uuid));
}

export function getStaffByMinecraftUsername(db, username) {
  if (!username) return null;
  return db.prepare(`
    SELECT s.*, g.slug AS group_slug, g.name AS group_name
    FROM staff s
    LEFT JOIN groups g ON g.id = s.group_id
    WHERE s.minecraft_username = ? COLLATE NOCASE
  `).get(String(username).trim());
}

export function resolveStaffForIngame(db, { staffUsername, staffUuid }) {
  if (staffUuid) {
    const byUuid = getStaffByMinecraftUuid(db, staffUuid);
    if (byUuid) return byUuid;
  }
  const name = staffUsername ? String(staffUsername).trim() : '';
  if (name) {
    const byMcName = getStaffByMinecraftUsername(db, name);
    if (byMcName) return byMcName;
    const byPanel = getStaffByUsername(db, name);
    if (byPanel) return byPanel;
  }
  return null;
}

export function setMinecraftLink(db, staffId, uuid, username) {
  db.prepare(
    'UPDATE staff SET minecraft_uuid = ?, minecraft_username = ?, updated_at = ? WHERE id = ?'
  ).run(String(uuid), String(username).trim(), Date.now(), staffId);
}

export function clearMinecraftLink(db, staffId) {
  db.prepare(
    'UPDATE staff SET minecraft_uuid = NULL, minecraft_username = NULL, updated_at = ? WHERE id = ?'
  ).run(Date.now(), staffId);
}

export function consumeMinecraftLinkCode(db, code, { uuid, username }) {
  const normalized = String(code || '').trim().toUpperCase();
  const mcUuid = String(uuid || '').trim();
  const mcName = String(username || '').trim();
  if (!normalized || !mcUuid || !mcName) {
    return { ok: false, error: 'Code, UUID, and username required' };
  }
  const row = db.prepare('SELECT * FROM link_codes WHERE code = ?').get(normalized);
  if (!row) return { ok: false, error: 'Invalid or expired code' };
  if (row.expires_at < Date.now()) {
    db.prepare('DELETE FROM link_codes WHERE code = ?').run(normalized);
    return { ok: false, error: 'Code expired — generate a new one in the panel' };
  }
  db.prepare('UPDATE staff SET minecraft_uuid = NULL, minecraft_username = NULL WHERE minecraft_uuid = ?').run(
    mcUuid
  );
  setMinecraftLink(db, row.staff_id, mcUuid, mcName);
  db.prepare('DELETE FROM link_codes WHERE code = ?').run(normalized);
  const staff = getStaffById(db, row.staff_id);
  return { ok: true, staff };
}

export function setDiscordLink(db, staffId, discordId) {
  db.prepare('UPDATE staff SET discord_id = ?, updated_at = ? WHERE id = ?').run(discordId, Date.now(), staffId);
}

export function clearDiscordLink(db, staffId) {
  db.prepare('UPDATE staff SET discord_id = NULL, updated_at = ? WHERE id = ?').run(Date.now(), staffId);
}

export function clearDiscordLinkByDiscordId(db, discordId) {
  db.prepare('UPDATE staff SET discord_id = NULL, updated_at = ? WHERE discord_id = ?').run(
    Date.now(),
    discordId
  );
}

export function enableTotp(db, staffId) {
  db.prepare('UPDATE staff SET totp_enabled = 1, updated_at = ? WHERE id = ?').run(Date.now(), staffId);
}

export function disableTotp(db, staffId) {
  const secret = authenticator.generateSecret();
  db.prepare('UPDATE staff SET totp_enabled = 0, totp_secret = ?, updated_at = ? WHERE id = ?').run(
    secret,
    Date.now(),
    staffId
  );
}

export function audit(db, staffUsername, action, detail) {
  db.prepare('INSERT INTO audit_log (staff_username, action, detail, ts) VALUES (?, ?, ?, ?)').run(
    staffUsername,
    action,
    detail ?? null,
    Date.now()
  );
}

const USERNAME_RE = /^[a-zA-Z0-9_.-]{2,32}$/;

/** Rename a staff account and update username references across panel data. */
export function renameStaffUser(db, staffId, newUsername) {
  const target = getStaffById(db, staffId);
  if (!target) throw new Error('User not found');

  const next = String(newUsername || '').trim();
  if (!next) throw new Error('Username required');
  if (!USERNAME_RE.test(next)) {
    throw new Error('Username must be 2–32 characters (letters, numbers, _, ., -)');
  }

  const taken = getStaffByUsername(db, next);
  if (taken && taken.id !== staffId) throw new Error('Username already taken');

  const old = target.username;
  if (old === next) return target;

  const now = Date.now();
  db.transaction(() => {
    db.prepare('UPDATE staff SET username = ?, updated_at = ? WHERE id = ?').run(next, now, staffId);
    db.prepare('UPDATE audit_log SET staff_username = ? WHERE staff_username = ?').run(next, old);
    db.prepare('UPDATE punishments SET staff_username = ? WHERE staff_username = ?').run(next, old);
    db.prepare('UPDATE punishment_cases SET staff_username = ? WHERE staff_username = ?').run(next, old);
    db.prepare(
      `UPDATE punishment_cases SET staff_username = ? || SUBSTR(staff_username, ?)
       WHERE staff_username LIKE ?`
    ).run(next, old.length + 1, `${old} (%`);
    db.prepare('UPDATE ticket_events SET staff_username = ? WHERE staff_username = ?').run(next, old);
    db.prepare('UPDATE tickets SET assigned_staff = ? WHERE assigned_staff = ?').run(next, old);
    db.prepare('UPDATE tickets SET closed_by = ? WHERE closed_by = ?').run(next, old);
  });
  persistStaffDb(db);
  return getStaffById(db, staffId);
}

export function upsertLinkedServer(db, serverId, serverName) {
  const existing = db.prepare('SELECT slug FROM linked_servers WHERE slug = ?').get(serverId);
  if (existing) {
    db.prepare('UPDATE linked_servers SET last_seen = ? WHERE slug = ?').run(Date.now(), serverId);
  } else {
    db.prepare(
      `INSERT INTO linked_servers (slug, display_name, chat_enabled, bridge_type, last_seen)
       VALUES (?, ?, 1, 'paper', ?)`
    ).run(serverId, serverName || serverId, Date.now());
  }
}

export function parseUserAgent(ua) {
  if (!ua) return { browser: 'Unknown', os: 'Unknown', device: 'Unknown' };
  let browser = 'Unknown';
  if (ua.includes('Firefox/')) browser = 'Firefox';
  else if (ua.includes('Edg/')) browser = 'Edge';
  else if (ua.includes('Chrome/')) browser = 'Chrome';
  else if (ua.includes('Safari/')) browser = 'Safari';

  let os = 'Unknown';
  if (ua.includes('Windows')) os = 'Windows';
  else if (ua.includes('Mac OS')) os = 'macOS';
  else if (ua.includes('Linux')) os = 'Linux';
  else if (ua.includes('Android')) os = 'Android';
  else if (ua.includes('iPhone')) os = 'iOS';

  const device = ua.includes('Mobile') ? 'Mobile' : 'Desktop';
  return { browser, os, device };
}

export function logLoginAttempt(db, data) {
  db.prepare(`
    INSERT INTO login_logs (staff_id, username, success, ip, user_agent, browser, os, device, detail, ts)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    data.staffId ?? null,
    data.username,
    data.success ? 1 : 0,
    data.ip ?? null,
    data.userAgent ?? null,
    data.browser ?? null,
    data.os ?? null,
    data.device ?? null,
    data.detail ?? null,
    Date.now()
  );
}

export function createSession(db, staffId, meta) {
  const token = randomBytes(32).toString('hex');
  const now = Date.now();
  db.prepare(`
    INSERT INTO sessions (staff_id, session_token, ip, user_agent, browser, os, created_at, last_seen, revoked)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)
  `).run(staffId, token, meta.ip ?? null, meta.userAgent ?? null, meta.browser ?? null, meta.os ?? null, now, now);
  return token;
}

export function touchSession(db, sessionToken) {
  db.prepare('UPDATE sessions SET last_seen = ? WHERE session_token = ? AND revoked = 0').run(
    Date.now(),
    sessionToken
  );
}

export function getSessionTtlMs(db) {
  const row = db.prepare('SELECT value FROM panel_settings WHERE key = ?').get('session_ttl_hours');
  const hours = Math.max(0.25, Number(row?.value) || 1);
  return Math.round(hours * 3600 * 1000);
}

export function isSessionValid(db, sessionToken, ttlMs = null) {
  const row = db.prepare('SELECT * FROM sessions WHERE session_token = ? AND revoked = 0').get(sessionToken);
  if (!row) return false;
  const maxAge = ttlMs ?? getSessionTtlMs(db);
  if (Date.now() - row.created_at > maxAge) {
    db.prepare('UPDATE sessions SET revoked = 1 WHERE session_token = ?').run(sessionToken);
    return false;
  }
  return true;
}

export function revokeSession(db, sessionId) {
  db.prepare('UPDATE sessions SET revoked = 1 WHERE id = ?').run(sessionId);
}
