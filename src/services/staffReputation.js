import { randomBytes } from 'crypto';
import { getSetting } from '../permissionService.js';
import { getStaffByUsername, getStaffByDiscordId } from '../staffStore.js';
import { getTicket, logTicketEvent } from './tickets.js';
import { isTicketTerminalStatus } from './ticketStatus.js';
import { getPanelPublicBase } from './panelConfig.js';
import { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } from 'discord.js';

const REFERRAL_TOKEN_BYTES = 24;
const DEFAULT_EXPIRY_DAYS = 14;
const MAX_COMMENT_LEN = 500;

export function isStaffRepEnabled(db) {
  return getSetting(db, 'staff_rep_enabled', 'true') !== 'false';
}

export function staffRepExpiryDays(db) {
  const n = Number(getSetting(db, 'staff_rep_expiry_days', String(DEFAULT_EXPIRY_DAYS)));
  return Number.isFinite(n) && n >= 1 ? Math.min(90, Math.floor(n)) : DEFAULT_EXPIRY_DAYS;
}

export function buildRepReferralUrl(config, token) {
  const base = getPanelPublicBase(config).origin;
  return `${base}/rep/${token}`;
}

/** Public staff profile (reputation + leaderboard stats) on the panel host. */
export function buildStaffRepProfileUrl(config, username) {
  const base = getPanelPublicBase(config).origin;
  return `${base}/staff/${encodeURIComponent(String(username || '').trim())}`;
}

function newReferralToken() {
  return randomBytes(REFERRAL_TOKEN_BYTES).toString('hex');
}

function formatReferral(row) {
  if (!row) return null;
  return {
    id: row.id,
    token: row.referral_token,
    ticketId: row.ticket_id,
    ticketNumber: row.ticket_number,
    staffId: row.staff_id,
    staffUsername: row.staff_username,
    openerName: row.opener_name,
    openerDiscordId: row.opener_discord_id,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    usedAt: row.used_at,
    cancelledAt: row.cancelled_at,
    url: row._url || null,
  };
}

function formatEntry(row) {
  return {
    id: row.id,
    staffId: row.staff_id,
    staffUsername: row.staff_username,
    ticketId: row.ticket_id,
    ticketNumber: row.ticket_number,
    rating: row.rating,
    comment: row.comment || '',
    authorName: row.author_name,
    createdAt: row.created_at,
  };
}

export function getReferralByToken(db, token) {
  const raw = String(token || '').trim().toLowerCase();
  if (!/^[a-f0-9]{48}$/i.test(raw)) return null;
  const row = db
    .prepare(
      `SELECT r.*, s.username AS staff_username_live
       FROM staff_rep_referrals r
       LEFT JOIN staff s ON s.id = r.staff_id
       WHERE r.referral_token = ?`
    )
    .get(raw);
  if (!row) return null;
  return {
    ...formatReferral(row),
    staffUsername: row.staff_username_live || row.staff_username,
  };
}

export function cancelPendingReferralsForTicket(db, ticketId) {
  const now = Date.now();
  const result = db
    .prepare(
      `UPDATE staff_rep_referrals
       SET cancelled_at = ?
       WHERE ticket_id = ? AND used_at IS NULL AND cancelled_at IS NULL`
    )
    .run(now, ticketId);
  return result.changes || 0;
}

function resolveClosingStaff(db, { staffUsername, staffId, discordUserId }) {
  if (staffId) {
    const row = db.prepare('SELECT * FROM staff WHERE id = ?').get(staffId);
    if (row) return row;
  }
  if (discordUserId) {
    const linked = getStaffByDiscordId(db, discordUserId);
    if (linked) return linked;
  }
  return getStaffByUsername(db, staffUsername);
}

export function createRepReferralForTicketClose(
  db,
  config,
  { ticketId, staffUsername, staffId, discordUserId, requestRep = true }
) {
  if (!isStaffRepEnabled(db) || requestRep === false) return null;

  const ticket = getTicket(db, ticketId);
  if (!ticket || !isTicketTerminalStatus(ticket.status)) return null;

  const staff = resolveClosingStaff(db, { staffUsername, staffId, discordUserId });
  if (!staff) return null;

  const now = Date.now();
  const expiresAt = now + staffRepExpiryDays(db) * 24 * 60 * 60 * 1000;
  const token = newReferralToken();

  cancelPendingReferralsForTicket(db, ticketId);

  db.prepare(
    `INSERT INTO staff_rep_referrals (
      referral_token, ticket_id, ticket_number, staff_id, staff_username,
      opener_discord_id, opener_name, created_at, expires_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    token,
    ticket.id,
    ticket.ticket_number,
    staff.id,
    staff.username,
    ticket.opener_discord_id || null,
    ticket.opener_name,
    now,
    expiresAt
  );

  const referral = getReferralByToken(db, token);
  if (referral && config) referral.url = buildRepReferralUrl(config, token);

  logTicketEvent(
    db,
    ticket.id,
    'rep_referral',
    staffUsername,
    `Reputation referral issued for ${staff.username}`
  );

  return referral;
}

export async function handleTicketTerminalClose(db, config, {
  ticketId,
  previousStatus,
  staffUsername,
  staffId,
  discordUserId,
  requestRep = true,
}) {
  if (isTicketTerminalStatus(previousStatus)) return null;
  const ticket = getTicket(db, ticketId);
  if (!ticket || !isTicketTerminalStatus(ticket.status)) return null;
  return createRepReferralForTicketClose(db, config, {
    ticketId,
    staffUsername,
    staffId,
    discordUserId,
    requestRep,
  });
}

export function handleTicketReopened(db, ticketId) {
  return cancelPendingReferralsForTicket(db, ticketId);
}

export function resolvePublicReferral(db, token) {
  const referral = getReferralByToken(db, token);
  if (!referral) return { ok: false, status: 404, error: 'Referral not found' };

  const now = Date.now();
  if (referral.cancelledAt) {
    return { ok: false, status: 410, error: 'This referral was cancelled (ticket may have been reopened).' };
  }
  if (referral.usedAt) {
    return {
      ok: true,
      referral,
      alreadyUsed: true,
      entry: getRepEntryByReferralId(db, referral.id),
    };
  }
  if (referral.expiresAt && referral.expiresAt < now) {
    return { ok: false, status: 410, error: 'This referral link has expired.' };
  }

  return { ok: true, referral, alreadyUsed: false };
}

function getRepEntryByReferralId(db, referralId) {
  const row = db.prepare('SELECT * FROM staff_rep_entries WHERE referral_id = ?').get(referralId);
  return row ? formatEntry(row) : null;
}

export function submitRepFromReferral(db, token, { rating, comment, authorName }) {
  const resolved = resolvePublicReferral(db, token);
  if (!resolved.ok) return resolved;
  if (resolved.alreadyUsed) {
    return { ok: false, status: 409, error: 'You already submitted reputation for this ticket.' };
  }

  const stars = Math.round(Number(rating));
  if (!Number.isFinite(stars) || stars < 1 || stars > 5) {
    return { ok: false, status: 400, error: 'Rating must be between 1 and 5 stars.' };
  }

  const referral = resolved.referral;
  const cleanComment = String(comment || '')
    .trim()
    .slice(0, MAX_COMMENT_LEN);
  const displayName = String(authorName || referral.openerName || 'Ticket opener').trim().slice(0, 80);
  const now = Date.now();

  try {
    db.prepare(
      `INSERT INTO staff_rep_entries (
        referral_id, staff_id, staff_username, ticket_id, ticket_number,
        rating, comment, author_discord_id, author_name, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      referral.id,
      referral.staffId,
      referral.staffUsername,
      referral.ticketId,
      referral.ticketNumber,
      stars,
      cleanComment || null,
      referral.openerDiscordId || null,
      displayName,
      now
    );
  } catch (e) {
    if (/UNIQUE|unique/i.test(String(e.message || e))) {
      return { ok: false, status: 409, error: 'You already submitted reputation for this ticket.' };
    }
    throw e;
  }

  db.prepare('UPDATE staff_rep_referrals SET used_at = ? WHERE id = ? AND used_at IS NULL').run(now, referral.id);

  return {
    ok: true,
    entry: formatEntry(
      db.prepare('SELECT * FROM staff_rep_entries WHERE referral_id = ?').get(referral.id)
    ),
    staffProfileUrl: null,
  };
}

export function getStaffRepSummary(db, staffId) {
  const row = db
    .prepare(
      `SELECT
        COUNT(*) AS review_count,
        ROUND(AVG(rating), 2) AS average_rating,
        SUM(rating) AS total_stars
       FROM staff_rep_entries WHERE staff_id = ?`
    )
    .get(staffId);
  return {
    reviewCount: row?.review_count || 0,
    averageRating: row?.average_rating != null ? Number(row.average_rating) : null,
    totalStars: row?.total_stars || 0,
  };
}

export function listStaffRepSummaries(db) {
  const rows = db
    .prepare(
      `SELECT
        s.id AS staff_id,
        s.username,
        s.role,
        s.minecraft_uuid,
        s.minecraft_username,
        COUNT(e.id) AS review_count,
        ROUND(AVG(e.rating), 2) AS average_rating
       FROM staff s
       LEFT JOIN staff_rep_entries e ON e.staff_id = s.id
       GROUP BY s.id
       ORDER BY review_count DESC, average_rating DESC, s.username ASC`
    )
    .all();
  return rows.map((r) => ({
    staffId: r.staff_id,
    username: r.username,
    role: r.role,
    minecraftUuid: r.minecraft_uuid ? String(r.minecraft_uuid).trim() : null,
    minecraftUsername: r.minecraft_username ? String(r.minecraft_username).trim() : null,
    reviewCount: r.review_count || 0,
    averageRating: r.average_rating != null ? Number(r.average_rating) : null,
  }));
}

export function getStaffRepProfile(db, username, { limit = 50 } = {}) {
  const staff = getStaffByUsername(db, username);
  if (!staff) return null;

  const cap = Math.min(100, Math.max(1, Number(limit) || 50));
  const entries = db
    .prepare(
      `SELECT * FROM staff_rep_entries
       WHERE staff_id = ?
       ORDER BY created_at DESC
       LIMIT ?`
    )
    .all(staff.id, cap)
    .map(formatEntry);

  return {
    staff: { id: staff.id, username: staff.username, role: staff.role },
    summary: getStaffRepSummary(db, staff.id),
    entries,
  };
}

export async function notifyTicketOpenerForRep(client, config, referral) {
  if (!client?.isReady?.() || !referral?.url) return { dm: false, channel: false };

  const embed = new EmbedBuilder()
    .setColor(0x6b9e7a)
    .setTitle('Rate your support experience')
    .setDescription(
      `Your ticket **${referral.ticketNumber}** was handled by **${referral.staffUsername}**.\n\n` +
        `Please leave a quick rating (1–5 stars). This link only works once and is tied to your ticket.`
    )
    .setFooter({ text: 'StaffPanel reputation' })
    .setTimestamp();

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setLabel('Leave reputation').setStyle(ButtonStyle.Link).setURL(referral.url)
  );

  const result = { dm: false, channel: false };

  if (referral.openerDiscordId) {
    try {
      const user = await client.users.fetch(referral.openerDiscordId);
      await user.send({ embeds: [embed], components: [row] });
      result.dm = true;
    } catch {
      /* DMs closed or blocked */
    }
  }

  return result;
}

export async function notifyTicketOpenerForRepInChannel(client, db, config, referral, channelId) {
  const notify = await notifyTicketOpenerForRep(client, config, referral);
  if (!channelId) return notify;

  const channel = await client.channels.fetch(channelId).catch(() => null);
  if (!channel?.isTextBased?.()) return notify;

  try {
    const content = referral.openerDiscordId
      ? `<@${referral.openerDiscordId}>`
      : referral.openerName
        ? `**${referral.openerName}**`
        : '';
    await channel.send({
      content: content
        ? `${content} — your ticket is closed. Please rate **${referral.staffUsername}**: ${referral.url}`
        : `Ticket closed. Please rate **${referral.staffUsername}**: ${referral.url}`,
      allowedMentions: referral.openerDiscordId ? { users: [referral.openerDiscordId] } : { parse: [] },
    });
    notify.channel = true;
  } catch {
    /* channel may be deleting */
  }
  return notify;
}

export async function processTicketTerminalClose(ctx, {
  ticketId,
  previousStatus,
  staffUsername,
  staffId,
  discordUserId,
  requestRep = true,
  discordChannelId = null,
}) {
  const { db, config, discordClient } = ctx;
  const referral = await handleTicketTerminalClose(db, config, {
    ticketId,
    previousStatus,
    staffUsername,
    staffId,
    discordUserId,
    requestRep,
  });
  if (!referral || !discordClient?.isReady?.()) return referral;

  await notifyTicketOpenerForRepInChannel(
    discordClient,
    db,
    config,
    referral,
    discordChannelId
  );
  return referral;
}
