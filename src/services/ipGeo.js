const CACHE_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const API_FIELDS =
  'status,message,query,country,countryCode,region,regionName,city,zip,lat,lon,timezone,isp,org,as';

export function isPrivateOrLocalIp(ip) {
  const s = String(ip || '').trim();
  if (!s) return true;
  if (s === '127.0.0.1' || s === '::1' || s.startsWith('fe80:') || s.startsWith('fc') || s.startsWith('fd')) {
    return true;
  }
  if (s.includes(':')) return false;
  const parts = s.split('.').map((n) => Number(n));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
  if (parts[0] === 10) return true;
  if (parts[0] === 127) return true;
  if (parts[0] === 192 && parts[1] === 168) return true;
  if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
  if (parts[0] === 169 && parts[1] === 254) return true;
  return false;
}

function rowToGeo(row) {
  if (!row) return null;
  return {
    ip: row.ip,
    status: row.status,
    country: row.country,
    countryCode: row.country_code,
    region: row.region,
    regionName: row.region_name,
    city: row.city,
    zip: row.zip,
    lat: row.lat,
    lon: row.lon,
    timezone: row.timezone,
    isp: row.isp,
    org: row.org,
    as: row.asn,
    cachedAt: row.cached_at,
    private: !!row.is_private,
  };
}

function getCached(db, ip) {
  const row = db.prepare('SELECT * FROM ip_geo_cache WHERE ip = ?').get(ip);
  if (!row) return null;
  if (Date.now() - row.cached_at > CACHE_TTL_MS) return null;
  return rowToGeo(row);
}

function saveCache(db, ip, data) {
  db.prepare(`
    INSERT INTO ip_geo_cache (
      ip, status, country, country_code, region, region_name, city, zip,
      lat, lon, timezone, isp, org, asn, is_private, cached_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(ip) DO UPDATE SET
      status = excluded.status,
      country = excluded.country,
      country_code = excluded.country_code,
      region = excluded.region,
      region_name = excluded.region_name,
      city = excluded.city,
      zip = excluded.zip,
      lat = excluded.lat,
      lon = excluded.lon,
      timezone = excluded.timezone,
      isp = excluded.isp,
      org = excluded.org,
      asn = excluded.asn,
      is_private = excluded.is_private,
      cached_at = excluded.cached_at
  `).run(
    ip,
    data.status,
    data.country,
    data.countryCode,
    data.region,
    data.regionName,
    data.city,
    data.zip,
    data.lat,
    data.lon,
    data.timezone,
    data.isp,
    data.org,
    data.as,
    data.private ? 1 : 0,
    Date.now()
  );
}

function privateGeo(ip) {
  return {
    ip,
    status: 'private',
    country: null,
    countryCode: null,
    region: null,
    regionName: null,
    city: null,
    zip: null,
    lat: null,
    lon: null,
    timezone: null,
    isp: null,
    org: null,
    as: null,
    private: true,
    cachedAt: Date.now(),
    message: 'Private or local address — no public geolocation',
  };
}

async function fetchFromApi(ip) {
  const url = `http://ip-api.com/json/${encodeURIComponent(ip)}?fields=${API_FIELDS}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`Geo API HTTP ${res.status}`);
  const data = await res.json();
  if (data.status === 'fail') {
    return {
      ip,
      status: 'fail',
      message: data.message || 'Lookup failed',
      private: false,
      cachedAt: Date.now(),
    };
  }
  return {
    ip: data.query || ip,
    status: 'success',
    country: data.country || null,
    countryCode: data.countryCode || null,
    region: data.region || null,
    regionName: data.regionName || null,
    city: data.city || null,
    zip: data.zip || null,
    lat: data.lat ?? null,
    lon: data.lon ?? null,
    timezone: data.timezone || null,
    isp: data.isp || null,
    org: data.org || null,
    as: data.as || null,
    private: false,
    cachedAt: Date.now(),
  };
}

export async function lookupIpGeo(db, ip) {
  const normalized = String(ip || '').trim();
  if (!normalized) return null;

  if (isPrivateOrLocalIp(normalized)) {
    const cached = db.prepare('SELECT * FROM ip_geo_cache WHERE ip = ?').get(normalized);
    if (cached) return rowToGeo(cached);
    saveCache(db, normalized, privateGeo(normalized));
    return privateGeo(normalized);
  }

  const hit = getCached(db, normalized);
  if (hit) return hit;

  try {
    const geo = await fetchFromApi(normalized);
    if (geo.status === 'success') saveCache(db, normalized, geo);
    return geo;
  } catch (e) {
    return {
      ip: normalized,
      status: 'error',
      message: e.message,
      private: false,
      cachedAt: Date.now(),
    };
  }
}

export async function lookupIpsGeo(db, ips) {
  const unique = [...new Set(ips.map((i) => String(i).trim()).filter(Boolean))].slice(0, 32);
  const results = [];
  for (const ip of unique) {
    results.push(await lookupIpGeo(db, ip));
    await new Promise((r) => setTimeout(r, 120));
  }
  return results.filter(Boolean);
}
