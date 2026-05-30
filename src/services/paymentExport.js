import {
  buildMonthlySummary,
  buildPeriodSummary,
  listTransactionsForMonths,
  listExpensesForMonths,
  monthLabel,
  resolvePaymentPeriod,
} from './paymentSummary.js';
import { getPaymentConfig } from './paymentCredentials.js';

function money(cents, currency = 'USD') {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: currency.toUpperCase() }).format(
    (Number(cents) || 0) / 100
  );
}

function escapeCsv(value) {
  const s = String(value ?? '');
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function csvRow(cells) {
  return cells.map(escapeCsv).join(',') + '\n';
}

function formatTxnDate(ms) {
  if (!ms) return '';
  return new Date(ms).toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short',
  });
}

export function buildMonthExportData(db, monthKey) {
  const summary = buildMonthlySummary(db, monthKey);
  const allTx = listTransactionsForMonths(db, [monthKey], { includeExcluded: true });
  const counted = allTx.filter((t) => !t.excluded);
  const excluded = allTx.filter((t) => t.excluded);
  const expenses = listExpensesForMonths(db, [monthKey]);
  const taxCfg = getPaymentConfig(db).tax;

  return {
    monthKey,
    label: monthLabel(monthKey),
    summary,
    counted,
    excluded,
    expenses,
    taxCfg,
    generatedAt: new Date().toISOString(),
  };
}

export function buildPeriodExportData(db, resolved) {
  const summary = buildPeriodSummary(db, resolved);
  const allTx = listTransactionsForMonths(db, resolved.monthKeys, { includeExcluded: true });
  const counted = allTx.filter((t) => !t.excluded);
  const excluded = allTx.filter((t) => t.excluded);
  const expenses = listExpensesForMonths(db, resolved.monthKeys);
  const taxCfg = getPaymentConfig(db).tax;
  const byMonth = resolved.monthKeys.map((mk) => buildMonthExportData(db, mk));

  return {
    period: resolved.period,
    periodLabel: resolved.label,
    monthKeys: resolved.monthKeys,
    summary,
    counted,
    excluded,
    expenses,
    byMonth,
    taxCfg,
    generatedAt: new Date().toISOString(),
  };
}

export function buildTransactionsCsv(transactions, { includeMonthCol = false } = {}) {
  const headers = includeMonthCol
    ? ['Month', 'Date', 'Provider', 'Description', 'Type', 'Category', 'Gross', 'Fee', 'Net', 'Currency', 'Counted', 'Exclude reason', 'External ID']
    : ['Date', 'Provider', 'Description', 'Type', 'Category', 'Gross', 'Fee', 'Net', 'Currency', 'Counted', 'Exclude reason', 'External ID'];
  let out = csvRow(headers);
  for (const t of transactions) {
    const row = [
      formatTxnDate(t.txnDate),
      t.provider,
      t.description,
      t.txnType,
      t.reportingCategory,
      (t.grossCents / 100).toFixed(2),
      (t.feeCents / 100).toFixed(2),
      (t.netCents / 100).toFixed(2),
      (t.currency || 'usd').toUpperCase(),
      t.excluded ? 'No' : 'Yes',
      t.excludeReason || '',
      t.externalId,
    ];
    if (includeMonthCol) row.unshift(t.monthKey);
    out += csvRow(row);
  }
  return out;
}

export function buildExpensesCsv(expenses, { includeMonthCol = false } = {}) {
  const headers = includeMonthCol
    ? ['Month', 'Label', 'Category', 'Amount', 'Notes', 'Recorded by', 'Recorded at']
    : ['Label', 'Category', 'Amount', 'Notes', 'Recorded by', 'Recorded at'];
  let out = csvRow(headers);
  for (const e of expenses) {
    const row = [
      e.label,
      e.category || '',
      (e.amountCents / 100).toFixed(2),
      e.notes || '',
      e.createdBy || '',
      e.createdAt ? new Date(e.createdAt).toISOString() : '',
    ];
    if (includeMonthCol) row.unshift(e.monthKey);
    out += csvRow(row);
  }
  return out;
}

export function buildSummaryCsv(data) {
  const s = data.summary;
  const tax = s.taxEstimate || {};
  let out = 'Section,Item,Value\n';
  out += csvRow(['Report', 'Period', data.periodLabel || data.label || s.monthKey]);
  out += csvRow(['Report', 'Generated (UTC)', data.generatedAt]);
  out += csvRow(['Revenue', 'Gross revenue (counted)', money(s.grossRevenueCents)]);
  out += csvRow(['Revenue', 'Processing fees', money(s.feeCents)]);
  out += csvRow(['Revenue', 'Net after fees', money(s.netAfterFeesCents)]);
  out += csvRow(['Expenses', 'Total expenses', money(s.expenseTotalCents)]);
  out += csvRow(['Profit', 'Net profit', money(s.netProfitCents)]);
  out += csvRow(['Tax estimate', 'Federal income tax', money(tax.federalIncomeTaxCents)]);
  out += csvRow(['Tax estimate', 'Self-employment tax', money(tax.selfEmploymentTaxCents)]);
  out += csvRow(['Tax estimate', 'State tax', money(tax.stateTaxCents)]);
  out += csvRow(['Tax estimate', 'Total estimated tax', money(tax.totalEstimatedTaxCents)]);
  out += csvRow(['Tax estimate', 'Estimated take-home', money(s.takeHomeAfterTaxCents)]);
  out += csvRow(['Transactions', 'Counted transactions', s.transactionCount]);
  out += csvRow(['Transactions', 'Excluded transactions', s.excludedCount]);
  if (s.byProvider?.length) {
    out += '\nProvider,Transaction count,Gross,Net\n';
    for (const p of s.byProvider) {
      out += csvRow([p.provider, p.count, money(p.grossCents), money(p.netCents)]);
    }
  }
  if (s.byMonth?.length) {
    out += '\nMonth,Gross,Fees,Net,Expenses,Net profit,Transactions\n';
    for (const m of s.byMonth) {
      out += csvRow([
        m.label,
        money(m.grossRevenueCents),
        money(m.feeCents),
        money(m.netAfterFeesCents),
        money(m.expenseTotalCents),
        money(m.netProfitCents),
        m.transactionCount,
      ]);
    }
  }
  return out;
}

export function buildCombinedCsv(exportData) {
  const multi = (exportData.monthKeys?.length || 1) > 1;
  let out = buildSummaryCsv(exportData);
  out += '\n\n--- ITEMIZED REVENUE TRANSACTIONS (COUNTED) ---\n';
  out += buildTransactionsCsv(exportData.counted, { includeMonthCol: multi });
  out += '\n\n--- BUSINESS EXPENSES ---\n';
  out += buildExpensesCsv(exportData.expenses, { includeMonthCol: multi });
  if (exportData.excluded?.length) {
    out += '\n\n--- EXCLUDED TRANSACTIONS (NOT IN REVENUE TOTALS) ---\n';
    out += buildTransactionsCsv(exportData.excluded, { includeMonthCol: multi });
  }
  return out;
}

function htmlEscape(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function txnTableHtml(transactions, title) {
  if (!transactions.length) {
    return `<h3>${htmlEscape(title)}</h3><p class="muted">None recorded.</p>`;
  }
  const rows = transactions
    .map(
      (t) => `<tr>
        <td>${htmlEscape(formatTxnDate(t.txnDate))}</td>
        <td>${htmlEscape(t.provider)}</td>
        <td>${htmlEscape(t.description)}</td>
        <td>${htmlEscape(t.txnType)}</td>
        <td class="num">${htmlEscape(money(t.grossCents))}</td>
        <td class="num">${htmlEscape(money(t.feeCents))}</td>
        <td class="num"><strong>${htmlEscape(money(t.netCents))}</strong></td>
        <td>${t.excluded ? htmlEscape(t.excludeReason || 'Excluded') : 'Counted'}</td>
      </tr>`
    )
    .join('');
  return `
    <h3>${htmlEscape(title)}</h3>
    <table>
      <thead><tr>
        <th>Date</th><th>Provider</th><th>Description</th><th>Type</th>
        <th class="num">Gross</th><th class="num">Fee</th><th class="num">Net</th><th>Status</th>
      </tr></thead>
      <tbody>${rows}</tbody>
    </table>`;
}

function monthSectionHtml(monthData) {
  const s = monthData.summary;
  const tax = s.taxEstimate || {};
  return `
    <section class="month-block">
      <h2>${htmlEscape(monthData.label)}</h2>
      <table class="summary-table">
        <tr><th>Gross revenue</th><td class="num">${htmlEscape(money(s.grossRevenueCents))}</td></tr>
        <tr><th>Processing fees</th><td class="num">−${htmlEscape(money(s.feeCents))}</td></tr>
        <tr><th>Net after fees</th><td class="num">${htmlEscape(money(s.netAfterFeesCents))}</td></tr>
        <tr><th>Expenses</th><td class="num">−${htmlEscape(money(s.expenseTotalCents))}</td></tr>
        <tr><th><strong>Net profit</strong></th><td class="num"><strong>${htmlEscape(money(s.netProfitCents))}</strong></td></tr>
        <tr><th>Est. tax (planning)</th><td class="num">−${htmlEscape(money(tax.totalEstimatedTaxCents))}</td></tr>
      </table>
      ${txnTableHtml(monthData.counted, 'Itemized revenue (counted)')}
      ${monthData.expenses.length ? expenseTableHtml(monthData.expenses) : ''}
      ${monthData.excluded.length ? txnTableHtml(monthData.excluded, 'Excluded from revenue totals') : ''}
    </section>`;
}

function expenseTableHtml(expenses) {
  const rows = expenses
    .map(
      (e) => `<tr>
        <td>${htmlEscape(e.label)}</td>
        <td>${htmlEscape(e.category || '—')}</td>
        <td class="num">${htmlEscape(money(e.amountCents))}</td>
        <td>${htmlEscape(e.notes || '')}</td>
        <td>${htmlEscape(e.createdBy || '')}</td>
      </tr>`
    )
    .join('');
  return `
    <h3>Business expenses</h3>
    <table>
      <thead><tr><th>Description</th><th>Category</th><th class="num">Amount</th><th>Notes</th><th>Recorded by</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>`;
}

export function buildLegalHtmlDocument(exportData, { businessName = 'Normal Survival' } = {}) {
  const s = exportData.summary;
  const tax = s.taxEstimate || {};
  const periodTitle = exportData.periodLabel || exportData.label || s.monthKey;
  const generated = new Date(exportData.generatedAt).toLocaleString('en-US', {
    dateStyle: 'full',
    timeStyle: 'long',
  });

  const providerRows = (s.byProvider || [])
    .map(
      (p) =>
        `<tr><td>${htmlEscape(p.provider)}</td><td class="num">${p.count}</td><td class="num">${htmlEscape(money(p.grossCents))}</td><td class="num">${htmlEscape(money(p.netCents))}</td></tr>`
    )
    .join('');

  const monthlyAppendix =
    exportData.byMonth?.length > 1
      ? `<div class="page-break"></div><h2>Monthly detail</h2>${exportData.byMonth.map(monthSectionHtml).join('')}`
      : '';

  const singleMonthDetail =
    !exportData.byMonth?.length || exportData.byMonth.length === 1
      ? `${txnTableHtml(exportData.counted, 'Itemized revenue transactions (included in totals)')}
         ${exportData.expenses.length ? expenseTableHtml(exportData.expenses) : '<h3>Business expenses</h3><p class="muted">None recorded.</p>'}
         ${exportData.excluded.length ? txnTableHtml(exportData.excluded, 'Transactions excluded from revenue (reference only)') : ''}`
      : monthlyAppendix;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>Payment Statement — ${htmlEscape(periodTitle)}</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: Georgia, 'Times New Roman', serif; color: #111; max-width: 900px; margin: 0 auto; padding: 40px 48px; font-size: 11pt; line-height: 1.45; }
    h1 { font-size: 1.5rem; margin: 0 0 8px; font-family: system-ui, sans-serif; }
    h2 { font-size: 1.15rem; margin: 28px 0 12px; border-bottom: 1px solid #ccc; padding-bottom: 6px; font-family: system-ui, sans-serif; }
    h3 { font-size: 0.95rem; margin: 20px 0 8px; font-family: system-ui, sans-serif; }
    .meta { color: #444; font-size: 0.9rem; margin-bottom: 24px; }
    .disclaimer { font-size: 0.8rem; color: #555; border: 1px solid #ddd; padding: 12px 14px; margin: 20px 0; background: #fafafa; }
    table { width: 100%; border-collapse: collapse; margin: 12px 0 20px; font-size: 0.85rem; }
    th, td { border: 1px solid #ccc; padding: 6px 8px; text-align: left; vertical-align: top; }
    th { background: #f0f0f0; font-family: system-ui, sans-serif; font-weight: 600; }
    .num { text-align: right; font-variant-numeric: tabular-nums; }
    .summary-table { max-width: 420px; }
    .summary-table th { width: 55%; }
    .muted { color: #666; }
    .page-break { page-break-before: always; }
    .footer { margin-top: 40px; padding-top: 16px; border-top: 1px solid #ccc; font-size: 0.8rem; color: #555; }
    @media print {
      body { padding: 24px; }
      .no-print { display: none; }
    }
  </style>
</head>
<body>
  <p class="no-print" style="font-family:system-ui,sans-serif;margin-bottom:20px">
    <button onclick="window.print()">Print / Save as PDF</button>
  </p>
  <h1>Payment &amp; Revenue Statement</h1>
  <p class="meta">
    <strong>${htmlEscape(businessName)}</strong><br />
    Period: <strong>${htmlEscape(periodTitle)}</strong><br />
    Generated: ${htmlEscape(generated)}<br />
    Source: Staff Panel payment records (Stripe &amp; PayPal sync)
  </p>
  <div class="disclaimer">
    This document is generated from internal payment processor records for bookkeeping and tax planning.
    It is not a certified financial statement, tax return, or legal advice. Verify all figures with your
    accountant and official processor statements before filing or legal use. Tax estimates use simplified
    assumptions configured in the panel.
  </div>

  <h2>Summary</h2>
  <table class="summary-table">
    <tr><th>Gross revenue (counted)</th><td class="num">${htmlEscape(money(s.grossRevenueCents))}</td></tr>
    <tr><th>Processing fees</th><td class="num">−${htmlEscape(money(s.feeCents))}</td></tr>
    <tr><th>Net revenue after fees</th><td class="num">${htmlEscape(money(s.netAfterFeesCents))}</td></tr>
    <tr><th>Business expenses</th><td class="num">−${htmlEscape(money(s.expenseTotalCents))}</td></tr>
    <tr><th><strong>Net profit</strong></th><td class="num"><strong>${htmlEscape(money(s.netProfitCents))}</strong></td></tr>
    <tr><th>Estimated total tax</th><td class="num">−${htmlEscape(money(tax.totalEstimatedTaxCents))}</td></tr>
    <tr><th>Estimated take-home</th><td class="num">${htmlEscape(money(s.takeHomeAfterTaxCents))}</td></tr>
    <tr><th>Counted transactions</th><td class="num">${s.transactionCount}</td></tr>
    <tr><th>Excluded transactions</th><td class="num">${s.excludedCount}</td></tr>
  </table>

  ${providerRows ? `<h2>Revenue by provider</h2>
  <table>
    <thead><tr><th>Provider</th><th class="num">Transactions</th><th class="num">Gross</th><th class="num">Net</th></tr></thead>
    <tbody>${providerRows}</tbody>
  </table>` : ''}

  <h2>Estimated tax breakdown</h2>
  <table class="summary-table">
    <tr><th>Federal income tax</th><td class="num">${htmlEscape(money(tax.federalIncomeTaxCents))}</td></tr>
    <tr><th>Self-employment tax</th><td class="num">${htmlEscape(money(tax.selfEmploymentTaxCents))}</td></tr>
    <tr><th>State tax (${htmlEscape(tax.stateCode || 'n/a')})</th><td class="num">${htmlEscape(money(tax.stateTaxCents))}</td></tr>
    <tr><th>Quarterly installment (est.)</th><td class="num">${htmlEscape(money(tax.quarterlyInstallmentCents))}</td></tr>
    <tr><th>Filing status (config)</th><td>${htmlEscape(tax.filingStatus || '')}</td></tr>
    <tr><th>Tax year (config)</th><td>${htmlEscape(String(tax.taxYear || ''))}</td></tr>
  </table>

  <div class="page-break"></div>
  <h2>Itemized detail</h2>
  ${singleMonthDetail}

  <div class="footer">
    Document ID: PAY-${htmlEscape(exportData.monthKeys?.join('_') || s.monthKey || 'export')}-${exportData.generatedAt.slice(0, 10)}<br />
    ${htmlEscape(tax.disclaimer || '')}
  </div>
</body>
</html>`;
}

export function getExportForRequest(db, { period, month, format, businessName }) {
  const resolved = resolvePaymentPeriod(period, month);
  const isSingleMonth = resolved.monthKeys.length === 1;

  const exportData = isSingleMonth
    ? { ...buildMonthExportData(db, resolved.monthKeys[0]), periodLabel: resolved.label, monthKeys: resolved.monthKeys }
    : buildPeriodExportData(db, resolved);

  if (format === 'html') {
    return {
      contentType: 'text/html; charset=utf-8',
      body: buildLegalHtmlDocument(exportData, { businessName }),
      filename: `payment-statement-${resolved.monthKeys[0]}${resolved.monthKeys.length > 1 ? '-to-' + resolved.monthKeys[resolved.monthKeys.length - 1] : ''}.html`,
      disposition: 'inline',
    };
  }

  const csv = buildCombinedCsv(exportData);
  const fname =
    resolved.monthKeys.length === 1
      ? `payment-export-${resolved.monthKeys[0]}.csv`
      : `payment-export-${resolved.monthKeys[resolved.monthKeys.length - 1]}-to-${resolved.monthKeys[0]}.csv`;

  return {
    contentType: 'text/csv; charset=utf-8',
    body: csv,
    filename: fname,
    disposition: 'attachment',
  };
}

/** Export one calendar month only (for legal/archive per month). */
export function getMonthExport(db, monthKey, format, businessName) {
  const resolved = resolvePaymentPeriod('month', monthKey);
  return getExportForRequest(db, { period: 'month', month: monthKey, format, businessName });
}
