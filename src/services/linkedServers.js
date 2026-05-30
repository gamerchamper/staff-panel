const SLUG_RE = /^[a-z][a-z0-9_-]{0,31}$/;

export function validateServerSlug(slug) {
  const s = String(slug || '').trim().toLowerCase();
  if (!SLUG_RE.test(s)) {
    throw new Error('Server id must be lowercase letters, numbers, underscore or hyphen (2–32 chars, start with letter)');
  }
  return s;
}

export function listLinkedServers(db, bridge) {
  const dbServers = db
    .prepare('SELECT * FROM linked_servers ORDER BY sort_order ASC, display_name ASC')
    .all();
  const live = bridge.list();
  const liveById = Object.fromEntries(live.map((b) => [b.serverId, b]));
  const merged = new Map();

  for (const s of dbServers) {
    const liveInfo = liveById[s.slug];
    merged.set(s.slug, {
      id: s.id,
      slug: s.slug,
      displayName: s.display_name,
      chatEnabled: !!s.chat_enabled,
      bridgeType: s.bridge_type || 'paper',
      notes: s.notes || '',
      sortOrder: s.sort_order ?? 0,
      lastSeen: s.last_seen,
      registered: true,
      online: !!liveInfo?.online,
      liveBridgeType: liveInfo?.bridgeType || null,
      liveServerName: liveInfo?.serverName || null,
    });
  }

  for (const s of live) {
    if (merged.has(s.serverId)) {
      const m = merged.get(s.serverId);
      m.online = s.online;
      m.liveBridgeType = s.bridgeType;
      m.liveServerName = s.serverName;
      continue;
    }
    merged.set(s.serverId, {
      id: null,
      slug: s.serverId,
      displayName: s.serverName || s.serverId,
      chatEnabled: true,
      bridgeType: s.bridgeType || 'paper',
      notes: '',
      sortOrder: 999,
      lastSeen: null,
      registered: false,
      online: s.online,
      liveBridgeType: s.bridgeType,
      liveServerName: s.serverName,
    });
  }

  return [...merged.values()];
}

export function createLinkedServer(db, { slug, displayName, chatEnabled, bridgeType, notes, sortOrder }) {
  const id = validateServerSlug(slug);
  if (db.prepare('SELECT slug FROM linked_servers WHERE slug = ?').get(id)) {
    throw new Error(`Server "${id}" is already registered`);
  }
  const name = String(displayName || id).trim().slice(0, 64) || id;
  const type = bridgeType === 'velocity' ? 'velocity' : 'paper';
  db.prepare(
    `INSERT INTO linked_servers (slug, display_name, chat_enabled, bridge_type, notes, sort_order, last_seen)
     VALUES (?, ?, ?, ?, ?, ?, NULL)`
  ).run(
    id,
    name,
    chatEnabled !== false ? 1 : 0,
    type,
    notes ? String(notes).slice(0, 500) : null,
    Number(sortOrder) || 0
  );
  return db.prepare('SELECT * FROM linked_servers WHERE slug = ?').get(id);
}

export function updateLinkedServer(db, slug, body) {
  const row = db.prepare('SELECT * FROM linked_servers WHERE slug = ?').get(slug);
  if (!row) throw new Error('Server not found');

  const { displayName, chatEnabled, bridgeType, notes, sortOrder } = body || {};
  if (displayName != null) {
    db.prepare('UPDATE linked_servers SET display_name = ? WHERE slug = ?').run(
      String(displayName).trim().slice(0, 64) || slug,
      slug
    );
  }
  if (chatEnabled != null) {
    db.prepare('UPDATE linked_servers SET chat_enabled = ? WHERE slug = ?').run(chatEnabled ? 1 : 0, slug);
  }
  if (bridgeType != null) {
    const type = bridgeType === 'velocity' ? 'velocity' : 'paper';
    db.prepare('UPDATE linked_servers SET bridge_type = ? WHERE slug = ?').run(type, slug);
  }
  if (notes != null) {
    db.prepare('UPDATE linked_servers SET notes = ? WHERE slug = ?').run(
      String(notes).slice(0, 500),
      slug
    );
  }
  if (sortOrder != null) {
    db.prepare('UPDATE linked_servers SET sort_order = ? WHERE slug = ?').run(Number(sortOrder) || 0, slug);
  }
  return db.prepare('SELECT * FROM linked_servers WHERE slug = ?').get(slug);
}

export function deleteLinkedServer(db, slug, bridge) {
  const row = db.prepare('SELECT * FROM linked_servers WHERE slug = ?').get(slug);
  if (!row) throw new Error('Server not found');
  const live = bridge.get(slug);
  if (live?.isOnline()) {
    throw new Error('Disconnect the server before removing it from the panel');
  }
  db.prepare('DELETE FROM linked_servers WHERE slug = ?').run(slug);
}
