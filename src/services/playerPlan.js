/**
 * PlayerPlan (Plan Analytics) HTTP API client.
 * @see https://github.com/plan-player-analytics/Plan/blob/master/Plan/json-endpoints.md
 */

const DEFAULT_TIMEOUT_MS = 12_000;
const CACHE_TTL_MS = 90_000;
const playerCache = new Map();

function cacheKey(baseUrl, player, server) {
  return `${baseUrl}|${server || ''}|${String(player).toLowerCase()}`;
}

export function getPlayerPlanSettings(settings) {
  const enabled = settings?.playerPlanEnabled === true;
  const baseUrl = String(settings?.playerPlanBaseUrl || '').trim().replace(/\/+$/, '');
  const serverName = String(settings?.playerPlanServerName || '').trim();
  return { enabled, baseUrl, serverName, configured: enabled && !!baseUrl };
}

function buildPlanUrl(baseUrl, path, params = {}) {
  const url = new URL(path.startsWith('/') ? path : `/${path}`, `${baseUrl}/`);
  for (const [k, v] of Object.entries(params)) {
    if (v != null && String(v).length) url.searchParams.set(k, String(v));
  }
  return url.toString();
}

async function planFetch(url, timeoutMs = DEFAULT_TIMEOUT_MS) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { Accept: 'application/json', 'Accept-Encoding': 'gzip' },
    });
    const text = await res.text();
    let body;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = { error: text?.slice(0, 200) || 'Invalid JSON response' };
    }
    if (!res.ok) {
      const msg = body?.error || body?.message || `HTTP ${res.status}`;
      throw new Error(typeof msg === 'string' ? msg : JSON.stringify(msg));
    }
    if (body?.error) throw new Error(String(body.error));
    return body;
  } finally {
    clearTimeout(timer);
  }
}

function parseExtensions(extensions) {
  const values = {};
  const rows = [];
  const ingestBlock = (ext, pluginFallback = 'Extension') => {
    const plugin = ext.extensionInformation?.pluginName || pluginFallback;
    for (const tab of ext.tabs || []) {
      for (const v of tab.values || []) {
        const desc = v.description || {};
        const key = desc.name || desc.text;
        if (!key) continue;
        const label = desc.text || key;
        const entry = {
          plugin,
          key,
          label,
          value: v.value,
          type: v.type,
          description: desc.description || '',
        };
        values[`${plugin}.${key}`] = v.value;
        rows.push(entry);
      }
    }
  };

  for (const wrapper of extensions || []) {
    if (Array.isArray(wrapper.extensionData) && wrapper.extensionData.length) {
      for (const ext of wrapper.extensionData) ingestBlock(ext);
      continue;
    }
    ingestBlock(wrapper);
  }
  return { values, rows };
}

function formatPlaytime(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return '0m';
  const mins = Math.floor(n / 60_000);
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h < 48) return m ? `${h}h ${m}m` : `${h}h`;
  const d = Math.floor(h / 24);
  const rh = h % 24;
  return rh ? `${d}d ${rh}h` : `${d}d`;
}

function cleanActivityGroup(raw) {
  const s = String(raw || '');
  if (!s) return null;
  const stripped = s
    .replace(/^html\.label\./i, '')
    .replace(/_/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .trim();
  if (!stripped) return s;
  return stripped.charAt(0).toUpperCase() + stripped.slice(1);
}

/**
 * Normalize Plan /v1/player response for comprehension + UI.
 */
export function normalizePlanPlayer(raw) {
  if (!raw || typeof raw !== 'object') return null;

  const info = raw.info || {};
  const kills = raw.kill_data || {};
  const recent = raw.online_activity || {};
  const ext = parseExtensions(raw.extensions);

  const playtimeMs = Number(info.playtime) || 0;
  const afkMs = Number(info.afk_time) || 0;
  const activeMs = Number(info.active_playtime) || Math.max(0, playtimeMs - afkMs);
  const afkRatio = playtimeMs > 0 ? afkMs / playtimeMs : 0;

  const sessions = Array.isArray(raw.sessions) ? raw.sessions : [];
  const connections = Array.isArray(raw.connections) ? raw.connections : [];
  const countries = [
    ...new Set(connections.map((c) => c.geolocation).filter(Boolean)),
  ];

  const playerKills7d = Number(kills.player_kills_7d) || 0;
  const playerKills30d = Number(kills.player_kills_30d) || 0;
  const deaths7d = Number(kills.deaths_7d) || 0;
  const mobKills30d = Number(kills.mob_kills_30d) || 0;

  const playtime7d = Number(recent.playtime_7d) || 0;
  const playtime30d = Number(recent.playtime_30d) || 0;
  const sessions7d = Number(recent.session_count_7d) || 0;
  const sessions30d = Number(recent.session_count_30d) || 0;

  return {
    uuid: info.uuid || null,
    name: info.name || null,
    online: !!info.online,
    registered: Number(info.registered) || null,
    lastSeen: Number(info.last_seen) || null,
    playtimeMs,
    playtimeLabel: formatPlaytime(playtimeMs),
    activePlaytimeMs: activeMs,
    activePlaytimeLabel: formatPlaytime(activeMs),
    afkRatio: Math.round(afkRatio * 100),
    sessionCount: Number(info.session_count) || sessions.length,
    activityIndex: Number(info.activity_index) || 0,
    activityGroup: cleanActivityGroup(info.activity_index_group),
    favoriteServer: info.favorite_server || null,
    joinAddress: info.latest_join_address || null,
    banned: !!info.banned,
    operator: !!info.operator,
    kickCount: Number(info.kick_count) || 0,
    deathCount: Number(info.death_count) || 0,
    mobKillCount: Number(info.mob_kill_count) || 0,
    playerKillCount: Number(info.player_kill_count) || 0,
    playerKdr7d: kills.player_kdr_7d,
    playerKdr30d: kills.player_kdr_30d,
    playerKills7d,
    playerKills30d,
    deaths7d,
    mobKills30d,
    playtime7d,
    playtime30d,
    playtime7dLabel: formatPlaytime(playtime7d),
    playtime30dLabel: formatPlaytime(playtime30d),
    sessions7d,
    sessions30d,
    countries,
    connections: connections.slice(0, 8),
    extensionValues: ext.values,
    extensionRows: ext.rows,
    jailed: ext.values['Essentials.isJailed'] === true,
    muted: ext.values['Essentials.isMuted'] === true,
    discordLinked: ext.values['DiscordSRV.hasLinkedAccount'] === true,
    balance: ext.values['Economy (Vault).balance'] ?? ext.values['EssentialsEco.balance'],
    claimCount: Number(ext.values['GriefPrevention.claimCount']) || 0,
    /** Session starts + lengths for activity / return-frequency analysis */
    sessionEvents: sessions
      .map((s) => ({
        ts: Number(s.start) || null,
        end: Number(s.end) || null,
        lengthMs: Number(s.length) || 0,
        serverName: s.server_name || s.name || null,
      }))
      .filter((s) => s.ts > 0),
  };
}

/**
 * Fetch Plan player page data (GET /v1/player?player=).
 */
export async function fetchPlanPlayer(config, playerQuery) {
  const { baseUrl, serverName } = config;
  const player = String(playerQuery || '').trim();
  if (!baseUrl || !player) return null;

  const key = cacheKey(baseUrl, player, serverName);
  const cached = playerCache.get(key);
  if (cached && cached.expires > Date.now()) return cached.data;

  const params = { player };
  if (serverName) params.server = serverName;

  const url = buildPlanUrl(baseUrl, '/v1/player', params);
  const raw = await planFetch(url);
  const normalized = normalizePlanPlayer(raw);
  if (!normalized) return null;

  const data = {
    available: true,
    fetchedAt: Date.now(),
    source: 'playerplan',
    player: normalized,
    rawKeys: Object.keys(raw).slice(0, 30),
  };

  playerCache.set(key, { expires: Date.now() + CACHE_TTL_MS, data });
  return data;
}

/**
 * Full Plan player payload for the Player Analytics tab (normalized + raw).
 */
export async function fetchPlanPlayerAnalytics(config, playerQuery) {
  const { baseUrl, serverName } = config;
  const player = String(playerQuery || '').trim();
  if (!baseUrl || !player) return null;

  const key = `${cacheKey(baseUrl, player, serverName)}|full`;
  const cached = playerCache.get(key);
  if (cached && cached.expires > Date.now()) return cached.data;

  const params = { player };
  if (serverName) params.server = serverName;

  const url = buildPlanUrl(baseUrl, '/v1/player', params);
  const raw = await planFetch(url);
  const normalized = normalizePlanPlayer(raw);
  if (!normalized) return null;

  const data = {
    available: true,
    fetchedAt: Date.now(),
    source: 'playerplan',
    player: normalized,
    raw,
  };

  playerCache.set(key, { expires: Date.now() + CACHE_TTL_MS, data });
  return data;
}

const overviewCache = new Map();
const OVERVIEW_CACHE_TTL_MS = 60_000;

/** GET /v1/serverOverview */
export async function fetchPlanServerOverview(config) {
  const { baseUrl, serverName } = config;
  if (!baseUrl) return null;

  if (!serverName) {
    return {
      available: false,
      needsServer: true,
      error:
        'Set the Plan server name in Settings → PlayerPlan (e.g. "Server 1") to load server overview cards.',
    };
  }

  const key = cacheKey(baseUrl, '__overview__', serverName);
  const cached = overviewCache.get(key);
  if (cached && cached.expires > Date.now()) return cached.data;

  const params = { server: serverName };
  const raw = await planFetch(buildPlanUrl(baseUrl, '/v1/serverOverview', params));
  const numbers = raw?.numbers || {};

  const data = {
    available: true,
    fetchedAt: Date.now(),
    serverName: serverName || raw?.server?.name || null,
    timestamp: raw?.timestamp_f || raw?.timestamp || null,
    onlinePlayers: numbers.online_players ?? numbers.players_online ?? null,
    totalPlayers: numbers.total_players ?? numbers.players ?? null,
    sessions: numbers.sessions ?? null,
    newPlayers:
      numbers.new_players ??
      numbers.new_players_30d ??
      numbers.regular_players ??
      null,
    raw,
  };

  overviewCache.set(key, { expires: Date.now() + OVERVIEW_CACHE_TTL_MS, data });
  return data;
}

/** Test connectivity — server overview + optional player probe. */
export async function testPlanConnection({ baseUrl, serverName, testPlayer }) {
  const base = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (!base) throw new Error('Enter the Plan webserver URL (e.g. http://host:9068)');

  const overviewUrl = buildPlanUrl(
    base,
    '/v1/serverOverview',
    serverName ? { server: serverName } : {}
  );
  const overview = await planFetch(overviewUrl);

  let playerSample = null;
  const probe = String(testPlayer || '').trim();
  if (probe) {
    const raw = await planFetch(buildPlanUrl(base, '/v1/player', { player: probe, ...(serverName ? { server: serverName } : {}) }));
    playerSample = { name: raw?.info?.name, uuid: raw?.info?.uuid, sessions: raw?.info?.session_count };
  }

  return {
    ok: true,
    serverName: serverName || null,
    onlinePlayers: overview?.numbers?.online_players,
    totalPlayers: overview?.numbers?.total_players,
    timestamp: overview?.timestamp_f || overview?.timestamp,
    playerSample,
  };
}

export function clearPlanCache() {
  playerCache.clear();
}

const tableCache = new Map();
const TABLE_CACHE_TTL_MS = 120_000;

/**
 * Fetch Plan players table (GET /v1/playersTable?server=) — used for activity rankings.
 */
export async function fetchPlanPlayersTable(config) {
  const { baseUrl, serverName } = config;
  if (!baseUrl) return null;

  const key = cacheKey(baseUrl, '__playersTable__', serverName);
  const cached = tableCache.get(key);
  if (cached && cached.expires > Date.now()) return cached.data;

  const params = serverName ? { server: serverName } : {};
  const url = buildPlanUrl(baseUrl, '/v1/playersTable', params);
  const raw = await planFetch(url, 20_000);

  const data = {
    available: true,
    fetchedAt: Date.now(),
    timestamp: raw.timestamp,
    timestampLabel: raw.timestamp_f || null,
    players: (raw.players || []).map((p) => ({
      playerUUID: p.playerUUID,
      playerName: p.playerName,
      activityIndex: Number(p.activityIndex) || 0,
      playtimeActive: Number(p.playtimeActive) || 0,
      sessionCount: Number(p.sessionCount) || 0,
      lastSeen: Number(p.lastSeen) || null,
      registered: Number(p.registered) || null,
      country: p.country || null,
    })),
  };

  tableCache.set(key, { expires: Date.now() + TABLE_CACHE_TTL_MS, data });
  return data;
}
