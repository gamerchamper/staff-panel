/**
 * Chat logged on Velocity and backend Paper often duplicates the same line.
 * Prefer the default / Paper server over proxy when deduping "all servers" views.
 */

function messageText(m) {
  return String(m.message || m.message_legacy || m.messageLegacy || '').trim();
}

function playerKey(m) {
  return String(m.player_uuid || m.playerUuid || m.player_name || m.playerName || '')
    .toLowerCase()
    .trim();
}

function serverIdOf(m) {
  return String(m.server_id || m.serverId || 'default').trim();
}

function serverRank(serverId, serverTypes, preferredServerId) {
  if (preferredServerId && serverId === preferredServerId) return 0;
  const t = serverTypes[serverId] || 'paper';
  if (t === 'velocity') return 2;
  return 1;
}

/**
 * @param {object[]} messages
 * @param {{ preferredServerId?: string, serverTypes?: Record<string, string> }} opts
 */
export function dedupeChatMessages(messages, opts = {}) {
  const preferredServerId = String(opts.preferredServerId || '').trim();
  const serverTypes = opts.serverTypes || {};
  const windowMs = opts.windowMs ?? 2500;

  const sorted = [...messages].sort((a, b) => (a.ts || 0) - (b.ts || 0));
  const kept = [];

  for (const m of sorted) {
    const text = messageText(m);
    if (!text) {
      kept.push(m);
      continue;
    }
    const pk = playerKey(m);
    const ts = m.ts || 0;

    const dupIdx = kept.findIndex((k) => {
      const dt = Math.abs((k.ts || 0) - ts);
      if (dt > windowMs) return false;
      const kPk = playerKey(k);
      if (pk && kPk && pk !== kPk) return false;
      return messageText(k) === text;
    });

    if (dupIdx >= 0) {
      const existing = kept[dupIdx];
      const rankNew = serverRank(serverIdOf(m), serverTypes, preferredServerId);
      const rankOld = serverRank(serverIdOf(existing), serverTypes, preferredServerId);
      if (rankNew < rankOld) kept[dupIdx] = m;
      continue;
    }
    kept.push(m);
  }

  return kept;
}

export function filterChatByServer(messages, serverFilter) {
  const f = String(serverFilter || '').trim();
  if (!f || f === 'all') return messages;
  return messages.filter((m) => serverIdOf(m) === f);
}

export function listChatServersForMessages(messages, linkedServers = []) {
  const typeBySlug = Object.fromEntries(
    linkedServers.map((s) => [s.slug || s.serverId, s.bridgeType || s.bridge_type || 'paper'])
  );
  const counts = new Map();
  for (const m of messages) {
    const id = serverIdOf(m);
    if (!counts.has(id)) {
      counts.set(id, {
        id,
        name: m.server_name || m.serverName || id,
        bridgeType: typeBySlug[id] || 'paper',
        count: 0,
      });
    }
    counts.get(id).count++;
  }
  return [...counts.values()].sort((a, b) => {
    const ra = serverRank(a.id, typeBySlug, '');
    const rb = serverRank(b.id, typeBySlug, '');
    if (ra !== rb) return ra - rb;
    return a.name.localeCompare(b.name);
  });
}

/**
 * Filter by server, then dedupe when viewing all servers.
 */
export function preparePlayerChatMessages(messages, { serverFilter, preferredServerId, serverTypes }) {
  const filtered = filterChatByServer(messages, serverFilter);
  const f = String(serverFilter || '').trim();
  if (f && f !== 'all') return filtered;
  return dedupeChatMessages(filtered, { preferredServerId, serverTypes });
}
