import { PNG } from 'pngjs';

const FETCH_UA = 'NormalStaffPanel/2.1';
/** Mojang default Steve skin — used when a player has no stored skin yet. */
const DEFAULT_STEVE_SKIN_URL =
  'https://textures.minecraft.net/texture/8667ba71b85a4004af57e695062f645';
const headPngCache = new Map();
const steveHeadCache = new Map();
const HEAD_CACHE_MAX = 500;
const HEAD_CACHE_TTL_MS = 60 * 60 * 1000;

/** @returns {{ skinUrl: string, slim: boolean } | null} */
export function parseSkinTexture(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s) return null;

  if (/^https?:\/\//i.test(s)) {
    return { skinUrl: s, slim: false };
  }

  try {
    const json = JSON.parse(Buffer.from(s, 'base64').toString('utf8'));
    const skin = json?.textures?.SKIN;
    if (!skin?.url) return null;
    const slim = String(skin.metadata?.model || '').toLowerCase() === 'slim';
    return { skinUrl: skin.url, slim };
  } catch {
    return null;
  }
}

export function normalizePlayerUuid(raw) {
  if (!raw) return null;
  const compact = String(raw).replace(/-/g, '').trim().toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(compact)) return null;
  return `${compact.slice(0, 8)}-${compact.slice(8, 12)}-${compact.slice(12, 16)}-${compact.slice(16, 20)}-${compact.slice(20)}`;
}

/**
 * Store skin texture from bridge (chat, join, heartbeat).
 * @returns {boolean} true if stored or updated
 */
export function savePlayerSkin(db, { uuid, username, skinTexture }) {
  const id = normalizePlayerUuid(uuid);
  if (!id || !skinTexture) return false;

  const parsed = parseSkinTexture(skinTexture);
  if (!parsed?.skinUrl) return false;

  const existing = db
    .prepare('SELECT skin_texture FROM player_skins WHERE uuid = ?')
    .get(id);
  if (existing?.skin_texture === skinTexture) return false;

  const now = Date.now();
  const name = String(username || '').trim() || null;
  db.prepare(`
    INSERT INTO player_skins (uuid, username, skin_texture, skin_url, slim, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(uuid) DO UPDATE SET
      username = COALESCE(excluded.username, player_skins.username),
      skin_texture = excluded.skin_texture,
      skin_url = excluded.skin_url,
      slim = excluded.slim,
      updated_at = excluded.updated_at
  `).run(id, name, skinTexture, parsed.skinUrl, parsed.slim ? 1 : 0, now);

  headPngCache.delete(id);
  return true;
}

export function getPlayerSkinRow(db, uuid) {
  const id = normalizePlayerUuid(uuid);
  if (!id) return null;
  return db.prepare('SELECT * FROM player_skins WHERE uuid = ?').get(id);
}

export function hasStoredPlayerSkin(db, uuid) {
  return !!getPlayerSkinRow(db, uuid);
}

async function fetchSkinPng(skinUrl) {
  const res = await fetch(skinUrl, {
    headers: { 'User-Agent': FETCH_UA },
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) throw new Error(`Skin fetch failed (${res.status})`);
  const buf = Buffer.from(await res.arrayBuffer());
  return PNG.sync.read(buf);
}

function getPixel(png, x, y) {
  const i = (y * png.width + x) * 4;
  return {
    r: png.data[i],
    g: png.data[i + 1],
    b: png.data[i + 2],
    a: png.data[i + 3],
  };
}

function setPixel(png, x, y, c) {
  const i = (y * png.width + x) * 4;
  png.data[i] = c.r;
  png.data[i + 1] = c.g;
  png.data[i + 2] = c.b;
  png.data[i + 3] = c.a;
}

function blendOver(base, over) {
  if (over.a < 12) return base;
  const a = over.a / 255;
  return {
    r: Math.round(over.r * a + base.r * (1 - a)),
    g: Math.round(over.g * a + base.g * (1 - a)),
    b: Math.round(over.b * a + base.b * (1 - a)),
    a: 255,
  };
}

function renderHeadFromSkinPng(skinPng, outSize) {
  const scale = Math.max(1, Math.round(skinPng.width / 64));
  const faceX = 8 * scale;
  const faceY = 8 * scale;
  const hatX = 40 * scale;
  const hatY = 8 * scale;
  const block = 8 * scale;

  const out = new PNG({ width: outSize, height: outSize });
  const pixelScale = outSize / block;

  for (let dy = 0; dy < block; dy++) {
    for (let dx = 0; dx < block; dx++) {
      const face = getPixel(skinPng, faceX + dx, faceY + dy);
      const hat = getPixel(skinPng, hatX + dx, hatY + dy);
      const color = blendOver(face, hat);

      for (let oy = 0; oy < pixelScale; oy++) {
        for (let ox = 0; ox < pixelScale; ox++) {
          setPixel(out, dx * pixelScale + ox, dy * pixelScale + oy, color);
        }
      }
    }
  }

  return PNG.sync.write(out);
}

function pruneHeadCache() {
  if (headPngCache.size <= HEAD_CACHE_MAX) return;
  const now = Date.now();
  for (const [k, v] of headPngCache) {
    if (now - v.ts > HEAD_CACHE_TTL_MS) headPngCache.delete(k);
  }
  while (headPngCache.size > HEAD_CACHE_MAX) {
    const first = headPngCache.keys().next().value;
    headPngCache.delete(first);
  }
}

/**
 * Default Steve head when no stored skin exists or skin fetch fails.
 * @returns {Promise<Buffer>}
 */
export async function renderDefaultSteveHeadPng(size = 64) {
  const outSize = Math.min(256, Math.max(16, Math.round(size) || 64));
  const cacheKey = String(outSize);
  const cached = steveHeadCache.get(cacheKey);
  if (cached) return cached;

  try {
    const skinPng = await fetchSkinPng(DEFAULT_STEVE_SKIN_URL);
    const buf = renderHeadFromSkinPng(skinPng, outSize);
    steveHeadCache.set(cacheKey, buf);
    return buf;
  } catch (err) {
    console.warn('[playerSkins] Steve fallback fetch failed:', err.message);
    const out = new PNG({ width: outSize, height: outSize });
    for (let y = 0; y < outSize; y++) {
      for (let x = 0; x < outSize; x++) {
        setPixel(out, x, y, { r: 198, g: 152, b: 109, a: 255 });
      }
    }
    const buf = PNG.sync.write(out);
    steveHeadCache.set(cacheKey, buf);
    return buf;
  }
}

/**
 * Render a PNG head from stored skin data (offline UUID safe).
 * Falls back to Steve when skin is missing or unavailable.
 * @returns {Promise<Buffer>}
 */
export async function renderPlayerHeadPng(db, uuid, size = 64) {
  const id = normalizePlayerUuid(uuid);
  if (!id) return renderDefaultSteveHeadPng(size);

  const outSize = Math.min(256, Math.max(16, Math.round(size) || 64));
  const cacheKey = `${id}:${outSize}`;
  const cached = headPngCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < HEAD_CACHE_TTL_MS) {
    return cached.buf;
  }

  const row = getPlayerSkinRow(db, id);
  if (!row?.skin_url) {
    return renderDefaultSteveHeadPng(outSize);
  }

  try {
    const skinPng = await fetchSkinPng(row.skin_url);
    const buf = renderHeadFromSkinPng(skinPng, outSize);
    headPngCache.set(cacheKey, { buf, ts: Date.now() });
    pruneHeadCache();
    return buf;
  } catch (err) {
    console.warn(`[playerSkins] head render failed for ${id}:`, err.message);
    return renderDefaultSteveHeadPng(outSize);
  }
}

/** Relative path for panel UI <img> tags (public route on panel host, not API Bearer auth). */
export function playerHeadApiPath(uuid, size = 32) {
  const id = normalizePlayerUuid(uuid);
  if (!id) return `/api/player-heads/steve.png?size=${size}`;
  return `/api/player-heads/${id}.png?size=${size}`;
}

export function defaultPlayerHeadApiPath(size = 32) {
  return `/api/player-heads/steve.png?size=${size}`;
}

export function syncSkinsFromHeartbeat(db, data) {
  const players = data?.players;
  if (!Array.isArray(players)) return;
  for (const p of players) {
    if (p?.uuid && p?.skinTexture) {
      savePlayerSkin(db, {
        uuid: p.uuid,
        username: p.name || p.player,
        skinTexture: p.skinTexture,
      });
    }
  }
}
