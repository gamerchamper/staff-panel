import { migrateTabPermissions } from './tabPermissions.js';

/** Bump when adding one-time group grants in runVersionedMigrations. */
const PERMS_MIGRATION_VERSION = 11;

const KNOWN_PERMISSION_SLUGS = [
  'tickets.view',
  'tickets.reply',
  'tickets.close',
  'tickets.manage',
  'tickets.history',
  'tickets.staff',
  'console.view',
  'console.send',
  'players.profile',
  'players.view_ip',
  'players.lookup',
  'players.comprehension',
  'server.files.view',
  'server.files.edit',
  'discord.bot.manage',
  'punish.tempban',
  'punish.ipban',
  'punish.ipunban',
  'leaderboard.view',
  'world.view',
  'world.view_players',
  'payments.view',
  'payments.manage',
  'punish.case.delete',
  'punish.case.delete.force',
  'ai.view',
  'share.create',
  'moderation.feed.view',
  'reputation.view',
];

function getMigrationVersion(db) {
  const row = db.prepare("SELECT value FROM panel_settings WHERE key = 'perms_migration_version'").get();
  if (!row) return null;
  const n = Number(row.value);
  return Number.isFinite(n) ? n : 0;
}

function setMigrationVersion(db, version) {
  db.prepare("INSERT OR REPLACE INTO panel_settings (key, value) VALUES ('perms_migration_version', ?)").run(
    String(version)
  );
}

/** Ensure permission rows exist; does not change group grants. */
function ensurePermissionRows(db) {
  const permRows = db.prepare('SELECT id, slug FROM permissions').all();
  const permBySlug = Object.fromEntries(permRows.map((r) => [r.slug, r.id]));

  for (const slug of KNOWN_PERMISSION_SLUGS) {
    if (!permBySlug[slug]) {
      db.prepare('INSERT OR IGNORE INTO permissions (slug, description) VALUES (?, ?)').run(slug, slug);
    }
  }
}

function grant(db, groupSlug, permSlugs) {
  const g = db.prepare('SELECT id FROM groups WHERE slug = ?').get(groupSlug);
  if (!g) return;
  for (const p of permSlugs) {
    const row = db.prepare('SELECT id FROM permissions WHERE slug = ?').get(p);
    if (row) {
      db.prepare('INSERT OR IGNORE INTO group_permissions (group_id, permission_id) VALUES (?, ?)').run(
        g.id,
        row.id
      );
    }
  }
}

/**
 * One-time upgrades when PERMS_MIGRATION_VERSION increases.
 * Does not run on every startup — that would undo admin permission edits.
 */
function runVersionedMigrations(db, fromVersion) {
  if (fromVersion < 1) {
    const adminPerms = KNOWN_PERMISSION_SLUGS.filter(
      (p) =>
        p !== 'tickets.manage' &&
        !p.startsWith('console.') &&
        p !== 'server.files.edit' &&
        p !== 'discord.bot.manage'
    );
    grant(db, 'admin', adminPerms);
    grant(db, 'owner', [
      'console.view',
      'console.send',
      'players.profile',
      'server.files.view',
      'server.files.edit',
      'discord.bot.manage',
    ]);
    grant(db, 'moderator', [
      'tickets.view',
      'tickets.reply',
      'tickets.close',
      'tickets.history',
      'tickets.staff',
      'players.profile',
      'players.view_ip',
      'punish.tempban',
      'punish.ipban',
      'punish.ipunban',
      'players.lookup',
      'leaderboard.view',
      'world.view',
      'world.view_players',
    ]);
    grant(db, 'admin', [
      'punish.tempban',
      'punish.ipban',
      'punish.ipunban',
      'tickets.staff',
      'players.lookup',
      'leaderboard.view',
      'world.view',
      'world.view_players',
      'tabs.world',
      'punish.case.delete',
      'punish.case.delete.force',
    ]);
    grant(db, 'moderator', ['tabs.world']);
    grant(db, 'helper', ['tickets.view', 'players.profile', 'players.lookup', 'leaderboard.view']);
    grant(db, 'owner', ['payments.view', 'payments.manage']);

    const profilePerm = db.prepare('SELECT id FROM permissions WHERE slug = ?').get('players.profile');
    const viewIpPerm = db.prepare('SELECT id FROM permissions WHERE slug = ?').get('players.view_ip');
    if (profilePerm && viewIpPerm) {
      const groupsWithProfile = db
        .prepare('SELECT group_id FROM group_permissions WHERE permission_id = ?')
        .all(profilePerm.id);
      for (const { group_id } of groupsWithProfile) {
        db.prepare('INSERT OR IGNORE INTO group_permissions (group_id, permission_id) VALUES (?, ?)').run(
          group_id,
          viewIpPerm.id
        );
      }
    }
  }

  if (fromVersion < 2) {
    grant(db, 'admin', ['players.comprehension', 'tabs.player_comprehension']);
    grant(db, 'moderator', ['players.comprehension', 'tabs.player_comprehension']);
    grant(db, 'owner', ['players.comprehension', 'tabs.player_comprehension']);
  }

  if (fromVersion < 3) {
    grant(db, 'admin', ['overview.view', 'audit.view', 'tabs.audit_log']);
    grant(db, 'moderator', ['overview.view', 'audit.view', 'tabs.audit_log']);
    grant(db, 'owner', ['overview.view', 'audit.view', 'tabs.audit_log']);
  }

  if (fromVersion < 4) {
    grant(db, 'admin', ['economy.view', 'economy.manage', 'tabs.economy']);
    grant(db, 'moderator', ['economy.view', 'tabs.economy']);
    grant(db, 'owner', ['economy.view', 'economy.manage', 'tabs.economy']);
  }

  if (fromVersion < 5) {
    grant(db, 'admin', ['economy.view', 'economy.manage', 'tabs.economy']);
    grant(db, 'moderator', ['economy.view', 'tabs.economy']);
    grant(db, 'owner', ['economy.view', 'economy.manage', 'tabs.economy']);
  }

  if (fromVersion < 6) {
    grant(db, 'admin', ['ai.view', 'tabs.ai']);
    grant(db, 'moderator', ['ai.view', 'tabs.ai']);
    grant(db, 'owner', ['ai.view', 'tabs.ai']);
  }

  if (fromVersion < 7) {
    grant(db, 'admin', ['share.create']);
    grant(db, 'moderator', ['share.create']);
    grant(db, 'owner', ['share.create']);
  }

  if (fromVersion < 8) {
    grant(db, 'admin', ['moderation.feed.view', 'tabs.moderation_feed']);
    grant(db, 'moderator', ['moderation.feed.view', 'tabs.moderation_feed']);
    grant(db, 'helper', ['moderation.feed.view', 'tabs.moderation_feed']);
    grant(db, 'owner', ['moderation.feed.view', 'tabs.moderation_feed']);
  }

  if (fromVersion < 9) {
    grant(db, 'admin', ['moderation.feed.view', 'tabs.moderation_feed']);
    grant(db, 'moderator', ['moderation.feed.view', 'tabs.moderation_feed']);
    grant(db, 'helper', ['moderation.feed.view', 'tabs.moderation_feed']);
    grant(db, 'owner', ['moderation.feed.view', 'tabs.moderation_feed']);
  }

  if (fromVersion < 10) {
    grant(db, 'admin', ['tabs.player_analytics']);
    grant(db, 'moderator', ['tabs.player_analytics']);
    grant(db, 'owner', ['tabs.player_analytics']);
  }

  if (fromVersion < 11) {
    grant(db, 'admin', ['reputation.view', 'tabs.reputation']);
    grant(db, 'moderator', ['reputation.view', 'tabs.reputation']);
    grant(db, 'owner', ['reputation.view', 'tabs.reputation']);
    grant(db, 'helper', ['reputation.view', 'tabs.reputation']);
  }
}

/** Add new permissions to the catalog and run one-time group grants on version bump. */
export function migrateNewPermissions(db) {
  ensurePermissionRows(db);
  migrateTabPermissions(db);

  let version = getMigrationVersion(db);
  if (version === null) {
    // Existing DB before version tracking: skip legacy v1–v6 grants, apply only newer bumps.
    runVersionedMigrations(db, 7);
    setMigrationVersion(db, PERMS_MIGRATION_VERSION);
    return;
  }
  if (version >= PERMS_MIGRATION_VERSION) return;

  runVersionedMigrations(db, version);
  setMigrationVersion(db, PERMS_MIGRATION_VERSION);
}
