import { getStaffById, getStaffByUsername, getStaffByDiscordId } from '../staffStore.js';

export const IDENTITY_LINK_TYPES = [
  'panel_username',
  'discord_id',
  'minecraft_username',
  'minecraft_uuid',
];

function normType(type) {
  const t = String(type || '').trim().toLowerCase();
  if (!IDENTITY_LINK_TYPES.includes(t)) throw new Error(`Invalid link type: ${type}`);
  return t;
}

function normValue(type, value) {
  const v = String(value || '').trim();
  if (!v) throw new Error('Link value is required');
  if (type === 'discord_id' && !/^\d{17,20}$/.test(v)) {
    throw new Error('Discord ID must be a numeric snowflake');
  }
  if (type === 'minecraft_uuid' && !/^[0-9a-f-]{32,36}$/i.test(v)) {
    throw new Error('Invalid Minecraft UUID');
  }
  if (type === 'panel_username' && v.length > 64) throw new Error('Username too long');
  if (type === 'minecraft_username' && v.length > 16) throw new Error('Minecraft username too long');
  return v;
}

export function listStaffIdentityLinks(db, staffId) {
  return db
    .prepare(
      `SELECT id, staff_id, link_type, link_value, label, created_by, created_at
       FROM staff_identity_links WHERE staff_id = ? ORDER BY link_type, link_value`
    )
    .all(staffId);
}

export function addStaffIdentityLink(db, staffId, { type, value, label, createdBy }) {
  const linkType = normType(type);
  const linkValue = normValue(linkType, value);
  const staff = getStaffById(db, staffId);
  if (!staff) throw new Error('Staff not found');

  const existing = db
    .prepare('SELECT staff_id FROM staff_identity_links WHERE link_type = ? AND link_value = ?')
    .get(linkType, linkValue);
  if (existing && existing.staff_id !== staffId) {
    throw new Error('That identity is already linked to another staff account');
  }

  db.prepare(
    `INSERT INTO staff_identity_links (staff_id, link_type, link_value, label, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(link_type, link_value) DO UPDATE SET
       staff_id = excluded.staff_id,
       label = excluded.label,
       created_by = excluded.created_by,
       created_at = excluded.created_at`
  ).run(
    staffId,
    linkType,
    linkValue,
    label ? String(label).trim().slice(0, 120) : null,
    createdBy || null,
    Date.now()
  );

  return listStaffIdentityLinks(db, staffId);
}

export function removeStaffIdentityLink(db, linkId, staffId) {
  db.prepare('DELETE FROM staff_identity_links WHERE id = ? AND staff_id = ?').run(linkId, staffId);
}

/** Resolve a punishment row to canonical staff id using links + primary fields. */
export function resolveStaffIdForLeaderboardRow(db, row) {
  const discordCreatorId = row.discord_creator_id
    ? String(row.discord_creator_id).trim()
    : null;
  const rawName = String(row.staff_username || '').trim();

  if (discordCreatorId) {
    const byDiscord = getStaffByDiscordId(db, discordCreatorId);
    if (byDiscord) return byDiscord.id;
    const link = db
      .prepare(
        `SELECT staff_id FROM staff_identity_links WHERE link_type = 'discord_id' AND link_value = ?`
      )
      .get(discordCreatorId);
    if (link) return link.staff_id;
  }

  const parsed = parsePanelStaffDisplay(rawName);
  for (const name of [parsed, rawName]) {
    if (!name) continue;
    const staff = getStaffByUsername(db, name);
    if (staff) return staff.id;
    const link = db
      .prepare(
        `SELECT staff_id FROM staff_identity_links WHERE link_type = 'panel_username' AND LOWER(link_value) = LOWER(?)`
      )
      .get(name);
    if (link) return link.staff_id;
  }

  return null;
}

/** @returns { staffId, username, discordId } */
export function resolveLeaderboardIdentity(db, row) {
  const staffId = resolveStaffIdForLeaderboardRow(db, row);
  if (staffId) {
    const staff = getStaffById(db, staffId);
    if (staff) {
      return {
        key: `staff:${staff.id}`,
        staffId: staff.id,
        username: staff.username,
        discordId: staff.discord_id ? String(staff.discord_id).trim() : null,
      };
    }
  }

  const discordCreatorId = row.discord_creator_id
    ? String(row.discord_creator_id).trim()
    : null;
  if (discordCreatorId) {
    return {
      key: `discord:${discordCreatorId}`,
      staffId: null,
      username: parsePanelStaffDisplay(row.staff_username) || String(row.staff_username || '').trim(),
      discordId: discordCreatorId,
    };
  }

  const username = parsePanelStaffDisplay(row.staff_username);
  return {
    key: `name:${String(username || '').trim().toLowerCase()}`,
    staffId: null,
    username,
    discordId: null,
  };
}

export function parsePanelStaffDisplay(staffUsername) {
  const raw = String(staffUsername || '').trim();
  const m = raw.match(/^(.+?)\s+\([^)]+\)$/);
  return m ? m[1].trim() : raw;
}

export async function applyStaffIdentityUpdates(db, staffId, body, { actorUsername }) {
  const staff = getStaffById(db, staffId);
  if (!staff) throw new Error('Staff not found');

  if (body.minecraftUuid != null || body.minecraftUsername != null) {
    const uuid = body.minecraftUuid != null ? String(body.minecraftUuid).trim() || null : staff.minecraft_uuid;
    const uname =
      body.minecraftUsername != null
        ? String(body.minecraftUsername).trim() || null
        : staff.minecraft_username;
    db.prepare('UPDATE staff SET minecraft_uuid = ?, minecraft_username = ? WHERE id = ?').run(
      uuid,
      uname,
      staffId
    );
    if (uuid) {
      addStaffIdentityLink(db, staffId, {
        type: 'minecraft_uuid',
        value: uuid,
        label: 'Primary Minecraft',
        createdBy: actorUsername,
      });
    }
    if (uname) {
      addStaffIdentityLink(db, staffId, {
        type: 'minecraft_username',
        value: uname,
        label: 'Primary Minecraft',
        createdBy: actorUsername,
      });
    }
  }

  if (body.discordId != null) {
    const discordId = String(body.discordId).trim() || null;
    if (discordId) {
      const other = getStaffByDiscordId(db, discordId);
      if (other && other.id !== staffId) {
        throw new Error('Discord ID is already linked to another staff account');
      }
      addStaffIdentityLink(db, staffId, {
        type: 'discord_id',
        value: discordId,
        label: 'Primary Discord',
        createdBy: actorUsername,
      });
    }
    db.prepare('UPDATE staff SET discord_id = ? WHERE id = ?').run(discordId, staffId);
  }

  if (Array.isArray(body.addLinks)) {
    for (const link of body.addLinks) {
      addStaffIdentityLink(db, staffId, {
        type: link.type,
        value: link.value,
        label: link.label,
        createdBy: actorUsername,
      });
    }
  }

  if (Array.isArray(body.removeLinkIds)) {
    for (const id of body.removeLinkIds) {
      removeStaffIdentityLink(db, Number(id), staffId);
    }
  }

  return getStaffById(db, staffId);
}
