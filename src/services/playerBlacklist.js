/** Player usernames hidden from the Players tab (owner-managed). */

export function normalizeBlacklistUsername(username) {
  return String(username || '').trim();
}

export function isValidBlacklistUsername(username) {
  const u = normalizeBlacklistUsername(username);
  if (!u || u.length < 2 || u.length > 16) return false;
  return /^[a-zA-Z0-9_]{2,16}$/.test(u);
}

export function listPlayerBlacklist(db) {
  return db
    .prepare('SELECT * FROM player_blacklist ORDER BY username COLLATE NOCASE ASC')
    .all()
    .map((r) => ({
      username: r.username,
      addedBy: r.added_by,
      addedAt: r.added_at,
      note: r.note || '',
    }));
}

export function getBlacklistSet(db) {
  const rows = db.prepare('SELECT username FROM player_blacklist').all();
  const set = new Set();
  for (const r of rows) {
    set.add(r.username.toLowerCase());
  }
  return set;
}

export function isPlayerBlacklisted(db, username) {
  const name = normalizeBlacklistUsername(username);
  if (!name) return false;
  const row = db
    .prepare('SELECT username FROM player_blacklist WHERE LOWER(username) = LOWER(?)')
    .get(name);
  return !!row;
}

export function addPlayerBlacklist(db, username, addedBy, note = '') {
  const name = normalizeBlacklistUsername(username);
  if (!isValidBlacklistUsername(name)) {
    throw new Error('Username must be 2–16 characters (letters, numbers, underscore)');
  }
  const existing = db
    .prepare('SELECT username FROM player_blacklist WHERE LOWER(username) = LOWER(?)')
    .get(name);
  if (existing) throw new Error(`"${name}" is already blacklisted`);

  const canonical = db
    .prepare('SELECT username FROM player_registry WHERE LOWER(username) = LOWER(?)')
    .get(name)?.username;
  const stored = canonical || name;

  db.prepare(
    'INSERT INTO player_blacklist (username, added_by, added_at, note) VALUES (?, ?, ?, ?)'
  ).run(stored, addedBy, Date.now(), String(note || '').slice(0, 200));

  return db.prepare('SELECT * FROM player_blacklist WHERE username = ?').get(stored);
}

export function removePlayerBlacklist(db, username) {
  const name = normalizeBlacklistUsername(username);
  const row = db
    .prepare('SELECT username FROM player_blacklist WHERE LOWER(username) = LOWER(?)')
    .get(name);
  if (!row) throw new Error('Not on blacklist');
  db.prepare('DELETE FROM player_blacklist WHERE username = ?').run(row.username);
  return { ok: true };
}

export function filterBlacklistedPlayers(db, players) {
  const blocked = getBlacklistSet(db);
  if (!blocked.size) return players;
  return players.filter((p) => !blocked.has(String(p.username || '').toLowerCase()));
}

function escapeRegex(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * True if the message is from, to, or mentions a blacklisted username.
 */
export function messageMatchesBlacklist(msg, blockedSet) {
  if (!blockedSet?.size || !msg) return false;

  const parts = [
    msg.player_name,
    msg.playerName,
    msg.display_name,
    msg.displayName,
    msg.recipient,
    msg.message,
    msg.message_legacy,
    msg.messageLegacy,
  ]
    .filter((s) => s != null && String(s).trim() !== '')
    .map((s) => String(s));

  for (const name of blockedSet) {
    if (!name) continue;
    const re = new RegExp(`\\b${escapeRegex(name)}\\b`, 'i');
    for (const part of parts) {
      if (re.test(part)) return true;
    }
  }
  return false;
}

export function filterBlacklistedChatMessages(db, messages) {
  const blocked = getBlacklistSet(db);
  if (!blocked.size) return messages;
  return messages.filter((m) => !messageMatchesBlacklist(m, blocked));
}

/** Usernames for client-side chat filtering (staff with chat.view). */
export function listBlacklistUsernames(db) {
  return db
    .prepare('SELECT username FROM player_blacklist ORDER BY username COLLATE NOCASE ASC')
    .all()
    .map((r) => r.username);
}
