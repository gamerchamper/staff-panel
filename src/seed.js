import { TAB_PERMISSIONS, DEFAULT_GROUP_TAB_GRANTS } from './tabPermissions.js';

/** Default permissions, groups, and panel settings. */

export const DEFAULT_PERMISSIONS = [
  ['panel.view', 'Access the staff panel'],
  ['chat.view', 'View chat logs'],
  ['inventory.view', 'View player inventories'],
  ['players.view', 'View online players'],
  ['punish.mute', 'Mute players'],
  ['punish.unmute', 'Unmute players'],
  ['punish.warn', 'Warn players'],
  ['punish.kick', 'Kick players'],
  ['punish.ban', 'Permanent ban'],
  ['punish.tempban', 'Temporary ban'],
  ['punish.unban', 'Unban players'],
  ['punish.ipban', 'IP ban'],
  ['punish.ipunban', 'IP unban'],
  ['punish.history', 'View punishment history'],
  ['punish.case.delete', 'Delete completed punishment cases (panel and Discord thread)'],
  ['punish.case.delete.force', 'Force delete cases from panel only (keep Discord thread)'],
  ['discord.link', 'Link Discord account'],
  ['discord.command', 'Run commands from Discord'],
  ['discord.bot.manage', 'Configure Discord bot and send messages as bot'],
  ['staff.users.view', 'View staff accounts'],
  ['staff.users.manage', 'Create and edit staff accounts'],
  ['staff.groups.manage', 'Edit groups and permissions'],
  ['staff.servers.manage', 'Configure linked servers and chat visibility'],
  ['staff.sessions.view', 'View active panel sessions'],
  ['staff.logins.view', 'View staff login history'],
  ['staff.settings.manage', 'Change panel settings'],
  ['tickets.view', 'View support tickets'],
  ['tickets.reply', 'Reply to tickets from panel'],
  ['tickets.close', 'Close support tickets'],
  ['tickets.manage', 'Configure Discord ticket system'],
  ['tickets.history', 'Search closed ticket history'],
  ['tickets.staff', 'Ticket staff tier (view, reply, close on panel)'],
  ['console.view', 'View server console output'],
  ['console.send', 'Send commands to server console'],
  ['players.profile', 'View player profiles, alts, and message history'],
  ['players.view_ip', 'View player IP addresses across the panel'],
  ['players.lookup', 'Search players across chat, punishments, cases, and tickets'],
  ['players.comprehension', 'Run Player Comprehension analysis (traits, motives, geo)'],
  ['world.view', 'View player join geography world map'],
  ['world.view_players', 'See player names on the world map'],
  ['leaderboard.view', 'View staff punishment activity leaderboard'],
  ['overview.view', 'View staff overview (health, mood, alerts, metrics)'],
  ['audit.view', 'View panel audit log'],
  ['economy.view', 'View economy anomalies and item rarity catalog'],
  ['economy.manage', 'Manage custom item rarities and economy thresholds'],
  ['ai.view', 'Use the local AI assistant and AI staff summaries'],
  ['server.files.view', 'Browse server files and configs'],
  ['server.files.edit', 'Edit and save server files'],
  ['payments.view', 'View payment history and tax estimates'],
  ['payments.manage', 'Sync payments, expenses, and payment settings'],
  ...TAB_PERMISSIONS,
];

export const DEFAULT_GROUPS = [
  {
    slug: 'owner',
    name: 'Owner',
    rank: 100,
    builtIn: 1,
    permissions: '*',
  },
  {
    slug: 'admin',
    name: 'Admin',
    rank: 80,
    builtIn: 1,
    permissions: [
      'panel.view', 'chat.view', 'players.view', 'players.profile', 'players.lookup', 'players.comprehension', 'punish.mute', 'punish.unmute',
      'punish.warn', 'punish.kick', 'punish.ban', 'punish.tempban', 'punish.unban',
      'punish.ipban', 'punish.ipunban', 'punish.history', 'punish.case.delete', 'punish.case.delete.force', 'leaderboard.view', 'overview.view', 'audit.view', 'world.view', 'world.view_players',
      'discord.link', 'discord.command', 'staff.users.view', 'staff.sessions.view',
      'staff.logins.view', 'tickets.view', 'tickets.reply', 'tickets.close', 'tickets.history',
      'ai.view',
      ...DEFAULT_GROUP_TAB_GRANTS.admin,
    ],
  },
  {
    slug: 'moderator',
    name: 'Moderator',
    rank: 50,
    builtIn: 1,
    permissions: [
      'panel.view', 'chat.view', 'players.view', 'players.profile', 'players.view_ip', 'punish.mute', 'punish.unmute',
      'punish.warn', 'punish.kick', 'punish.ban', 'punish.tempban', 'punish.unban',
      'punish.ipban', 'punish.history', 'players.lookup', 'players.comprehension', 'leaderboard.view', 'overview.view', 'audit.view', 'world.view', 'world.view_players',
      'discord.link', 'discord.command',
      'tickets.view', 'tickets.reply', 'tickets.close', 'tickets.history',
      'ai.view',
      ...DEFAULT_GROUP_TAB_GRANTS.moderator,
    ],
  },
  {
    slug: 'helper',
    name: 'Helper',
    rank: 20,
    builtIn: 1,
    permissions: [
      'panel.view', 'chat.view', 'players.view', 'players.lookup', 'punish.mute', 'punish.unmute',
      'punish.history', 'leaderboard.view', 'discord.link', 'discord.command', 'tickets.view',
      ...DEFAULT_GROUP_TAB_GRANTS.helper,
    ],
  },
];

export const DEFAULT_SETTINGS = {
  inventory_enabled: 'false',
  chat_refresh_seconds: '2',
  chat_auto_refresh: 'true',
  chat_default_server: '',
  files_default_server: '',
  ip_allowlist_enabled: 'false',
  ip_allowlist: '',
  session_ttl_hours: '1',
  public_punishments_enabled: 'true',
  public_punishments_hide_staff: 'true',
  discord_ticket_category_id: '',
  discord_ticket_panel_channel_id: '',
  discord_tickets_enabled: 'false',
  discord_ticket_archive_forum_channel_id: '',
  discord_ticket_archive_webhook_url: '',
  discord_punishment_forum_enabled: 'false',
  discord_punishment_forum_channel_id: '',
  discord_punishment_forum_scan_minutes: '3',
  discord_punishment_forum_tag_map: '[]',
  discord_punishment_forum_type_tag_map: '[]',
  discord_login_enabled: 'false',
  discord_login_allow_register: 'false',
  discord_login_allow_password: 'true',
  discord_login_register_group: 'helper',
  discord_login_required_role_id: '',
  discord_login_whitelist_enabled: 'false',
  discord_login_user_id_whitelist: '',
  discord_oauth_client_secret: '',
  payment_stripe_secret_key: '',
  payment_paypal_client_id: '',
  payment_paypal_client_secret: '',
  payment_paypal_sandbox: 'false',
  payment_tax_state: '',
  payment_tax_filing_status: 'single',
  payment_tax_year: '2025',
  payment_self_employment_tax: 'true',
  playerplan_enabled: 'false',
  playerplan_base_url: '',
  playerplan_server_name: '',
  ticket_auto_reply_enabled: 'false',
  ticket_auto_reply_message: '',
  ticket_ai_auto_reply_default_enabled: 'false',
  ticket_ai_auto_reply_keep_responding_default: 'false',
  ticket_status_presets: '',
  ticket_status_category_map: '{}',
};

const DEFAULT_TICKET_FIELDS = [
  { label: 'Minecraft username', field_key: 'minecraft_username', required: 1, field_type: 'short', sort_order: 0 },
  { label: 'Describe your issue', field_key: 'issue', required: 1, field_type: 'paragraph', sort_order: 1 },
];

export function seedDatabase(db) {
  for (const [slug, desc] of DEFAULT_PERMISSIONS) {
    db.prepare('INSERT OR IGNORE INTO permissions (slug, description) VALUES (?, ?)').run(slug, desc);
  }

  const permRows = db.prepare('SELECT id, slug FROM permissions').all();
  const permBySlug = Object.fromEntries(permRows.map((r) => [r.slug, r.id]));

  for (const g of DEFAULT_GROUPS) {
    db.prepare(
      'INSERT OR IGNORE INTO groups (slug, name, rank, built_in) VALUES (?, ?, ?, ?)'
    ).run(g.slug, g.name, g.rank, g.builtIn);
  }

  const groupRows = db.prepare('SELECT id, slug FROM groups').all();
  for (const g of DEFAULT_GROUPS) {
    const row = groupRows.find((r) => r.slug === g.slug);
    if (!row) continue;

    const configured =
      db.prepare('SELECT COUNT(*) AS c FROM group_permissions WHERE group_id = ?').get(row.id)?.c ?? 0;
    if (configured > 0) continue;

    if (g.permissions === '*') {
      for (const pid of Object.values(permBySlug)) {
        db.prepare('INSERT OR IGNORE INTO group_permissions (group_id, permission_id) VALUES (?, ?)').run(
          row.id,
          pid
        );
      }
    } else {
      for (const slug of g.permissions) {
        const pid = permBySlug[slug];
        if (pid) {
          db.prepare('INSERT OR IGNORE INTO group_permissions (group_id, permission_id) VALUES (?, ?)').run(
            row.id,
            pid
          );
        }
      }
    }
  }

  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    db.prepare('INSERT OR IGNORE INTO panel_settings (key, value) VALUES (?, ?)').run(key, value);
  }

  try {
    const ruleCount = db.prepare('SELECT COUNT(*) AS c FROM payment_statement_rules').get()?.c ?? 0;
    if (ruleCount === 0) {
      const now = Date.now();
      const defaultRules = [
        ['Stripe payouts', 'stripe', 'type', 'contains', 'payout'],
        ['Stripe transfers', 'stripe', 'type', 'contains', 'transfer'],
        ['PayPal withdrawals', 'paypal', 'combined', 'contains', 'withdraw'],
        ['PayPal transfer', 'paypal', 'type', 'starts_with', 'T04'],
      ];
      for (const [name, provider, field, matchType, pattern] of defaultRules) {
        db.prepare(
          `INSERT INTO payment_statement_rules (name, provider, match_field, match_type, pattern, action, enabled, sort_order, created_at)
           VALUES (?, ?, ?, ?, ?, 'exclude', 1, 0, ?)`
        ).run(name, provider, field, matchType, pattern, now);
      }
    }
  } catch {
    /* payment tables not migrated yet */
  }

  const fieldCount = db.prepare('SELECT COUNT(*) AS c FROM ticket_form_fields').get();
  if (!fieldCount?.c) {
    for (const f of DEFAULT_TICKET_FIELDS) {
      db.prepare(`
        INSERT INTO ticket_form_fields (label, field_key, required, field_type, sort_order)
        VALUES (?, ?, ?, ?, ?)
      `).run(f.label, f.field_key, f.required, f.field_type, f.sort_order);
    }
  }
}
