import { calculateUSTaxEstimate } from './usTaxEstimate.js';
import { getPaymentConfig } from './paymentCredentials.js';

export function currentMonthKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function monthKeyFromDate(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function monthLabel(monthKey) {
  const [y, m] = monthKey.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleString('en-US', { month: 'long', year: 'numeric' });
}

/** @returns {{ period: string, monthKeys: string[], label: string, primaryMonth: string }} */
export function resolvePaymentPeriod(period, monthParam = null) {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  const cur = currentMonthKey();

  const p = String(period || 'this_month').trim().toLowerCase();

  if (p === 'month') {
    const key = monthParam ? String(monthParam).trim() : cur;
    return { period: 'month', monthKeys: [key], label: monthLabel(key), primaryMonth: key };
  }

  if (p === 'last3') {
    const keys = [];
    for (let i = 0; i < 3; i++) {
      keys.push(monthKeyFromDate(new Date(y, m - i, 1)));
    }
    return { period: 'last3', monthKeys: keys, label: 'Past 3 months', primaryMonth: cur };
  }

  if (p === 'ytd') {
    const keys = [];
    for (let mo = 0; mo <= m; mo++) {
      keys.push(`${y}-${String(mo + 1).padStart(2, '0')}`);
    }
    return { period: 'ytd', monthKeys: keys, label: `Year to date (${y})`, primaryMonth: cur };
  }

  return {
    period: 'this_month',
    monthKeys: [cur],
    label: monthLabel(cur),
    primaryMonth: cur,
  };
}

function sqlInPlaceholders(n) {
  return n > 0 ? Array(n).fill('?').join(', ') : "''";
}

export function listTransactions(db, monthKey, { includeExcluded = true } = {}) {
  return listTransactionsForMonths(db, [monthKey], { includeExcluded });
}

export function listTransactionsForMonths(db, monthKeys, { includeExcluded = true } = {}) {
  if (!monthKeys?.length) return [];
  const ph = sqlInPlaceholders(monthKeys.length);
  let sql = `SELECT * FROM payment_transactions WHERE month_key IN (${ph})`;
  if (!includeExcluded) sql += ` AND excluded = 0`;
  sql += ` ORDER BY txn_date DESC`;
  return db.prepare(sql).all(...monthKeys).map(formatTxn);
}

export function formatTxn(t) {
  return {
    id: t.id,
    provider: t.provider,
    externalId: t.external_id,
    txnDate: t.txn_date,
    monthKey: t.month_key,
    description: t.description,
    txnType: t.txn_type,
    reportingCategory: t.reporting_category,
    grossCents: t.gross_cents,
    feeCents: t.fee_cents,
    netCents: t.net_cents,
    currency: t.currency,
    excluded: !!t.excluded,
    manualExcluded: !!t.manual_excluded,
    excludeReason: t.exclude_reason,
    matchedRuleId: t.matched_rule_id,
  };
}

export function setTransactionExcluded(db, id, excluded, reason = null) {
  const row = db.prepare('SELECT * FROM payment_transactions WHERE id = ?').get(id);
  if (!row) return null;
  db.prepare(
    `UPDATE payment_transactions SET
      excluded = ?, manual_excluded = ?, exclude_reason = ?, matched_rule_id = NULL, updated_at = ?
     WHERE id = ?`
  ).run(excluded ? 1 : 0, excluded ? 1 : 0, reason, Date.now(), id);
  return formatTxn(db.prepare('SELECT * FROM payment_transactions WHERE id = ?').get(id));
}

export function listExpenses(db, monthKey) {
  return listExpensesForMonths(db, [monthKey]);
}

export function listExpensesForMonths(db, monthKeys) {
  if (!monthKeys?.length) return [];
  const ph = sqlInPlaceholders(monthKeys.length);
  return db
    .prepare(`SELECT * FROM payment_expenses WHERE month_key IN (${ph}) ORDER BY month_key DESC, created_at DESC`)
    .all(...monthKeys)
    .map((e) => ({
      id: e.id,
      monthKey: e.month_key,
      label: e.label,
      amountCents: e.amount_cents,
      category: e.category,
      notes: e.notes,
      createdBy: e.created_by,
      createdAt: e.created_at,
    }));
}

export function createExpense(db, data, createdBy) {
  const now = Date.now();
  const r = db
    .prepare(
      `INSERT INTO payment_expenses (month_key, label, amount_cents, category, notes, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      data.monthKey,
      data.label,
      Math.round(Number(data.amountCents) || 0),
      data.category || '',
      data.notes || '',
      createdBy || '',
      now,
      now
    );
  const id = r.lastInsertRowid;
  const row = id != null
    ? db.prepare('SELECT * FROM payment_expenses WHERE id = ?').get(id)
    : db.prepare('SELECT * FROM payment_expenses ORDER BY id DESC LIMIT 1').get();
  return {
    id: row.id,
    monthKey: row.month_key,
    label: row.label,
    amountCents: row.amount_cents,
    category: row.category,
    notes: row.notes,
    createdBy: row.created_by,
    createdAt: row.created_at,
  };
}

export function updateExpense(db, id, data) {
  const existing = db.prepare('SELECT * FROM payment_expenses WHERE id = ?').get(id);
  if (!existing) return null;
  db.prepare(
    `UPDATE payment_expenses SET label = ?, amount_cents = ?, category = ?, notes = ?, updated_at = ? WHERE id = ?`
  ).run(
    data.label ?? existing.label,
    data.amountCents != null ? Math.round(Number(data.amountCents)) : existing.amount_cents,
    data.category ?? existing.category,
    data.notes ?? existing.notes,
    Date.now(),
    id
  );
  return db.prepare('SELECT * FROM payment_expenses WHERE id = ?').get(id);
}

export function deleteExpense(db, id) {
  db.prepare('DELETE FROM payment_expenses WHERE id = ?').run(id);
}

export function buildPeriodSummary(db, resolved) {
  const { monthKeys, label, period, primaryMonth } = resolved;
  if (monthKeys.length === 1) {
    const summary = buildMonthlySummary(db, monthKeys[0]);
    return { ...summary, period, periodLabel: label, monthKeys, primaryMonth };
  }

  const ph = sqlInPlaceholders(monthKeys.length);
  const counted = db
    .prepare(
      `SELECT
        COUNT(*) AS cnt,
        COALESCE(SUM(gross_cents), 0) AS gross,
        COALESCE(SUM(fee_cents), 0) AS fees,
        COALESCE(SUM(net_cents), 0) AS net
       FROM payment_transactions WHERE month_key IN (${ph}) AND excluded = 0`
    )
    .get(...monthKeys);

  const allRows = db
    .prepare(
      `SELECT provider, COUNT(*) AS cnt,
        COALESCE(SUM(CASE WHEN excluded = 0 THEN gross_cents ELSE 0 END), 0) AS gross,
        COALESCE(SUM(CASE WHEN excluded = 0 THEN net_cents ELSE 0 END), 0) AS net
       FROM payment_transactions WHERE month_key IN (${ph})
       GROUP BY provider`
    )
    .all(...monthKeys);

  const expenses = db
    .prepare(`SELECT COALESCE(SUM(amount_cents), 0) AS total FROM payment_expenses WHERE month_key IN (${ph})`)
    .get(...monthKeys);

  const excludedCount = db
    .prepare(`SELECT COUNT(*) AS c FROM payment_transactions WHERE month_key IN (${ph}) AND excluded = 1`)
    .get(...monthKeys)?.c;

  const byMonth = monthKeys.map((mk) => {
    const s = buildMonthlySummary(db, mk);
    return {
      monthKey: mk,
      label: monthLabel(mk),
      grossRevenueCents: s.grossRevenueCents,
      feeCents: s.feeCents,
      netAfterFeesCents: s.netAfterFeesCents,
      expenseTotalCents: s.expenseTotalCents,
      netProfitCents: s.netProfitCents,
      transactionCount: s.transactionCount,
    };
  });

  const expenseTotalCents = expenses?.total ?? 0;
  const grossRevenueCents = counted?.gross ?? 0;
  const feeCents = counted?.fees ?? 0;
  const netAfterFeesCents = counted?.net ?? 0;
  const netProfitCents = netAfterFeesCents - expenseTotalCents;

  const taxCfg = getPaymentConfig(db).tax;
  const taxEstimate = calculateUSTaxEstimate({
    netProfitCents,
    filingStatus: taxCfg.filingStatus,
    stateCode: taxCfg.state,
    taxYear: taxCfg.taxYear,
    includeSelfEmployment: taxCfg.selfEmployment,
  });

  return {
    monthKey: primaryMonth,
    period,
    periodLabel: label,
    monthKeys,
    primaryMonth,
    transactionCount: counted?.cnt ?? 0,
    excludedCount: excludedCount ?? 0,
    grossRevenueCents,
    feeCents,
    netAfterFeesCents,
    expenseTotalCents,
    netProfitCents,
    takeHomeAfterTaxCents: taxEstimate.takeHomeAfterTaxCents,
    byProvider: allRows.map((r) => ({
      provider: r.provider,
      count: r.cnt,
      grossCents: r.gross,
      netCents: r.net,
    })),
    byMonth,
    taxEstimate,
  };
}

export function buildMonthlySummary(db, monthKey) {
  const counted = db
    .prepare(
      `SELECT
        COUNT(*) AS cnt,
        COALESCE(SUM(gross_cents), 0) AS gross,
        COALESCE(SUM(fee_cents), 0) AS fees,
        COALESCE(SUM(net_cents), 0) AS net
       FROM payment_transactions WHERE month_key = ? AND excluded = 0`
    )
    .get(monthKey);

  const allRows = db
    .prepare(
      `SELECT provider, COUNT(*) AS cnt,
        COALESCE(SUM(CASE WHEN excluded = 0 THEN gross_cents ELSE 0 END), 0) AS gross,
        COALESCE(SUM(CASE WHEN excluded = 0 THEN net_cents ELSE 0 END), 0) AS net
       FROM payment_transactions WHERE month_key = ?
       GROUP BY provider`
    )
    .all(monthKey);

  const expenses = db
    .prepare(`SELECT COALESCE(SUM(amount_cents), 0) AS total FROM payment_expenses WHERE month_key = ?`)
    .get(monthKey);

  const expenseTotalCents = expenses?.total ?? 0;
  const grossRevenueCents = counted?.gross ?? 0;
  const feeCents = counted?.fees ?? 0;
  const netAfterFeesCents = counted?.net ?? 0;
  const netProfitCents = netAfterFeesCents - expenseTotalCents;

  const taxCfg = getPaymentConfig(db).tax;
  const taxEstimate = calculateUSTaxEstimate({
    netProfitCents,
    filingStatus: taxCfg.filingStatus,
    stateCode: taxCfg.state,
    taxYear: taxCfg.taxYear,
    includeSelfEmployment: taxCfg.selfEmployment,
  });

  const excludedCount = db
    .prepare(`SELECT COUNT(*) AS c FROM payment_transactions WHERE month_key = ? AND excluded = 1`)
    .get(monthKey)?.c;

  return {
    monthKey,
    transactionCount: counted?.cnt ?? 0,
    excludedCount: excludedCount ?? 0,
    grossRevenueCents,
    feeCents,
    netAfterFeesCents,
    expenseTotalCents,
    netProfitCents,
    takeHomeAfterTaxCents: taxEstimate.takeHomeAfterTaxCents,
    byProvider: allRows.map((r) => ({
      provider: r.provider,
      count: r.cnt,
      grossCents: r.gross,
      netCents: r.net,
    })),
    taxEstimate,
  };
}

export function listAvailableMonths(db, { yearsBack = 3 } = {}) {
  const fromTx = db
    .prepare(`SELECT DISTINCT month_key FROM payment_transactions ORDER BY month_key DESC`)
    .all()
    .map((r) => r.month_key);
  const fromExp = db
    .prepare(`SELECT DISTINCT month_key FROM payment_expenses ORDER BY month_key DESC`)
    .all()
    .map((r) => r.month_key);
  const cur = currentMonthKey();
  const set = new Set([cur, ...fromTx, ...fromExp]);
  const now = new Date();
  for (let i = 0; i < yearsBack * 12; i++) {
    set.add(monthKeyFromDate(new Date(now.getFullYear(), now.getMonth() - i, 1)));
  }
  return [...set].sort().reverse();
}
