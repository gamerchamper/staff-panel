/**
 * Scan linked Discord guild + panel DB for messages about / from a Minecraft player.
 */

import { ChannelType } from 'discord.js';
import { getDiscordBotConfig } from '../discord/discordConfig.js';
import {
  getOrCreatePlayerDiscordProfile,
  setPlayerDiscordUserId,
  parseDiscordUserId,
} from './playerDiscordProfile.js';

const MAX_CHANNELS = 36;
const MAX_MSG_PER_CHANNEL = 80;
const MAX_MATCHES = 120;
const MAX_STORE = 80;

const MATCH_LABELS = {
  linked_user: 'Linked Discord account',
  content_mc: 'Mentions MC name',
  saved_discord: 'Saved Discord username',
  saved_nickname: 'Saved server nickname',
  saved_user_id: 'Saved Discord user ID',
  author_mc_match: 'Author matches MC username',
  author_nickname_match: 'Author nickname matches MC',
  content_discord: 'Mentions Discord username',
  content_nickname: 'Mentions nickname',
  ticket_opener: 'Ticket opener (MC)',
  ticket_mention: 'Ticket mention',
  case_player: 'Case player',
  case_mention: 'Case mention',
};

function escapeRegex(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function wordMatch(text, term) {
  if (!text || !term || term.length < 2) return false;
  const re = new RegExp(`(?:^|[^a-z0-9_])${escapeRegex(term.toLowerCase())}(?:[^a-z0-9_]|$)`, 'i');
  return re.test(String(text).toLowerCase());
}

function usernameMatches(a, b) {
  if (!a || !b) return false;
  return String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
}

function buildSearchTerms(profile, mcUsername) {
  const terms = new Set();
  const add = (s) => {
    const t = String(s || '').trim();
    if (t.length >= 2) terms.add(t);
  };
  add(mcUsername);
  if (profile?.discordUsername) add(profile.discordUsername);
  if (profile?.discordNickname) add(profile.discordNickname);
  return [...terms];
}

function classifyDiscordMessage(msg, ctx) {
  const content = msg.content || '';
  const authorUsername = msg.authorUsername || '';
  const authorDisplay = msg.authorDisplayName || '';
  const authorId = msg.authorId || null;
  const mc = ctx.mcUsername;
  const profile = ctx.profile;

  if (authorId && ctx.linkedUserIds?.has(authorId)) {
    return 'linked_user';
  }

  if (profile?.discordUserId && authorId === profile.discordUserId) {
    return 'saved_user_id';
  }

  if (wordMatch(content, mc)) return 'content_mc';

  if (profile?.discordUsername) {
    if (usernameMatches(authorUsername, profile.discordUsername)) return 'saved_discord';
    if (usernameMatches(authorDisplay, profile.discordUsername)) return 'saved_discord';
    if (wordMatch(content, profile.discordUsername)) return 'content_discord';
  }

  if (profile?.discordNickname) {
    if (usernameMatches(authorDisplay, profile.discordNickname)) return 'saved_nickname';
    if (wordMatch(content, profile.discordNickname)) return 'content_nickname';
  }

  if (
    !profile?.excludeAutoDiscordMatch &&
    profile?.useMcUsernameMatch &&
    (usernameMatches(authorUsername, mc) || usernameMatches(authorDisplay, mc))
  ) {
    return usernameMatches(authorDisplay, mc) && !usernameMatches(authorUsername, mc)
      ? 'author_nickname_match'
      : 'author_mc_match';
  }

  return null;
}

function loadDbDiscordMessages(db, profile, mcUsername, uuid) {
  const terms = buildSearchTerms(profile, mcUsername);
  const patterns = terms.map((t) => `%${t}%`);
  if (uuid) patterns.push(`%${uuid}%`);

  const hits = [];
  const seen = new Set();

  const push = (row, source, matchType) => {
    const key = `${source}|${row.id}|${row.ts}`;
    if (seen.has(key)) return;
    seen.add(key);
    hits.push({
      id: row.id,
      source,
      channelLabel: row.channel_label || source,
      content: row.content,
      authorName: row.author_name,
      authorId: row.author_discord_id || null,
      authorUsername: row.author_username || row.author_name,
      ts: row.ts,
      matchType,
      matchLabel: MATCH_LABELS[matchType] || matchType,
    });
  };

  const discordId = profile?.discordUserId ? String(profile.discordUserId) : null;

  for (const like of patterns) {
    const ticketMsgs = db
      .prepare(
        `
        SELECT m.id, m.content, m.author_name, m.author_discord_id, m.ts,
               t.ticket_number, t.opener_mc_name, t.opener_discord_id
        FROM ticket_messages m
        INNER JOIN tickets t ON t.id = m.ticket_id
        WHERE m.content LIKE ? COLLATE NOCASE
           OR t.opener_mc_name LIKE ? COLLATE NOCASE
           OR t.opener_name LIKE ? COLLATE NOCASE
           OR m.author_name LIKE ? COLLATE NOCASE
        ORDER BY m.ts DESC
        LIMIT 50
      `
      )
      .all(like, like, like, like);
    for (const row of ticketMsgs) {
      let mt = 'ticket_mention';
      if (discordId && row.author_discord_id === discordId) mt = 'linked_user';
      else if (row.opener_discord_id === discordId) mt = 'linked_user';
      else if (row.opener_mc_name && usernameMatches(row.opener_mc_name, mcUsername)) mt = 'ticket_opener';
      push({ ...row, channel_label: `Ticket ${row.ticket_number}`, author_username: row.author_name }, 'ticket_db', mt);
    }

    const caseMsgs = db
      .prepare(
        `
        SELECT m.id, m.content, m.author_username AS author_name, m.author_discord_id, m.created_at AS ts,
               c.id AS case_id, c.player_name
        FROM punishment_case_messages m
        INNER JOIN punishment_cases c ON c.id = m.case_id
        WHERE m.message_type = 'discord'
          AND (m.content LIKE ? COLLATE NOCASE OR c.player_name LIKE ? COLLATE NOCASE
               OR m.author_username LIKE ? COLLATE NOCASE)
        ORDER BY m.created_at DESC
        LIMIT 40
      `
      )
      .all(like, like, like);
    for (const row of caseMsgs) {
      let mt = usernameMatches(row.player_name, mcUsername) ? 'case_player' : 'case_mention';
      if (discordId && row.author_discord_id === discordId) mt = 'linked_user';
      push({ ...row, channel_label: `Case #${row.case_id}`, author_username: row.author_name }, 'punishment_case_db', mt);
    }
  }

  return hits.slice(0, 60);
}

async function resolveGuild(client, cfg) {
  if (!client?.isReady()) return { guild: null, error: 'bot_not_ready' };
  let guild = null;
  if (cfg.guildId) {
    guild = client.guilds.cache.get(cfg.guildId) || null;
    if (!guild) {
      try {
        guild = await client.guilds.fetch(cfg.guildId);
      } catch {
        guild = null;
      }
    }
  }
  if (!guild && client.guilds.cache.size) {
    guild = client.guilds.cache.first();
  }
  if (!guild) {
    return {
      guild: null,
      error: cfg.guildId ? 'guild_not_found' : 'no_guild_configured',
    };
  }
  return { guild, error: null };
}

async function resolveGuildMembers(guild, profile, mcUsername) {
  const linked = [];
  const linkedIds = new Set();
  const saved = profile?.discordUsername;
  const nick = profile?.discordNickname;
  const userId = profile?.discordUserId;
  const useMc = profile?.useMcUsernameMatch && !profile?.excludeAutoDiscordMatch;

  try {
    await guild.members.fetch({ limit: 250 });
  } catch {
    /* partial cache */
  }

  const consider = (m, reason) => {
    if (m.user.bot) return;
    if (linkedIds.has(m.user.id)) return;
    linked.push({
      id: m.user.id,
      username: m.user.username,
      displayName: m.displayName,
      matchReason: reason,
    });
    linkedIds.add(m.user.id);
  };

  if (userId) {
    const byId = guild.members.cache.get(userId);
    if (byId) consider(byId, 'saved_user_id');
    else {
      try {
        const fetched = await guild.members.fetch(userId);
        if (fetched) consider(fetched, 'saved_user_id');
      } catch {
        /* not in guild */
      }
    }
  }

  for (const m of guild.members.cache.values()) {
    if (saved && usernameMatches(m.user.username, saved)) consider(m, 'saved_username');
    else if (nick && usernameMatches(m.displayName, nick)) consider(m, 'saved_nickname');
    else if (useMc && usernameMatches(m.user.username, mcUsername)) consider(m, 'mc_username');
    else if (useMc && usernameMatches(m.displayName, mcUsername)) consider(m, 'mc_nickname');
  }

  const searchQueries = [...new Set([saved, nick, mcUsername].filter((s) => s && s.length >= 2))];
  for (const q of searchQueries.slice(0, 3)) {
    try {
      const found = await guild.members.search({ query: q.slice(0, 32), limit: 8 });
      for (const m of found.values()) {
        if (saved && usernameMatches(m.user.username, saved)) consider(m, 'guild_search_username');
        else if (nick && usernameMatches(m.displayName, nick)) consider(m, 'guild_search_nick');
        else if (useMc && usernameMatches(m.user.username, mcUsername)) consider(m, 'guild_search_mc');
      }
    } catch {
      /* search unavailable */
    }
  }

  return { linked, linkedIds };
}

async function scanGuildChannels(guild, ctx) {
  const scannable = [...guild.channels.cache.values()].filter((c) =>
    [ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(c.type)
  );
  scannable.sort((a, b) => b.position - a.position);
  const channels = scannable.slice(0, MAX_CHANNELS);

  const matches = [];
  let messagesScanned = 0;
  let channelsWithAccess = 0;

  for (const ch of channels) {
    if (matches.length >= MAX_MATCHES) break;
    if (!ch.viewable) continue;
    channelsWithAccess++;
    try {
      const batch = await ch.messages.fetch({ limit: MAX_MSG_PER_CHANNEL });
      messagesScanned += batch.size;
      for (const m of batch.values()) {
        if (m.author.bot) continue;
        const hitType = classifyDiscordMessage(
          {
            content: m.content,
            authorUsername: m.author.username,
            authorDisplayName: m.member?.displayName || m.author.globalName || m.author.username,
            authorId: m.author.id,
          },
          ctx
        );
        if (!hitType) continue;
        matches.push({
          id: m.id,
          source: 'discord_live',
          channelId: ch.id,
          channelLabel: `#${ch.name}`,
          content: m.content,
          authorName: m.member?.displayName || m.author.globalName || m.author.username,
          authorUsername: m.author.username,
          authorId: m.author.id,
          ts: m.createdTimestamp,
          matchType: hitType,
          matchLabel: MATCH_LABELS[hitType] || hitType,
        });
        if (matches.length >= MAX_MATCHES) break;
      }
    } catch {
      /* skip channel */
    }
  }

  return {
    matches,
    channelsScanned: channels.length,
    channelsWithAccess,
    messagesScanned,
  };
}

/**
 * @param {object} opts
 */
export async function scanPlayerDiscordMentions(opts) {
  const mcUsername = String(opts.mcUsername || '').trim();
  if (mcUsername.length < 2) {
    return { available: false, error: 'Invalid username' };
  }

  const uuid = opts.uuid ? String(opts.uuid).trim() : null;
  let profile = uuid
    ? getOrCreatePlayerDiscordProfile(opts.db, uuid, mcUsername)
    : {
        minecraftUsername: mcUsername,
        discordUsername: null,
        discordNickname: null,
        useMcUsernameMatch: true,
        excludeAutoDiscordMatch: false,
        discordUserId: null,
      };

  if (opts.profileOverride) {
    profile = { ...profile, ...opts.profileOverride };
  }

  const dbHits = loadDbDiscordMessages(opts.db, profile, mcUsername, uuid);
  const allMatches = [...dbHits];
  const stats = {
    dbTicketHits: dbHits.length,
    channelsScanned: 0,
    channelsWithAccess: 0,
    messagesScanned: 0,
    liveMatches: 0,
  };

  let guildName = null;
  let linkedMembers = [];
  const linkedUserIds = new Set();
  if (profile?.discordUserId) linkedUserIds.add(profile.discordUserId);

  const client = opts.discordClient;
  const botReady = !!client?.isReady();
  let guildResolved = false;
  let liveScanRan = false;
  let scanError = null;

  if (botReady) {
    const cfg = getDiscordBotConfig(opts.db, opts.config || {});
    const { guild, error: guildErr } = await resolveGuild(client, cfg);
    if (guild) {
      guildResolved = true;
      guildName = guild.name;
      const resolved = await resolveGuildMembers(guild, profile, mcUsername);
      linkedMembers = resolved.linked;
      for (const id of resolved.linkedIds) linkedUserIds.add(id);

      if (resolved.linked.length === 1 && uuid && !profile.discordUserId) {
        setPlayerDiscordUserId(opts.db, uuid, resolved.linked[0].id);
        profile.discordUserId = resolved.linked[0].id;
        linkedUserIds.add(resolved.linked[0].id);
      }

      const ctx = { mcUsername, profile, linkedUserIds };
      const live = await scanGuildChannels(guild, ctx);
      stats.channelsScanned = live.channelsScanned;
      stats.channelsWithAccess = live.channelsWithAccess;
      stats.messagesScanned = live.messagesScanned;
      stats.liveMatches = live.matches.length;
      liveScanRan = live.messagesScanned > 0 || live.matches.length > 0;

      const seen = new Set(allMatches.map((m) => `${m.source}|${m.id}`));
      for (const m of live.matches) {
        const k = `${m.source}|${m.id}`;
        if (seen.has(k)) continue;
        seen.add(k);
        allMatches.push(m);
      }
    } else {
      scanError = guildErr;
    }
  }

  allMatches.sort((a, b) => (b.ts || 0) - (a.ts || 0));

  const botStatus = !botReady
    ? 'offline'
    : !guildResolved
      ? scanError === 'guild_not_found'
        ? 'guild_missing'
        : 'no_guild'
      : liveScanRan
        ? 'live_ok'
        : 'live_empty';

  return {
    available: true,
    scannedAt: Date.now(),
    guildName,
    botConnected: botReady,
    guildResolved,
    liveScanRan,
    botStatus,
    profile,
    linkedMembers,
    stats: {
      ...stats,
      totalMatches: allMatches.length,
    },
    messages: allMatches.slice(0, MAX_STORE),
  };
}

export function discordHitsToMessages(hits) {
  return (hits || []).map((h) => ({
    message: h.content,
    message_legacy: null,
    ts: h.ts,
    channel: h.channelLabel,
    source: h.source,
  }));
}
