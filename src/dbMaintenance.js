/**
 * Keeps panel.db from growing without bound (chat/console logs dominate size).
 */

const MAX_CHAT_ROWS = 50_000;
const MAX_CONSOLE_ROWS = 25_000;
const EMERGENCY_MAX_CHAT_ROWS = 25_000;
const EMERGENCY_MAX_CONSOLE_ROWS = 12_000;
const CHAT_TRIM_BATCH = 5_000;
const CONSOLE_TRIM_BATCH = 5_000;

function tableCount(db, table) {
  const row = db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get();
  return Number(row?.c) || 0;
}

function trimTable(db, table, maxRows, batchSize) {
  const count = tableCount(db, table);
  if (count <= maxRows) return 0;
  const remove = Math.min(batchSize, count - maxRows);
  if (remove <= 0) return 0;
  db.prepare(
    `DELETE FROM ${table} WHERE id IN (SELECT id FROM ${table} ORDER BY ts ASC, id ASC LIMIT ?)`
  ).run(remove);
  return remove;
}

/**
 * Trim old chat/console rows and compact the database file.
 * @returns {{ chatRemoved: number, consoleRemoved: number, vacuumed: boolean }}
 */
export function runDatabaseMaintenance(db, { vacuum = true, aggressive = false } = {}) {
  let chatRemoved = 0;
  let consoleRemoved = 0;
  const maxChat = aggressive ? EMERGENCY_MAX_CHAT_ROWS : MAX_CHAT_ROWS;
  const maxConsole = aggressive ? EMERGENCY_MAX_CONSOLE_ROWS : MAX_CONSOLE_ROWS;

  for (let pass = 0; pass < 30; pass++) {
    let c = 0;
    let o = 0;
    db.transaction(() => {
      c = trimTable(db, 'chat_log', maxChat, CHAT_TRIM_BATCH);
      o = trimTable(db, 'console_log', maxConsole, CONSOLE_TRIM_BATCH);
    });
    chatRemoved += c;
    consoleRemoved += o;
    if (!c && !o) break;
  }

  let vacuumed = false;
  if (vacuum && (chatRemoved > 0 || consoleRemoved > 0)) {
    try {
      db.exec('VACUUM');
      vacuumed = true;
    } catch (err) {
      console.warn('[DB] VACUUM failed:', err.message);
    }
  }

  return { chatRemoved, consoleRemoved, vacuumed };
}

export function logDatabaseMaintenance(result) {
  const parts = [];
  if (result.chatRemoved > 0) parts.push(`${result.chatRemoved} old chat row(s) removed`);
  if (result.consoleRemoved > 0) parts.push(`${result.consoleRemoved} old console row(s) removed`);
  if (result.vacuumed) parts.push('database compacted');
  if (parts.length) {
    console.log(`[DB] Maintenance: ${parts.join('; ')}`);
  }
}

export function getDatabaseStats(db) {
  return {
    chatRows: tableCount(db, 'chat_log'),
    consoleRows: tableCount(db, 'console_log'),
    caseRows: tableCount(db, 'punishment_cases'),
  };
}
