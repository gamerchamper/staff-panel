/** In-memory console lines per linked server (fed by bridge events + history fetch). */

const MAX_PER_SERVER = 3000;

/** @type {Map<string, { serverName: string, lines: object[] }>} */
const buffers = new Map();

/** Next line id to assign per server (kept above max DB id after hydrate). */
const nextIdByServer = new Map();

/** Last seen plugin buffer seq per server (StaffBridge in-memory console, not DB ids). */
const pluginSinceIdByServer = new Map();

export function getPluginConsoleSinceId(serverId) {
  return pluginSinceIdByServer.get(serverId) ?? 0;
}

export function notePluginConsoleIds(serverId, lines) {
  let max = pluginSinceIdByServer.get(serverId) ?? 0;
  for (const line of lines || []) {
    const id = Number(line?.id);
    if (Number.isFinite(id) && id > max) max = id;
  }
  if (max > 0) pluginSinceIdByServer.set(serverId, max);
}

export function ensureServer(serverId, serverName) {
  if (!buffers.has(serverId)) {
    buffers.set(serverId, { serverName: serverName || serverId, lines: [] });
  } else if (serverName) {
    buffers.get(serverId).serverName = serverName;
  }
  if (!nextIdByServer.has(serverId)) {
    nextIdByServer.set(serverId, 1);
  }
}

export function setNextLineId(serverId, nextId) {
  const n = Number(nextId);
  if (!Number.isFinite(n) || n < 1) return;
  nextIdByServer.set(serverId, n);
}

function assignLineId(serverId, line) {
  const existing = Number(line?.id);
  if (Number.isFinite(existing) && existing > 0) {
    const next = nextIdByServer.get(serverId) ?? 1;
    if (existing >= next) nextIdByServer.set(serverId, existing + 1);
    return { ...line, id: existing };
  }
  ensureServer(serverId);
  const id = nextIdByServer.get(serverId) ?? 1;
  nextIdByServer.set(serverId, id + 1);
  return {
    id,
    level: line.level || 'INFO',
    message: line.message || '',
    ts: line.ts || Date.now(),
  };
}

export function appendLine(serverId, serverName, line) {
  ensureServer(serverId, serverName);
  const buf = buffers.get(serverId);
  const row = assignLineId(serverId, line);
  buf.lines.push(row);
  if (buf.lines.length > MAX_PER_SERVER) {
    buf.lines.splice(0, buf.lines.length - MAX_PER_SERVER);
  }
  return row;
}

export function mergeLines(serverId, serverName, lines) {
  ensureServer(serverId, serverName);
  const buf = buffers.get(serverId);
  const existingKeys = new Set(buf.lines.map((l) => lineKey(l)));
  for (const line of lines) {
    const row = assignLineId(serverId, line);
    const key = lineKey(row);
    if (!existingKeys.has(key)) {
      buf.lines.push(row);
      existingKeys.add(key);
    }
  }
  buf.lines.sort((a, b) => (a.id || 0) - (b.id || 0) || (a.ts || 0) - (b.ts || 0));
  if (buf.lines.length > MAX_PER_SERVER) {
    buf.lines = buf.lines.slice(-MAX_PER_SERVER);
  }
}

function lineKey(l) {
  if (l.id != null) return `id:${l.id}`;
  return `ts:${l.ts}:${l.message}`;
}

export function getLines(serverId, sinceId = 0, limit = 500) {
  const buf = buffers.get(serverId);
  if (!buf) return [];
  const sid = Number(sinceId) || 0;
  const filtered = sid > 0 ? buf.lines.filter((l) => (Number(l.id) || 0) > sid) : buf.lines;
  return filtered.slice(-limit);
}

export function listServers() {
  return [...buffers.entries()].map(([serverId, b]) => ({
    serverId,
    serverName: b.serverName,
    lineCount: b.lines.length,
    lastTs: b.lines.length ? b.lines[b.lines.length - 1].ts : 0,
    lastId: b.lines.length ? b.lines[b.lines.length - 1].id : 0,
  }));
}
