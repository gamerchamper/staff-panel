import { ChannelType } from 'discord.js';
import { getDiscordBotConfig, getDiscordBotConfigPublic } from './discordConfig.js';
import { startDiscordBot } from './bot.js';

/**
 * @param {object} ctx
 */
export async function restartDiscordBot(ctx) {
  if (ctx.discordClient) {
    try {
      ctx.discordClient.destroy();
    } catch {
      /* ok */
    }
    ctx.discordClient = null;
  }
  try {
    ctx.discordClient = await startDiscordBot(ctx);
    return !!ctx.discordClient;
  } catch (err) {
    console.error('[Discord] Restart failed:', err.message);
    ctx.discordClient = null;
    return false;
  }
}

export function getDiscordStatus(ctx) {
  const client = ctx.discordClient;
  const cfg = getDiscordBotConfig(ctx.db, ctx.config);
  const pub = getDiscordBotConfigPublic(ctx.db, ctx.config);

  if (!client?.isReady()) {
    return {
      ...pub,
      connected: false,
      bot: null,
      guild: null,
    };
  }

  const guild = cfg.guildId ? client.guilds.cache.get(cfg.guildId) : client.guilds.cache.first();

  return {
    ...pub,
    connected: true,
    bot: {
      id: client.user.id,
      tag: client.user.tag,
      avatarUrl: client.user.displayAvatarURL({ size: 64 }),
    },
    guild: guild
      ? {
          id: guild.id,
          name: guild.name,
          memberCount: guild.memberCount,
          iconUrl: guild.iconURL({ size: 64 }),
        }
      : null,
  };
}

function requireClient(ctx) {
  const client = ctx.discordClient;
  if (!client?.isReady()) throw new Error('Discord bot is not connected');
  return client;
}

function requireGuild(ctx) {
  const client = requireClient(ctx);
  const cfg = getDiscordBotConfig(ctx.db, ctx.config);
  if (!cfg.guildId) throw new Error('Guild ID not configured');
  const guild = client.guilds.cache.get(cfg.guildId);
  if (!guild) throw new Error('Bot is not in the configured guild or guild ID is wrong');
  return guild;
}

export async function listGuildChannels(ctx) {
  const guild = requireGuild(ctx);
  await guild.channels.fetch();
  const channels = [...guild.channels.cache.values()]
    .filter((c) =>
      [
        ChannelType.GuildText,
        ChannelType.GuildAnnouncement,
        ChannelType.GuildForum,
        ChannelType.GuildCategory,
        ChannelType.GuildVoice,
      ].includes(c.type)
    )
    .map((c) => ({
      id: c.id,
      name: c.name,
      type: c.type,
      parentId: c.parentId || null,
      position: c.position,
      topic: c.topic || null,
    }))
    .sort((a, b) => a.position - b.position);

  const categories = channels.filter((c) => c.type === ChannelType.GuildCategory);
  const tree = categories.map((cat) => ({
    ...cat,
    children: channels
      .filter((c) => c.parentId === cat.id)
      .sort((a, b) => a.position - b.position),
  }));
  const uncategorized = channels.filter(
    (c) => c.type !== ChannelType.GuildCategory && !c.parentId
  );

  return { guildId: guild.id, guildName: guild.name, channels, tree, uncategorized };
}

export async function fetchChannelMessages(ctx, channelId, limit = 50) {
  const client = requireClient(ctx);
  const channel = await client.channels.fetch(channelId).catch(() => null);
  if (!channel?.isTextBased()) throw new Error('Not a text channel');
  const messages = await channel.messages.fetch({ limit: Math.min(100, limit) });
  return [...messages.values()]
    .sort((a, b) => a.createdTimestamp - b.createdTimestamp)
    .map((m) => ({
      id: m.id,
      content: m.content,
      author: {
        id: m.author.id,
        username: m.author.username,
        displayName: m.member?.displayName || m.author.globalName || m.author.username,
        bot: m.author.bot,
        avatarUrl: m.author.displayAvatarURL({ size: 32 }),
      },
      ts: m.createdTimestamp,
      attachments: m.attachments.map((a) => ({ url: a.url, name: a.name })),
    }));
}

export async function sendChannelMessage(ctx, channelId, content, staffUsername) {
  const client = requireClient(ctx);
  const channel = await client.channels.fetch(channelId).catch(() => null);
  if (!channel?.isTextBased()) throw new Error('Not a text channel');
  const text = String(content || '').trim();
  if (!text) throw new Error('Message cannot be empty');
  if (text.length > 2000) throw new Error('Message too long (max 2000 characters)');

  const msg = await channel.send({ content: text });
  return {
    id: msg.id,
    content: msg.content,
    ts: msg.createdTimestamp,
    sentBy: staffUsername,
  };
}

export async function listGuildMembers(ctx, { limit = 100, query = '' } = {}) {
  const guild = requireGuild(ctx);
  await guild.members.fetch({ limit: Math.min(1000, limit) });
  let members = [...guild.members.cache.values()];
  const q = String(query).trim().toLowerCase();
  if (q) {
    members = members.filter(
      (m) =>
        m.user.username.toLowerCase().includes(q) ||
        (m.displayName && m.displayName.toLowerCase().includes(q)) ||
        m.user.id === q
    );
  }
  members = members
    .sort((a, b) => {
      const ar = a.roles.highest.position;
      const br = b.roles.highest.position;
      if (br !== ar) return br - ar;
      return a.displayName.localeCompare(b.displayName);
    })
    .slice(0, limit);

  return {
    guildId: guild.id,
    total: guild.memberCount,
    members: members.map((m) => ({
      id: m.user.id,
      username: m.user.username,
      displayName: m.displayName,
      bot: m.user.bot,
      avatarUrl: m.user.displayAvatarURL({ size: 64 }),
      joinedAt: m.joinedTimestamp,
      roles: m.roles.cache
        .filter((r) => r.id !== guild.id)
        .sort((a, b) => b.position - a.position)
        .map((r) => ({ id: r.id, name: r.name, color: r.hexColor })),
    })),
  };
}
