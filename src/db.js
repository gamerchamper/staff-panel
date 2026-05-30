import initSqlJs from 'sql.js';
import fs from 'fs';
import path from 'path';
import { runDatabaseMaintenance } from './dbMaintenance.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS groups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  rank INTEGER NOT NULL DEFAULT 0,
  built_in INTEGER NOT NULL DEFAULT 0,
  parent_group_id INTEGER
);

CREATE TABLE IF NOT EXISTS permissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS group_permissions (
  group_id INTEGER NOT NULL,
  permission_id INTEGER NOT NULL,
  PRIMARY KEY (group_id, permission_id)
);

CREATE TABLE IF NOT EXISTS group_permission_denies (
  group_id INTEGER NOT NULL,
  permission_id INTEGER NOT NULL,
  PRIMARY KEY (group_id, permission_id)
);

CREATE TABLE IF NOT EXISTS panel_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS player_blacklist (
  username TEXT PRIMARY KEY,
  added_by TEXT NOT NULL,
  added_at INTEGER NOT NULL,
  note TEXT
);

CREATE TABLE IF NOT EXISTS ip_geo_cache (
  ip TEXT PRIMARY KEY,
  status TEXT,
  country TEXT,
  country_code TEXT,
  region TEXT,
  region_name TEXT,
  city TEXT,
  zip TEXT,
  lat REAL,
  lon REAL,
  timezone TEXT,
  isp TEXT,
  org TEXT,
  asn TEXT,
  is_private INTEGER NOT NULL DEFAULT 0,
  cached_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS linked_servers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  chat_enabled INTEGER NOT NULL DEFAULT 1,
  last_seen INTEGER
);

CREATE TABLE IF NOT EXISTS staff (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT,
  group_id INTEGER,
  totp_secret TEXT NOT NULL,
  totp_enabled INTEGER NOT NULL DEFAULT 0,
  discord_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS chat_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  server_id TEXT NOT NULL DEFAULT 'default',
  server_name TEXT,
  player_uuid TEXT,
  player_name TEXT NOT NULL,
  display_name TEXT,
  prefix TEXT,
  suffix TEXT,
  primary_group TEXT,
  message TEXT NOT NULL,
  message_legacy TEXT,
  channel TEXT NOT NULL DEFAULT 'global',
  ts INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS punishments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  server_id TEXT,
  player_uuid TEXT,
  player_name TEXT NOT NULL,
  type TEXT NOT NULL,
  reason TEXT NOT NULL,
  staff_username TEXT NOT NULL,
  expires_at INTEGER,
  active INTEGER NOT NULL DEFAULT 1,
  ts INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS link_codes (
  code TEXT PRIMARY KEY,
  staff_id INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  staff_username TEXT NOT NULL,
  action TEXT NOT NULL,
  detail TEXT,
  ts INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS login_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  staff_id INTEGER,
  username TEXT NOT NULL,
  success INTEGER NOT NULL,
  ip TEXT,
  user_agent TEXT,
  browser TEXT,
  os TEXT,
  device TEXT,
  detail TEXT,
  ts INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  staff_id INTEGER NOT NULL,
  session_token TEXT NOT NULL UNIQUE,
  ip TEXT,
  user_agent TEXT,
  browser TEXT,
  os TEXT,
  created_at INTEGER NOT NULL,
  last_seen INTEGER NOT NULL,
  revoked INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS tickets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_number TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'open',
  opener_name TEXT NOT NULL,
  opener_discord_id TEXT,
  opener_mc_name TEXT,
  subject TEXT NOT NULL DEFAULT 'Support',
  discord_channel_id TEXT,
  form_data TEXT,
  assigned_staff TEXT,
  opened_at INTEGER NOT NULL,
  closed_at INTEGER,
  closed_by TEXT
);

CREATE TABLE IF NOT EXISTS ticket_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_id INTEGER NOT NULL,
  author_type TEXT NOT NULL,
  author_name TEXT NOT NULL,
  staff_id INTEGER,
  content TEXT NOT NULL,
  discord_message_id TEXT,
  ts INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS ticket_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_id INTEGER NOT NULL,
  action TEXT NOT NULL,
  staff_username TEXT,
  detail TEXT,
  ts INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS ticket_form_fields (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  label TEXT NOT NULL,
  field_key TEXT NOT NULL,
  required INTEGER NOT NULL DEFAULT 1,
  field_type TEXT NOT NULL DEFAULT 'short',
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS player_registry (
  uuid TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  first_seen INTEGER NOT NULL,
  last_seen INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS player_ip_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid TEXT NOT NULL,
  username TEXT NOT NULL,
  ip TEXT NOT NULL,
  server_id TEXT NOT NULL DEFAULT 'default',
  server_name TEXT,
  ts INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS console_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  server_id TEXT NOT NULL,
  server_name TEXT,
  level TEXT NOT NULL DEFAULT 'INFO',
  message TEXT NOT NULL,
  ts INTEGER NOT NULL
);
`;

const PERSIST_DEBOUNCE_MS = 3000;
const PERSIST_INTERVAL_MS = 120_000;
const PERSIST_PAUSE_MS = 60_000;

function isDbIoError(err) {
  const msg = String(err?.message || err || '');
  return /disk I\/O|SQLITE_IOERR|database disk image is malformed/i.test(msg);
}

function isDbMemoryError(err) {
  const msg = String(err?.message || err || '');
  return /out of memory|Cannot enlarge memory arrays/i.test(msg);
}

function formatDbError(err) {
  if (!err) return 'unknown error';
  return err.message || String(err);
}

function removeStaleWalFiles(dbPath) {
  for (const suffix of ['-wal', '-shm', '-journal']) {
    const sidecar = dbPath + suffix;
    if (fs.existsSync(sidecar)) {
      try {
        fs.unlinkSync(sidecar);
        console.warn(`[DB] Removed stale ${path.basename(sidecar)} (not used by sql.js)`);
      } catch (err) {
        console.warn(`[DB] Could not remove ${path.basename(sidecar)}: ${err.message}`);
      }
    }
  }
}

function migrate(database) {
  const addCol = (sql) => {
    try {
      database.run(sql);
    } catch {
      /* exists */
    }
  };
  addCol('ALTER TABLE staff ADD COLUMN group_id INTEGER');
  addCol('ALTER TABLE staff ADD COLUMN minecraft_uuid TEXT');
  addCol('ALTER TABLE staff ADD COLUMN minecraft_username TEXT');
  addCol('ALTER TABLE chat_log ADD COLUMN server_id TEXT DEFAULT \'default\'');
  addCol('ALTER TABLE chat_log ADD COLUMN server_name TEXT');
  addCol('ALTER TABLE chat_log ADD COLUMN display_name TEXT');
  addCol('ALTER TABLE chat_log ADD COLUMN prefix TEXT');
  addCol('ALTER TABLE chat_log ADD COLUMN suffix TEXT');
  addCol('ALTER TABLE chat_log ADD COLUMN primary_group TEXT');
  addCol('ALTER TABLE chat_log ADD COLUMN message_legacy TEXT');
  addCol('ALTER TABLE chat_log ADD COLUMN recipient TEXT');
  addCol('ALTER TABLE punishments ADD COLUMN server_id TEXT');
  addCol('ALTER TABLE punishments ADD COLUMN ip TEXT');
  addCol('ALTER TABLE punishments ADD COLUMN punishment_uid TEXT');
  try {
    database.run(`
      CREATE TABLE IF NOT EXISTS punishment_cases (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        punishment_uid TEXT UNIQUE,
        punishment_id INTEGER,
        player_uuid TEXT,
        player_name TEXT NOT NULL,
        type TEXT NOT NULL,
        reason TEXT NOT NULL,
        staff_username TEXT NOT NULL,
        server_id TEXT,
        expires_at INTEGER,
        active INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL DEFAULT 'open',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )
    `);
    database.run(`
      CREATE TABLE IF NOT EXISTS punishment_case_messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        case_id INTEGER NOT NULL,
        author_username TEXT NOT NULL,
        author_role TEXT NOT NULL DEFAULT 'staff',
        message_type TEXT NOT NULL DEFAULT 'proof',
        content TEXT NOT NULL,
        created_at INTEGER NOT NULL
      )
    `);
    database.run('CREATE INDEX IF NOT EXISTS idx_punish_cases_updated ON punishment_cases (updated_at DESC)');
    database.run('CREATE INDEX IF NOT EXISTS idx_punish_case_msgs ON punishment_case_messages (case_id, created_at)');
  } catch {
    /* ok */
  }
  addCol('ALTER TABLE punishment_cases ADD COLUMN discord_thread_id TEXT');
  addCol('ALTER TABLE punishment_cases ADD COLUMN discord_guild_id TEXT');
  addCol('ALTER TABLE punishment_cases ADD COLUMN discord_parent_channel_id TEXT');
  addCol('ALTER TABLE punishment_cases ADD COLUMN discord_creator_id TEXT');
  addCol('ALTER TABLE punishment_cases ADD COLUMN source TEXT DEFAULT \'panel\'');
  addCol('ALTER TABLE punishment_case_messages ADD COLUMN discord_message_id TEXT');
  addCol('ALTER TABLE punishment_case_messages ADD COLUMN author_discord_id TEXT');
  addCol('ALTER TABLE punishment_case_messages ADD COLUMN attachments_json TEXT');
  try {
    database.run(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_punish_case_thread
      ON punishment_cases (discord_thread_id) WHERE discord_thread_id IS NOT NULL
    `);
    database.run(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_punish_case_msg_discord
      ON punishment_case_messages (discord_message_id) WHERE discord_message_id IS NOT NULL
    `);
  } catch {
    /* ok */
  }
  addCol('ALTER TABLE ticket_messages ADD COLUMN author_discord_id TEXT');
  addCol('ALTER TABLE ticket_messages ADD COLUMN panel_staff_name TEXT');
  addCol('ALTER TABLE ticket_messages ADD COLUMN attachments_json TEXT');
  addCol('ALTER TABLE tickets ADD COLUMN ai_auto_reply_enabled INTEGER NOT NULL DEFAULT 0');
  addCol('ALTER TABLE tickets ADD COLUMN ai_auto_reply_keep_responding INTEGER NOT NULL DEFAULT 0');
  addCol('ALTER TABLE tickets ADD COLUMN last_ai_reply_at INTEGER');
  addCol('ALTER TABLE tickets ADD COLUMN last_ai_reply_for_message_id TEXT');
  addCol('ALTER TABLE tickets ADD COLUMN discord_archive_thread_id TEXT');
  addCol('ALTER TABLE linked_servers ADD COLUMN bridge_type TEXT DEFAULT \'paper\'');
  addCol('ALTER TABLE linked_servers ADD COLUMN notes TEXT');
  addCol('ALTER TABLE linked_servers ADD COLUMN sort_order INTEGER DEFAULT 0');
  addCol('ALTER TABLE groups ADD COLUMN parent_group_id INTEGER');
  try {
    database.run(`
      CREATE TABLE IF NOT EXISTS player_discord_profile (
        uuid TEXT PRIMARY KEY,
        minecraft_username TEXT NOT NULL,
        discord_username TEXT,
        discord_nickname TEXT,
        use_mc_username_match INTEGER NOT NULL DEFAULT 1,
        exclude_auto_discord_match INTEGER NOT NULL DEFAULT 0,
        discord_user_id TEXT,
        updated_by TEXT,
        updated_at INTEGER NOT NULL
      )
    `);
  } catch {
    /* ok */
  }
  addCol('ALTER TABLE player_discord_profile ADD COLUMN discord_nickname TEXT');
  try {
    database.run(`
      CREATE TABLE IF NOT EXISTS group_permission_denies (
        group_id INTEGER NOT NULL,
        permission_id INTEGER NOT NULL,
        PRIMARY KEY (group_id, permission_id)
      )
    `);
  } catch {
    /* ok */
  }
  try {
    database.run(`
      CREATE TABLE IF NOT EXISTS player_blacklist (
        username TEXT PRIMARY KEY,
        added_by TEXT NOT NULL,
        added_at INTEGER NOT NULL,
        note TEXT
      )
    `);
  } catch {
    /* ok */
  }
  try {
    database.run(`
      CREATE TABLE IF NOT EXISTS player_skins (
        uuid TEXT PRIMARY KEY,
        username TEXT,
        skin_texture TEXT NOT NULL,
        skin_url TEXT NOT NULL,
        slim INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL
      )
    `);
    database.run('CREATE INDEX IF NOT EXISTS idx_player_skins_updated ON player_skins (updated_at DESC)');
  } catch {
    /* ok */
  }
  try {
    database.run(`
      CREATE TABLE IF NOT EXISTS ip_geo_cache (
        ip TEXT PRIMARY KEY,
        status TEXT,
        country TEXT,
        country_code TEXT,
        region TEXT,
        region_name TEXT,
        city TEXT,
        zip TEXT,
        lat REAL,
        lon REAL,
        timezone TEXT,
        isp TEXT,
        org TEXT,
        asn TEXT,
        is_private INTEGER NOT NULL DEFAULT 0,
        cached_at INTEGER NOT NULL
      )
    `);
  } catch {
    /* ok */
  }
  try {
    database.run('CREATE UNIQUE INDEX IF NOT EXISTS idx_ticket_msg_discord ON ticket_messages (discord_message_id) WHERE discord_message_id IS NOT NULL');
  } catch {
    /* ok */
  }
  try {
    database.run('CREATE INDEX IF NOT EXISTS idx_player_ip ON player_ip_log (ip)');
    database.run('CREATE INDEX IF NOT EXISTS idx_player_uuid ON player_ip_log (uuid)');
    database.run('CREATE INDEX IF NOT EXISTS idx_chat_player ON chat_log (player_uuid)');
    database.run('CREATE INDEX IF NOT EXISTS idx_console_server_ts ON console_log (server_id, ts)');
  } catch {
    /* ok */
  }
  try {
    database.run(`
      CREATE TABLE IF NOT EXISTS console_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        server_id TEXT NOT NULL,
        server_name TEXT,
        level TEXT NOT NULL DEFAULT 'INFO',
        message TEXT NOT NULL,
        ts INTEGER NOT NULL
      )
    `);
    database.run('CREATE INDEX IF NOT EXISTS idx_console_server_ts ON console_log (server_id, ts)');
  } catch {
    /* ok */
  }
  try {
    database.run(`
      CREATE TABLE IF NOT EXISTS payment_transactions (
        id TEXT PRIMARY KEY,
        provider TEXT NOT NULL,
        external_id TEXT NOT NULL,
        txn_date INTEGER NOT NULL,
        month_key TEXT NOT NULL,
        description TEXT,
        txn_type TEXT,
        reporting_category TEXT,
        gross_cents INTEGER NOT NULL DEFAULT 0,
        fee_cents INTEGER NOT NULL DEFAULT 0,
        net_cents INTEGER NOT NULL DEFAULT 0,
        currency TEXT NOT NULL DEFAULT 'usd',
        excluded INTEGER NOT NULL DEFAULT 0,
        manual_excluded INTEGER NOT NULL DEFAULT 0,
        exclude_reason TEXT,
        matched_rule_id INTEGER,
        raw_json TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )
    `);
    database.run('CREATE INDEX IF NOT EXISTS idx_payment_txn_month ON payment_transactions (month_key, txn_date DESC)');
    database.run('CREATE INDEX IF NOT EXISTS idx_payment_txn_provider ON payment_transactions (provider)');
  } catch {
    /* ok */
  }
  try {
    database.run(`
      CREATE TABLE IF NOT EXISTS payment_statement_rules (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        provider TEXT NOT NULL DEFAULT '',
        match_field TEXT NOT NULL,
        match_type TEXT NOT NULL DEFAULT 'contains',
        pattern TEXT NOT NULL,
        action TEXT NOT NULL DEFAULT 'exclude',
        enabled INTEGER NOT NULL DEFAULT 1,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      )
    `);
  } catch {
    /* ok */
  }
  try {
    database.run(`
      CREATE TABLE IF NOT EXISTS payment_expenses (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        month_key TEXT NOT NULL,
        label TEXT NOT NULL,
        amount_cents INTEGER NOT NULL,
        category TEXT,
        notes TEXT,
        created_by TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )
    `);
    database.run('CREATE INDEX IF NOT EXISTS idx_payment_expense_month ON payment_expenses (month_key)');
  } catch {
    /* ok */
  }
  try {
    database.run(`
      CREATE TABLE IF NOT EXISTS oauth_exchange_codes (
        code TEXT PRIMARY KEY,
        staff_id INTEGER NOT NULL,
        session_token TEXT,
        needs_2fa INTEGER NOT NULL DEFAULT 0,
        expires_at INTEGER NOT NULL
      )
    `);
    database.run('CREATE INDEX IF NOT EXISTS idx_oauth_exchange_expires ON oauth_exchange_codes (expires_at)');
  } catch {
    /* ok */
  }
  try {
    database.run(`
      CREATE TABLE IF NOT EXISTS staff_identity_links (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        staff_id INTEGER NOT NULL,
        link_type TEXT NOT NULL,
        link_value TEXT NOT NULL,
        label TEXT,
        created_by TEXT,
        created_at INTEGER NOT NULL,
        UNIQUE(link_type, link_value)
      )
    `);
    database.run(
      'CREATE INDEX IF NOT EXISTS idx_staff_identity_staff ON staff_identity_links (staff_id)'
    );
  } catch {
    /* ok */
  }
  try {
    database.run(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_tickets_discord_channel_unique
      ON tickets(discord_channel_id)
      WHERE discord_channel_id IS NOT NULL AND TRIM(discord_channel_id) != ''
    `);
  } catch {
    /* ok */
  }
  try {
    const row = database.exec('SELECT COUNT(*) AS c FROM console_log');
    const count = row[0]?.values[0]?.[0] ?? 0;
    if (count > 120000) {
      database.run(`
        DELETE FROM console_log WHERE id NOT IN (
          SELECT id FROM console_log ORDER BY ts DESC LIMIT 100000
        )
      `);
      console.log(`[DB] Pruned console_log (${count} → 100000 rows)`);
    }
  } catch {
    /* ok */
  }
  try {
    database.run(`
      CREATE TABLE IF NOT EXISTS comprehension_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        uuid TEXT,
        username TEXT NOT NULL,
        overall_score INTEGER,
        data_quality INTEGER,
        traits_json TEXT,
        scan_mode TEXT,
        scanned_at INTEGER NOT NULL
      )
    `);
    database.run(
      'CREATE INDEX IF NOT EXISTS idx_comp_hist_user_ts ON comprehension_history (username, scanned_at DESC)'
    );
  } catch {
    /* ok */
  }
  try {
    database.run(`
      CREATE TABLE IF NOT EXISTS item_rarity_catalog (
        material_key TEXT PRIMARY KEY,
        display_name TEXT,
        rarity TEXT NOT NULL DEFAULT 'common',
        max_gain_per_hour REAL NOT NULL DEFAULT 128,
        notes TEXT,
        updated_by TEXT,
        updated_at INTEGER NOT NULL
      )
    `);
  } catch {
    /* ok */
  }
  try {
    database.run(`
      CREATE TABLE IF NOT EXISTS inventory_snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        uuid TEXT NOT NULL,
        username TEXT NOT NULL,
        server_id TEXT,
        ts INTEGER NOT NULL,
        slots_json TEXT NOT NULL
      )
    `);
    database.run(
      'CREATE INDEX IF NOT EXISTS idx_inv_snap_user_ts ON inventory_snapshots (uuid, ts DESC)'
    );
  } catch {
    /* ok */
  }
  try {
    database.run(`
      CREATE TABLE IF NOT EXISTS inventory_anomalies (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        uuid TEXT,
        username TEXT NOT NULL,
        server_id TEXT,
        detected_at INTEGER NOT NULL,
        severity TEXT NOT NULL DEFAULT 'warning',
        summary TEXT NOT NULL,
        details_json TEXT,
        acknowledged INTEGER NOT NULL DEFAULT 0
      )
    `);
    database.run(
      'CREATE INDEX IF NOT EXISTS idx_inv_anom_ts ON inventory_anomalies (detected_at DESC)'
    );
  } catch {
    /* ok */
  }
  try {
    database.run(`
      CREATE TABLE IF NOT EXISTS share_links (
        token TEXT PRIMARY KEY,
        resource_type TEXT NOT NULL,
        resource_id INTEGER NOT NULL,
        resource_meta TEXT,
        label TEXT,
        created_by TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        revoked INTEGER NOT NULL DEFAULT 0,
        view_count INTEGER NOT NULL DEFAULT 0
      )
    `);
    database.run(
      'CREATE INDEX IF NOT EXISTS idx_share_links_resource ON share_links (resource_type, resource_id)'
    );
  } catch {
    /* ok */
  }
  try {
    database.run(`
      CREATE TABLE IF NOT EXISTS staff_rep_referrals (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        referral_token TEXT NOT NULL UNIQUE,
        ticket_id INTEGER NOT NULL,
        ticket_number TEXT NOT NULL,
        staff_id INTEGER NOT NULL,
        staff_username TEXT NOT NULL,
        opener_discord_id TEXT,
        opener_name TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        used_at INTEGER,
        cancelled_at INTEGER
      )
    `);
    database.run(
      'CREATE INDEX IF NOT EXISTS idx_staff_rep_referrals_ticket ON staff_rep_referrals (ticket_id, created_at DESC)'
    );
    database.run(
      'CREATE INDEX IF NOT EXISTS idx_staff_rep_referrals_staff ON staff_rep_referrals (staff_id, created_at DESC)'
    );
  } catch {
    /* ok */
  }
  try {
    database.run(`
      CREATE TABLE IF NOT EXISTS staff_rep_entries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        referral_id INTEGER NOT NULL UNIQUE,
        staff_id INTEGER NOT NULL,
        staff_username TEXT NOT NULL,
        ticket_id INTEGER NOT NULL,
        ticket_number TEXT NOT NULL,
        rating INTEGER NOT NULL,
        comment TEXT,
        author_discord_id TEXT,
        author_name TEXT NOT NULL,
        created_at INTEGER NOT NULL
      )
    `);
    database.run(
      'CREATE INDEX IF NOT EXISTS idx_staff_rep_entries_staff ON staff_rep_entries (staff_id, created_at DESC)'
    );
  } catch {
    /* ok */
  }
  try {
    database.run(`
      CREATE TABLE IF NOT EXISTS moderation_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        event_type TEXT NOT NULL,
        player_uuid TEXT,
        player_name TEXT NOT NULL,
        ip TEXT,
        server_id TEXT,
        server_name TEXT,
        punishment_type TEXT,
        reason TEXT,
        staff_username TEXT,
        message_preview TEXT,
        detail_json TEXT,
        ts INTEGER NOT NULL
      )
    `);
    database.run(
      'CREATE INDEX IF NOT EXISTS idx_mod_events_ts ON moderation_events (ts DESC)'
    );
    database.run(
      'CREATE INDEX IF NOT EXISTS idx_mod_events_type ON moderation_events (event_type, ts DESC)'
    );
    database.run(
      'CREATE INDEX IF NOT EXISTS idx_mod_events_player ON moderation_events (player_name, ts DESC)'
    );
  } catch {
    /* ok */
  }
}

function loadDatabaseFile(SQL, filePath) {
  const bytes = fs.readFileSync(filePath);
  const database = new SQL.Database(bytes);
  const check = database.exec('PRAGMA integrity_check');
  const status = check[0]?.values[0]?.[0];
  if (status && status !== 'ok') {
    throw new Error(`integrity check failed: ${status}`);
  }
  return database;
}

function createStatement(session, sql, schedulePersist) {
  const runOp = (fn) => session.withLock(fn);

  return {
    get(...params) {
      return runOp((database) => {
        const stmt = database.prepare(sql);
        try {
          if (params.length) stmt.bind(params);
          if (stmt.step()) return stmt.getAsObject();
          return undefined;
        } finally {
          stmt.free();
        }
      });
    },
    all(...params) {
      return runOp((database) => {
        const stmt = database.prepare(sql);
        const rows = [];
        try {
          if (params.length) stmt.bind(params);
          while (stmt.step()) rows.push(stmt.getAsObject());
          return rows;
        } finally {
          stmt.free();
        }
      });
    },
    run(...params) {
      return runOp((database) => {
        const stmt = database.prepare(sql);
        try {
          if (params.length) stmt.bind(params);
          while (stmt.step()) {
            /* consume */
          }
        } finally {
          stmt.free();
        }
        let lastInsertRowid = null;
        const idStmt = database.prepare('SELECT last_insert_rowid() AS id');
        try {
          if (idStmt.step()) {
            const row = idStmt.getAsObject();
            lastInsertRowid = row.id ?? null;
          }
        } finally {
          idStmt.free();
        }
        schedulePersist();
        return { changes: database.getRowsModified(), lastInsertRowid };
      });
    },
  };
}

function createDbSession(SQL, dbPath) {
  let database = null;
  let persistLocked = false;
  let activeOps = 0;

  const loadFromPath = (filePath) => {
    if (database) {
      try {
        database.close();
      } catch {
        /* ignore */
      }
    }
    database = loadDatabaseFile(SQL, filePath);
    for (const stmt of SCHEMA.split(';').map((s) => s.trim()).filter(Boolean)) {
      try {
        database.run(stmt);
      } catch {
        /* ok */
      }
    }
    migrate(database);
  };

  const initFresh = () => {
    if (database) {
      try {
        database.close();
      } catch {
        /* ignore */
      }
    }
    database = new SQL.Database();
    for (const stmt of SCHEMA.split(';').map((s) => s.trim()).filter(Boolean)) {
      try {
        database.run(stmt);
      } catch {
        /* ok */
      }
    }
    migrate(database);
  };

  const reload = () => {
    const bak = `${dbPath}.bak`;
    if (fs.existsSync(bak)) {
      console.warn('[DB] Reloading from panel.db.bak after I/O error');
      loadFromPath(bak);
      return;
    }
    if (fs.existsSync(dbPath)) {
      console.warn('[DB] Reloading from panel.db after I/O error');
      try {
        loadFromPath(dbPath);
        return;
      } catch (err) {
        console.error(`[DB] panel.db unreadable (${err.message})`);
      }
    }
    console.error('[DB] Starting fresh in-memory database');
    initFresh();
  };

  const withLock = (fn, retried = false) => {
    while (persistLocked) {
      /* wait until export finishes — export is sync and blocks the event loop */
    }
    activeOps++;
    try {
      return fn(database);
    } catch (err) {
      if (!retried && isDbIoError(err) && !isDbMemoryError(err)) {
        console.error('[DB] Query failed:', formatDbError(err));
        reload();
        return withLock(fn, true);
      }
      if (isDbMemoryError(err)) {
        console.error('[DB] Query failed (out of memory):', formatDbError(err));
      }
      throw err;
    } finally {
      activeOps--;
    }
  };

  const waitForIdle = () => {
    while (activeOps > 0) {
      /* spin until in-flight queries finish */
    }
  };

  return {
    get database() {
      return database;
    },
    loadFromPath,
    initFresh,
    reload,
    withLock,
    waitForIdle,
    setPersistLocked(value) {
      persistLocked = value;
    },
  };
}

export async function openDatabase(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  const dbPath = path.join(dataDir, 'panel.db');
  const bakPath = `${dbPath}.bak`;
  removeStaleWalFiles(dbPath);

  const SQL = await initSqlJs();
  const session = createDbSession(SQL, dbPath);

  if (fs.existsSync(dbPath)) {
    try {
      session.loadFromPath(dbPath);
    } catch (err) {
      const backup = `${dbPath}.corrupt-${Date.now()}`;
      console.error(`[DB] panel.db unreadable (${err.message})`);
      try {
        fs.copyFileSync(dbPath, backup);
      } catch {
        /* ignore */
      }
      if (fs.existsSync(bakPath)) {
        try {
          session.loadFromPath(bakPath);
          console.log('[DB] Recovered from panel.db.bak');
        } catch (bakErr) {
          console.error(`[DB] Backup also unreadable (${bakErr.message})`);
          session.initFresh();
        }
      } else {
        session.initFresh();
      }
    }
  } else if (fs.existsSync(bakPath)) {
    try {
      session.loadFromPath(bakPath);
      console.log('[DB] Loaded panel.db.bak (no panel.db found)');
    } catch {
      session.initFresh();
    }
  } else {
    session.initFresh();
  }

  let persistTimer = null;
  let persistAgain = false;
  let persistInFlight = false;
  let persistPausedUntil = 0;

  const maintenanceDb = {
    prepare(sql) {
      return createStatement(session, sql, () => {});
    },
    transaction(fn) {
      return session.withLock((database) => {
        database.run('BEGIN IMMEDIATE');
        try {
          const result = fn();
          database.run('COMMIT');
          return result;
        } catch (err) {
          try {
            database.run('ROLLBACK');
          } catch {
            /* ignore */
          }
          throw err;
        }
      });
    },
  };

  const flushPersist = () => {
    if (Date.now() < persistPausedUntil) {
      persistAgain = true;
      return;
    }
    if (persistInFlight) {
      persistAgain = true;
      return;
    }
    persistInFlight = true;
    session.setPersistLocked(true);
    session.waitForIdle();
    try {
      if (persistPausedUntil > 0) {
        try {
          runDatabaseMaintenance(maintenanceDb, { vacuum: false, aggressive: true });
        } catch (trimErr) {
          console.warn('[DB] Pre-save trim failed:', formatDbError(trimErr));
        }
      }
      const tmp = `${dbPath}.tmp`;
      const bytes = session.database.export();
      fs.writeFileSync(tmp, Buffer.from(bytes));
      fs.renameSync(tmp, dbPath);
      try {
        fs.copyFileSync(dbPath, bakPath);
      } catch (err) {
        console.warn('[DB] Could not write backup:', formatDbError(err));
      }
    } catch (err) {
      const msg = formatDbError(err);
      console.error('[DB] Failed to save panel.db:', msg);
      if (isDbMemoryError(err)) {
        persistPausedUntil = Date.now();
        try {
          runDatabaseMaintenance(maintenanceDb, { vacuum: false, aggressive: true });
        } catch (trimErr) {
          console.warn('[DB] Emergency trim failed:', formatDbError(trimErr));
        }
        console.warn(`[DB] Pausing disk saves for ${PERSIST_PAUSE_MS / 1000}s to reduce memory pressure`);
      }
    } finally {
      session.setPersistLocked(false);
      persistInFlight = false;
      if (persistAgain) {
        persistAgain = false;
        schedulePersist();
      }
    }
  };

  const schedulePersist = () => {
    if (Date.now() < persistPausedUntil) return;
    if (persistTimer) return;
    persistTimer = setTimeout(() => {
      persistTimer = null;
      flushPersist();
    }, PERSIST_DEBOUNCE_MS);
    if (persistTimer.unref) persistTimer.unref();
  };

  const saveInterval = setInterval(flushPersist, PERSIST_INTERVAL_MS);
  if (saveInterval.unref) saveInterval.unref();

  return {
    prepare(sql) {
      return createStatement(session, sql, schedulePersist);
    },
    exec(sql) {
      session.withLock((database) => {
        database.run(sql);
      });
      schedulePersist();
    },
    transaction(fn) {
      return session.withLock((database) => {
        database.run('BEGIN IMMEDIATE');
        try {
          const result = fn();
          database.run('COMMIT');
          schedulePersist();
          return result;
        } catch (err) {
          try {
            database.run('ROLLBACK');
          } catch {
            /* ignore */
          }
          throw err;
        }
      });
    },
    save: flushPersist,
    close() {
      clearInterval(saveInterval);
      if (persistTimer) {
        clearTimeout(persistTimer);
        persistTimer = null;
      }
      flushPersist();
      try {
        session.database.close();
      } catch {
        /* ignore */
      }
    },
  };
}
