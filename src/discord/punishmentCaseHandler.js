import { AttachmentBuilder, ChannelType, ThreadAutoArchiveDuration } from 'discord.js';
import { validateDiscordUploadFiles } from './discordUploadLimits.js';
import { avatarUrlForUser, avatarUrlForId } from './discordAvatars.js';
import { resolveMemberDisplayRole } from './discordGuildRoles.js';
import { getPunishmentForumConfig } from './punishmentForumSync.js';
import { applyCaseTagsToDiscordThread, resolveRequiredForumTagIds, syncCaseFromThreadTagsByCaseId } from '../services/punishmentForumTags.js';
import { getStaffById, getStaffByUsername, resolveStaffForIngame } from '../staffStore.js';
import {
  getCaseByThreadId,
  getCaseByPunishmentUid,
  getLatestDiscordMessageId,
  getPunishmentCase,
  getCaseMessagesSince,
  addCaseMessage,
  addCaseMessageFromDiscord,
  createCaseFromDiscordThread,
  createCaseFromForumThread,
  linkCaseToDiscordThread,
  linkPunishmentMetadataToCase,
  deletePunishmentCase,
  resolveDiscordAuthor,
  resolveStaffDisplayFromDiscordId,
  serializeDiscordAttachments,
  parseDiscordThreadId,
  resolveInitialCaseStatus,
} from '../services/punishmentCases.js';

function resolveCaseAuthorDiscordId(db, caseRow, staffCache = new Map()) {
  const creator = caseRow.discord_creator_id ? String(caseRow.discord_creator_id).trim() : '';
  if (creator) return creator;
  const uname = caseRow.staff_username;
  if (!uname) return null;
  if (!staffCache.has(uname)) {
    staffCache.set(uname, getStaffByUsername(db, uname));
  }
  const staff = staffCache.get(uname);
  const sid = staff?.discord_id ? String(staff.discord_id).trim() : '';
  return sid || null;
}

function resolveCaseStaff(db, caseRow, meta = {}, staffCache = new Map()) {
  if (meta.staff?.discord_id) return meta.staff;
  const uname = meta.staffUsername || caseRow.staff_username;
  if (!uname) return null;
  if (staffCache.has(uname)) return staffCache.get(uname);
  const staff = getStaffByUsername(db, uname) || resolveStaffForIngame(db, { staffUsername: uname });
  staffCache.set(uname, staff);
  return staff;
}

/** Staff / thread creator Discord avatar for completed punishment case list items. */
export async function resolveCaseAuthorAvatarUrl(db, client, caseRow, size = 40, staffCache = new Map()) {
  const discordId = resolveCaseAuthorDiscordId(db, caseRow, staffCache);
  if (!discordId) return null;
  if (client?.isReady()) {
    let user = client.users.cache.get(discordId);
    if (!user) user = await client.users.fetch(discordId).catch(() => null);
    if (user) return avatarUrlForUser(user, size);
  }
  return avatarUrlForId(discordId, null, size);
}

export async function enrichPunishmentCasesForApi(db, client, cases, size = 40) {
  const staffCache = new Map();
  const out = [];
  for (const c of cases) {
    const authorAvatarUrl = await resolveCaseAuthorAvatarUrl(db, client, c, size, staffCache);
    out.push({ ...c, authorAvatarUrl });
  }
  return out;
}

async function getCaseThreadWebhook(client, thread) {
  try {
    const hooks = await thread.fetchWebhooks();
    const existing = hooks.find((h) => h.owner?.id === client.user?.id);
    if (existing) return existing;
  } catch {
    /* fetchWebhooks can fail without Manage Webhooks; createWebhook may still work */
  }
  return thread.createWebhook({ name: 'Staff Panel Bridge' });
}

function panelAuthorLabel(staff, discordUser) {
  if (discordUser) {
    const dn = discordUser.globalName || discordUser.username;
    return `${staff.username} (${dn})`;
  }
  return staff.username;
}

function buildPunishmentThreadMeta(meta, caseId = null) {
  const playerName = meta.playerName || 'Unknown';
  const type = meta.type || 'punishment';
  const reason = meta.reason || '—';
  const staffUsername = meta.staffUsername || 'Staff';
  const threadName =
    `${playerName} — ${String(type).toUpperCase()}`.replace(/[^\w\s\-–—]/g, '').trim().slice(0, 100) ||
    (caseId ? `case-${caseId}` : 'punishment');
  const caseRef = caseId ? `Case #${caseId}` : 'Staff Panel';
  const starter = [
    `**${String(type).toUpperCase()}** against **${playerName}**`,
    `**Staff:** ${staffUsername}`,
    `**Reason:** ${reason}`,
    `${caseRef} · Punishment record`,
  ].join('\n');
  return { playerName, type, reason, staffUsername, threadName, starter };
}

async function createDiscordPunishmentThread(client, db, parent, meta, caseRow = null) {
  const active = meta.active !== false && meta.active !== 0;
  const status = meta.status || resolveInitialCaseStatus(meta.type, active);
  const appliedTags = resolveRequiredForumTagIds(db, status, meta.type, parent);
  const { threadName, starter } = buildPunishmentThreadMeta(meta, caseRow?.id);

  if (
    (parent.type === ChannelType.GuildForum || parent.type === ChannelType.GuildMedia) &&
    !appliedTags.length
  ) {
    throw new Error(
      'This forum channel requires tags on new posts. Map punishment types or statuses to forum tags in Settings → Discord punishment forum.'
    );
  }

  let thread;
  if (parent.type === ChannelType.GuildForum || parent.type === ChannelType.GuildMedia) {
    const opts = {
      name: threadName,
      message: { content: starter.slice(0, 2000) },
    };
    if (appliedTags.length) opts.appliedTags = appliedTags;
    thread = await parent.threads.create(opts);
  } else if (parent.isTextBased?.()) {
    const msg = await parent.send(starter.slice(0, 2000));
    thread = await msg.startThread({
      name: threadName.slice(0, 100),
      autoArchiveDuration: ThreadAutoArchiveDuration.OneWeek,
    });
    if (appliedTags.length) {
      await thread.setAppliedTags(appliedTags).catch((e) => {
        console.warn('[Punishment cases] Thread tags:', e.message);
      });
    }
  } else {
    throw new Error('Configured punishment channel is not a forum or text channel');
  }

  return { thread, status };
}

/**
 * Create a Discord forum thread first, then import it as the panel punishment case.
 * Single source of truth: Discord thread → panel case (messages synced from Discord).
 */
export async function createPunishmentForumCase(client, db, meta) {
  if (!client?.isReady()) return null;

  const cfg = getPunishmentForumConfig(db);
  if (!cfg.channelId) return null;

  if (meta.punishmentUid) {
    const existing = getCaseByPunishmentUid(db, meta.punishmentUid);
    if (existing?.discord_thread_id) {
      return { caseId: existing.id, threadId: existing.discord_thread_id, existing: true };
    }
    if (existing && !existing.discord_thread_id) {
      const threadId = await ensureDiscordThreadForCase(client, db, existing.id, meta);
      return { caseId: existing.id, threadId, existing: true };
    }
  }

  const parent = await client.channels.fetch(cfg.channelId).catch(() => null);
  if (!parent) return null;

  const staff =
    meta.staff || resolveCaseStaff(db, { staff_username: meta.staffUsername }, meta);

  const { thread, status } = await createDiscordPunishmentThread(client, db, parent, meta);

  let caseId;
  let existing = false;
  const imported = getCaseByThreadId(db, thread.id);
  if (imported) {
    linkPunishmentMetadataToCase(db, imported.id, meta);
    caseId = imported.id;
    existing = true;
  } else {
    try {
      const created = createCaseFromForumThread(db, {
        punishmentUid: meta.punishmentUid,
        punishmentId: meta.punishmentId,
        playerUuid: meta.playerUuid,
        playerName: meta.playerName,
        type: meta.type,
        reason: meta.reason,
        staffUsername: meta.staffUsername,
        serverId: meta.serverId,
        expiresAt: meta.expiresAt,
        active: meta.active !== false && meta.active !== 0,
        source: meta.source || 'discord',
        status,
        threadId: thread.id,
        guildId: thread.guildId,
        parentChannelId: thread.parentId,
        creatorDiscordId: staff?.discord_id || null,
      });
      caseId = created.caseId;
      existing = created.existing;
    } catch (e) {
      const raced = getCaseByThreadId(db, thread.id);
      if (!raced || !String(e.message).includes('UNIQUE')) throw e;
      linkPunishmentMetadataToCase(db, raced.id, meta);
      caseId = raced.id;
      existing = true;
    }
  }

  await syncCaseMessagesFromDiscord(client, db, caseId);
  syncCaseFromThreadTagsByCaseId(db, caseId, thread);

  return { caseId, threadId: thread.id, existing };
}

/**
 * Create a forum/thread for an existing panel case when a parent channel is configured.
 */
export async function ensureDiscordThreadForCase(client, db, caseId, meta) {
  const caseRow = db.prepare('SELECT * FROM punishment_cases WHERE id = ?').get(caseId);
  if (!caseRow || caseRow.discord_thread_id) return caseRow?.discord_thread_id || null;

  const cfg = getPunishmentForumConfig(db);
  if (!cfg.channelId) return null;

  const parent = await client.channels.fetch(cfg.channelId).catch(() => null);
  if (!parent) return null;

  const mergedMeta = {
    playerName: meta.playerName || caseRow.player_name,
    type: meta.type || caseRow.type,
    reason: meta.reason || caseRow.reason,
    staffUsername: meta.staffUsername || caseRow.staff_username,
    active: caseRow.active,
    status: caseRow.status,
  };

  const { thread } = await createDiscordPunishmentThread(client, db, parent, mergedMeta, caseRow);

  linkCaseToDiscordThread(db, caseId, {
    threadId: thread.id,
    guildId: thread.guildId,
    parentChannelId: thread.parentId,
    creatorDiscordId: resolveCaseStaff(db, caseRow, meta)?.discord_id || meta.staff?.discord_id || null,
  });

  await syncCaseMessagesFromDiscord(client, db, caseId);
  syncCaseFromThreadTagsByCaseId(db, caseId, thread);

  return thread.id;
}

/**
 * Post a panel message to the linked Discord thread (webhook = staff name/avatar).
 */
function panelFilesToDiscord(files) {
  return validateDiscordUploadFiles(files).map((f) => {
    const name = (f.originalname || f.name || 'attachment').replace(/[^\w.\- ()[\]]+/g, '_').slice(0, 200);
    return new AttachmentBuilder(f.buffer, { name: name || 'attachment' });
  });
}

export async function sendCasePanelMessageToDiscord(
  client,
  db,
  caseId,
  staff,
  content,
  messageType = 'proof',
  uploadFiles = []
) {
  const text = String(content || '').trim().slice(0, 4000);
  const files = panelFilesToDiscord(uploadFiles);
  if (!text && !files.length) throw new Error('Message or attachment required');

  const freshStaff = (staff?.id ? getStaffById(db, staff.id) : null) || staff;
  const discordId = freshStaff?.discord_id ? String(freshStaff.discord_id).trim() : '';

  let caseRow = db.prepare('SELECT * FROM punishment_cases WHERE id = ?').get(caseId);
  if (!caseRow) throw new Error('Case not found');

  if (!caseRow.discord_thread_id) {
    const threadId = await ensureDiscordThreadForCase(client, db, caseId, {
      playerName: caseRow.player_name,
      type: caseRow.type,
      reason: caseRow.reason,
      staffUsername: freshStaff.username,
      staff: freshStaff,
    });
    if (!threadId) {
      throw new Error(
        'No Discord thread for this case. Set **Discord punishment forum** channel ID in Settings and ensure the bot can create threads there.'
      );
    }
    caseRow = db.prepare('SELECT * FROM punishment_cases WHERE id = ?').get(caseId);
  }

  const thread = await client.channels.fetch(caseRow.discord_thread_id).catch(() => null);
  if (!thread?.isTextBased()) {
    throw new Error('Discord thread not found or not accessible. Check bot permissions in that channel.');
  }

  let discordUser = null;
  if (discordId) {
    discordUser = await client.users.fetch(discordId).catch(() => null);
  }

  const displayName = discordUser
    ? discordUser.globalName || discordUser.username
    : freshStaff.username;

  const hookPayload = {
    username: displayName.slice(0, 80),
    avatarURL: discordUser ? avatarUrlForUser(discordUser, 128) : undefined,
    files: files.length ? files : undefined,
  };
  if (text) hookPayload.content = text.slice(0, 2000);

  let sent;
  try {
    const hook = await getCaseThreadWebhook(client, thread);
    sent = await hook.send(hookPayload);
  } catch (hookErr) {
    const fallbackFiles = panelFilesToDiscord(uploadFiles);
    const fallbackText = text
      ? `**${displayName}:** ${text}`.slice(0, 2000)
      : fallbackFiles.length
        ? `**${displayName}** shared ${fallbackFiles.length} file(s)`
        : undefined;
    sent = await thread.send({
      content: fallbackText,
      files: fallbackFiles.length ? fallbackFiles : undefined,
    });
  }

  if (files.length && (!sent.attachments?.size || sent.attachments.size < files.length)) {
    sent = await thread.messages.fetch(sent.id).catch(() => sent);
  }

  const attachmentsJson = serializeDiscordAttachments(sent);
  const storedContent =
    text || (files.length ? `[${files.length} attachment(s)]` : '');

  addCaseMessageFromDiscord(db, {
    caseId,
    authorUsername: panelAuthorLabel(freshStaff, discordUser),
    authorRole: freshStaff.group_slug || 'staff',
    messageType,
    content: storedContent,
    discordMessageId: sent.id,
    authorDiscordId: discordId || null,
    attachmentsJson,
    createdAt: sent.createdTimestamp,
  });

  return {
    discordMessageId: sent.id,
    localOnly: false,
    usedDiscordIdentity: !!discordUser,
    displayName,
  };
}

/**
 * Delete linked Discord thread (if any) and remove the case from the panel.
 * @param {object} opts
 * @param {boolean} opts.force — panel only; skip Discord (thread may remain)
 */
export async function deletePunishmentCaseFromPanel(client, db, caseId, { deleteDiscord = true, force = false } = {}) {
  const caseRow = db.prepare('SELECT * FROM punishment_cases WHERE id = ?').get(caseId);
  if (!caseRow) throw new Error('Case not found');

  const hadDiscordThread = !!caseRow.discord_thread_id;
  let discordDeleted = false;
  let discordAlreadyGone = false;
  let discordSkipped = false;

  const tryDiscord = !force && deleteDiscord && hadDiscordThread;

  if (tryDiscord) {
    if (!client?.isReady()) {
      throw new Error('Discord bot is not connected — cannot delete the thread. Use force delete to remove the panel case only.');
    }
    const thread = await client.channels.fetch(caseRow.discord_thread_id).catch(() => null);
    if (thread?.isThread?.()) {
      try {
        await thread.delete();
        discordDeleted = true;
      } catch (e) {
        const msg = String(e.message || e);
        if (msg.includes('Missing Access') || msg.includes('Missing Permissions')) {
          throw new Error(
            'Could not delete Discord thread. The bot needs **Manage Threads** (and access to the channel). Use **Force delete** to remove this case from the panel only.'
          );
        }
        throw new Error(`Could not delete Discord thread: ${msg}`);
      }
    } else {
      discordAlreadyGone = true;
    }
  } else if (force && hadDiscordThread) {
    discordSkipped = true;
  }

  if (!deletePunishmentCase(db, caseId)) {
    throw new Error('Case not found');
  }

  return {
    discordDeleted,
    discordAlreadyGone,
    discordSkipped,
    panelOnly: force,
    hadDiscordThread,
  };
}

function messagePayload(message) {
  const attachmentsJson = serializeDiscordAttachments(message);
  const content = message.content?.trim() || '';
  if (!content && !attachmentsJson) return null;
  return {
    content: content || '',
    attachmentsJson,
  };
}

async function ingestDiscordMessage(db, caseRow, message, client) {
  const payload = messagePayload(message);
  if (!payload) return;

  const author = resolveDiscordAuthor(db, message.author, message.member);
  addCaseMessageFromDiscord(db, {
    caseId: caseRow.id,
    authorUsername: author.authorUsername,
    authorRole: author.authorRole,
    messageType: author.messageType,
    content: payload.content,
    discordMessageId: message.id,
    authorDiscordId: message.author.id,
    attachmentsJson: payload.attachmentsJson,
    createdAt: message.createdTimestamp,
  });

  if (client && message.author.id) {
    await client.users.fetch(message.author.id).catch(() => null);
  }
}

export async function syncCaseMessagesFromDiscord(client, db, caseId) {
  const data = getPunishmentCase(db, caseId);
  if (!data?.case?.discord_thread_id) return;

  const channel = await client.channels.fetch(data.case.discord_thread_id).catch(() => null);
  if (!channel?.isTextBased()) return;

  if (channel.isThread?.()) {
    const starter = await channel.fetchStarterMessage().catch(() => null);
    if (starter) {
      await ingestDiscordMessage(db, data.case, starter, client);
    }
  }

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

  const sorted = collected.sort((a, b) => a.createdTimestamp - b.createdTimestamp);
  for (const message of sorted) {
    if (message.author.id === client.user?.id) continue;
    await ingestDiscordMessage(db, data.case, message, client);
  }
}

export async function syncCaseMessagesIncremental(client, db, caseId) {
  const data = getPunishmentCase(db, caseId);
  if (!data?.case?.discord_thread_id) return;

  const channel = await client.channels.fetch(data.case.discord_thread_id).catch(() => null);
  if (!channel?.isTextBased()) return;

  const afterId = getLatestDiscordMessageId(db, caseId);
  if (!afterId) {
    await syncCaseMessagesFromDiscord(client, db, caseId);
    return;
  }

  const batch = await channel.messages.fetch({ limit: 100, after: afterId });
  const sorted = [...batch.values()]
    .filter((m) => m.id !== afterId)
    .sort((a, b) => a.createdTimestamp - b.createdTimestamp);

  for (const message of sorted) {
    if (message.author.id === client.user?.id) continue;
    await ingestDiscordMessage(db, data.case, message, client);
  }
}

export async function formatCaseMessagesForApi(messages, client, guildId = null) {
  const discordAuthors = [
    ...new Set(
      messages
        .filter((m) => m.message_type === 'discord' && m.author_discord_id)
        .map((m) => m.author_discord_id)
    ),
  ];

  const roleByUser = new Map();
  if (client && guildId) {
    await Promise.all(
      discordAuthors.map(async (uid) => {
        const role = await resolveMemberDisplayRole(client, guildId, uid);
        if (role) roleByUser.set(uid, role);
      })
    );
  }

  return messages.map((m) => {
    let avatarUrl = null;
    let attachments = [];
    if (m.attachments_json) {
      try {
        attachments = JSON.parse(m.attachments_json);
      } catch {
        attachments = [];
      }
    }
    if (m.author_discord_id && client) {
      const user = client.users.cache.get(m.author_discord_id);
      if (user) avatarUrl = avatarUrlForUser(user, 64);
      else avatarUrl = avatarUrlForUser({ id: m.author_discord_id, avatar: null }, 64);
    }

    const isDiscord = m.message_type === 'discord';
    const staffLinked = isDiscord && m.author_role && m.author_role !== 'discord';
    const guildRole =
      isDiscord && !staffLinked && m.author_discord_id ? roleByUser.get(m.author_discord_id) : null;

    return {
      id: m.id,
      authorUsername: m.author_username,
      authorRole: staffLinked ? m.author_role : m.author_role,
      messageType: m.message_type,
      content: m.content,
      createdAt: m.created_at,
      discordMessageId: m.discord_message_id,
      authorDiscordId: m.author_discord_id,
      avatarUrl,
      attachments,
      discordRoleName: guildRole?.name || null,
      discordRoleColor: guildRole?.color || null,
    };
  });
}

async function resolveThreadCreator(client, thread) {
  let creatorId = thread.ownerId || null;
  if (!creatorId) {
    const starter = await thread.fetchStarterMessage().catch(() => null);
    creatorId = starter?.author?.id || null;
  }
  const creatorUser = creatorId ? await client.users.fetch(creatorId).catch(() => null) : null;
  return { creatorId, creatorUser };
}

function inferPlayerNameFromThread(thread, starterMessage, override) {
  if (override) return String(override).trim().slice(0, 64);
  const name = thread.name?.replace(/^[\W_]+/, '').trim();
  if (name && name.length >= 2) return name.slice(0, 64);
  if (starterMessage?.content) {
    const first = starterMessage.content.split('\n')[0].trim();
    if (first.length >= 2 && first.length <= 64) return first;
  }
  return 'Unknown player';
}

/**
 * Link a Discord thread to a new or existing punishment case and sync messages.
 */
export async function linkDiscordThread(client, db, threadIdInput, opts = {}) {
  const threadId = parseDiscordThreadId(threadIdInput) || threadIdInput;
  if (!threadId) throw new Error('Invalid Discord thread ID or URL');

  const channel = await client.channels.fetch(threadId).catch(() => null);
  if (!channel?.isThread?.()) throw new Error('Channel is not a Discord thread');

  const existing = getCaseByThreadId(db, threadId);
  if (existing) {
    if (opts.caseId && existing.id !== Number(opts.caseId)) {
      throw new Error(`Thread already linked to case #${existing.id}`);
    }
    if (!opts.lightScan) {
      await syncCaseMessagesFromDiscord(client, db, existing.id);
    }
    syncCaseFromThreadTagsByCaseId(db, existing.id, channel);
    const refreshed = db.prepare('SELECT * FROM punishment_cases WHERE id = ?').get(existing.id);
    return { case: refreshed || existing, created: false };
  }

  const { creatorId, creatorUser } = await resolveThreadCreator(client, channel);
  const starter = await channel.fetchStarterMessage().catch(() => null);
  const staffUsername = creatorUser
    ? resolveStaffDisplayFromDiscordId(db, client, creatorId)
    : 'Discord';

  let caseId = opts.caseId ? Number(opts.caseId) : null;
  let caseRow;

  if (caseId) {
    caseRow = db.prepare('SELECT * FROM punishment_cases WHERE id = ?').get(caseId);
    if (!caseRow) throw new Error('Case not found');
    linkCaseToDiscordThread(db, caseId, {
      threadId: channel.id,
      guildId: channel.guildId,
      parentChannelId: channel.parentId,
      creatorDiscordId: creatorId,
    });
    caseRow = db.prepare('SELECT * FROM punishment_cases WHERE id = ?').get(caseId);
  } else {
    const created = createCaseFromDiscordThread(db, {
      threadId: channel.id,
      guildId: channel.guildId,
      parentChannelId: channel.parentId,
      creatorDiscordId: creatorId,
      playerName: inferPlayerNameFromThread(channel, starter, opts.playerName),
      reason: opts.reason || starter?.content?.slice(0, 500) || channel.name || 'Discord thread',
      staffUsername,
    });
    caseId = created.caseId;
    caseRow = db.prepare('SELECT * FROM punishment_cases WHERE id = ?').get(caseId);
  }

  await syncCaseMessagesFromDiscord(client, db, caseId);
  syncCaseFromThreadTagsByCaseId(db, caseId, channel);
  caseRow = db.prepare('SELECT * FROM punishment_cases WHERE id = ?').get(caseId);
  return { case: caseRow, created: !opts.caseId };
}

/**
 * @param {import('discord.js').Client} client
 * @param {object} ctx
 */
export function registerPunishmentCaseHandlers(client, ctx) {
  const { db } = ctx;

  client.on('messageCreate', async (message) => {
    if (!message.guild || message.author.id === client.user?.id) return;
    if (message.webhookId) return;
    const channel = message.channel;
    if (!channel.isThread?.()) return;

    const caseRow = getCaseByThreadId(db, channel.id);
    if (!caseRow) return;

    try {
      await ingestDiscordMessage(db, caseRow, message, client);
    } catch (e) {
      console.warn('[Punishment cases] messageCreate:', e.message);
    }
  });

  client.on('interactionCreate', async (interaction) => {
    if (!interaction.isChatInputCommand() || interaction.commandName !== 'case') return;
    if (interaction.options.getSubcommand() !== 'link') return;

    if (!interaction.channel?.isThread?.()) {
      return interaction.reply({
        content: 'Use this command inside a Discord thread to link it to a punishment case.',
        ephemeral: true,
      });
    }

    await interaction.deferReply({ ephemeral: true });
    try {
      const player = interaction.options.getString('player');
      const { case: caseRow, created } = await linkDiscordThread(client, db, interaction.channel.id, {
        playerName: player,
      });
      return interaction.editReply({
        content: created
          ? `Created punishment case **#${caseRow.id}** and imported thread messages. Status is **unknown** — update it in the staff panel.`
          : `Thread already linked to case **#${caseRow.id}**. Messages synced.`,
      });
    } catch (e) {
      return interaction.editReply({ content: `Error: ${e.message}` });
    }
  });
}
