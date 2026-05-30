import { EmbedBuilder } from 'discord.js';
import { syncTicketDiscordChannel } from '../discord/ticketHandler.js';
import { buildTicketChannelName } from './ticketStatus.js';
import {
  addTicketMessage,
  getMessageByDiscordId,
  getTicketMessages,
  isTicketTerminalStatus,
  persistTicketsDb,
} from './tickets.js';

const WELCOME_EMBED_COLOR = 0xe85d04;
const DEFAULT_INTERVAL_MS = 5 * 60 * 1000;
const STARTUP_DELAY_MS = 30_000;

let repairIntervalId = null;

function parseFormData(ticket) {
  try {
    const parsed = JSON.parse(ticket.form_data || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function formLinesFromTicketWithDb(db, ticket) {
  const formData = parseFormData(ticket);
  const lines = Object.entries(formData)
    .map(([k, v]) => `**${k}:** ${v}`)
    .join('\n');
  if (lines) return lines;
  const openerMsg = getTicketMessages(db, ticket.id).find((m) => m.author_type === 'opener');
  if (openerMsg?.content) return openerMsg.content;
  return ticket.subject || 'Support ticket';
}

export function welcomeEmbedTitle(ticket) {
  return `Ticket ${ticket.ticket_number}`;
}

export function buildTicketWelcomeEmbed(ticket, formLines) {
  return new EmbedBuilder()
    .setTitle(welcomeEmbedTitle(ticket))
    .setDescription(formLines)
    .setColor(WELCOME_EMBED_COLOR)
    .addFields(
      {
        name: 'Opened by',
        value: ticket.opener_discord_id ? `<@${ticket.opener_discord_id}>` : (ticket.opener_name || 'Unknown'),
        inline: true,
      },
      { name: 'Status', value: String(ticket.status || 'open'), inline: true }
    );
}

function discordMessageIsWelcome(msg, ticket) {
  if (!msg?.embeds?.length) return false;
  const title = welcomeEmbedTitle(ticket);
  return msg.embeds.some(
    (e) => e.title === title || (e.title && String(e.title).includes(ticket.ticket_number))
  );
}

export function channelNameNeedsRepair(channel, ticket) {
  if (!channel?.name || !ticket) return false;
  const expected = buildTicketChannelName(ticket);
  if (channel.name === expected) return false;
  if (channel.name === 'ticket-pending') return true;
  return channel.name !== expected;
}

async function findWelcomeMessageInChannel(channel, ticket, db) {
  const dbBot = getTicketMessages(db, ticket.id).find(
    (m) => m.author_type === 'bot' && m.discord_message_id
  );
  if (dbBot?.discord_message_id) {
    const msg = await channel.messages.fetch(dbBot.discord_message_id).catch(() => null);
    if (msg && discordMessageIsWelcome(msg, ticket)) return msg;
  }

  const recent = await channel.messages.fetch({ limit: 30 }).catch(() => null);
  if (!recent) return null;
  const sorted = [...recent.values()].sort((a, b) => a.createdTimestamp - b.createdTimestamp);
  return sorted.find((m) => discordMessageIsWelcome(m, ticket)) || null;
}

async function ensureWelcomeMessageStored(client, db, ticket, channel, welcomeMsg, formLines) {
  if (!welcomeMsg) return false;
  if (getMessageByDiscordId(db, welcomeMsg.id)) return false;

  addTicketMessage(db, {
    ticketId: ticket.id,
    authorType: 'bot',
    authorName: client.user?.username || 'Bot',
    content: formLines,
    discordMessageId: welcomeMsg.id,
    authorDiscordId: client.user?.id ?? null,
    ts: welcomeMsg.createdTimestamp,
  });
  return true;
}

/**
 * Fix channel name/category/permissions and ensure the opener welcome embed exists.
 */
export async function repairTicketDiscord(client, db, ticket) {
  if (!ticket?.discord_channel_id || !client?.isReady?.()) {
    return { repaired: false, reason: 'not_ready' };
  }
  if (isTicketTerminalStatus(ticket.status)) {
    return { repaired: false, reason: 'terminal' };
  }

  const channel = await client.channels.fetch(ticket.discord_channel_id).catch(() => null);
  if (!channel?.isTextBased?.()) {
    return { repaired: false, reason: 'no_channel' };
  }

  const formLines = formLinesFromTicketWithDb(db, ticket);
  let changed = false;

  if (channelNameNeedsRepair(channel, ticket)) {
    await syncTicketDiscordChannel(client, db, ticket);
    changed = true;
  }

  let welcomeMsg = await findWelcomeMessageInChannel(channel, ticket, db);

  if (welcomeMsg) {
    if (await ensureWelcomeMessageStored(client, db, ticket, channel, welcomeMsg, formLines)) {
      changed = true;
    }
  } else {
    const embed = buildTicketWelcomeEmbed(ticket, formLines);
    const content = ticket.opener_discord_id ? `<@${ticket.opener_discord_id}>` : undefined;
    try {
      welcomeMsg = await channel.send({ content, embeds: [embed] });
      addTicketMessage(db, {
        ticketId: ticket.id,
        authorType: 'bot',
        authorName: client.user.username,
        content: formLines,
        discordMessageId: welcomeMsg.id,
        authorDiscordId: client.user.id,
        ts: welcomeMsg.createdTimestamp,
      });
      console.log(`[Tickets] Repaired welcome embed for ${ticket.ticket_number} in #${channel.name}`);
      await syncTicketDiscordChannel(client, db, ticket);
      changed = true;
    } catch (e) {
      console.warn(`[Tickets] Could not post welcome embed for ${ticket.ticket_number}:`, e.message);
    }
  }

  if (changed) persistTicketsDb(db);
  return { repaired: changed };
}

export async function runTicketDiscordRepairPass(client, db) {
  if (!client?.isReady?.()) return 0;

  const tickets = db
    .prepare(`
      SELECT * FROM tickets
      WHERE discord_channel_id IS NOT NULL
      ORDER BY opened_at DESC
    `)
    .all();

  let fixed = 0;
  for (const ticket of tickets) {
    if (isTicketTerminalStatus(ticket.status)) continue;
    const { repaired } = await repairTicketDiscord(client, db, ticket);
    if (repaired) fixed += 1;
  }
  return fixed;
}

/**
 * Periodically repair ticket channels (name, welcome embed, DB message link).
 */
export function startTicketDiscordRepairScheduler(client, db, intervalMs = DEFAULT_INTERVAL_MS) {
  if (repairIntervalId) {
    clearInterval(repairIntervalId);
    repairIntervalId = null;
  }

  const run = async () => {
    if (!client?.isReady?.()) return;
    try {
      const n = await runTicketDiscordRepairPass(client, db);
      if (n > 0) console.log(`[Tickets] Discord repair pass fixed ${n} ticket(s)`);
    } catch (e) {
      console.warn('[Tickets] Discord repair pass failed:', e.message);
    }
  };

  setTimeout(run, STARTUP_DELAY_MS);
  repairIntervalId = setInterval(run, intervalMs);
  if (repairIntervalId.unref) repairIntervalId.unref();
  return repairIntervalId;
}
