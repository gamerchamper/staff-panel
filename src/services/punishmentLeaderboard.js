import { getStaffById, getStaffByUsername } from '../staffStore.js';
import {
  parsePanelStaffDisplay,
  resolveLeaderboardIdentity,
} from './staffIdentityLinks.js';

const MS_PER_DAY = 86400000;

/**
 * Activity score rewards staff who complete many punishments in a short window.
 * score = count² / activeSpanDays (min 1 day between first and last case).
 */
export function computeActivityScore(count, firstAt, lastAt) {
  if (!count || count < 1) return 0;
  if (count === 1) return 1;
  const spanMs = Math.max(0, Number(lastAt) - Number(firstAt));
  const spanDays = Math.max(1, spanMs / MS_PER_DAY);
  return (count * count) / spanDays;
}

export { parsePanelStaffDisplay } from './staffIdentityLinks.js';

/**
 * One leaderboard row per staff account (merged via identity links).
 */
export function resolveLeaderboardStaff(db, row) {
  const identity = resolveLeaderboardIdentity(db, row);
  return {
    key: identity.key,
    username: identity.username,
    discordId: identity.discordId,
    staffId: identity.staffId,
  };
}

/**
 * Rank staff by completed punishment cases (panel + Discord forum).
 */
export function buildPunishmentLeaderboard(db) {
  const rows = db
    .prepare(
      `
      SELECT staff_username, created_at, discord_creator_id
      FROM punishment_cases
      WHERE staff_username IS NOT NULL AND TRIM(staff_username) != ''
      ORDER BY created_at ASC
    `
    )
    .all();

  const grouped = new Map();

  for (const row of rows) {
    const identity = resolveLeaderboardStaff(db, row);
    if (!identity.key) continue;

    let entry = grouped.get(identity.key);
    if (!entry) {
      const staff = identity.staffId ? getStaffById(db, identity.staffId) : null;
      entry = {
        username: staff?.username || identity.username,
        staffId: identity.staffId,
        discordCreatorId: identity.discordId,
        timestamps: [],
      };
      grouped.set(identity.key, entry);
    }
    entry.timestamps.push(Number(row.created_at));
    if (identity.discordId && !entry.discordCreatorId) {
      entry.discordCreatorId = identity.discordId;
    }
  }

  const leaders = [];

  for (const entry of grouped.values()) {
    const count = entry.timestamps.length;
    const firstAt = entry.timestamps[0];
    const lastAt = entry.timestamps[count - 1];
    const spanMs = count > 1 ? lastAt - firstAt : 0;
    const spanDays = count > 1 ? Math.max(1, spanMs / MS_PER_DAY) : 1;
    const velocity = count / spanDays;
    const score = computeActivityScore(count, firstAt, lastAt);

    const staff = entry.staffId
      ? getStaffById(db, entry.staffId)
      : getStaffByUsername(db, entry.username);
    const discordId =
      entry.discordCreatorId ||
      (staff?.discord_id ? String(staff.discord_id).trim() : null);
    const username = staff?.username || entry.username;

    leaders.push({
      username,
      staffId: staff?.id || entry.staffId || null,
      count,
      firstAt,
      lastAt,
      spanDays: Math.round(spanDays * 10) / 10,
      velocity: Math.round(velocity * 100) / 100,
      score: Math.round(score * 10) / 10,
      discordId,
    });
  }

  leaders.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.count !== a.count) return b.count - a.count;
    return b.lastAt - a.lastAt;
  });

  leaders.forEach((row, i) => {
    row.rank = i + 1;
  });

  return {
    leaders,
    totalCases: rows.length,
    staffCount: leaders.length,
  };
}
