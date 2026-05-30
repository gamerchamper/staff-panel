/** Payment History admin view (loaded as ES module from app.js). */

import { buildRevenueTimeSeries, renderPaymentGrowthChart } from './payments-chart.js';

export function formatMoney(cents, currency = 'USD') {
  const n = (Number(cents) || 0) / 100;
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: currency.toUpperCase() }).format(n);
}

function currentMonthKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function monthLabel(key) {
  const [y, m] = key.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleString('en-US', { month: 'long', year: 'numeric' });
}

function periodQuery(period, month) {
  const q = new URLSearchParams();
  q.set('period', period);
  if (period === 'month' && month) q.set('month', month);
  return q.toString();
}

async function downloadPaymentExport(ctx, { period, month, format }) {
  const base = ctx.state.apiBase || '';
  const headers = { Authorization: `Bearer ${ctx.state.token}` };
  const q = new URLSearchParams({ format });
  if (month && /^\d{4}-\d{2}$/.test(month)) {
    const path = `/admin/payments/export/month/${encodeURIComponent(month)}?${q}`;
    const res = await fetch(`${base}/api${path}`, { headers, credentials: 'include' });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || res.statusText);
    }
    return handleExportResponse(res, format);
  }
  q.set('period', period);
  if (period === 'month' && month) q.set('month', month);
  const res = await fetch(`${base}/api/admin/payments/export?${q}`, { headers, credentials: 'include' });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || res.statusText);
  }
  return handleExportResponse(res, format);
}

async function handleExportResponse(res, format) {
  const disp = res.headers.get('Content-Disposition') || '';
  const match = disp.match(/filename="([^"]+)"/);
  const filename = match?.[1] || (format === 'html' ? 'payment-statement.html' : 'payment-export.csv');
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  if (format === 'html') {
    window.open(url, '_blank', 'noopener');
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    return filename;
  }
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
  return filename;
}

export async function loadAdminPayments(ctx) {
  const { api, escapeHtml, icon, hasPerm, $, panelLoadingHtml, themedCheckboxHtml, bindThemedCheckboxes, readThemedCheckbox } =
    ctx;
  const host = $('#admin-payments');
  if (!host) return;

  let period = ctx.state.paymentPeriod || 'this_month';
  let month = ctx.state.paymentMonth || currentMonthKey();

  function persistView() {
    ctx.state.paymentPeriod = period;
    if (period === 'month') ctx.state.paymentMonth = month;
  }

  function apiPeriod() {
    return periodQuery(period, period === 'month' ? month : null);
  }

  async function refresh() {
    host.innerHTML = panelLoadingHtml('Loading payment history');
    const pq = apiPeriod();
    try {
      const [summaryRes, txRes, expRes, rulesRes, cfgRes] = await Promise.all([
        api(`/admin/payments/summary?${pq}`),
        api(`/admin/payments/transactions?${pq}&includeExcluded=true`),
        api(`/admin/payments/expenses?${pq}`),
        api('/admin/payments/rules'),
        api('/admin/payments/config'),
      ]);
      render(summaryRes.summary, txRes.transactions, expRes.expenses, rulesRes.rules, cfgRes);
    } catch (e) {
      host.innerHTML = `<p class="error">${escapeHtml(e.message)}</p>`;
    }
  }

  function render(summary, transactions, expenses, rules, cfgRes) {
    const s = summary;
    const tax = s.taxEstimate || {};
    const canManage = hasPerm('payments.manage');
    const states = cfgRes.states || [];
    const config = cfgRes.config || {};
    const multiMonth = (s.monthKeys?.length || 1) > 1;
    const periodLabel = s.periodLabel || monthLabel(month);
    const expenseMonth = s.primaryMonth || month;

    const monthOpts = (ctx.state.paymentMonths || [])
      .filter((v, i, a) => a.indexOf(v) === i)
      .sort()
      .reverse()
      .map((m) => `<option value="${m}" ${m === month ? 'selected' : ''}>${monthLabel(m)}</option>`)
      .join('');

    const periodPills = [
      ['this_month', 'This month'],
      ['last3', 'Past 3 months'],
      ['ytd', 'Year to date'],
      ['month', 'Pick month…'],
    ]
      .map(
        ([id, label]) =>
          `<button type="button" class="payments-period-btn ${period === id ? 'active' : ''}" data-period="${id}">${escapeHtml(label)}</button>`
      )
      .join('');

    const summaryCards = `
      <div class="payment-summary-grid">
        <div class="payment-stat-card">
          <span class="payment-stat-label">Gross revenue</span>
          <span class="payment-stat-value">${formatMoney(s.grossRevenueCents)}</span>
          <span class="muted">Before fees &amp; taxes</span>
        </div>
        <div class="payment-stat-card">
          <span class="payment-stat-label">Processing fees</span>
          <span class="payment-stat-value payment-stat-negative">−${formatMoney(s.feeCents)}</span>
        </div>
        <div class="payment-stat-card">
          <span class="payment-stat-label">Net after fees</span>
          <span class="payment-stat-value">${formatMoney(s.netAfterFeesCents)}</span>
        </div>
        <div class="payment-stat-card">
          <span class="payment-stat-label">Expenses</span>
          <span class="payment-stat-value payment-stat-negative">−${formatMoney(s.expenseTotalCents)}</span>
        </div>
        <div class="payment-stat-card highlight">
          <span class="payment-stat-label">Net profit</span>
          <span class="payment-stat-value">${formatMoney(s.netProfitCents)}</span>
          <span class="muted">${s.transactionCount} counted · ${s.excludedCount} excluded</span>
        </div>
        <div class="payment-stat-card tax">
          <span class="payment-stat-label">Est. total tax (USA)</span>
          <span class="payment-stat-value payment-stat-negative">−${formatMoney(tax.totalEstimatedTaxCents)}</span>
          <span class="muted">Quarterly ≈ ${formatMoney(tax.quarterlyInstallmentCents)}</span>
        </div>
        <div class="payment-stat-card highlight success">
          <span class="payment-stat-label">Est. take-home</span>
          <span class="payment-stat-value">${formatMoney(s.takeHomeAfterTaxCents)}</span>
          <span class="muted">After fees, expenses &amp; est. tax</span>
        </div>
      </div>`;

    const providerRows = (s.byProvider || [])
      .map(
        (p) =>
          `<tr><td>${escapeHtml(p.provider)}</td><td>${p.count}</td><td>${formatMoney(p.grossCents)}</td><td>${formatMoney(p.netCents)}</td></tr>`
      )
      .join('');

    const byMonthRows = (s.byMonth || [])
      .map(
        (row) =>
          `<tr>
            <td>${escapeHtml(row.label)}</td>
            <td>${row.transactionCount}</td>
            <td>${formatMoney(row.grossRevenueCents)}</td>
            <td class="muted">−${formatMoney(row.feeCents)}</td>
            <td>${formatMoney(row.netAfterFeesCents)}</td>
            <td class="muted">−${formatMoney(row.expenseTotalCents)}</td>
            <td><strong>${formatMoney(row.netProfitCents)}</strong></td>
            <td class="payment-month-export-cell">
              <button type="button" class="btn btn-ghost btn-xs pay-export-one-month" data-month="${escapeHtml(row.monthKey)}" data-format="html" title="Statement (print/PDF)">${icon('description')}</button>
              <button type="button" class="btn btn-ghost btn-xs pay-export-one-month" data-month="${escapeHtml(row.monthKey)}" data-format="csv" title="CSV for this month">${icon('download')}</button>
            </td>
          </tr>`
      )
      .join('');

    const txnRows = transactions
      .map((t) => {
        const excluded = t.excluded;
        return `<tr class="${excluded ? 'payment-row-excluded' : ''}">
          <td><span class="provider-pill ${t.provider}">${escapeHtml(t.provider)}</span></td>
          ${multiMonth ? `<td class="muted">${escapeHtml(monthLabel(t.monthKey))}</td>` : ''}
          <td>${new Date(t.txnDate).toLocaleString()}</td>
          <td>${escapeHtml(t.description || '')}<div class="muted txn-meta">${escapeHtml(t.txnType || '')} ${escapeHtml(t.reportingCategory || '')}</div></td>
          <td>${formatMoney(t.grossCents)}</td>
          <td class="muted">−${formatMoney(t.feeCents)}</td>
          <td><strong>${formatMoney(t.netCents)}</strong></td>
          <td>${excluded ? `<span class="muted" title="${escapeHtml(t.excludeReason || '')}">Excluded</span>` : 'Counted'}
          ${canManage ? `<button type="button" class="btn btn-ghost btn-xs payment-toggle-txn" data-id="${escapeHtml(t.id)}" data-excluded="${excluded ? '0' : '1'}">${excluded ? 'Include' : 'Exclude'}</button>` : ''}</td>
        </tr>`;
      })
      .join('');

    const expenseRows = expenses
      .map(
        (e) => `<tr>
          ${multiMonth ? `<td class="muted">${escapeHtml(monthLabel(e.monthKey))}</td>` : ''}
          <td>${escapeHtml(e.label)}</td>
          <td>${escapeHtml(e.category || '—')}</td>
          <td>${formatMoney(e.amountCents)}</td>
          <td class="muted">${escapeHtml(e.createdBy || '')}</td>
          ${canManage ? `<td><button type="button" class="btn btn-ghost btn-xs payment-del-expense" data-id="${e.id}">${icon('delete')}</button></td>` : '<td></td>'}
        </tr>`
      )
      .join('');

    const expenseMonthOpts = (ctx.state.paymentMonths || [currentMonthKey()])
      .slice(0, 24)
      .map((m) => `<option value="${m}" ${m === expenseMonth ? 'selected' : ''}>${monthLabel(m)}</option>`)
      .join('');

    const ruleRows = rules
      .map(
        (r) => `<tr>
          <td>${escapeHtml(r.name)}</td>
          <td>${escapeHtml(r.provider || 'all')}</td>
          <td>${escapeHtml(r.matchField)} ${escapeHtml(r.matchType)} "${escapeHtml(r.pattern)}"</td>
          <td>${r.enabled ? 'On' : 'Off'}</td>
          ${canManage ? `<td><button type="button" class="btn btn-ghost btn-xs payment-del-rule" data-id="${r.id}">${icon('delete')}</button></td>` : '<td></td>'}
        </tr>`
      )
      .join('');

    const stateOpts = states
      .map(([code, name]) => `<option value="${code}" ${config.tax?.state === code ? 'selected' : ''}>${name}</option>`)
      .join('');

    host.innerHTML = `
      <div class="payments-page">
        <header class="payments-page-head">
          <div>
            <h2>${icon('payments')} Payment History</h2>
            <p class="muted">Viewing: <strong>${escapeHtml(periodLabel)}</strong> — Stripe &amp; PayPal revenue, expenses, and estimated US taxes.</p>
          </div>
          <div class="payments-head-actions payments-export-actions">
            <div class="payments-export-group">
              <button type="button" class="btn btn-ghost btn-sm" id="pay-export-csv" title="Download itemized CSV">${icon('download')} CSV</button>
              <button type="button" class="btn btn-ghost btn-sm" id="pay-export-html" title="Printable legal statement (save as PDF from browser)">${icon('description')} Statement</button>
            </div>
            ${canManage ? `<button type="button" class="btn btn-primary" id="pay-sync">${icon('sync')} Sync ${multiMonth ? 'range' : 'month'}</button>` : ''}
          </div>
        </header>
        <div class="payments-period-bar">
          <div class="payments-period-pills">${periodPills}</div>
          <select id="pay-month" class="select-sm ${period === 'month' ? '' : 'hidden'}" title="Specific month">${monthOpts}</select>
        </div>
        <section class="payment-growth-card">
          <div id="payment-growth-chart"></div>
        </section>
        ${summaryCards}
        <div class="payment-tax-breakdown muted">
          <strong>Tax breakdown (${tax.taxYear || ''}, ${escapeHtml(tax.filingStatus || '')}${tax.stateCode ? `, ${tax.stateCode}` : ''}):</strong>
          Federal income ${formatMoney(tax.federalIncomeTaxCents)} ·
          Self-employment ${formatMoney(tax.selfEmploymentTaxCents)} ·
          State ${formatMoney(tax.stateTaxCents)} ·
          Effective ${((tax.effectiveRate || 0) * 100).toFixed(1)}%
          <span class="payment-disclaimer">${escapeHtml(tax.disclaimer || '')}</span>
        </div>
        <div class="payments-tabs">
          <button type="button" class="payments-tab active" data-tab="providers">Providers</button>
          <button type="button" class="payments-tab" data-tab="transactions">Transactions</button>
          <button type="button" class="payments-tab" data-tab="expenses">Expenses</button>
          <button type="button" class="payments-tab" data-tab="rules">Exclusion rules</button>
          <button type="button" class="payments-tab" data-tab="settings">Connect &amp; tax</button>
        </div>
        <div class="payments-tab-panel" data-panel="providers">
          ${multiMonth ? `
          <section class="settings-card settings-card-wide">
            <div class="settings-card-head">By month</div>
            <div class="settings-card-body table-wrap">
              <table class="data-table"><thead><tr><th>Month</th><th>Txns</th><th>Gross</th><th>Fees</th><th>Net</th><th>Expenses</th><th>Profit</th><th>Export</th></tr></thead>
              <tbody>${byMonthRows || '<tr><td colspan="8" class="muted">No data</td></tr>'}</tbody></table>
            </div>
          </section>` : ''}
          <section class="settings-card">
            <div class="settings-card-head">By provider${multiMonth ? ' (combined)' : ''}</div>
            <div class="settings-card-body table-wrap">
              <table class="data-table"><thead><tr><th>Provider</th><th>Txns</th><th>Gross</th><th>Net</th></tr></thead>
              <tbody>${providerRows || '<tr><td colspan="4" class="muted">No transactions — sync or connect providers</td></tr>'}</tbody></table>
            </div>
          </section>
        </div>
        <div class="payments-tab-panel hidden" data-panel="transactions">
          <section class="settings-card settings-card-wide">
            <div class="settings-card-body table-wrap payment-txn-table">
              <table class="data-table"><thead><tr><th></th>${multiMonth ? '<th>Month</th>' : ''}<th>Date</th><th>Description</th><th>Gross</th><th>Fee</th><th>Net</th><th>Status</th></tr></thead>
              <tbody>${txnRows || `<tr><td colspan="${multiMonth ? 8 : 7}" class="muted">No transactions</td></tr>`}</tbody></table>
            </div>
          </section>
        </div>
        <div class="payments-tab-panel hidden" data-panel="expenses">
          ${canManage ? `
          <section class="settings-card">
            <div class="settings-card-head">Add expense</div>
            <div class="settings-card-body payment-expense-form">
              <div class="settings-field-row">
                <div><label>Month</label><select id="pay-exp-month" class="select-sm">${expenseMonthOpts}</select></div>
                <div><label>Label</label><input type="text" id="pay-exp-label" placeholder="Hosting, software, …" /></div>
                <div><label>Amount ($)</label><input type="number" id="pay-exp-amount" min="0.01" step="0.01" placeholder="0.00" /></div>
                <div><label>Category</label><input type="text" id="pay-exp-cat" placeholder="Optional" /></div>
              </div>
              <label>Notes</label>
              <input type="text" id="pay-exp-notes" placeholder="Optional" />
              <button type="button" class="btn btn-primary" id="pay-exp-add">${icon('add')} Add expense</button>
            </div>
          </section>` : ''}
          <section class="settings-card">
            <div class="settings-card-head">Expenses for ${escapeHtml(periodLabel)}</div>
            <div class="settings-card-body table-wrap">
              <table class="data-table"><thead><tr>${multiMonth ? '<th>Month</th>' : ''}<th>Label</th><th>Category</th><th>Amount</th><th>By</th><th></th></tr></thead>
              <tbody>${expenseRows || `<tr><td colspan="${multiMonth ? 6 : 5}" class="muted">No expenses</td></tr>`}</tbody></table>
            </div>
          </section>
        </div>
        <div class="payments-tab-panel hidden" data-panel="rules">
          ${canManage ? `
          <section class="settings-card">
            <div class="settings-card-head">New exclusion rule</div>
            <div class="settings-card-body">
              <p class="muted settings-hint">Matching transactions are excluded from revenue totals (e.g. payouts, transfers).</p>
              <div class="settings-field-row">
                <div><label>Name</label><input type="text" id="pay-rule-name" placeholder="Stripe payouts" /></div>
                <div><label>Provider</label>
                  <select id="pay-rule-provider" class="select-sm">
                    <option value="">All</option><option value="stripe">Stripe</option><option value="paypal">PayPal</option>
                  </select></div>
              </div>
              <div class="settings-field-row">
                <div><label>Match field</label>
                  <select id="pay-rule-field" class="select-sm">
                    <option value="description">Description</option>
                    <option value="type">Type</option>
                    <option value="reporting_category">Reporting category</option>
                    <option value="combined">Combined</option>
                  </select></div>
                <div><label>Match type</label>
                  <select id="pay-rule-match" class="select-sm">
                    <option value="contains">Contains</option>
                    <option value="equals">Equals</option>
                    <option value="starts_with">Starts with</option>
                    <option value="regex">Regex</option>
                  </select></div>
                <div><label>Pattern</label><input type="text" id="pay-rule-pattern" placeholder="payout" /></div>
              </div>
              <button type="button" class="btn btn-primary" id="pay-rule-add">${icon('add')} Add rule</button>
              <button type="button" class="btn btn-ghost btn-sm" id="pay-rule-reapply">${icon('sync')} Reapply all rules</button>
            </div>
          </section>` : ''}
          <section class="settings-card">
            <div class="settings-card-head">Active rules</div>
            <div class="settings-card-body table-wrap">
              <table class="data-table"><thead><tr><th>Name</th><th>Provider</th><th>Rule</th><th></th><th></th></tr></thead>
              <tbody>${ruleRows || '<tr><td colspan="5" class="muted">No rules</td></tr>'}</tbody></table>
            </div>
          </section>
        </div>
        <div class="payments-tab-panel hidden" data-panel="settings">
          <div class="settings-grid">
            <section class="settings-card">
              <div class="settings-card-head">${icon('credit_card')} Stripe</div>
              <div class="settings-card-body">
                <p class="muted settings-hint">Secret key from Stripe Dashboard → Developers → API keys.</p>
                <div class="discord-config-status ${config.stripe?.configured ? 'online' : 'offline'}"><span class="dot"></span>${config.stripe?.configured ? 'Connected' : 'Not configured'}</div>
                <label>Secret key</label>
                <input type="password" id="pay-stripe-secret" placeholder="${config.stripe?.secretSet ? '•••••••• (saved)' : 'sk_live_…'}" autocomplete="off" ${canManage ? '' : 'disabled'} />
              </div>
            </section>
            <section class="settings-card">
              <div class="settings-card-head">${icon('account_balance_wallet')} PayPal</div>
              <div class="settings-card-body">
                <p class="muted settings-hint">REST app with <strong>Transaction Search</strong> permission enabled.</p>
                <div class="discord-config-status ${config.paypal?.configured ? 'online' : 'offline'}"><span class="dot"></span>${config.paypal?.configured ? 'Connected' : 'Not configured'}${config.paypal?.sandbox ? ' (sandbox)' : ''}</div>
                <label>Client ID</label>
                <input type="text" id="pay-paypal-id" value="${escapeHtml(config.paypal?.clientId || '')}" ${canManage ? '' : 'disabled'} />
                <label>Client secret</label>
                <input type="password" id="pay-paypal-secret" placeholder="${config.paypal?.secretSet ? '•••••••• (saved)' : ''}" autocomplete="off" ${canManage ? '' : 'disabled'} />
                ${canManage ? `<div class="settings-toggles" style="margin-top:12px">${themedCheckboxHtml('pay-paypal-sandbox', 'Sandbox mode', config.paypal?.sandbox)}</div>
                <p class="muted settings-hint">Live credentials require sandbox <strong>off</strong>. Enable <strong>Transaction Search</strong> under App → Features in the PayPal Developer Portal.</p>
                <button type="button" class="btn btn-ghost btn-sm" id="pay-paypal-test">${icon('link')} Test PayPal connection</button>` : ''}
              </div>
            </section>
            <section class="settings-card settings-card-wide">
              <div class="settings-card-head">${icon('calculate')} US tax estimate</div>
              <div class="settings-card-body">
                <p class="muted settings-hint">Estimates federal income tax, self-employment tax, and simplified state tax for planning — not a substitute for a CPA.</p>
                <div class="settings-field-row">
                  <div><label>State</label>
                    <select id="pay-tax-state" class="select-sm" ${canManage ? '' : 'disabled'}>
                      <option value="">No state tax estimate</option>${stateOpts}
                    </select></div>
                  <div><label>Filing status</label>
                    <select id="pay-tax-filing" class="select-sm" ${canManage ? '' : 'disabled'}>
                      <option value="single" ${config.tax?.filingStatus === 'single' ? 'selected' : ''}>Single</option>
                      <option value="married_joint" ${config.tax?.filingStatus === 'married_joint' ? 'selected' : ''}>Married filing jointly</option>
                      <option value="married_separate" ${config.tax?.filingStatus === 'married_separate' ? 'selected' : ''}>Married filing separately</option>
                      <option value="head_household" ${config.tax?.filingStatus === 'head_household' ? 'selected' : ''}>Head of household</option>
                    </select></div>
                  <div><label>Tax year</label>
                    <input type="number" id="pay-tax-year" min="2020" max="2030" value="${config.tax?.taxYear || new Date().getFullYear()}" ${canManage ? '' : 'disabled'} /></div>
                </div>
                ${canManage ? `<div class="settings-toggles">${themedCheckboxHtml('pay-tax-se', 'Include self-employment tax (Schedule SE)', config.tax?.selfEmployment !== false)}</div>` : ''}
                ${canManage ? `<button type="button" class="btn btn-primary" id="pay-save-config" style="margin-top:12px">${icon('save')} Save connections &amp; tax settings</button>` : ''}
                <div id="pay-config-msg"></div>
              </div>
            </section>
          </div>
        </div>
        <div id="pay-msg" class="settings-msg"></div>
      </div>`;

    if (canManage) bindThemedCheckboxes(host);

    const chartSeries = buildRevenueTimeSeries(transactions);
    renderPaymentGrowthChart($('#payment-growth-chart', host), chartSeries, formatMoney);

    host.querySelectorAll('.payments-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        host.querySelectorAll('.payments-tab').forEach((b) => b.classList.remove('active'));
        host.querySelectorAll('.payments-tab-panel').forEach((p) => p.classList.add('hidden'));
        btn.classList.add('active');
        host.querySelector(`[data-panel="${btn.dataset.tab}"]`)?.classList.remove('hidden');
      });
    });

    host.querySelectorAll('.payments-period-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        period = btn.dataset.period;
        if (period === 'month' && !month) month = currentMonthKey();
        persistView();
        refresh();
      });
    });

    const monthSel = $('#pay-month', host);
    monthSel?.addEventListener('change', (e) => {
      month = e.target.value;
      period = 'month';
      persistView();
      refresh();
    });
    if (period === 'month') monthSel?.classList.remove('hidden');

    async function runExport(format, exportMonth = null) {
      const msg = $('#pay-msg', host);
      try {
        if (msg) msg.innerHTML = '<span class="muted">Preparing export…</span>';
        const name = await downloadPaymentExport(ctx, {
          period: exportMonth ? 'month' : period,
          month: exportMonth || (period === 'month' ? month : undefined),
          format,
        });
        if (msg) {
          msg.innerHTML = `<span style="color:var(--success)">Exported ${escapeHtml(name)}</span>`;
        }
      } catch (e) {
        if (msg) msg.innerHTML = `<span class="error">${escapeHtml(e.message)}</span>`;
      }
    }

    $('#pay-export-csv', host)?.addEventListener('click', () => runExport('csv'));
    $('#pay-export-html', host)?.addEventListener('click', () => runExport('html'));

    host.querySelectorAll('.pay-export-one-month').forEach((btn) => {
      btn.addEventListener('click', () => runExport(btn.dataset.format || 'html', btn.dataset.month));
    });

    $('#pay-sync', host)?.addEventListener('click', async () => {
      const msg = $('#pay-msg', host);
      try {
        if (msg) msg.innerHTML = '<span class="muted">Syncing Stripe &amp; PayPal…</span>';
        const res = await api('/admin/payments/sync', {
          method: 'POST',
          body: JSON.stringify({ period, month: period === 'month' ? month : undefined }),
        });
        if (msg) {
          const errHtml = res.errors?.length
            ? `<br><span class="error">${escapeHtml(res.errors.join(' · '))}</span>`
            : '';
          const paypalDetail =
            res.paypalFetched != null && res.paypalFetched !== res.paypal
              ? ` (${res.paypalFetched} fetched, ${res.paypal} saved)`
              : '';
          const range =
            res.monthKeys?.length > 1
              ? `${res.monthKeys.length} months`
              : monthLabel(res.monthKeys?.[0] || month);
          msg.innerHTML = `<span style="color:var(--success)">Synced ${res.stripe} Stripe + ${res.paypal} PayPal${paypalDetail} (${range}).</span>${errHtml}`;
        }
        refresh();
      } catch (e) {
        if (msg) msg.innerHTML = `<span class="error">${escapeHtml(e.message)}</span>`;
      }
    });

    host.querySelectorAll('.payment-toggle-txn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await api(`/admin/payments/transactions/${encodeURIComponent(btn.dataset.id)}`, {
            method: 'PATCH',
            body: JSON.stringify({ excluded: btn.dataset.excluded === '1' }),
          });
          refresh();
        } catch (e) {
          alert(e.message);
        }
      });
    });

    $('#pay-exp-add', host)?.addEventListener('click', async () => {
      const dollars = Number($('#pay-exp-amount', host)?.value);
      try {
        await api('/admin/payments/expenses', {
          method: 'POST',
          body: JSON.stringify({
            monthKey: $('#pay-exp-month', host)?.value || expenseMonth,
            label: $('#pay-exp-label', host)?.value?.trim(),
            amountCents: Math.round(dollars * 100),
            category: $('#pay-exp-cat', host)?.value?.trim(),
            notes: $('#pay-exp-notes', host)?.value?.trim(),
          }),
        });
        refresh();
      } catch (e) {
        alert(e.message);
      }
    });

    host.querySelectorAll('.payment-del-expense').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!confirm('Delete this expense?')) return;
        try {
          await api(`/admin/payments/expenses/${btn.dataset.id}`, { method: 'DELETE' });
          refresh();
        } catch (e) {
          alert(e.message);
        }
      });
    });

    $('#pay-rule-add', host)?.addEventListener('click', async () => {
      try {
        await api('/admin/payments/rules', {
          method: 'POST',
          body: JSON.stringify({
            name: $('#pay-rule-name', host)?.value?.trim(),
            provider: $('#pay-rule-provider', host)?.value || '',
            matchField: $('#pay-rule-field', host)?.value,
            matchType: $('#pay-rule-match', host)?.value,
            pattern: $('#pay-rule-pattern', host)?.value?.trim(),
          }),
        });
        refresh();
      } catch (e) {
        alert(e.message);
      }
    });

    $('#pay-rule-reapply', host)?.addEventListener('click', async () => {
      await api('/admin/payments/rules/reapply', { method: 'POST' });
      refresh();
    });

    host.querySelectorAll('.payment-del-rule').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!confirm('Delete this rule?')) return;
        await api(`/admin/payments/rules/${btn.dataset.id}`, { method: 'DELETE' });
        refresh();
      });
    });

    $('#pay-paypal-test', host)?.addEventListener('click', async () => {
      const msg = $('#pay-config-msg', host);
      try {
        if (msg) msg.innerHTML = '<span class="muted">Testing PayPal…</span>';
        await api('/admin/payments/config', {
          method: 'PATCH',
          body: JSON.stringify({
            paypalClientId: $('#pay-paypal-id', host)?.value?.trim(),
            paypalClientSecret: $('#pay-paypal-secret', host)?.value,
            paypalSandbox: readThemedCheckbox('pay-paypal-sandbox'),
          }),
        });
        const result = await api('/admin/payments/test/paypal', { method: 'POST' });
        if (msg) {
          msg.innerHTML = `<span style="color:var(--success)">${escapeHtml(result.message)}</span>`;
        }
      } catch (e) {
        if (msg) msg.innerHTML = `<span class="error">${escapeHtml(e.message)}</span>`;
      }
    });

    $('#pay-save-config', host)?.addEventListener('click', async () => {
      const msg = $('#pay-config-msg', host);
      try {
        await api('/admin/payments/config', {
          method: 'PATCH',
          body: JSON.stringify({
            stripeSecretKey: $('#pay-stripe-secret', host)?.value,
            paypalClientId: $('#pay-paypal-id', host)?.value?.trim(),
            paypalClientSecret: $('#pay-paypal-secret', host)?.value,
            paypalSandbox: readThemedCheckbox('pay-paypal-sandbox'),
            taxState: $('#pay-tax-state', host)?.value,
            taxFilingStatus: $('#pay-tax-filing', host)?.value,
            taxYear: Number($('#pay-tax-year', host)?.value),
            selfEmploymentTax: readThemedCheckbox('pay-tax-se'),
          }),
        });
        if (msg) msg.innerHTML = '<span style="color:var(--success)">Saved.</span>';
        refresh();
      } catch (e) {
        if (msg) msg.innerHTML = `<span class="error">${escapeHtml(e.message)}</span>`;
      }
    });
  }

  try {
    const { months } = await api('/admin/payments/months');
    ctx.state.paymentMonths = months;
  } catch {
    ctx.state.paymentMonths = [];
  }
  await refresh();
}
