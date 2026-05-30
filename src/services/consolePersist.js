import { ensureServer, mergeLines, getLines, setNextLineId, getPluginConsoleSinceId, notePluginConsoleIds } from './consoleStore.js';

const MAX_DB_ROWS_PER_SERVER = 25000;
const CONSOLE_FLUSH_MS = 2000;
const MAX_PENDING_LINES_PER_SERVER = 800;

const pendingByServer = new Map();
let flushTimer = null;
let boundDb = null;

function scheduleConsoleFlush() {
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    flushPendingConsole();
  }, CONSOLE_FLUSH_MS);
  if (flushTimer.unref) flushTimer.unref();
}

function trimConsoleRows(db, serverId) {
  const count = db.prepare('SELECT COUNT(*) AS c FROM console_log WHERE server_id = ?').get(serverId);
  if (count && count.c > MAX_DB_ROWS_PER_SERVER) {
    const trim = count.c - MAX_DB_ROWS_PER_SERVER + 1000;
    db.prepare(`
      DELETE FROM console_log WHERE id IN (
        SELECT id FROM console_log WHERE server_id = ? ORDER BY ts ASC LIMIT ?
      )
    `).run(serverId, trim);
  }
}

function flushPendingConsole() {
  if (!boundDb || pendingByServer.size === 0) return;

  const batches = [...pendingByServer.entries()].map(([serverId, buf]) => {
    pendingByServer.delete(serverId);
    return {
      serverId,
      serverName: buf.serverName,
      lines: buf.lines,
    };
  });

  const insert = boundDb.prepare(`
    INSERT INTO console_log (server_id, server_name, level, message, ts)
    VALUES (?, ?, ?, ?, ?)
  `);

  try {
    boundDb.transaction(() => {
      for (const batch of batches) {
        if (!batch.lines.length) continue;
        for (const line of batch.lines) {
          insert.run(
            batch.serverId,
            batch.serverName || null,
            line.level || 'INFO',
            line.message || '',
            line.ts || Date.now()
          );
        }
        trimConsoleRows(boundDb, batch.serverId);
      }
    });
  } catch (err) {
    console.error('[console] DB flush failed:', err?.message || String(err));
    for (const batch of batches) {
      if (!batch.lines.length) continue;
      const existing = pendingByServer.get(batch.serverId);
      if (existing) {
        existing.lines.unshift(...batch.lines);
      } else {
        pendingByServer.set(batch.serverId, {
          serverName: batch.serverName,
          lines: [...batch.lines],
        });
      }
    }
  }
}

/** Call once at startup so batched console writes can flush. */
export function bindConsolePersistDb(db) {
  boundDb = db;
}

export function persistConsoleLine(db, serverId, serverName, line) {
  ensureServer(serverId, serverName);
  if (!boundDb) boundDb = db;

  let buf = pendingByServer.get(serverId);
  if (!buf) {
    buf = { serverName: serverName || null, lines: [] };
    pendingByServer.set(serverId, buf);
  }
  if (serverName) buf.serverName = serverName;
  buf.lines.push({
    level: line.level || 'INFO',
    message: line.message || '',
    ts: line.ts || Date.now(),
  });
  if (buf.lines.length > MAX_PENDING_LINES_PER_SERVER) {
    buf.lines.splice(0, buf.lines.length - MAX_PENDING_LINES_PER_SERVER);
  }

  scheduleConsoleFlush();
}

export function flushConsolePersist() {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  flushPendingConsole();
  if (boundDb?.save) boundDb.save();
}

export function listConsoleSessions(db, serverId, limit = 60) {
  return db
    .prepare(`
      SELECT
        date(ts / 1000, 'unixepoch', 'localtime') AS day,
        COUNT(*) AS lineCount,
        MIN(ts) AS startTs,
        MAX(ts) AS endTs
      FROM console_log
      WHERE server_id = ?
      GROUP BY day
      ORDER BY day DESC
      LIMIT ?
    `)
    .all(serverId, limit);
}

export function getConsoleFromDb(db, serverId, { since = 0, sinceId = 0, day = null, limit = 2000 } = {}) {
  if (day) {
    return db
      .prepare(`
        SELECT id, level, message, ts FROM console_log
        WHERE server_id = ?
          AND date(ts / 1000, 'unixepoch', 'localtime') = ?
        ORDER BY id ASC
        LIMIT ?
      `)
      .all(serverId, day, limit);
  }
  const sid = Number(sinceId) || 0;
  if (sid > 0) {
    return db
      .prepare(`
        SELECT id, level, message, ts FROM console_log
        WHERE server_id = ? AND id > ?
        ORDER BY id ASC
        LIMIT ?
      `)
      .all(serverId, sid, limit);
  }
  if (since > 0) {
    return db
      .prepare(`
        SELECT id, level, message, ts FROM console_log
        WHERE server_id = ? AND ts > ?
        ORDER BY id ASC
        LIMIT ?
      `)
      .all(serverId, since, limit);
  }
  return db
    .prepare(`
      SELECT id, level, message, ts FROM console_log
      WHERE server_id = ?
      ORDER BY id DESC
      LIMIT ?
    `)
    .all(serverId, limit)
    .reverse();
}

export function hydrateConsoleBuffer(db, serverId, serverName) {
  const rows = getConsoleFromDb(db, serverId, { limit: 3000 });
  if (rows.length) {
    mergeLines(
      serverId,
      serverName,
      rows.map((r) => ({ id: r.id, level: r.level, message: r.message, ts: r.ts }))
    );
    const maxId = Math.max(...rows.map((r) => Number(r.id) || 0));
    setNextLineId(serverId, maxId + 1);
  } else {
    setNextLineId(serverId, 1);
  }
}

export function getLiveOrDbLines(db, serverId, sinceId, limit) {
  const sid = Number(sinceId) || 0;
  const mem = getLines(serverId, sid, limit);
  if (mem.length) return mem;
  const dbRows = getConsoleFromDb(db, serverId, { sinceId: sid, limit });
  return dbRows.map((r) => ({ id: r.id, level: r.level, message: r.message, ts: r.ts }));
}
