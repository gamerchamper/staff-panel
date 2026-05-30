/** Statement matching rules — exclude similar transactions from revenue totals. */

export function listPaymentRules(db) {
  return db
    .prepare(
      `SELECT * FROM payment_statement_rules ORDER BY sort_order ASC, id ASC`
    )
    .all()
    .map((r) => ({
      id: r.id,
      name: r.name,
      provider: r.provider || '',
      matchField: r.match_field,
      matchType: r.match_type,
      pattern: r.pattern,
      action: r.action,
      enabled: !!r.enabled,
      sortOrder: r.sort_order ?? 0,
    }));
}

export function createPaymentRule(db, data) {
  const now = Date.now();
  const r = db
    .prepare(
      `INSERT INTO payment_statement_rules
       (name, provider, match_field, match_type, pattern, action, enabled, sort_order, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      String(data.name ?? '').trim(),
      String(data.provider ?? ''),
      String(data.matchField ?? 'description'),
      String(data.matchType ?? 'contains'),
      String(data.pattern ?? '').trim(),
      String(data.action ?? 'exclude'),
      data.enabled !== false ? 1 : 0,
      Number(data.sortOrder) || 0,
      now
    );
  const id = r.lastInsertRowid;
  if (id == null) {
    return db
      .prepare('SELECT * FROM payment_statement_rules ORDER BY id DESC LIMIT 1')
      .get();
  }
  return db.prepare('SELECT * FROM payment_statement_rules WHERE id = ?').get(id);
}

export function updatePaymentRule(db, id, data) {
  const existing = db.prepare('SELECT * FROM payment_statement_rules WHERE id = ?').get(id);
  if (!existing) return null;
  db.prepare(
    `UPDATE payment_statement_rules SET
      name = ?, provider = ?, match_field = ?, match_type = ?, pattern = ?,
      action = ?, enabled = ?, sort_order = ?
     WHERE id = ?`
  ).run(
    data.name ?? existing.name,
    data.provider ?? existing.provider,
    data.matchField ?? existing.match_field,
    data.matchType ?? existing.match_type,
    data.pattern ?? existing.pattern,
    data.action ?? existing.action,
    data.enabled != null ? (data.enabled ? 1 : 0) : existing.enabled,
    data.sortOrder != null ? Number(data.sortOrder) : existing.sort_order,
    id
  );
  return db.prepare('SELECT * FROM payment_statement_rules WHERE id = ?').get(id);
}

export function deletePaymentRule(db, id) {
  db.prepare('DELETE FROM payment_statement_rules WHERE id = ?').run(id);
}

function fieldValue(txn, field) {
  if (field === 'combined') {
    return [txn.description, txn.txn_type, txn.reporting_category, txn.provider]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
  }
  const key =
    field === 'description'
      ? 'description'
      : field === 'type'
        ? 'txn_type'
        : field === 'reporting_category'
          ? 'reporting_category'
          : field === 'provider'
            ? 'provider'
            : 'description';
  return String(txn[key] ?? '').toLowerCase();
}

export function ruleMatches(txn, rule) {
  if (!rule.enabled) return false;
  if (rule.provider && rule.provider !== txn.provider) return false;
  const hay = fieldValue(txn, rule.match_field);
  const needle = String(rule.pattern || '').toLowerCase();
  if (!needle) return false;
  switch (rule.match_type) {
    case 'equals':
      return hay === needle;
    case 'starts_with':
      return hay.startsWith(needle);
    case 'regex':
      try {
        return new RegExp(rule.pattern, 'i').test(hay);
      } catch {
        return false;
      }
    case 'contains':
    default:
      return hay.includes(needle);
  }
}

export function applyRulesToTransaction(txn, rules) {
  for (const rule of rules) {
    if (rule.action !== 'exclude') continue;
    if (ruleMatches(txn, rule)) {
      return { excluded: true, ruleId: rule.id, reason: rule.name };
    }
  }
  return { excluded: false, ruleId: null, reason: null };
}

export function reapplyAllRules(db) {
  const rules = db
    .prepare('SELECT * FROM payment_statement_rules WHERE enabled = 1 ORDER BY sort_order, id')
    .all();
  const txns = db.prepare('SELECT * FROM payment_transactions').all();
  let updated = 0;
  for (const t of txns) {
    const result = applyRulesToTransaction(t, rules);
    const manual = t.manual_excluded === 1;
    const excluded = manual ? 1 : result.excluded ? 1 : 0;
    const reason = manual ? t.exclude_reason : result.reason;
    const ruleId = manual ? t.matched_rule_id : result.ruleId;
    if (excluded !== t.excluded || reason !== t.exclude_reason) {
      db.prepare(
        `UPDATE payment_transactions SET excluded = ?, exclude_reason = ?, matched_rule_id = ?, updated_at = ?
         WHERE id = ?`
      ).run(excluded, reason ?? null, ruleId ?? null, Date.now(), t.id);
      updated++;
    }
  }
  return updated;
}
