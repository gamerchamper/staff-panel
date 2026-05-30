import { lookupIpGeo, isPrivateOrLocalIp } from './ipGeo.js';
import { getBlacklistSet } from './playerBlacklist.js';

function rowToGeo(row) {
  if (!row || row.status !== 'success' || row.lat == null || row.lon == null) return null;
  return {
    ip: row.ip,
    country: row.country,
    countryCode: row.country_code,
    regionName: row.region_name,
    city: row.city,
    lat: row.lat,
    lon: row.lon,
    timezone: row.timezone,
  };
}

function flagEmoji(countryCode) {
  const code = String(countryCode || '').toUpperCase();
  if (!/^[A-Z]{2}$/.test(code)) return '🌍';
  return String.fromCodePoint(...[...code].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));
}

function normalizeServerFilter(serverFilter) {
  const f = String(serverFilter ?? '').trim();
  if (!f || f === 'all') return '';
  return f;
}

/** In-memory snapshots — invalidated when join log or geo cache changes. */
let worldMapSnapshots = new Map();

function getWorldMapCacheKey(db) {
  const joins = db
    .prepare('SELECT COUNT(*) AS n, COALESCE(MAX(ts), 0) AS ts FROM player_ip_log')
    .get();
  const geo = db
    .prepare(`SELECT COUNT(*) AS n, COALESCE(MAX(cached_at), 0) AS ts FROM ip_geo_cache WHERE status = 'success'`)
    .get();
  return `${joins.n}:${joins.ts}:${geo.n}:${geo.ts}`;
}

function snapshotKey(db, serverFilter) {
  return `${getWorldMapCacheKey(db)}:${serverFilter || 'all'}`;
}

export function invalidateWorldMapCache() {
  worldMapSnapshots = new Map();
}

function loadGeoCacheMap(db) {
  const rows = db.prepare(`SELECT * FROM ip_geo_cache WHERE status = 'success'`).all();
  const map = new Map();
  for (const row of rows) {
    if (row.lat != null && row.lon != null) map.set(row.ip, rowToGeo(row));
  }
  return map;
}

function loadServerTypes(db) {
  const rows = db.prepare('SELECT slug, bridge_type FROM linked_servers').all();
  const types = Object.fromEntries(rows.map((r) => [r.slug, r.bridge_type || 'paper']));
  const fromLog = db
    .prepare(
      `SELECT DISTINCT server_id FROM player_ip_log WHERE server_id IS NOT NULL AND TRIM(server_id) != ''`
    )
    .all();
  for (const row of fromLog) {
    const id = String(row.server_id).trim();
    if (id && !types[id]) types[id] = 'paper';
  }
  return types;
}

/** Prefer Velocity/proxy joins (real client IP) when deduping proxy + backend double logs. */
function joinServerRank(serverId, serverTypes, preferredServerId) {
  const sid = String(serverId || 'default').trim();
  if (preferredServerId && sid === preferredServerId) return 0;
  const t = serverTypes[sid] || 'paper';
  if (t === 'velocity') return 1;
  return 2;
}

function dedupeJoinRows(joins, { serverTypes, preferredServerId, windowMs = 10000 } = {}) {
  const sorted = [...joins].sort((a, b) => (a.ts || 0) - (b.ts || 0));
  const kept = [];

  for (const join of sorted) {
    const uuid = String(join.uuid || '').trim();
    const username = String(join.username || '').toLowerCase();
    const ts = join.ts || 0;

    const dupIdx = kept.findIndex((k) => {
      const dt = Math.abs((k.ts || 0) - ts);
      if (dt > windowMs) return false;
      const kUuid = String(k.uuid || '').trim();
      if (uuid && kUuid && uuid === kUuid) return true;
      const kUser = String(k.username || '').toLowerCase();
      return !!(username && kUser && username === kUser);
    });

    if (dupIdx >= 0) {
      const rankNew = joinServerRank(join.server_id, serverTypes, preferredServerId);
      const rankOld = joinServerRank(kept[dupIdx].server_id, serverTypes, preferredServerId);
      if (rankNew < rankOld) kept[dupIdx] = join;
      continue;
    }
    kept.push(join);
  }

  return kept.sort((a, b) => (b.ts || 0) - (a.ts || 0));
}

export function listWorldMapServers(db) {
  const rows = db
    .prepare(
      `
      SELECT server_id, MAX(server_name) AS server_name, COUNT(*) AS joins
      FROM player_ip_log
      WHERE server_id IS NOT NULL AND TRIM(server_id) != ''
      GROUP BY server_id
      ORDER BY joins DESC
    `
    )
    .all();
  const linked = db.prepare('SELECT slug, display_name, bridge_type FROM linked_servers').all();
  const bySlug = Object.fromEntries(linked.map((s) => [s.slug, s]));

  return rows.map((r) => ({
    id: r.server_id,
    name: bySlug[r.server_id]?.display_name || r.server_name || r.server_id,
    bridgeType: bySlug[r.server_id]?.bridge_type || 'paper',
    joins: r.joins,
  }));
}

function listUncachedPublicJoinIps(db) {
  const rows = db
    .prepare(
      `
      SELECT DISTINCT l.ip
      FROM player_ip_log l
      LEFT JOIN ip_geo_cache g ON g.ip = l.ip AND g.status = 'success'
      WHERE l.ip IS NOT NULL AND TRIM(l.ip) != '' AND g.ip IS NULL
    `
    )
    .all();
  return rows.map((r) => String(r.ip).trim()).filter((ip) => ip && !isPrivateOrLocalIp(ip));
}

/** Distinct public IPs from join log that still need geocoding. */
export function countPendingJoinGeoLookups(db) {
  return listUncachedPublicJoinIps(db).length;
}

/** Batch-geocode uncached join IPs (ip-api.com rate limit ~45/min). */
export async function geocodePendingJoinIps(db, { limit = 100 } = {}) {
  const pending = listUncachedPublicJoinIps(db);
  const batch = pending.slice(0, Math.max(1, Math.min(250, limit)));
  let processed = 0;
  for (const ip of batch) {
    await lookupIpGeo(db, ip);
    processed++;
    await new Promise((r) => setTimeout(r, 130));
  }
  if (processed > 0) invalidateWorldMapCache();
  return {
    processed,
    remaining: Math.max(0, pending.length - processed),
  };
}

function pushRecentSample(list, event, { maxKeep = 24, trimAt = 32 } = {}) {
  if (!Array.isArray(list)) return;
  list.push(event);
  if (list.length > trimAt) {
    list.sort((a, b) => b.joinedAt - a.joinedAt);
    list.length = maxKeep;
  }
}

function loadJoinRows(db, serverFilter) {
  let sql = `
    SELECT id, uuid, username, ip, server_id, server_name, ts
    FROM player_ip_log
    WHERE ip IS NOT NULL AND TRIM(ip) != ''
  `;
  const params = [];
  if (serverFilter) {
    sql += ' AND server_id = ?';
    params.push(serverFilter);
  }
  sql += ' ORDER BY ts DESC';
  return db.prepare(sql).all(...params);
}

function prepareJoinRows(db, { serverFilter = '', preferredServerId = '' } = {}) {
  const blockedPlayers = getBlacklistSet(db);
  const serverTypes = loadServerTypes(db);
  const normalizedFilter = normalizeServerFilter(serverFilter);
  const rawJoins = loadJoinRows(db, normalizedFilter);

  let joins = rawJoins.filter(
    (j) => !blockedPlayers.size || !blockedPlayers.has(String(j.username || '').toLowerCase())
  );

  const rawCount = joins.length;
  if (!normalizedFilter) {
    joins = dedupeJoinRows(joins, { serverTypes, preferredServerId });
  }

  return {
    joins,
    serverTypes,
    serverFilter: normalizedFilter || 'all',
    rawJoinCount: rawCount,
    dedupedRemoved: Math.max(0, rawCount - joins.length),
  };
}

/**
 * Player join geography from player_ip_log (each join event).
 * Uses cached geo only by default — call geocodePendingJoinIps separately.
 */
export async function buildWorldMapData(
  db,
  { geocode = false, maxLookups = 0, serverFilter = '', preferredServerId = '' } = {}
) {
  const normalizedFilter = normalizeServerFilter(serverFilter);
  const cacheKey = snapshotKey(db, normalizedFilter);
  if (!geocode && worldMapSnapshots.has(cacheKey)) {
    return worldMapSnapshots.get(cacheKey);
  }

  if (geocode && maxLookups > 0) {
    await geocodePendingJoinIps(db, { limit: maxLookups });
  }

  const geoByIp = loadGeoCacheMap(db);
  const { joins, serverFilter: activeFilter, rawJoinCount, dedupedRemoved } = prepareJoinRows(db, {
    serverFilter: normalizedFilter,
    preferredServerId,
  });

  const countryMap = new Map();
  const glowMap = new Map();
  const markerMap = new Map();
  let mappedJoins = 0;
  let privateOrUnknown = 0;
  const uniquePlayers = new Set();

  for (const join of joins) {
    uniquePlayers.add(join.uuid);
    const ip = String(join.ip || '').trim();
    if (!ip) {
      privateOrUnknown++;
      continue;
    }

    if (isPrivateOrLocalIp(ip)) {
      privateOrUnknown++;
      continue;
    }

    const geo = geoByIp.get(ip);
    if (!geo) {
      privateOrUnknown++;
      continue;
    }

    mappedJoins++;
    const countryKey = geo.countryCode || geo.country || '??';
    let country = countryMap.get(countryKey);
    if (!country) {
      country = {
        code: geo.countryCode || null,
        name: geo.country || 'Unknown',
        flag: flagEmoji(geo.countryCode),
        playerSet: new Set(),
        joinEvents: [],
        joinCount: 0,
        latSum: 0,
        lonSum: 0,
        geoPoints: 0,
      };
      countryMap.set(countryKey, country);
    }
    country.joinCount++;
    country.playerSet.add(join.uuid);
    pushRecentSample(country.joinEvents, {
      uuid: join.uuid,
      username: join.username,
      joinedAt: join.ts,
      city: geo.city,
      region: geo.regionName,
      serverId: join.server_id,
    });
    country.latSum += geo.lat;
    country.lonSum += geo.lon;
    country.geoPoints++;

    const glowKey = `${geo.countryCode || 'xx'}:${Math.round(geo.lat * 2) / 2}:${Math.round(geo.lon * 2) / 2}`;
    let glow = glowMap.get(glowKey);
    if (!glow) {
      glow = {
        lat: geo.lat,
        lon: geo.lon,
        weight: 0,
        country: geo.country,
        countryCode: geo.countryCode,
        city: geo.city,
      };
      glowMap.set(glowKey, glow);
    }
    glow.weight++;

    const markerKey = `${Math.round(geo.lat * 1000) / 1000}:${Math.round(geo.lon * 1000) / 1000}`;
    let marker = markerMap.get(markerKey);
    if (!marker) {
      marker = {
        lat: geo.lat,
        lon: geo.lon,
        latSum: 0,
        lonSum: 0,
        weight: 0,
        country: geo.country,
        countryCode: geo.countryCode,
        city: geo.city,
        region: geo.regionName,
        playerSet: new Set(),
        samples: [],
      };
      markerMap.set(markerKey, marker);
    }
    marker.weight++;
    marker.latSum += geo.lat;
    marker.lonSum += geo.lon;
    marker.playerSet.add(join.uuid);
    pushRecentSample(
      marker.samples,
      {
        uuid: join.uuid,
        username: join.username,
        joinedAt: join.ts,
        city: geo.city,
        region: geo.regionName,
        serverId: join.server_id,
      },
      { maxKeep: 8, trimAt: 16 }
    );
  }

  const mappedTotal = mappedJoins || 1;
  const countries = [...countryMap.values()]
    .map((c) => ({
      code: c.code,
      name: c.name,
      flag: c.flag,
      joins: c.joinCount,
      players: c.playerSet.size,
      percent: Math.round((c.joinCount / mappedTotal) * 1000) / 10,
      lat: c.geoPoints ? c.latSum / c.geoPoints : null,
      lon: c.geoPoints ? c.lonSum / c.geoPoints : null,
      samplePlayers: c.joinEvents
        .sort((a, b) => b.joinedAt - a.joinedAt)
        .slice(0, 24)
        .map((p) => ({
          username: p.username,
          city: p.city,
          region: p.region,
          joinedAt: p.joinedAt,
          serverId: p.serverId,
        })),
    }))
    .sort((a, b) => b.joins - a.joins);

  const maxWeight = Math.max(1, ...[...glowMap.values()].map((g) => g.weight));
  const points = [...glowMap.values()]
    .map((g) => ({
      lat: g.lat,
      lon: g.lon,
      weight: g.weight,
      intensity: Math.round((g.weight / maxWeight) * 100) / 100,
      country: g.country,
      countryCode: g.countryCode,
      city: g.city,
    }))
    .sort((a, b) => b.weight - a.weight);

  const maxMarkerWeight = Math.max(1, ...[...markerMap.values()].map((m) => m.weight));
  const markers = [...markerMap.values()]
    .map((m) => ({
      lat: m.latSum / m.weight,
      lon: m.lonSum / m.weight,
      joins: m.weight,
      players: m.playerSet.size,
      intensity: Math.round((m.weight / maxMarkerWeight) * 100) / 100,
      country: m.country,
      countryCode: m.countryCode,
      city: m.city,
      region: m.region,
      samplePlayers: (m.samples || [])
        .sort((a, b) => b.joinedAt - a.joinedAt)
        .slice(0, 8)
        .map((p) => ({
          username: p.username,
          city: p.city,
          region: p.region,
          joinedAt: p.joinedAt,
        })),
    }))
    .sort((a, b) => b.joins - a.joins);

  const recentJoins = joins.slice(0, 30).map((j) => {
    const ip = String(j.ip || '').trim();
    const geo = ip && !isPrivateOrLocalIp(ip) ? geoByIp.get(ip) : null;
    return {
      username: j.username,
      joinedAt: j.ts,
      serverId: j.server_id,
      country: geo?.country || null,
      countryCode: geo?.countryCode || null,
      city: geo?.city || null,
    };
  });

  const pendingGeoLookups = countPendingJoinGeoLookups(db);
  const servers = listWorldMapServers(db);

  const result = {
    stats: {
      totalJoins: joins.length,
      rawJoins: rawJoinCount,
      dedupedRemoved,
      uniquePlayers: uniquePlayers.size,
      mappedJoins,
      countries: countries.length,
      privateOrUnknown,
      pendingGeoLookups,
      cached: true,
    },
    serverFilter: activeFilter,
    servers,
    countries,
    points,
    markers,
    recentJoins,
  };

  worldMapSnapshots.set(snapshotKey(db, normalizedFilter), result);
  return result;
}

function usernameMatchRank(username, needle) {
  const u = String(username || '').toLowerCase();
  const n = String(needle || '').toLowerCase();
  if (!u || !n) return 99;
  if (u === n) return 0;
  if (u.startsWith(n)) return 1;
  if (u.includes(n)) return 2;
  return 99;
}

/** Partial username search against current world-map join set (respects server filter + dedupe). */
export function searchWorldMapPlayers(
  db,
  query,
  { serverFilter = '', preferredServerId = '' } = {}
) {
  const needle = String(query || '').trim();
  if (needle.length < 2) return [];

  const geoByIp = loadGeoCacheMap(db);
  const { joins } = prepareJoinRows(db, { serverFilter, preferredServerId });
  const byUser = new Map();

  for (const join of joins) {
    const username = String(join.username || '').trim();
    if (!username || !username.toLowerCase().includes(needle.toLowerCase())) continue;

    const ip = String(join.ip || '').trim();
    if (!ip || isPrivateOrLocalIp(ip)) continue;
    const geo = geoByIp.get(ip);
    if (!geo || geo.lat == null || geo.lon == null) continue;

    const key = join.uuid || username.toLowerCase();
    let row = byUser.get(key);
    if (!row) {
      row = {
        username,
        uuid: join.uuid,
        joinedAt: join.ts,
        serverId: join.server_id,
        country: geo.country,
        countryCode: geo.countryCode,
        city: geo.city,
        region: geo.regionName,
        lat: geo.lat,
        lon: geo.lon,
        joinCount: 0,
      };
      byUser.set(key, row);
    }
    row.joinCount++;
    if (join.ts >= row.joinedAt) {
      row.joinedAt = join.ts;
      row.serverId = join.server_id;
      row.country = geo.country;
      row.countryCode = geo.countryCode;
      row.city = geo.city;
      row.region = geo.regionName;
      row.lat = geo.lat;
      row.lon = geo.lon;
    }
  }

  return [...byUser.values()]
    .sort((a, b) => {
      const rank = usernameMatchRank(a.username, needle) - usernameMatchRank(b.username, needle);
      if (rank !== 0) return rank;
      return a.username.localeCompare(b.username, undefined, { sensitivity: 'base' });
    })
    .slice(0, 40);
}
