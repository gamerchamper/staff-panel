/**
 * Staff-managed Discord identity for a Minecraft player (comprehension matching).
 */

/** Parse username, <@id>, or raw snowflake. */
export function parseDiscordUserId(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  const mention = s.match(/^<@!?(\d{17,20})>$/);
  if (mention) return mention[1];
  if (/^\d{17,20}$/.test(s)) return s;
  return null;
}

export function getPlayerDiscordProfile(db, uuid) {
  if (!uuid) return null;
  const row = db.prepare('SELECT * FROM player_discord_profile WHERE uuid = ?').get(String(uuid));
  if (!row) return null;
  return formatRow(row);
}

export function getOrCreatePlayerDiscordProfile(db, uuid, minecraftUsername) {
  const u = String(uuid || '').trim();
  if (!u) return null;
  let row = db.prepare('SELECT * FROM player_discord_profile WHERE uuid = ?').get(u);
  if (!row) {
    const name = String(minecraftUsername || '').trim();
    if (!name) return null;
    const now = Date.now();
    db.prepare(
      `INSERT INTO player_discord_profile (
        uuid, minecraft_username, discord_username, discord_nickname, use_mc_username_match,
        exclude_auto_discord_match, discord_user_id, updated_by, updated_at
      ) VALUES (?, ?, NULL, NULL, 1, 0, NULL, NULL, ?)`
    ).run(u, name, now);
    row = db.prepare('SELECT * FROM player_discord_profile WHERE uuid = ?').get(u);
  }
  return formatRow(row);
}

export function savePlayerDiscordProfile(db, uuid, data, staffUsername) {
  const u = String(uuid || '').trim();
  if (!u) throw new Error('Player UUID required');

  const prev = getPlayerDiscordProfile(db, u);
  const existing = !!prev;
  const now = Date.now();
  const mcName = String(data.minecraftUsername || data.minecraft_username || '').trim();
  const discordUsername = normalizeDiscordUsername(data.discordUsername ?? data.discord_username);
  const discordNickname = normalizeDiscordNickname(data.discordNickname ?? data.discord_nickname);
  const useMc = data.useMcUsernameMatch !== false && data.use_mc_username_match !== false;
  const excludeAuto =
    data.excludeAutoDiscordMatch === true || data.exclude_auto_discord_match === 1;

  let discordUserId = null;
  if (data.clearDiscordUserId === true) {
    discordUserId = null;
  } else if (data.discordUserId !== undefined) {
    const raw = String(data.discordUserId).trim();
    discordUserId = raw ? parseDiscordUserId(raw) || raw : null;
  } else if (prev?.discordUserId) {
    const identityChanged =
      (discordUsername != null && discordUsername !== prev.discordUsername) ||
      (discordNickname != null && discordNickname !== prev.discordNickname);
    discordUserId = identityChanged ? null : prev.discordUserId;
  }

  if (existing) {
    db.prepare(
      `UPDATE player_discord_profile SET
        minecraft_username = COALESCE(NULLIF(?, ''), minecraft_username),
        discord_username = ?,
        discord_nickname = ?,
        use_mc_username_match = ?,
        exclude_auto_discord_match = ?,
        discord_user_id = ?,
        updated_by = ?,
        updated_at = ?
      WHERE uuid = ?`
    ).run(
      mcName,
      discordUsername,
      discordNickname,
      useMc ? 1 : 0,
      excludeAuto ? 1 : 0,
      discordUserId,
      staffUsername || null,
      now,
      u
    );
  } else if (mcName) {
    db.prepare(
      `INSERT INTO player_discord_profile (
        uuid, minecraft_username, discord_username, discord_nickname, use_mc_username_match,
        exclude_auto_discord_match, discord_user_id, updated_by, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      u,
      mcName,
      discordUsername,
      discordNickname,
      useMc ? 1 : 0,
      excludeAuto ? 1 : 0,
      discordUserId,
      staffUsername || null,
      now
    );
  } else {
    throw new Error('minecraftUsername required for new profile');
  }

  return getPlayerDiscordProfile(db, u);
}

export function setPlayerDiscordUserId(db, uuid, discordUserId) {
  if (!uuid || !discordUserId) return;
  db.prepare('UPDATE player_discord_profile SET discord_user_id = ?, updated_at = ? WHERE uuid = ?').run(
    String(discordUserId),
    Date.now(),
    String(uuid)
  );
}

function normalizeDiscordUsername(raw) {
  const s = String(raw || '').trim().replace(/^@/, '');
  return s.length ? s : null;
}

function normalizeDiscordNickname(raw) {
  const s = String(raw || '').trim();
  return s.length ? s : null;
}

function formatRow(row) {
  return {
    uuid: row.uuid,
    minecraftUsername: row.minecraft_username,
    discordUsername: row.discord_username || null,
    discordNickname: row.discord_nickname || null,
    useMcUsernameMatch: row.use_mc_username_match === 1,
    excludeAutoDiscordMatch: row.exclude_auto_discord_match === 1,
    discordUserId: row.discord_user_id || null,
    updatedBy: row.updated_by || null,
    updatedAt: row.updated_at,
  };
}
