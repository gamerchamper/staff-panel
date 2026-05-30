import express from 'express';
import { audit } from '../staffStore.js';
import { getPaymentConfigPublic, savePaymentConfig } from '../services/paymentCredentials.js';
import { US_STATES } from '../services/usTaxEstimate.js';
import {
  listPaymentRules,
  createPaymentRule,
  updatePaymentRule,
  deletePaymentRule,
  reapplyAllRules,
} from '../services/paymentRules.js';
import { syncPaymentMonth, testPaypalConnection } from '../services/paymentSync.js';
import {
  listTransactionsForMonths,
  setTransactionExcluded,
  listExpensesForMonths,
  createExpense,
  updateExpense,
  deleteExpense,
  buildPeriodSummary,
  buildMonthlySummary,
  listAvailableMonths,
  resolvePaymentPeriod,
  currentMonthKey,
} from '../services/paymentSummary.js';
import { getExportForRequest, getMonthExport } from '../services/paymentExport.js';

export function createPaymentRoutes(ctx) {
  const router = express.Router();
  const { db } = ctx;
  const { requireStaff, requirePerm } = ctx.auth;

  router.use(requireStaff);

  router.get('/config', requirePerm('payments.view'), (req, res) => {
    res.json({
      config: getPaymentConfigPublic(db),
      states: US_STATES,
    });
  });

  router.patch('/config', requirePerm('payments.manage'), (req, res) => {
    const config = savePaymentConfig(db, req.body || {});
    audit(db, req.staff.username, 'payments.config', null);
    res.json({ config });
  });

  router.post('/test/paypal', requirePerm('payments.manage'), async (req, res) => {
    try {
      const result = await testPaypalConnection(db);
      res.json(result);
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  router.get('/months', requirePerm('payments.view'), (req, res) => {
    res.json({ months: listAvailableMonths(db) });
  });

  router.get('/export', requirePerm('payments.view'), (req, res) => {
    const format = String(req.query.format || 'csv').toLowerCase() === 'html' ? 'html' : 'csv';
    const businessName = ctx.config?.minecraft?.serverName || 'Staff Panel';
    try {
      const out = getExportForRequest(db, {
        period: req.query.period,
        month: req.query.month,
        format,
        businessName,
      });
      audit(db, req.staff.username, 'payments.export', `${format}:${req.query.period || 'month'}`);
      res.setHeader('Content-Type', out.contentType);
      res.setHeader('Content-Disposition', `${out.disposition}; filename="${out.filename}"`);
      res.send(out.body);
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  router.get('/export/month/:monthKey', requirePerm('payments.view'), (req, res) => {
    const format = String(req.query.format || 'csv').toLowerCase() === 'html' ? 'html' : 'csv';
    const businessName = ctx.config?.minecraft?.serverName || 'Staff Panel';
    const monthKey = req.params.monthKey;
    if (!/^\d{4}-\d{2}$/.test(monthKey)) {
      return res.status(400).json({ error: 'Invalid month (use YYYY-MM)' });
    }
    try {
      const out = getMonthExport(db, monthKey, format, businessName);
      audit(db, req.staff.username, 'payments.export.month', `${monthKey}:${format}`);
      res.setHeader('Content-Type', out.contentType);
      res.setHeader('Content-Disposition', `${out.disposition}; filename="${out.filename}"`);
      res.send(out.body);
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  router.get('/summary', requirePerm('payments.view'), (req, res) => {
    const resolved = resolvePaymentPeriod(req.query.period, req.query.month);
    res.json({ summary: buildPeriodSummary(db, resolved), period: resolved });
  });

  router.get('/transactions', requirePerm('payments.view'), (req, res) => {
    const resolved = resolvePaymentPeriod(req.query.period, req.query.month);
    const includeExcluded = req.query.includeExcluded !== 'false';
    res.json({
      transactions: listTransactionsForMonths(db, resolved.monthKeys, { includeExcluded }),
      period: resolved,
    });
  });

  router.patch('/transactions/:id', requirePerm('payments.manage'), (req, res) => {
    const { excluded, reason } = req.body || {};
    const row = setTransactionExcluded(db, req.params.id, !!excluded, reason || null);
    if (!row) return res.status(404).json({ error: 'Transaction not found' });
    audit(db, req.staff.username, 'payments.txn.exclude', `${row.id}=${excluded}`);
    res.json({ transaction: row });
  });

  router.post('/sync', requirePerm('payments.manage'), async (req, res) => {
    const resolved = resolvePaymentPeriod(req.body?.period, req.body?.month);
    const months = Array.isArray(req.body?.months) ? req.body.months : resolved.monthKeys;
    try {
      const totals = { stripe: 0, paypal: 0, paypalFetched: 0, errors: [] };
      for (const monthKey of months) {
        const result = await syncPaymentMonth(db, monthKey, {
          stripe: req.body?.stripe !== false,
          paypal: req.body?.paypal !== false,
        });
        totals.stripe += result.stripe;
        totals.paypal += result.paypal;
        totals.paypalFetched += result.paypalFetched || 0;
        totals.errors.push(...(result.errors || []));
      }
      audit(db, req.staff.username, 'payments.sync', months.join(','));
      res.json({
        ok: true,
        monthKeys: months,
        ...totals,
        summary: buildPeriodSummary(db, resolvePaymentPeriod(req.body?.period, req.body?.month)),
      });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  router.get('/rules', requirePerm('payments.view'), (req, res) => {
    res.json({ rules: listPaymentRules(db) });
  });

  router.post('/rules', requirePerm('payments.manage'), (req, res) => {
    const { name, provider, matchField, matchType, pattern, action, enabled, sortOrder } = req.body || {};
    if (!name || !matchField || !pattern) {
      return res.status(400).json({ error: 'name, matchField, and pattern required' });
    }
    const row = createPaymentRule(db, {
      name,
      provider,
      matchField,
      matchType: matchType || 'contains',
      pattern,
      action: action || 'exclude',
      enabled,
      sortOrder,
    });
    reapplyAllRules(db);
    audit(db, req.staff.username, 'payments.rule.create', name);
    res.json({ rule: formatRuleRow(row) });
  });

  router.patch('/rules/:id', requirePerm('payments.manage'), (req, res) => {
    const row = updatePaymentRule(db, Number(req.params.id), {
      name: req.body?.name,
      provider: req.body?.provider,
      matchField: req.body?.matchField,
      matchType: req.body?.matchType,
      pattern: req.body?.pattern,
      action: req.body?.action,
      enabled: req.body?.enabled,
      sortOrder: req.body?.sortOrder,
    });
    if (!row) return res.status(404).json({ error: 'Rule not found' });
    reapplyAllRules(db);
    audit(db, req.staff.username, 'payments.rule.update', String(req.params.id));
    res.json({ rule: formatRuleRow(row) });
  });

  router.delete('/rules/:id', requirePerm('payments.manage'), (req, res) => {
    deletePaymentRule(db, Number(req.params.id));
    reapplyAllRules(db);
    audit(db, req.staff.username, 'payments.rule.delete', req.params.id);
    res.json({ ok: true });
  });

  router.post('/rules/reapply', requirePerm('payments.manage'), (req, res) => {
    const updated = reapplyAllRules(db);
    res.json({ ok: true, updated });
  });

  router.get('/expenses', requirePerm('payments.view'), (req, res) => {
    const resolved = resolvePaymentPeriod(req.query.period, req.query.month);
    res.json({
      expenses: listExpensesForMonths(db, resolved.monthKeys),
      period: resolved,
    });
  });

  router.post('/expenses', requirePerm('payments.manage'), (req, res) => {
    const { monthKey, label, amountCents, category, notes } = req.body || {};
    if (!monthKey || !label) {
      return res.status(400).json({ error: 'monthKey and label required' });
    }
    const amount = Number(amountCents);
    if (!Number.isFinite(amount) || amount <= 0) {
      return res.status(400).json({ error: 'amountCents must be a positive number' });
    }
    const expense = createExpense(
      db,
      { monthKey, label, amountCents: Math.round(amount), category, notes },
      req.staff.username
    );
    audit(db, req.staff.username, 'payments.expense.create', label);
    const resolved = resolvePaymentPeriod('month', monthKey);
    res.json({ expense, summary: buildPeriodSummary(db, resolved) });
  });

  router.patch('/expenses/:id', requirePerm('payments.manage'), (req, res) => {
    const existing = db.prepare('SELECT * FROM payment_expenses WHERE id = ?').get(Number(req.params.id));
    if (!existing) return res.status(404).json({ error: 'Expense not found' });
    updateExpense(db, Number(req.params.id), req.body || {});
    audit(db, req.staff.username, 'payments.expense.update', req.params.id);
    const resolved = resolvePaymentPeriod(req.query.period, req.query.month);
    res.json({
      expenses: listExpensesForMonths(db, resolved.monthKeys),
      summary: buildPeriodSummary(db, resolved),
    });
  });

  router.delete('/expenses/:id', requirePerm('payments.manage'), (req, res) => {
    const existing = db.prepare('SELECT * FROM payment_expenses WHERE id = ?').get(Number(req.params.id));
    if (!existing) return res.status(404).json({ error: 'Expense not found' });
    deleteExpense(db, Number(req.params.id));
    audit(db, req.staff.username, 'payments.expense.delete', req.params.id);
    const resolved = resolvePaymentPeriod(req.query.period, req.query.month);
    res.json({
      ok: true,
      summary: buildPeriodSummary(db, resolved),
    });
  });

  return router;
}

function formatRuleRow(r) {
  return {
    id: r.id,
    name: r.name,
    provider: r.provider || '',
    matchField: r.match_field,
    matchType: r.match_type,
    pattern: r.pattern,
    action: r.action,
    enabled: !!r.enabled,
    sortOrder: r.sort_order ?? 0,
  };
}
