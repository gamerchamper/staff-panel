import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  ModalBuilder,
  PermissionFlagsBits,
  TextInputBuilder,
  TextInputStyle,
} from 'discord.js';
import { setSetting } from '../permissionService.js';
import { avatarUrlForUser } from './discordAvatars.js';
import { AttachmentBuilder } from 'discord.js';
import { validateDiscordUploadFiles } from './discordUploadLimits.js';
import { buildTicketChannelName, getTicketStatuses } from '../services/ticketStatus.js';
import { nextTicketNumber, persistTicketsDb } from '../services/tickets.js';
import {
  getCategoryIdForTicketStatus,
  getTicketStatusCategoryMap,
  saveTicketStatusCategoryMap,
  ticketStatusCategoryMapToEntries,
} from '../services/ticketStatusCategories.js';
import { archiveClosedTicketToForum } from '../services/ticketForumArchive.js';
import {
  createTicket,
  disableTicketAiAutomation,
  getFormFields,
  getTicketByChannel,
  addTicketMessage,
  closeTicket,
  reopenTicket,
  updateTicketStatus,
  getTicket,
  getTicketMessages,
  getLatestDiscordMessageId,
  dedupeTicketMessages,
  TICKET_STATUSES,
  isTicketTerminalStatus,
} from '../services/tickets.js';
import { serializeDiscordAttachments } from '../services/punishmentCases.js';
import { processTicketTerminalClose } from '../services/staffReputation.js';

function parseTicketAttachmentsJson(raw) {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function discordMessageToStoredContent(message) {
  let content = String(message.content || '').trim();
  if (message.embeds?.length) {
    const embedParts = [];
    for (const e of message.embeds) {
      const lines = [];
      if (e.title) lines.push(String(e.title));
      if (e.description) lines.push(String(e.description));
      if (e.fields?.length) {
        for (const f of e.fields) {
          lines.push(`**${f.name}:** ${f.value}`);
        }
      }
      if (lines.length) embedParts.push(lines.join('\n'));
    }
    const embedText = embedParts.join('\n\n').trim();
    if (embedText) content = content ? `${content}\n\n${embedText}` : embedText;
  }
  const attachCount = message.attachments?.size || 0;
  if (!content && attachCount) content = `[${attachCount} attachment(s)]`;
  return content;
}

function storeDiscordTicketMessage(db, ticket, message, client) {
  const attachmentsJson = serializeDiscordAttachments(message);
  const content = discordMessageToStoredContent(message);
  if (!content && !attachmentsJson) return;

  const authorType = classifyAuthorType(ticket, message, client.user?.id);
  const panelStaffName = message.webhookId
    ? message.author.username
    : null;
  addTicketMessage(db, {
    ticketId: ticket.id,
    authorType,
    authorName: message.member?.displayName || message.author.globalName || message.author.username,
    content,
    discordMessageId: message.id,
    authorDiscordId: message.author.id,
    panelStaffName,
    attachmentsJson,
    ts: message.createdTimestamp,
  });
  if (authorType !== 'opener' && authorType !== 'bot' && authorType !== 'staff') {
    disableTicketAiAutomation(
      db,
      ticket.id,
      message.member?.displayName || message.author.globalName || message.author.username || 'discord',
      'AI disabled after another participant replied in Discord'
    );
  }
}

const PANEL_MSG_KEY = 'discord_ticket_panel_message_id';

function setPanelMessageId(db, id) {
  setSetting(db, PANEL_MSG_KEY, id);
}

export function getTicketDiscordConfig(db) {
  const rows = db
    .prepare(`SELECT key, value FROM panel_settings WHERE key LIKE 'discord_ticket%'`)
    .all();
  const cfg = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return {
    enabled: cfg.discord_tickets_enabled === 'true',
    categoryId: cfg.discord_ticket_category_id || '',
    panelChannelId: cfg.discord_ticket_panel_channel_id || '',
    staffRoleId: cfg.discord_ticket_staff_role_id || '',
    panelMessageId: cfg.discord_ticket_panel_message_id || cfg[PANEL_MSG_KEY] || '',
    ticketStatuses: getTicketStatuses(db),
    statusCategoryMap: ticketStatusCategoryMapToEntries(getTicketStatusCategoryMap(db)),
  };
}

export function saveTicketDiscordConfig(db, {
  categoryId,
  panelChannelId,
  enabled,
  staffRoleId,
  statusCategoryMap,
}) {
  if (categoryId != null) setSetting(db, 'discord_ticket_category_id', categoryId);
  if (panelChannelId != null) setSetting(db, 'discord_ticket_panel_channel_id', panelChannelId);
  if (enabled != null) setSetting(db, 'discord_tickets_enabled', enabled ? 'true' : 'false');
  if (staffRoleId != null) setSetting(db, 'discord_ticket_staff_role_id', String(staffRoleId).trim());
  if (statusCategoryMap != null) {
    saveTicketStatusCategoryMap(db, statusCategoryMap, getTicketStatuses(db));
  }
}

function ticketChannelPermissions(guild, openerId, botId, staffRoleId) {
  const overwrites = [
    { id: guild.id, deny: [PermissionFlagsBits.ViewChannel] },
    {
      id: openerId,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.ReadMessageHistory,
        PermissionFlagsBits.AttachFiles,
        PermissionFlagsBits.EmbedLinks,
      ],
    },
    {
      id: botId,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.ReadMessageHistory,
        PermissionFlagsBits.ManageChannels,
        PermissionFlagsBits.ManageMessages,
      ],
    },
  ];
  if (staffRoleId) {
    overwrites.push({
      id: staffRoleId,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.ReadMessageHistory,
        PermissionFlagsBits.AttachFiles,
        PermissionFlagsBits.EmbedLinks,
        PermissionFlagsBits.ManageMessages,
      ],
    });
  }
  return overwrites;
}

/** Restore opener/staff/bot-only visibility (not category defaults). */
async function applyTicketChannelPermissions(client, db, channel, ticket) {
  if (!channel?.guild || !ticket?.opener_discord_id || !client.user?.id) return;
  const cfg = getTicketDiscordConfig(db);
  try {
    await channel.permissionOverwrites.set(
      ticketChannelPermissions(
        channel.guild,
        ticket.opener_discord_id,
        client.user.id,
        cfg.staffRoleId || null
      )
    );
  } catch (e) {
    console.warn('[Tickets] Channel permission restore:', e.message);
  }
}

/**
 * @param {import('discord.js').Client} client
 * @param {object} ctx
 */
export async function setupTicketPanel(client, ctx) {
  const { db } = ctx;
  const cfg = getTicketDiscordConfig(db);
  if (!cfg.panelChannelId || !client.isReady()) return null;

  const channel = await client.channels.fetch(cfg.panelChannelId).catch(() => null);
  if (!channel?.isTextBased()) throw new Error('Ticket panel channel not found');

  const embed = new EmbedBuilder()
    .setTitle('Normal Survival — Support')
    .setDescription(
      'Need help? Click **Open Ticket** below.\n\nStaff will respond as soon as possible. Please include your Minecraft username and a clear description of your issue.'
    )
    .setColor(0xe85d04)
    .setFooter({ text: 'play.normalsurvival.com' });

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('staffpanel_ticket_open')
      .setLabel('Open Ticket')
      .setStyle(ButtonStyle.Danger)
      .setEmoji('🎫')
  );

  let msg;
  if (cfg.panelMessageId) {
    msg = await channel.messages.fetch(cfg.panelMessageId).catch(() => null);
    if (msg) await msg.edit({ embeds: [embed], components: [row] });
  }
  if (!msg) {
    msg = await channel.send({ embeds: [embed], components: [row] });
    setPanelMessageId(db, msg.id);
  }
  return msg.id;
}

export async function syncTicketDiscordChannelName(client, ticket) {
  if (!ticket?.discord_channel_id || !client?.isReady()) return;
  const channel = await client.channels.fetch(ticket.discord_channel_id).catch(() => null);
  if (!channel?.isTextBased?.()) return;
  const name = buildTicketChannelName(ticket);
  if (channel.name === name) return;
  try {
    await channel.setName(name);
  } catch (e) {
    console.warn('[Tickets] Channel rename:', e.message);
  }
}

/** Rename channel and move to status category when configured in panel settings. */
export async function syncTicketDiscordChannel(client, db, ticket) {
  if (!ticket?.discord_channel_id || !client?.isReady()) return;
  const channel = await client.channels.fetch(ticket.discord_channel_id).catch(() => null);
  if (!channel?.isTextBased?.()) return;

  const name = buildTicketChannelName(ticket);
  if (channel.name !== name) {
    try {
      await channel.setName(name);
    } catch (e) {
      console.warn('[Tickets] Channel rename:', e.message);
    }
  }

  const categoryId = getCategoryIdForTicketStatus(db, ticket.status);
  if (categoryId && channel.parentId !== categoryId) {
    const parent = await client.channels.fetch(categoryId).catch(() => null);
    if (!parent || parent.type !== ChannelType.GuildCategory) {
      console.warn('[Tickets] Status category not found or not a category:', categoryId);
    } else {
      try {
        // lockPermissions: true copies the category's overwrites and removes ticket privacy.
        await channel.setParent(categoryId, { lockPermissions: false });
      } catch (e) {
        console.warn('[Tickets] Channel category move:', e.message);
      }
    }
  }

  await applyTicketChannelPermissions(client, db, channel, ticket);
}

function canManageTicketOnDiscord(interaction, cfg) {
  const member = interaction.member;
  if (!member) return false;
  if (member.permissions?.has(PermissionFlagsBits.ManageChannels)) return true;
  if (cfg.staffRoleId && member.roles?.cache?.has(cfg.staffRoleId)) return true;
  return false;
}

function classifyAuthorType(ticket, message, botUserId) {
  if (message.webhookId) return 'staff';
  if (message.author.id === ticket.opener_discord_id) return 'opener';
  if (message.author.bot && botUserId && message.author.id === botUserId) return 'bot';
  if (message.author.bot) return 'bot';
  return 'discord';
}

/**
 * Pull full channel history into ticket_messages (deduped by discord message id).
 */
/** Fetch only messages newer than the last stored Discord message id. */
export async function syncTicketMessagesIncremental(client, db, ticketId) {
  const ticket = getTicket(db, ticketId);
  if (!ticket?.discord_channel_id) return;

  const channel = await client.channels.fetch(ticket.discord_channel_id).catch(() => null);
  if (!channel?.isTextBased()) return;

  const afterId = getLatestDiscordMessageId(db, ticketId);
  if (!afterId) {
    await syncTicketMessagesFromDiscord(client, db, ticketId);
    return;
  }

  const batch = await channel.messages.fetch({ limit: 100, after: afterId });
  const sorted = [...batch.values()]
    .filter((m) => m.id !== afterId)
    .sort((a, b) => a.createdTimestamp - b.createdTimestamp);

  for (const message of sorted) {
    storeDiscordTicketMessage(db, ticket, message, client);
  }
}

async function fetchAllChannelMessages(channel) {
  const collected = [];
  let before;
  for (let i = 0; i < 20; i++) {
    const opts = { limit: 100 };
    if (before) opts.before = before;
    const batch = await channel.messages.fetch(opts);
    if (!batch.size) break;
    collected.push(...batch.values());
    before = batch.last()?.id;
    if (batch.size < 100) break;
  }
  return collected.sort((a, b) => a.createdTimestamp - b.createdTimestamp);
}

export async function syncTicketMessagesFromDiscord(client, db, ticketId) {
  const ticket = getTicket(db, ticketId);
  if (!ticket?.discord_channel_id) return;

  const channel = await client.channels.fetch(ticket.discord_channel_id).catch(() => null);
  if (!channel?.isTextBased()) return;

  const sorted = await fetchAllChannelMessages(channel);
  for (const message of sorted) {
    storeDiscordTicketMessage(db, ticket, message, client);
  }
}

/** Full Discord channel history → DB rows (used before forum archive). */
export async function pullTicketChannelHistory(client, db, ticketId) {
  const ticket = getTicket(db, ticketId);
  if (!ticket) return [];

  if (ticket.discord_channel_id && client?.isReady()) {
    const channel = await client.channels.fetch(ticket.discord_channel_id).catch(() => null);
    if (channel?.isTextBased()) {
      const sorted = await fetchAllChannelMessages(channel);
      for (const message of sorted) {
        storeDiscordTicketMessage(db, ticket, message, client);
      }
    }
  }

  return getTicketMessages(db, ticketId);
}

export function formatTicketMessagesForApi(messages, client) {
  const deduped = dedupeTicketMessages(messages);
  return deduped.map((m) => {
    let avatarUrl = null;
    let displayName = m.author_name;
    if (m.author_discord_id && client) {
      const user = client.users.cache.get(m.author_discord_id);
      if (user) {
        avatarUrl = avatarUrlForUser(user, 64);
        displayName = user.globalName || user.username;
      } else {
        avatarUrl = avatarUrlForUser({ id: m.author_discord_id, avatar: null }, 64);
      }
    }
    const panelStaff = m.panel_staff_name || null;
    if ((m.author_type === 'bot' || panelStaff) && client?.user) {
      avatarUrl = avatarUrlForUser(client.user, 64);
      displayName = client.user.globalName || client.user.username;
    }
    return {
      id: m.id,
      authorType: m.author_type,
      authorName: m.author_name,
      displayName,
      panelStaff,
      content: m.content,
      ts: m.ts,
      discordMessageId: m.discord_message_id,
      authorDiscordId: m.author_discord_id,
      avatarUrl,
      attachments: parseTicketAttachmentsJson(m.attachments_json),
    };
  });
}

/**
 * @param {import('discord.js').Client} client
 * @param {object} ctx
 */
export function registerTicketHandlers(client, ctx) {
  const { db } = ctx;

  client.on('interactionCreate', async (interaction) => {
    if (interaction.isChatInputCommand()) {
      const ticket = interaction.channel ? getTicketByChannel(db, interaction.channel.id) : null;
      const cfg = getTicketDiscordConfig(db);

      if (interaction.commandName === 'ticket') {
        if (!ticket) {
          return interaction.reply({
            content:
              'Use `/ticket status` **inside a ticket channel** (the private channel created for that ticket).',
            ephemeral: true,
          });
        }
        const sub = interaction.options.getSubcommand();
        if (sub === 'status') {
          if (!canManageTicketOnDiscord(interaction, cfg)) {
            return interaction.reply({
              content: 'You need the staff ticket role or **Manage Channels** to change status.',
              ephemeral: true,
            });
          }
          try {
            await interaction.deferReply();
            const newStatus = interaction.options.getString('status', true);
            const { ticket: updated, archive } = await setTicketStatusChannel(
              client,
              db,
              ticket.id,
              newStatus,
              interaction.user.username,
              undefined,
              { ctx, discordStaffId: interaction.user.id }
            );
            const channelNote = updated.discord_channel_id
              ? ` Channel renamed to \`${buildTicketChannelName(updated)}\`.`
              : '';
            return interaction.editReply({
              content: `Ticket **${updated.ticket_number}** is now **${updated.status}**.${channelNote}${formatTicketArchiveNote(archive)}`,
            });
          } catch (e) {
            console.warn('[Tickets] /ticket status:', e.message);
            const msg = { content: `Could not update status: ${e.message}` };
            if (interaction.deferred) return interaction.editReply(msg);
            return interaction.reply({ ...msg, ephemeral: true });
          }
        }
        return;
      }

      if (interaction.commandName === 'close') {
        if (!ticket) {
          return interaction.reply({
            content: 'Use `/close` inside a ticket channel.',
            ephemeral: true,
          });
        }
        if (isTicketTerminalStatus(ticket.status)) {
          return interaction.reply({ content: 'This ticket is already closed or resolved.', ephemeral: true });
        }
        try {
          await interaction.deferReply();
          const reason = interaction.options.getString('reason') || 'Closed via /close';
          const { ticket: updated, archive } = await setTicketStatusChannel(
            client,
            db,
            ticket.id,
            'closed',
            interaction.user.username,
            reason,
            { ctx, discordStaffId: interaction.user.id }
          );
          return interaction.editReply({
            content: `Ticket **${updated.ticket_number}** closed.${formatTicketArchiveNote(archive)}`,
          });
        } catch (e) {
          console.warn('[Tickets] /close:', e.message);
          const msg = { content: `Could not close ticket: ${e.message}` };
          if (interaction.deferred) return interaction.editReply(msg);
          return interaction.reply({ ...msg, ephemeral: true });
        }
      }

      if (interaction.commandName === 'reopen') {
        if (!ticket) {
          return interaction.reply({
            content: 'Use `/reopen` inside a ticket channel.',
            ephemeral: true,
          });
        }
        if (!isTicketTerminalStatus(ticket.status)) {
          return interaction.reply({ content: 'This ticket is not closed.', ephemeral: true });
        }
        try {
          await interaction.deferReply();
          await setTicketStatusChannel(client, db, ticket.id, 'open', interaction.user.username, 'Reopened', { ctx });
          return interaction.editReply({ content: `Ticket **${ticket.ticket_number}** reopened.` });
        } catch (e) {
          console.warn('[Tickets] /reopen:', e.message);
          const msg = { content: `Could not reopen ticket: ${e.message}` };
          if (interaction.deferred) return interaction.editReply(msg);
          return interaction.reply({ ...msg, ephemeral: true });
        }
      }

      return;
    }

    if (interaction.isButton() && interaction.customId === 'staffpanel_ticket_open') {
      const fields = getFormFields(db).slice(0, 5);
      if (fields.length === 0) {
        return interaction.reply({ content: 'Ticket form not configured.', ephemeral: true });
      }
      const modal = new ModalBuilder()
        .setCustomId('staffpanel_ticket_modal')
        .setTitle('Open a support ticket');
      for (const f of fields) {
        const input = new TextInputBuilder()
          .setCustomId(`f_${f.field_key}`)
          .setLabel(f.label.slice(0, 45))
          .setStyle(f.field_type === 'paragraph' ? TextInputStyle.Paragraph : TextInputStyle.Short)
          .setRequired(!!f.required);
        modal.addComponents(new ActionRowBuilder().addComponents(input));
      }
      return interaction.showModal(modal);
    }

    if (interaction.isModalSubmit() && interaction.customId === 'staffpanel_ticket_modal') {
      await interaction.deferReply({ ephemeral: true });
      const cfg = getTicketDiscordConfig(db);
      if (!cfg.categoryId) {
        return interaction.editReply({ content: 'Ticket category not configured by staff.' });
      }

      const formData = {};
      for (const f of getFormFields(db)) {
        try {
          formData[f.field_key] = interaction.fields.getTextInputValue(`f_${f.field_key}`);
        } catch {
          /* optional */
        }
      }

      const opener = interaction.user;
      const mcName = formData.minecraft_username || formData.mc_username || opener.username;
      const subject =
        (formData.issue || formData.subject || 'Support request').slice(0, 80) || 'Support request';

      const guild = interaction.guild;
      const category = await guild.channels.fetch(cfg.categoryId).catch(() => null);
      if (!category) {
        return interaction.editReply({ content: 'Ticket category channel is invalid.' });
      }

      const formLines = Object.entries(formData)
        .map(([k, v]) => `**${k}:** ${v}`)
        .join('\n');

      const { getTicketAiDefaultSettings } = await import('../services/ticketAutoReply.js');
      const aiDefaults = getTicketAiDefaultSettings(db);
      const ticketNumber = nextTicketNumber(db);
      const channelName = buildTicketChannelName({
        ticket_number: ticketNumber,
        opener_mc_name: mcName,
        opener_name: opener.globalName || opener.username,
        status: 'open',
      });

      const ticketChannel = await guild.channels.create({
        name: channelName,
        type: ChannelType.GuildText,
        parent: category.id,
        permissionOverwrites: ticketChannelPermissions(
          guild,
          opener.id,
          client.user.id,
          cfg.staffRoleId || null
        ),
      });

      const ticket = createTicket(db, {
        ticketNumber,
        openerName: opener.globalName || opener.username,
        openerDiscordId: opener.id,
        openerMcName: mcName,
        subject,
        discordChannelId: ticketChannel.id,
        formData,
        initialMessage: formLines,
        aiAutoReplyEnabled: aiDefaults.aiAutoReplyEnabled,
        aiAutoReplyKeepResponding: aiDefaults.aiAutoReplyKeepResponding,
      });

      const embed = new EmbedBuilder()
        .setTitle(`Ticket ${ticket.ticket_number}`)
        .setDescription(formLines)
        .setColor(0xe85d04)
        .addFields(
          { name: 'Opened by', value: `<@${opener.id}>`, inline: true },
          { name: 'Status', value: 'open', inline: true }
        );

      let welcome;
      try {
        welcome = await ticketChannel.send({ content: `<@${opener.id}>`, embeds: [embed] });
      } catch (e) {
        console.error('[Tickets] Welcome embed failed:', e.message);
        throw new Error('Ticket channel created but the bot could not post the welcome message. Check Send Messages permission.');
      }

      addTicketMessage(db, {
        ticketId: ticket.id,
        authorType: 'bot',
        authorName: client.user.username,
        content: formLines,
        discordMessageId: welcome.id,
        authorDiscordId: client.user.id,
        ts: welcome.createdTimestamp,
      });
      persistTicketsDb(db);

      await interaction.editReply({
        content: `Your ticket **${ticket.ticket_number}** was created: <#${ticketChannel.id}>`,
      });

      setImmediate(async () => {
        try {
          const { sendTicketAutoReply, sendTicketAiAutoReply } = await import('../services/ticketAutoReply.js');
          await sendTicketAutoReply(client, db, ticket);
          const fresh = getTicket(db, ticket.id);
          if (fresh?.ai_auto_reply_enabled) {
            await sendTicketAiAutoReply(client, db, fresh);
          }
        } catch (e) {
          console.warn('[Discord] Ticket auto-reply:', e?.message || e);
        }
      });
      return;
    }
  });

  client.on('typingStart', (typing) => {
    try {
      if (!typing.guild || typing.user.id === client.user.id) return;
      const ticket = getTicketByChannel(db, typing.channel.id);
      if (!ticket || typing.user.id === ticket.opener_discord_id) return;
      if (!ticket.ai_auto_reply_enabled && !ticket.ai_auto_reply_keep_responding) return;
      disableTicketAiAutomation(
        db,
        ticket.id,
        typing.member?.displayName || typing.user.globalName || typing.user.username || 'discord',
        'AI disabled because another participant started typing'
      );
    } catch (e) {
      console.warn('[Discord] Ticket typingStart:', e?.message || e);
    }
  });

  client.on('messageCreate', async (message) => {
    try {
      if (!message.guild || message.author.id === client.user.id) return;
      const ticket = getTicketByChannel(db, message.channel.id);
      if (!ticket) return;

      storeDiscordTicketMessage(db, ticket, message, client);
      const fresh = getTicket(db, ticket.id);
      if (message.author.id === fresh.opener_discord_id && fresh.ai_auto_reply_enabled) {
        try {
          const { sendTicketAiAutoReply } = await import('../services/ticketAutoReply.js');
          await sendTicketAiAutoReply(client, db, fresh);
        } catch (e) {
          console.warn('[Discord] Ticket AI auto-response:', e?.message || e);
        }
      }
    } catch (e) {
      console.warn('[Discord] Ticket messageCreate:', e?.message || e);
    }
  });
}

function panelFilesToDiscord(files) {
  return validateDiscordUploadFiles(files).map((f) => {
    const name = (f.originalname || f.name || 'attachment').replace(/[^\w.\- ()[\]]+/g, '_').slice(0, 200);
    return new AttachmentBuilder(f.buffer, { name: name || 'attachment' });
  });
}

/** Send as the bot — plain message (no staff embed). Returns Discord message id. */
export async function sendTicketReplyToDiscord(
  client,
  db,
  ticketId,
  staffUsername,
  content,
  staffId = null,
  uploadFiles = []
) {
  const ticket = getTicket(db, ticketId);
  if (!ticket?.discord_channel_id) throw new Error('No Discord channel for this ticket');
  if (isTicketTerminalStatus(ticket.status)) throw new Error('Ticket is closed or resolved');

  const channel = await client.channels.fetch(ticket.discord_channel_id).catch(() => null);
  if (!channel?.isTextBased()) throw new Error('Discord channel unavailable');

  const text = String(content || '').trim().slice(0, 2000);
  const files = panelFilesToDiscord(uploadFiles);
  if (!text && !files.length) throw new Error('Message or attachment required');

  const payload = { files: files.length ? files : undefined };
  if (text) payload.content = text;

  const msg = await channel.send(payload);
  const attachmentsJson = serializeDiscordAttachments(msg);
  const stored =
    text || (files.length ? `[${files.length} attachment(s)]` : '');
  addTicketMessage(db, {
    ticketId,
    authorType: 'bot',
    authorName: client.user?.username || 'Bot',
    content: stored.slice(0, 4000),
    discordMessageId: msg.id,
    authorDiscordId: client.user?.id,
    panelStaffName: staffUsername,
    attachmentsJson,
    staffId,
    ts: msg.createdTimestamp,
  });
  disableTicketAiAutomation(
    db,
    ticketId,
    staffUsername,
    'AI disabled after staff replied from the panel'
  );
  return msg.id;
}

export async function setTicketStatusChannel(client, db, ticketId, status, staffUsername, detail, options = {}) {
  const ticket = getTicket(db, ticketId);
  if (!ticket) throw new Error('Ticket not found');

  const prev = ticket.status;
  const channelIdBeforeClose = ticket.discord_channel_id;
  const updated = updateTicketStatus(db, ticketId, status, staffUsername, detail);

  let repReferral = null;
  if (options.ctx) {
    try {
      repReferral = await processTicketTerminalClose(options.ctx, {
        ticketId,
        previousStatus: prev,
        staffUsername,
        staffId: options.staffId || null,
        discordUserId: options.discordStaffId || null,
        requestRep: options.requestStaffRep !== false,
        discordChannelId: channelIdBeforeClose,
      });
    } catch (e) {
      console.warn('[Reputation] Referral issue failed:', e.message);
    }
  }

  if (ticket.discord_channel_id) {
    const channel = await client.channels.fetch(ticket.discord_channel_id).catch(() => null);
    if (channel?.isTextBased()) {
      await syncTicketDiscordChannel(client, db, updated);
      if (status === 'closed' && prev !== 'closed') {
        await channel.send({
          content: `🔒 **Ticket closed** — ${detail || 'Closed'}\nBy **${staffUsername}**`,
        });
      } else if (status === 'resolved' && prev !== 'resolved') {
        await channel.send({
          content: `✅ **Ticket resolved** — ${detail || 'Resolved'}\nBy **${staffUsername}**`,
        });
      } else if (isTicketTerminalStatus(prev) && !isTicketTerminalStatus(status)) {
        await channel.send({
          content: `🔓 **Ticket reopened** (${status}) by **${staffUsername}**`,
        });
      } else if (prev !== status) {
        await channel.send({
          content: `📋 **Status updated** to **${status}** by **${staffUsername}**`,
        });
      }
    }
  }

  let archive = null;
  const fresh = getTicket(db, ticketId);
  if (isTicketTerminalStatus(status) && !fresh.discord_archive_thread_id) {
    try {
      archive = await archiveClosedTicketToForum(client, db, ticketId, {
        staffUsername,
        detail,
        status,
      });
    } catch (e) {
      archive = { error: String(e?.message || e) };
      console.warn('[Tickets] Archive to forum:', archive.error);
    }
  } else if (fresh.discord_archive_thread_id) {
    archive = { threadId: fresh.discord_archive_thread_id, existing: true };
  }

  return { ticket: getTicket(db, ticketId), archive, repReferral };
}

function formatTicketArchiveNote(archive) {
  if (!archive) return '';
  if (archive.error) return `\n⚠️ Forum archive failed: ${archive.error}`;
  if (archive.skipped) {
    return archive.reason
      ? `\n⚠️ ${archive.reason}`
      : '\n⚠️ Forum archive skipped (configure archive forum in Settings)';
  }
  if (archive.threadId) {
    const countNote =
      archive.postedCount != null && archive.messageCount != null
        ? ` · ${archive.postedCount}/${archive.messageCount} messages logged`
        : '';
    return archive.existing
      ? `\n📁 Already archived: <#${archive.threadId}>`
      : `\n📁 Archived to forum: <#${archive.threadId}>${countNote}`;
  }
  return '';
}

export async function closeTicketChannel(client, db, ticketId, staffUsername, reason, options = {}) {
  const { ticket } = await setTicketStatusChannel(
    client,
    db,
    ticketId,
    'closed',
    staffUsername,
    reason,
    options
  );
  return ticket;
}

export async function reopenTicketChannel(client, db, ticketId, staffUsername, options = {}) {
  const { ticket } = await setTicketStatusChannel(
    client,
    db,
    ticketId,
    'open',
    staffUsername,
    'Ticket reopened',
    options
  );
  return ticket;
}

export async function closeTicketDiscord(client, db, ticketId, staffUsername, reason, options = {}) {
  return closeTicketChannel(client, db, ticketId, staffUsername, reason, options);
}
