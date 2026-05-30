import { ChannelType, EmbedBuilder, ThreadAutoArchiveDuration, WebhookClient } from 'discord.js';
import { avatarUrlForId, avatarUrlForUser } from '../discord/discordAvatars.js';
import { getSetting, setSetting } from '../permissionService.js';
import { parseDiscordChannelId } from './punishmentCases.js';
import { pullTicketChannelHistory } from '../discord/ticketHandler.js';
import {
  getTicket,
  logTicketEvent,
} from './tickets.js';
import { ticketNumberSlug, ticketUsernameSlug } from './ticketStatus.js';

const SETTING_CHANNEL = 'discord_ticket_archive_forum_channel_id';
const SETTING_TAG = 'discord_ticket_archive_forum_tag_id';
const SETTING_WEBHOOK_URL = 'discord_ticket_archive_webhook_url';
const ARCHIVE_COLOR = 0xe85d04;
const WEBHOOK_DELAY_MS = 280;
const MAX_ARCHIVE_MESSAGES = 120;

export function parseDiscordWebhookUrl(input) {
  const s = String(input || '').trim();
  const m = s.match(/discord(?:app)?\.com\/api\/webhooks\/(\d+)\/([\w-]+)/i);
  if (m) return { id: m[1], token: m[2] };
  const parts = s.split('/');
  if (parts.length === 2 && /^\d+$/.test(parts[0]) && parts[1]) {
    return { id: parts[0], token: parts[1] };
  }
  return null;
}

export function getTicketArchiveForumConfig(db) {
  const raw = String(getSetting(db, SETTING_CHANNEL, '') || '').trim();
  const channelId = parseDiscordChannelId(raw) || (/^\d{17,20}$/.test(raw) ? raw : '');
  const webhookUrl = String(getSetting(db, SETTING_WEBHOOK_URL, '') || '').trim();
  return { channelId, webhookUrl, webhookConfigured: !!parseDiscordWebhookUrl(webhookUrl) };
}

export function saveTicketArchiveForumConfig(db, { channelId, webhookUrl } = {}) {
  if (channelId != null) {
    const id = parseDiscordChannelId(channelId) || String(channelId || '').trim();
    setSetting(db, SETTING_CHANNEL, id);
  }
  if (webhookUrl != null) {
    const trimmed = String(webhookUrl || '').trim();
    if (trimmed && !parseDiscordWebhookUrl(trimmed)) {
      throw new Error('Invalid archive webhook URL. Paste the full Discord webhook URL from the forum channel.');
    }
    setSetting(db, SETTING_WEBHOOK_URL, trimmed);
  }
  return getTicketArchiveForumConfig(db);
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function parseFormData(raw) {
  if (!raw) return {};
  if (typeof raw === 'object') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

function parseMessageAttachments(raw) {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function buildThreadName(ticket) {
  const num = ticketNumberSlug(ticket.ticket_number);
  const user = ticketUsernameSlug(ticket);
  return `${ticket.ticket_number || num}-${user}`.slice(0, 100);
}

function buildArchiveEmbed(ticket, { staffUsername, detail, status }) {
  const formData = parseFormData(ticket.form_data);
  const formLines = Object.entries(formData)
    .map(([k, v]) => `**${k}:** ${v}`)
    .join('\n');
  const opened = new Date(ticket.opened_at).toLocaleString();
  const closed = ticket.closed_at ? new Date(ticket.closed_at).toLocaleString() : '—';

  const embed = new EmbedBuilder()
    .setColor(ARCHIVE_COLOR)
    .setTitle(`📁 ${ticket.ticket_number} — Archived`)
    .setDescription(ticket.subject || 'Support ticket')
    .addFields(
      { name: 'Opener', value: ticket.opener_name || '—', inline: true },
      { name: 'Minecraft', value: ticket.opener_mc_name || '—', inline: true },
      { name: 'Status', value: status || ticket.status, inline: true },
      { name: 'Opened', value: opened, inline: true },
      { name: 'Closed', value: closed, inline: true },
      { name: 'Closed by', value: ticket.closed_by || staffUsername || '—', inline: true }
    )
    .setFooter({ text: 'Normal Survival · StaffPanel archive' })
    .setTimestamp(ticket.closed_at || Date.now());

  if (detail) embed.addFields({ name: 'Close note', value: detail.slice(0, 1024) });
  if (formLines) embed.addFields({ name: 'Ticket form', value: formLines.slice(0, 1024) });
  return embed;
}

function linkTicketArchiveThread(db, ticketId, threadId) {
  db.prepare('UPDATE tickets SET discord_archive_thread_id = ? WHERE id = ?').run(threadId, ticketId);
  logTicketEvent(db, ticketId, 'archived_forum', 'system', `Forum thread ${threadId}`);
}

function pickArchiveForumTags(parent, db) {
  if (parent.type !== ChannelType.GuildForum && parent.type !== ChannelType.GuildMedia) {
    return [];
  }
  const configured = String(getSetting(db, SETTING_TAG, '') || '').trim();
  if (configured) return [configured];
  const tags = parent.availableTags || [];
  return tags.length ? [tags[0].id] : [];
}

async function createForumArchiveThread(parent, embed, threadName, db) {
  if (parent.type === ChannelType.GuildForum || parent.type === ChannelType.GuildMedia) {
    const appliedTags = pickArchiveForumTags(parent, db);
    const opts = {
      name: threadName,
      message: { embeds: [embed] },
      autoArchiveDuration: ThreadAutoArchiveDuration.OneWeek,
    };
    if (appliedTags.length) opts.appliedTags = appliedTags;
    try {
      return await parent.threads.create(opts);
    } catch (e) {
      const msg = String(e?.message || e);
      if (!appliedTags.length && /tag/i.test(msg) && (parent.availableTags || []).length) {
        return parent.threads.create({
          ...opts,
          appliedTags: [parent.availableTags[0].id],
        });
      }
      throw e;
    }
  }
  if (parent.isTextBased?.()) {
    const msg = await parent.send({ embeds: [embed] });
    return msg.startThread({
      name: threadName.slice(0, 100),
      autoArchiveDuration: ThreadAutoArchiveDuration.OneWeek,
    });
  }
  throw new Error('Archive channel must be a forum or text channel that supports threads');
}

function resolveWebhookParentChannel(parent, thread) {
  if (parent?.isThread?.()) return parent.parent ?? parent;
  if (thread?.parentId && parent?.id !== thread.parentId) {
    return parent;
  }
  return parent;
}

/**
 * Forum archive threads cannot host their own webhooks — use parent channel webhook + threadId,
 * or an optional webhook URL from Settings.
 */
async function resolveArchiveWebhook(client, parent, thread, db) {
  const configured = parseDiscordWebhookUrl(getSetting(db, SETTING_WEBHOOK_URL, ''));
  if (configured) {
    return {
      kind: 'url',
      client: new WebhookClient({ id: configured.id, token: configured.token }),
      threadId: thread.id,
    };
  }

  const parentChannel = resolveWebhookParentChannel(parent, thread);
  if (!parentChannel?.isTextBased?.()) {
    throw new Error('Archive parent channel is not accessible for webhooks');
  }

  try {
    const hooks = await parentChannel.fetchWebhooks();
    const existing = hooks.find(
      (h) => h.owner?.id === client.user?.id && String(h.name || '').toLowerCase() === 'ticket archive'
    );
    if (existing) {
      return { kind: 'guild', webhook: existing, threadId: thread.id };
    }
  } catch {
    /* fetchWebhooks can fail without Manage Webhooks */
  }

  const webhook = await parentChannel.createWebhook({ name: 'Ticket Archive' });
  return { kind: 'guild', webhook, threadId: thread.id };
}

async function sendViaArchiveWebhook(archiveHook, payload) {
  const { threadId, username, avatarURL, content, embeds } = payload;
  if (archiveHook.kind === 'url') {
    return archiveHook.client.send({
      content,
      embeds,
      username,
      avatarURL,
      threadId,
      allowedMentions: { parse: [] },
    });
  }
  return archiveHook.webhook.send({
    content,
    embeds,
    username,
    avatarURL,
    threadId,
    allowedMentions: { parse: [] },
  });
}

async function destroyArchiveWebhook(archiveHook) {
  if (archiveHook?.kind === 'url' && archiveHook.client?.destroy) {
    archiveHook.client.destroy();
  }
}

async function fetchDiscordUser(client, userId, cache) {
  if (!userId) return null;
  if (cache.has(userId)) return cache.get(userId);
  const user = await client.users.fetch(userId).catch(() => null);
  cache.set(userId, user);
  return user;
}

async function resolveArchiveAuthor(client, msg, ticket, userCache) {
  const type = msg.author_type;

  if (type === 'opener') {
    const user = await fetchDiscordUser(client, ticket.opener_discord_id || msg.author_discord_id, userCache);
    const name = user?.globalName || user?.username || ticket.opener_name || msg.author_name || 'Ticket opener';
    return {
      username: name,
      avatarURL: user
        ? avatarUrlForUser(user, 128)
        : avatarUrlForId(ticket.opener_discord_id || msg.author_discord_id, null, 128),
    };
  }

  if (type === 'staff' || type === 'discord') {
    const user = msg.author_discord_id
      ? await fetchDiscordUser(client, msg.author_discord_id, userCache)
      : null;
    const name =
      msg.panel_staff_name ||
      user?.globalName ||
      user?.username ||
      msg.author_name ||
      'Staff';
    return {
      username: String(name).slice(0, 80),
      avatarURL: user
        ? avatarUrlForUser(user, 128)
        : msg.author_discord_id
          ? avatarUrlForId(msg.author_discord_id, null, 128)
          : undefined,
    };
  }

  if (type === 'bot') {
    if (msg.panel_staff_name === 'AI auto-response') {
      return {
        username: 'Support Assistant',
        avatarURL: client.user ? avatarUrlForUser(client.user, 128) : undefined,
      };
    }
    if (msg.panel_staff_name) {
      return {
        username: String(msg.panel_staff_name).slice(0, 80),
        avatarURL: client.user ? avatarUrlForUser(client.user, 128) : undefined,
      };
    }
    return {
      username: client.user?.globalName || client.user?.username || 'Staff Panel',
      avatarURL: client.user ? avatarUrlForUser(client.user, 128) : undefined,
    };
  }

  if (msg.author_discord_id) {
    const user = await fetchDiscordUser(client, msg.author_discord_id, userCache);
    const name = user?.globalName || user?.username || msg.author_name || 'Participant';
    return {
      username: name,
      avatarURL: user ? avatarUrlForUser(user, 128) : avatarUrlForId(msg.author_discord_id, null, 128),
    };
  }

  return {
    username: String(msg.author_name || 'Unknown').slice(0, 80),
    avatarURL: undefined,
  };
}

function buildArchiveMessageContent(msg) {
  let text = String(msg.content || '').trim();
  const attachments = parseMessageAttachments(msg.attachments_json);
  const urls = attachments.map((a) => a.url || a.proxyUrl).filter(Boolean);
  if (urls.length) {
    const linkBlock = urls.join('\n');
    text = text ? `${text}\n${linkBlock}` : linkBlock;
  }
  if (!text) return '_(attachment or empty message)_';
  return text.slice(0, 2000);
}

async function safeThreadSend(thread, payload) {
  const fresh = await thread.fetch().catch(() => thread);
  if (!fresh?.isTextBased?.()) throw new Error('Archive thread unavailable');
  return fresh.send({ ...payload, allowedMentions: { parse: [] } });
}

async function sendArchiveMessage(client, thread, archiveHook, msg, ticket, userCache) {
  const author = await resolveArchiveAuthor(client, msg, ticket, userCache);
  const content = buildArchiveMessageContent(msg);
  const ts = Number(msg.ts) || Date.now();
  const stamp = new Date(ts).toLocaleString();
  const body = content.length > 1900 ? `${content.slice(0, 1900)}…` : `${content}\n-# ${stamp}`;

  if (archiveHook) {
    try {
      await sendViaArchiveWebhook(archiveHook, {
        threadId: archiveHook.threadId,
        username: author.username.slice(0, 80),
        avatarURL: author.avatarURL,
        content: body,
      });
      return;
    } catch (e) {
      console.warn('[Tickets] Archive webhook send failed, using embed fallback:', e?.message || e);
    }
  }

  const embed = new EmbedBuilder()
    .setColor(ARCHIVE_COLOR)
    .setAuthor({
      name: author.username.slice(0, 256),
      iconURL: author.avatarURL || undefined,
    })
    .setDescription(body.slice(0, 4096))
    .setTimestamp(ts);

  await safeThreadSend(thread, { embeds: [embed] });
}

async function postArchivedTranscript(client, parent, thread, ticket, messages) {
  let archiveHook = null;
  try {
    archiveHook = await resolveArchiveWebhook(client, parent, thread, db);
  } catch (e) {
    console.warn('[Tickets] Archive webhook unavailable, using embed fallback:', e?.message || e);
  }

  const userCache = new Map();
  const sorted = [...messages].sort((a, b) => Number(a.ts) - Number(b.ts));
  const toSend = sorted.slice(0, MAX_ARCHIVE_MESSAGES);

  try {
    if (!toSend.length) {
      await safeThreadSend(thread, {
        content: '⚠️ No messages were captured for this ticket transcript.',
      });
      return { posted: 0, total: 0 };
    }

    if (sorted.length > MAX_ARCHIVE_MESSAGES) {
      await safeThreadSend(thread, {
        content: `⚠️ Transcript truncated to the first **${MAX_ARCHIVE_MESSAGES}** messages (${sorted.length} total).`,
      });
    }

    await safeThreadSend(thread, {
      content: `**─── Conversation transcript (${toSend.length} message${toSend.length === 1 ? '' : 's'}) ───**`,
    });

    let posted = 0;
    for (const msg of toSend) {
      try {
        await sendArchiveMessage(client, thread, archiveHook, msg, ticket, userCache);
        posted++;
      } catch (e) {
        console.warn('[Tickets] Archive message failed:', e?.message || e);
      }
      await sleep(WEBHOOK_DELAY_MS);
    }

    return { posted, total: sorted.length };
  } finally {
    await destroyArchiveWebhook(archiveHook);
  }
}

/**
 * Copy a closed ticket into the configured forum as a thread, then remove the ticket channel.
 */
export async function archiveClosedTicketToForum(client, db, ticketLike, { staffUsername, detail, status } = {}) {
  if (!client?.isReady()) return null;

  const cfg = getTicketArchiveForumConfig(db);
  if (!cfg.channelId) {
    return { skipped: true, reason: 'Archive forum not configured in Settings' };
  }

  const ticket = typeof ticketLike === 'object' && ticketLike?.id
    ? getTicket(db, ticketLike.id) || ticketLike
    : getTicket(db, ticketLike);
  if (!ticket) return null;
  if (ticket.discord_archive_thread_id) {
    return { threadId: ticket.discord_archive_thread_id, existing: true };
  }

  const parent = await client.channels.fetch(cfg.channelId).catch(() => null);
  if (!parent) {
    throw new Error('Ticket archive forum channel not found — check Settings');
  }

  const messages = await pullTicketChannelHistory(client, db, ticket.id);
  const threadName = buildThreadName(ticket);
  const embed = buildArchiveEmbed(ticket, { staffUsername, detail, status: status || ticket.status });
  const thread = await createForumArchiveThread(parent, embed, threadName, db);
  await sleep(500);

  const transcript = await postArchivedTranscript(client, parent, thread, ticket, messages);

  linkTicketArchiveThread(db, ticket.id, thread.id);

  if (ticket.discord_channel_id) {
    const ticketChannel = await client.channels.fetch(ticket.discord_channel_id).catch(() => null);
    if (ticketChannel?.isTextBased?.()) {
      try {
        await ticketChannel.send({
          content: `📁 **Ticket archived** — continued in forum: <#${thread.id}>\nClosed by **${staffUsername || ticket.closed_by || 'staff'}**`,
          allowedMentions: { parse: [] },
        });
      } catch {
        /* channel may already be unavailable */
      }
      try {
        await ticketChannel.delete('Ticket archived to forum');
      } catch (e) {
        console.warn('[Tickets] Could not delete ticket channel after archive:', e.message);
      }
    }
    db.prepare('UPDATE tickets SET discord_channel_id = NULL WHERE discord_channel_id = ?').run(
      ticket.discord_channel_id
    );
  }

  return {
    threadId: thread.id,
    existing: false,
    messageCount: messages.length,
    postedCount: transcript?.posted ?? 0,
  };
}
