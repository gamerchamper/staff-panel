import fs from 'fs';
import path from 'path';
import readline from 'readline';

export function getArchiveDir(dataDir) {
  const dir = path.join(dataDir, 'chat-archive');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function dayKey(ts = Date.now()) {
  return new Date(ts).toISOString().slice(0, 10);
}

/**
 * Append one chat line to daily JSONL archive.
 */
export function appendChatArchive(dataDir, entry) {
  const dir = getArchiveDir(dataDir);
  const day = dayKey(entry.ts || Date.now());
  const file = path.join(dir, `${day}.jsonl`);
  const line = JSON.stringify({
    serverId: entry.serverId,
    serverName: entry.serverName,
    playerUuid: entry.uuid,
    playerName: entry.player,
    displayName: entry.displayName,
    prefix: entry.prefix,
    suffix: entry.suffix,
    primaryGroup: entry.primaryGroup,
    message: entry.message,
    messageLegacy: entry.messageLegacy,
    channel: entry.channel || 'global',
    ts: entry.ts || Date.now(),
  });
  fs.appendFileSync(file, line + '\n');
}

export function listArchiveDays(dataDir) {
  const dir = getArchiveDir(dataDir);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.jsonl'))
    .map((f) => f.replace('.jsonl', ''))
    .sort()
    .reverse();
}

export async function readArchiveDay(dataDir, day, filters = {}) {
  const file = path.join(getArchiveDir(dataDir), `${day}.jsonl`);
  if (!fs.existsSync(file)) return [];

  const rows = [];
  const rl = readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity });

  for await (const line of rl) {
    if (!line.trim()) continue;
    try {
      const row = JSON.parse(line);
      if (filters.serverId && row.serverId !== filters.serverId) continue;
      if (filters.player) {
        const q = filters.player.toLowerCase();
        if (
          !row.playerName?.toLowerCase().includes(q) &&
          !row.displayName?.toLowerCase().includes(q)
        ) {
          continue;
        }
      }
      if (filters.query) {
        const q = filters.query.toLowerCase();
        if (
          !row.message?.toLowerCase().includes(q) &&
          !row.messageLegacy?.toLowerCase().includes(q)
        ) {
          continue;
        }
      }
      rows.push(row);
    } catch {
      /* skip bad line */
    }
  }
  return rows;
}
