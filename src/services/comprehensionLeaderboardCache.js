import fs from 'fs';
import path from 'path';

/** How long cached leaderboard remains fresh before background refresh. */
export const LEADERBOARD_REFRESH_INTERVAL_MS = 3 * 60 * 60 * 1000;

const CACHE_FILENAME = 'comprehension-leaderboard.json';
const memory = { entry: null };

function cacheFilePath(dataDir) {
  return path.join(dataDir, CACHE_FILENAME);
}

export function planCacheKey(planCfg) {
  return `${planCfg?.baseUrl || ''}|${planCfg?.serverName || ''}`;
}

function readDisk(dataDir) {
  const file = cacheFilePath(dataDir);
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function writeDisk(dataDir, envelope) {
  const file = cacheFilePath(dataDir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(envelope), 'utf8');
}

export function initLeaderboardCache(dataDir) {
  const disk = readDisk(dataDir);
  if (disk?.payload) memory.entry = disk;
}

export function getCachedLeaderboard(dataDir, cacheKey) {
  let entry = memory.entry;
  if (!entry || entry.cacheKey !== cacheKey) {
    const disk = readDisk(dataDir);
    if (disk?.cacheKey === cacheKey && disk.payload) {
      entry = disk;
      memory.entry = disk;
    } else {
      return null;
    }
  }

  const savedAt = Number(entry.savedAt) || 0;
  const age = Date.now() - savedAt;
  const stale = age >= LEADERBOARD_REFRESH_INTERVAL_MS;

  return {
    payload: entry.payload,
    savedAt,
    stale,
    cacheKey: entry.cacheKey,
    nextRefreshAt: savedAt + LEADERBOARD_REFRESH_INTERVAL_MS,
  };
}

export function saveLeaderboardCache(dataDir, cacheKey, payload) {
  const envelope = {
    version: 1,
    cacheKey,
    savedAt: Date.now(),
    payload,
  };
  memory.entry = envelope;
  try {
    writeDisk(dataDir, envelope);
  } catch (e) {
    console.warn('[Comprehension LB] Failed to write cache file:', e.message);
  }
}

export function isLeaderboardCacheStale(dataDir, cacheKey) {
  const hit = getCachedLeaderboard(dataDir, cacheKey);
  return !hit || hit.stale;
}
