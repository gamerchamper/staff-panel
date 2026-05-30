import { getStaffByUsername } from '../staffStore.js';
import { listStaffIdentityLinks } from './staffIdentityLinks.js';
import { getGroupSlug } from '../permissionService.js';
import { buildPunishmentLeaderboard } from './punishmentLeaderboard.js';
import { getStaffRepProfile, buildStaffRepProfileUrl } from './staffReputation.js';

export { buildStaffRepProfileUrl as buildStaffProfileUrl };
import { avatarUrlForUser, avatarUrlForId } from '../discord/discordAvatars.js';

export function formatStaffUserPublic(staff, groupSlug) {
  const mcUuid = staff.minecraft_uuid ? String(staff.minecraft_uuid).trim() : '';
  const mcName = staff.minecraft_username ? String(staff.minecraft_username).trim() : '';
  const discordId = staff.discord_id ? String(staff.discord_id).trim() : '';
  return {
    id: staff.id,
    username: staff.username,
    role: staff.role,
    groupSlug,
    groupName: staff.group_name || groupSlug,
    totpEnabled: !!staff.totp_enabled,
    discordLinked: !!discordId,
    discordId: discordId || null,
    minecraftLinked: !!mcUuid,
    minecraftUuid: mcUuid || null,
    minecraftUsername: mcName || null,
    createdAt: staff.created_at,
  };
}

async function resolveDiscordAvatar(discordClient, discordId, size = 128) {
  if (!discordId) return null;
  if (discordClient?.isReady()) {
    let user = discordClient.users.cache.get(discordId);
    if (!user) user = await discordClient.users.fetch(discordId).catch(() => null);
    if (user) return avatarUrlForUser(user, size);
  }
  return avatarUrlForId(discordId, null, size);
}

export async function buildStaffProfile(db, config, username, { discordClient, viewer, publicView = false } = {}) {
  const staff = getStaffByUsername(db, username);
  if (!staff) return null;

  const groupSlug = getGroupSlug(db, staff);
  const isSelf =
    !publicView && viewer && String(viewer.username).toLowerCase() === staff.username.toLowerCase();

  const leaderboardData = buildPunishmentLeaderboard(db);
  const leaderboardRow =
    leaderboardData.leaders.find(
      (r) =>
        r.staffId === staff.id ||
        String(r.username).toLowerCase() === staff.username.toLowerCase()
    ) || null;

  let leaderboard = null;
  if (leaderboardRow) {
    const discordId =
      leaderboardRow.discordId ||
      (staff.discord_id ? String(staff.discord_id).trim() : null);
    leaderboard = {
      ...leaderboardRow,
      avatarUrl: await resolveDiscordAvatar(discordClient, discordId, 128),
    };
  }

  const ticketsClosed =
    db
      .prepare(
        `SELECT COUNT(*) AS c FROM tickets
         WHERE closed_by = ? AND closed_at IS NOT NULL`
      )
      .get(staff.username)?.c || 0;

  const repReferralsIssued =
    db.prepare('SELECT COUNT(*) AS c FROM staff_rep_referrals WHERE staff_id = ?').get(staff.id)?.c ||
    0;

  const repReceived =
    db.prepare('SELECT COUNT(*) AS c FROM staff_rep_entries WHERE staff_id = ?').get(staff.id)?.c ||
    0;

  const reputation = getStaffRepProfile(db, staff.username, {
    limit: publicView ? 50 : 25,
  });

  const discordAvatarUrl = await resolveDiscordAvatar(
    discordClient,
    staff.discord_id ? String(staff.discord_id).trim() : null,
    128
  );

  const viewerIsOwner = !publicView && viewer && getGroupSlug(db, viewer) === 'owner';
  const staffPublic = formatStaffUserPublic(staff, groupSlug);
  if (publicView) {
    delete staffPublic.discordId;
    delete staffPublic.totpEnabled;
  }

  const profileUrl = config ? buildStaffRepProfileUrl(config, staff.username) : null;

  return {
    staff: staffPublic,
    isSelf,
    isPublicView: !!publicView,
    canEditIdentity: viewerIsOwner,
    identityLinks: publicView ? [] : listStaffIdentityLinks(db, staff.id),
    avatarUrl: discordAvatarUrl,
    profileUrl,
    publicRepUrl: profileUrl,
    stats: {
      ticketsClosed: Number(ticketsClosed),
      repReferralsIssued: Number(repReferralsIssued),
      repReviewsReceived: Number(repReceived),
    },
    leaderboard,
    leaderboardMeta: {
      totalCases: leaderboardData.totalCases,
      staffCount: leaderboardData.staffCount,
      rank: leaderboardRow?.rank ?? null,
    },
    reputation: reputation
      ? {
          summary: reputation.summary,
          entries: reputation.entries,
        }
      : { summary: { reviewCount: 0, averageRating: null, totalStars: 0 }, entries: [] },
  };
}
