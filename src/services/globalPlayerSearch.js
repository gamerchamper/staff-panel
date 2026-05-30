import { isPlayerBlacklisted } from './playerBlacklist.js';
import { buildPlayerLookup } from './playerLookup.js';

/**
 * Global player search: online bridge list, registry, lookup summary, blacklist.
 */
export async function globalPlayerSearch(db, bridge, query) {
  const q = String(query || '').trim();
  if (q.length < 2) return { query: q, error: 'Enter at least 2 characters' };

  const blacklisted = isPlayerBlacklisted(db, q);
  const qLower = q.toLowerCase();
  const like = `%${q}%`;

  let online = [];
  let bridgeError = null;
  if (bridge?.anyOnline?.()) {
    try {
      const data = await bridge.request('players', {});
      online = (data.players || [])
        .filter((p) => String(p.name || '').toLowerCase().includes(qLower))
        .slice(0, 12)
        .map((p) => ({ name: p.name, uuid: p.uuid }));
    } catch (e) {
      bridgeError = e.message;
    }
  }

  const registry = db
    .prepare(
      `
      SELECT uuid, username, first_seen, last_seen FROM player_registry
      WHERE username LIKE ? COLLATE NOCASE OR uuid = ?
      ORDER BY last_seen DESC LIMIT 8
    `
    )
    .all(like, q);

  let lookup = null;
  if (!blacklisted) {
    try {
      const data = buildPlayerLookup(db, q);
      if (data) {
        lookup = {
          username: data.player?.username || q,
          uuid: data.player?.uuid || null,
          punishments: data.punishments?.length || 0,
          cases: data.cases?.length || 0,
          tickets: data.tickets?.length || 0,
          chatMessages: data.stats?.chatMessages || 0,
        };
      }
    } catch {
      lookup = null;
    }
  }

  return {
    query: q,
    blacklisted,
    blacklistedNote: blacklisted ? 'Hidden from lists and chat — owner blacklist' : null,
    online,
    bridgeError,
    registry: registry.map((r) => ({
      uuid: r.uuid,
      username: r.username,
      firstSeen: r.first_seen,
      lastSeen: r.last_seen,
    })),
    lookup,
  };
}
