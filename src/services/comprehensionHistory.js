const MS_WEEK = 7 * 86_400_000;

/**
 * Save comprehension scan and return delta vs prior scans.
 */
export function recordComprehensionHistory(db, payload) {
  const username = String(payload.username || '').trim();
  const uuid = payload.uuid ? String(payload.uuid).trim() : null;
  const overallScore = Number(payload.overallScore);
  const dataQuality = Number(payload.dataQuality) || 0;
  const traits = payload.traits || {};
  const scanMode = payload.scanMode || 'full';

  if (!username) return null;

  const now = Date.now();
  db.prepare(
    `
    INSERT INTO comprehension_history (uuid, username, overall_score, data_quality, traits_json, scan_mode, scanned_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `
  ).run(
    uuid,
    username,
    Number.isFinite(overallScore) ? Math.round(overallScore) : null,
    dataQuality,
    JSON.stringify(traits),
    scanMode,
    now
  );

  const previous = db
    .prepare(
      `
      SELECT overall_score, data_quality, scanned_at FROM comprehension_history
      WHERE username = ? COLLATE NOCASE AND scanned_at < ?
      ORDER BY scanned_at DESC LIMIT 1
    `
    )
    .get(username, now);

  const weekAgo = db
    .prepare(
      `
      SELECT overall_score, scanned_at FROM comprehension_history
      WHERE username = ? COLLATE NOCASE AND scanned_at <= ?
      ORDER BY scanned_at DESC LIMIT 1
    `
    )
    .get(username, now - MS_WEEK);

  const pruneBefore = now - 90 * MS_WEEK;
  db.prepare(
    'DELETE FROM comprehension_history WHERE username = ? COLLATE NOCASE AND scanned_at < ?'
  ).run(username, pruneBefore);

  const prevScore = previous?.overall_score;
  const weekScore = weekAgo?.overall_score;
  const delta =
    Number.isFinite(overallScore) && Number.isFinite(prevScore) ? overallScore - prevScore : null;
  const deltaWeek =
    Number.isFinite(overallScore) && Number.isFinite(weekScore) ? overallScore - weekScore : null;

  return {
    scannedAt: now,
    previousScore: prevScore ?? null,
    previousScannedAt: previous?.scanned_at ?? null,
    weekAgoScore: weekScore ?? null,
    weekAgoScannedAt: weekAgo?.scanned_at ?? null,
    scoreDelta: delta,
    scoreDeltaWeek: deltaWeek,
    isFirstScan: !previous,
  };
}

export function getComprehensionHistory(db, username, limit = 20) {
  const u = String(username || '').trim();
  if (!u) return [];
  return db
    .prepare(
      `
      SELECT id, uuid, username, overall_score, data_quality, scan_mode, scanned_at
      FROM comprehension_history
      WHERE username = ? COLLATE NOCASE
      ORDER BY scanned_at DESC
      LIMIT ?
    `
    )
    .all(u, limit)
    .map((r) => ({
      id: r.id,
      uuid: r.uuid,
      username: r.username,
      overallScore: r.overall_score,
      dataQuality: r.data_quality,
      scanMode: r.scan_mode,
      scannedAt: r.scanned_at,
    }));
}
