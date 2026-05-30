import {
  Client,
  GatewayIntentBits,
  REST,
  Routes,
  SlashCommandBuilder,
  EmbedBuilder,
} from 'discord.js';
import { staffHasPermission, getGroupSlug } from '../permissionService.js';
import {
  getStaffByDiscordId,
  getStaffById,
  setDiscordLink,
  clearDiscordLink,
  audit,
} from '../staffStore.js';
import { applyPunishment } from '../services/punishments.js';
import { finalizePunishmentCase } from '../services/punishmentCaseFlow.js';
import { getPunishmentActions } from '../services/punishmentConfig.js';
import { registerTicketHandlers, setupTicketPanel, getTicketDiscordConfig } from './ticketHandler.js';
import { startTicketDiscordRepairScheduler } from '../services/ticketDiscordRepair.js';
import { getTicketStatuses } from '../services/ticketStatus.js';
import { registerPunishmentCaseHandlers } from './punishmentCaseHandler.js';
import {
  startPunishmentForumScanner,
  registerPunishmentForumHandlers,
} from './punishmentForumSync.js';
import { getDiscordBotConfig } from './discordConfig.js';

function buildSlashCommands(db) {
  const punishActions = getPunishmentActions(db);
  const ticketStatuses = getTicketStatuses(db);
  const mcChoices = [
    ...punishActions.map((a) => ({
      name: a.label.slice(0, 100),
      value: a.id,
    })),
    { name: 'Run console command', value: 'command' },
    { name: 'List online players', value: 'players' },
  ].slice(0, 25);

  return [
    new SlashCommandBuilder()
      .setName('link')
      .setDescription('Link your Discord to the staff panel')
      .addStringOption((o) =>
        o.setName('code').setDescription('Link code from the web panel').setRequired(true)
      ),
    new SlashCommandBuilder()
      .setName('mc')
      .setDescription('Run a moderation action or server command')
      .addStringOption((o) =>
        o
          .setName('action')
          .setDescription('Action to perform')
          .setRequired(true)
          .addChoices(...mcChoices)
      )
      .addStringOption((o) => o.setName('target').setDescription('Player name or command text'))
      .addStringOption((o) => o.setName('reason').setDescription('Reason / extra args')),
    new SlashCommandBuilder()
      .setName('ticket')
      .setDescription('Ticket tools (use inside a ticket channel)')
      .addSubcommand((sub) =>
        sub
          .setName('status')
          .setDescription('Change this ticket status (updates channel name)')
          .addStringOption((o) =>
            o
              .setName('status')
              .setDescription('New status')
              .setRequired(true)
              .addChoices(...ticketStatuses.map((s) => ({ name: s, value: s })))
          )
      ),
    new SlashCommandBuilder()
      .setName('close')
      .setDescription('Close this support ticket (use inside a ticket channel)')
      .addStringOption((o) => o.setName('reason').setDescription('Optional close reason')),
    new SlashCommandBuilder()
      .setName('reopen')
      .setDescription('Reopen a closed support ticket (use inside a ticket channel)'),
    new SlashCommandBuilder()
      .setName('case')
      .setDescription('Punishment case tools')
      .addSubcommand((sub) =>
        sub
          .setName('link')
          .setDescription('Link this Discord thread to a punishment case')
          .addStringOption((o) =>
            o.setName('player').setDescription('Player name (optional, defaults from thread title)')
          )
      ),
  ].map((c) => c.toJSON());
}

/**
 * @param {object} ctx
 */
export async function startDiscordBot(ctx) {
  const { config, db, bridge } = ctx;
  const dcfg = getDiscordBotConfig(db, config);

  if (!dcfg.enabled || !dcfg.token) {
    console.log('[Discord] Disabled — set bot token in Settings (owner) or config.json');
    return null;
  }

  if (dcfg.token.includes('YOUR_')) {
    console.log('[Discord] Skipped — placeholder token');
    return null;
  }

  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
      GatewayIntentBits.GuildMembers,
      GatewayIntentBits.GuildMessageTyping,
    ],
  });

  client.on('error', (err) => {
    console.error('[Discord] Client error:', err?.message || err);
  });

  const rest = new REST({ version: '10' }).setToken(dcfg.token);

  async function reregisterCommands() {
    if (!dcfg.clientId || !dcfg.guildId) return;
    const commands = buildSlashCommands(db);
    await rest.put(Routes.applicationGuildCommands(dcfg.clientId, dcfg.guildId), {
      body: commands,
    });
  }

  ctx.discordReregisterCommands = reregisterCommands;

  registerTicketHandlers(client, ctx);
  registerPunishmentCaseHandlers(client, ctx);
  registerPunishmentForumHandlers(client, ctx);

  client.once('ready', async () => {
    console.log(`[Discord] Logged in as ${client.user.tag}`);
    try {
      await reregisterCommands();
    } catch (e) {
      console.warn('[Discord] Could not register slash commands:', e.message);
    }

    const tcfg = getTicketDiscordConfig(db);
    if (tcfg.enabled && tcfg.panelChannelId) {
      try {
        await setupTicketPanel(client, ctx);
        console.log('[Discord] Ticket panel posted');
      } catch (e) {
        console.warn('[Discord] Ticket panel setup:', e.message);
      }
    }

    if (tcfg.enabled) {
      startTicketDiscordRepairScheduler(client, db);
      console.log('[Discord] Ticket channel repair scheduler started (every 5 min)');
    }

    startPunishmentForumScanner(client, ctx);
  });

  client.on('interactionCreate', async (interaction) => {
    if (!interaction.isChatInputCommand()) return;

    if (interaction.commandName === 'link') {
      const code = interaction.options.getString('code', true).toUpperCase();
      const row = db.prepare('SELECT * FROM link_codes WHERE code = ?').get(code);
      if (!row || row.expires_at < Date.now()) {
        return interaction.reply({ content: 'Invalid or expired link code.', ephemeral: true });
      }
      const targetStaff = getStaffById(db, row.staff_id);
      if (!targetStaff) {
        return interaction.reply({ content: 'Invalid link code (staff account missing).', ephemeral: true });
      }
      const existing = getStaffByDiscordId(db, interaction.user.id);
      if (existing) {
        if (existing.id === row.staff_id) {
          db.prepare('DELETE FROM link_codes WHERE code = ?').run(code);
          return interaction.reply({
            content: `Your Discord is already linked to **${existing.username}**. Refresh the staff panel Discord page.`,
            ephemeral: true,
          });
        }
        clearDiscordLink(db, existing.id);
        audit(
          db,
          targetStaff.username,
          'discord.link.transfer',
          `from ${existing.username} (${interaction.user.id})`
        );
      }
      setDiscordLink(db, row.staff_id, interaction.user.id);
      db.prepare('DELETE FROM link_codes WHERE code = ?').run(code);
      audit(db, targetStaff.username, 'discord.link', interaction.user.id);
      return interaction.reply({
        content: existing
          ? `Linked to **${targetStaff.username}** (moved from **${existing.username}**). Refresh the staff panel.`
          : `Linked to staff account **${targetStaff.username}**.`,
        ephemeral: true,
      });
    }

    if (interaction.commandName === 'mc') {
      const staff = getStaffByDiscordId(db, interaction.user.id);
      if (!staff) {
        return interaction.reply({
          content: 'Link your Discord first: use `/link` with a code from the web panel.',
          ephemeral: true,
        });
      }
      const groupSlug = getGroupSlug(db, staff);
      if (!staffHasPermission(groupSlug, 'discord.command')) {
        return interaction.reply({ content: 'Permission denied.', ephemeral: true });
      }

      await interaction.deferReply({ ephemeral: true });
      const action = interaction.options.getString('action', true);
      const target = interaction.options.getString('target');
      const reason = interaction.options.getString('reason') || 'Discord moderation';

      try {
        if (action === 'players') {
          const data = await bridge.request('players', {});
          const names = (data.players || []).map((p) => `**${p.name}**`).join(', ') || '_none_';
          const embed = new EmbedBuilder()
            .setTitle(`${config.minecraft?.serverName || 'Server'} — Online`)
            .setDescription(names)
            .setColor(0xe85d04);
          return interaction.editReply({ embeds: [embed] });
        }

        if (action === 'command') {
          if (!target) throw new Error('Provide target as the command to run');
          const result = await bridge.request('command', {
            command: target,
            staffUsername: staff.username,
          });
          audit(db, staff.username, 'discord.command', target);
          return interaction.editReply({ content: `Command executed.\n\`\`\`${result.output || 'OK'}\`\`\`` });
        }

        const punishAction = getPunishmentActions(db).find((a) => a.id === action);
        if (punishAction) {
          if (!target) throw new Error('Player name required');
          const punishResult = await applyPunishment(db, bridge, staff, groupSlug, action, {
            playerName: target,
            reason,
          });
          await finalizePunishmentCase(ctx, { ...punishResult, source: 'discord' }).catch((e) => {
            console.warn('[Punishment cases] Discord /mc case:', e.message);
          });
          return interaction.editReply({
            content: `**${punishAction.label}** applied to **${target}**.\nReason: ${reason}`,
          });
        }

        throw new Error(`Unknown action: ${action}`);
      } catch (e) {
        return interaction.editReply({ content: `Error: ${e.message}` });
      }
    }
  });

  try {
    await client.login(dcfg.token);
    return client;
  } catch (err) {
    console.error('[Discord] Login failed:', err.message);
    try {
      client.destroy();
    } catch {
      /* ok */
    }
    return null;
  }
}
