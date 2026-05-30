/**
 * Inventory snapshots + item rarity catalog + economy anomaly detection.
 */

const RARITY_ORDER = ['common', 'uncommon', 'rare', 'epic', 'legendary', 'unique'];
const DEFAULT_MAX_PER_HOUR = {
  common: 512,
  uncommon: 128,
  rare: 32,
  epic: 12,
  legendary: 4,
  unique: 1,
};

const DEFAULT_CATALOG = [
  ['minecraft:netherite_ingot', 'Netherite Ingot', 'legendary', 2],
  ['minecraft:nether_star', 'Nether Star', 'unique', 1],
  ['minecraft:elytra', 'Elytra', 'legendary', 1],
  ['minecraft:dragon_egg', 'Dragon Egg', 'unique', 1],
  ['minecraft:diamond', 'Diamond', 'epic', 8],
  ['minecraft:diamond_block', 'Diamond Block', 'epic', 2],
  ['minecraft:emerald', 'Emerald', 'rare', 32],
  ['minecraft:emerald_block', 'Emerald Block', 'rare', 8],
  ['minecraft:golden_apple', 'Golden Apple', 'rare', 16],
  ['minecraft:enchanted_golden_apple', 'Enchanted Golden Apple', 'legendary', 2],
  ['minecraft:totem_of_undying', 'Totem of Undying', 'legendary', 2],
  ['minecraft:beacon', 'Beacon', 'epic', 2],
  ['minecraft:shulker_box', 'Shulker Box', 'rare', 8],
  ['minecraft:trident', 'Trident', 'epic', 4],
  ['minecraft:iron_block', 'Iron Block', 'uncommon', 64],
  ['minecraft:gold_block', 'Gold Block', 'uncommon', 32],
];

function normalizeMaterialKey(key) {
  return String(key || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '_');
}

function stripMinecraftFormatting(text) {
  return String(text || '')
    .replace(/(?:§|&)[0-9a-fk-orx]/gi, '')
    .replace(/<#[0-9a-f]{6}>/gi, '')
    .replace(/<\/#[0-9a-f]{6}>/gi, '');
}

function plainDisplayName(text) {
  return stripMinecraftFormatting(text)
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeDisplayName(text) {
  return plainDisplayName(text).toLowerCase();
}

function normalizeCatalogKey(key, { displayName = false } = {}) {
  const raw = String(key || '').trim();
  if (!raw) return '';
  if (displayName || raw.toLowerCase().startsWith('dn:')) {
    const normalized = normalizeDisplayName(displayName ? raw : raw.slice(3));
    return normalized ? `dn:${normalized}` : '';
  }
  return normalizeMaterialKey(raw);
}

function parseSlots(slotsJson) {
  try {
    const arr = typeof slotsJson === 'string' ? JSON.parse(slotsJson) : slotsJson;
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function aggregateStacks(slots) {
  const counts = new Map();
  for (const s of slots) {
    if (s.empty) continue;
    const key = normalizeMaterialKey(s.material || 'unknown');
    const amount = Number(s.amount) || 0;
    if (amount <= 0) continue;
    counts.set(key, (counts.get(key) || 0) + amount);
    if (s.displayName) {
      const dnKey = normalizeCatalogKey(s.displayName, { displayName: true });
      if (dnKey) counts.set(dnKey, (counts.get(dnKey) || 0) + amount);
    }
  }
  return counts;
}

const RARITY_CATALOG_SEEDED_KEY = 'item_rarity_catalog_seeded';

export function ensureDefaultRarityCatalog(db) {
  const seeded = db.prepare('SELECT value FROM panel_settings WHERE key = ?').get(RARITY_CATALOG_SEEDED_KEY)?.value;
  if (seeded === '1') return;

  const count = Number(db.prepare('SELECT COUNT(*) AS c FROM item_rarity_catalog').get()?.c ?? 0);
  if (count > 0) {
    db.prepare('INSERT OR REPLACE INTO panel_settings (key, value) VALUES (?, ?)').run(
      RARITY_CATALOG_SEEDED_KEY,
      '1'
    );
    return;
  }

  const now = Date.now();
  const stmt = db.prepare(
    `
    INSERT OR IGNORE INTO item_rarity_catalog (material_key, display_name, rarity, max_gain_per_hour, updated_by, updated_at)
    VALUES (?, ?, ?, ?, 'system', ?)
  `
  );
  for (const [key, name, rarity, max] of DEFAULT_CATALOG) {
    stmt.run(key, name, rarity, max, now);
  }
  db.prepare('INSERT OR REPLACE INTO panel_settings (key, value) VALUES (?, ?)').run(
    RARITY_CATALOG_SEEDED_KEY,
    '1'
  );
}

function markRarityCatalogSeededIfPopulated(db) {
  const seeded = db.prepare('SELECT value FROM panel_settings WHERE key = ?').get(RARITY_CATALOG_SEEDED_KEY)?.value;
  if (seeded === '1') return;
  const count = Number(db.prepare('SELECT COUNT(*) AS c FROM item_rarity_catalog').get()?.c ?? 0);
  if (count > 0) {
    db.prepare('INSERT OR REPLACE INTO panel_settings (key, value) VALUES (?, ?)').run(
      RARITY_CATALOG_SEEDED_KEY,
      '1'
    );
  }
}

export function listRarityCatalog(db) {
  markRarityCatalogSeededIfPopulated(db);
  return db
    .prepare('SELECT * FROM item_rarity_catalog ORDER BY rarity DESC, material_key ASC')
    .all()
    .map((r) => ({
      materialKey: r.material_key,
      displayName: r.display_name,
      matchType: r.material_key.startsWith('dn:') ? 'display_name' : 'material',
      matchValue: r.material_key.startsWith('dn:') ? r.display_name || r.material_key.slice(3) : r.material_key,
      rarity: r.rarity,
      maxGainPerHour: r.max_gain_per_hour,
      notes: r.notes,
      updatedBy: r.updated_by,
      updatedAt: r.updated_at,
    }));
}

export function upsertRarityItem(db, data, staffUsername) {
  const materialKey = normalizeMaterialKey(data.materialKey || data.material_key);
  const displayName = plainDisplayName(data.displayName || data.display_name);
  const key = materialKey || normalizeCatalogKey(displayName, { displayName: true });
  if (!key) throw new Error('materialKey or displayName required');
  const rarity = String(data.rarity || 'common').toLowerCase();
  if (!RARITY_ORDER.includes(rarity)) throw new Error(`Invalid rarity: ${rarity}`);
  const maxGain = Math.max(0.1, Number(data.maxGainPerHour ?? data.max_gain_per_hour) || DEFAULT_MAX_PER_HOUR[rarity] || 64);
  const now = Date.now();
  db.prepare(
    `
    INSERT INTO item_rarity_catalog (material_key, display_name, rarity, max_gain_per_hour, notes, updated_by, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(material_key) DO UPDATE SET
      display_name = excluded.display_name,
      rarity = excluded.rarity,
      max_gain_per_hour = excluded.max_gain_per_hour,
      notes = excluded.notes,
      updated_by = excluded.updated_by,
      updated_at = excluded.updated_at
  `
  ).run(
    key,
    displayName || (key.startsWith('dn:') ? key.slice(3) : materialKey || key),
    rarity,
    maxGain,
    String(data.notes || '').trim() || null,
    staffUsername || 'system',
    now
  );
  return listRarityCatalog(db).find((x) => x.materialKey === key);
}

export function deleteRarityItem(db, materialKey) {
  const raw = String(materialKey || '').trim();
  if (!raw) return false;
  const key = normalizeCatalogKey(raw);
  let result = db.prepare('DELETE FROM item_rarity_catalog WHERE material_key = ?').run(key);
  if (!result.changes && raw !== key) {
    result = db.prepare('DELETE FROM item_rarity_catalog WHERE material_key = ?').run(raw);
  }
  return result.changes > 0;
}

function resolveRarity(db, materialKey, displayName) {
  const key = normalizeCatalogKey(materialKey);
  let row = db.prepare('SELECT * FROM item_rarity_catalog WHERE material_key = ?').get(key);
  if (!row && displayName) {
    row = db.prepare('SELECT * FROM item_rarity_catalog WHERE material_key = ?').get(
      normalizeCatalogKey(displayName, { displayName: true })
    );
  }
  if (!row) {
    const plainName = plainDisplayName(displayName);
    return {
      materialKey: key,
      rarity: 'common',
      maxGainPerHour: DEFAULT_MAX_PER_HOUR.common,
      displayName: plainName || key,
      configured: false,
      matchType: key.startsWith('dn:') ? 'display_name' : 'material',
    };
  }
  return {
    materialKey: row.material_key,
    displayName: row.display_name,
    rarity: row.rarity,
    maxGainPerHour: row.max_gain_per_hour,
    configured: true,
    matchType: row.material_key.startsWith('dn:') ? 'display_name' : 'material',
  };
}

function compareSnapshots(db, prevCounts, nextCounts, hoursElapsed) {
  const anomalies = [];
  const hours = Math.max(0.05, hoursElapsed);

  for (const [key, gained] of nextCounts) {
    const prev = prevCounts.get(key) || 0;
    const delta = gained - prev;
    if (delta <= 0) continue;

    const meta = resolveRarity(db, key, key.startsWith('dn:') ? key.slice(3) : null);
    if (!meta.configured) continue;
    const allowed = meta.maxGainPerHour * hours;
    if (delta > allowed) {
      const ratio = delta / allowed;
      anomalies.push({
        materialKey: key,
        displayName: meta.displayName,
        rarity: meta.rarity,
        matchType: meta.matchType,
        gained: delta,
        allowed: Math.round(allowed * 10) / 10,
        ratio,
        severity: ratio >= 5 ? 'high' : ratio >= 2 ? 'warning' : 'info',
      });
    }
  }

  anomalies.sort((a, b) => b.ratio - a.ratio);
  return anomalies;
}

export function recordInventorySnapshot(db, { uuid, username, serverId, slots }) {
  const u = String(username || '').trim();
  const id = uuid ? String(uuid).trim() : null;
  if (!u) return null;

  const slotsArr = slots || [];
  const now = Date.now();
  const slotsJson = JSON.stringify(slotsArr);

  const prev = db
    .prepare(
      `
      SELECT id, ts, slots_json FROM inventory_snapshots
      WHERE (uuid = ? AND uuid IS NOT NULL) OR username = ? COLLATE NOCASE
      ORDER BY ts DESC LIMIT 1
    `
    )
    .get(id || '', u);

  db.prepare(
    `
    INSERT INTO inventory_snapshots (uuid, username, server_id, ts, slots_json)
    VALUES (?, ?, ?, ?, ?)
  `
  ).run(id, u, serverId || null, now, slotsJson);

  if (!prev) return { snapshot: true, anomalies: [] };

  const hours = (now - prev.ts) / (3600 * 1000);
  if (hours < 0.02) return { snapshot: true, anomalies: [] };

  const prevCounts = aggregateStacks(parseSlots(prev.slots_json));
  const nextCounts = aggregateStacks(slotsArr);
  const hits = compareSnapshots(db, prevCounts, nextCounts, hours);

  const saved = [];
  for (const h of hits.slice(0, 8)) {
    const summary = `${u} gained ${h.gained}× ${h.displayName} (${h.rarity}) in ${Math.round(hours * 60)}m — expected ≤${h.allowed}`;
    const details = JSON.stringify({ ...h, hoursElapsed: hours, username: u, uuid: id });
    db.prepare(
      `
      INSERT INTO inventory_anomalies (uuid, username, server_id, detected_at, severity, summary, details_json)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `
    ).run(id, u, serverId || null, now, h.severity, summary, details);
    saved.push(h);
  }

  const prune = now - 30 * 86_400_000;
  db.prepare('DELETE FROM inventory_snapshots WHERE ts < ?').run(prune);

  return { snapshot: true, anomalies: saved, hoursElapsed: hours };
}

export function listInventoryAnomalies(db, { limit = 50, unackOnly = false } = {}) {
  let sql = 'SELECT * FROM inventory_anomalies WHERE 1=1';
  const params = [];
  if (unackOnly) sql += ' AND acknowledged = 0';
  sql += ' ORDER BY detected_at DESC LIMIT ?';
  params.push(limit);
  return db
    .prepare(sql)
    .all(...params)
    .map((r) => {
      let details = null;
      try {
        details = r.details_json ? JSON.parse(r.details_json) : null;
      } catch {
        details = null;
      }
      return {
        id: r.id,
        uuid: r.uuid,
        username: r.username,
        serverId: r.server_id,
        detectedAt: r.detected_at,
        severity: r.severity,
        summary: r.summary,
        details,
        acknowledged: r.acknowledged === 1,
      };
    })
    .filter((row) => {
      if (!row.details?.materialKey) return true;
      const meta = resolveRarity(
        db,
        row.details.materialKey,
        row.details.matchType === 'display_name' ? row.details.displayName : row.details.displayName || null
      );
      return !!meta.configured;
    });
}

export async function snapshotOnlinePlayerInventories(db, bridge, { maxPlayers = 35 } = {}) {
  if (!bridge?.anyOnline?.()) {
    return { scanned: 0, errors: 0, anomalyCount: 0, reason: 'No Minecraft servers connected.' };
  }

  const servers = typeof bridge.list === 'function' ? bridge.list() : [];
  const paperServers = servers.filter((s) => s.online && s.bridgeType !== 'velocity');
  if (!paperServers.length) {
    return {
      scanned: 0,
      errors: 0,
      anomalyCount: 0,
      reason: 'No backend Paper server connected for inventory scans.',
    };
  }

  const targets = [];
  let listErrors = 0;
  for (const server of paperServers) {
    try {
      const data = await bridge.request('players', {}, server.serverId);
      for (const p of data.players || []) {
        if (targets.length >= maxPlayers) break;
        targets.push({
          serverId: server.serverId,
          username: p.name,
          uuid: p.uuid,
        });
      }
      if (targets.length >= maxPlayers) break;
    } catch {
      listErrors++;
    }
  }

  if (!targets.length) {
    return {
      scanned: 0,
      errors: listErrors,
      anomalyCount: 0,
      reason: listErrors ? 'Could not list players from the connected game server(s).' : 'No players online to scan.',
    };
  }

  let scanned = 0;
  let errors = listErrors;
  let anomalyCount = 0;

  for (const target of targets) {
    try {
      const inv = await bridge.request('inventory', { playerName: target.username }, target.serverId);
      const result = recordInventorySnapshot(db, {
        uuid: target.uuid,
        username: target.username,
        serverId: inv.serverId || target.serverId || null,
        slots: inv.slots || [],
      });
      scanned++;
      anomalyCount += result?.anomalies?.length || 0;
    } catch {
      errors++;
    }
  }

  return { scanned, errors, anomalyCount, reason: null };
}
