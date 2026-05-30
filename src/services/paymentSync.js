import { getStripeSecretKey, getPaypalCredentials } from './paymentCredentials.js';
import { applyRulesToTransaction } from './paymentRules.js';

const PAYPAL_REPORTING_SCOPE = 'https://uri.paypal.com/services/reporting/search/read';

function monthBounds(monthKey) {
  const [y, m] = monthKey.split('-').map(Number);
  const start = new Date(Date.UTC(y, m - 1, 1, 0, 0, 0));
  const end = new Date(Date.UTC(y, m, 0, 23, 59, 59));
  return {
    startUnix: Math.floor(start.getTime() / 1000),
    endUnix: Math.floor(end.getTime() / 1000),
    startMs: start.getTime(),
    endMs: end.getTime(),
  };
}

function monthKeyFromMs(ms) {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** RFC3339 without fractional seconds (PayPal reporting API). */
function formatPaypalIsoDate(ms) {
  const d = new Date(ms);
  return d.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function parsePaypalDate(raw) {
  if (!raw) return Date.now();
  const s = String(raw).trim();
  if (!s) return Date.now();
  if (!/[zZ]|[+-]\d{2}:?\d{2}$/.test(s)) {
    return new Date(`${s}Z`).getTime();
  }
  return new Date(s).getTime();
}

function paypalApiError(data, fallback) {
  const detail = data?.details?.[0];
  const msg = detail?.description || detail?.issue || data?.message || data?.name || data?.error_description || data?.error;
  return msg || fallback;
}

function upsertTransaction(db, row, rules) {
  const txn = {
    provider: row.provider,
    description: row.description,
    txn_type: row.txn_type,
    reporting_category: row.reporting_category,
  };
  const applied = applyRulesToTransaction(txn, rules);
  const now = Date.now();
  db.prepare(
    `INSERT INTO payment_transactions (
      id, provider, external_id, txn_date, month_key, description, txn_type,
      reporting_category, gross_cents, fee_cents, net_cents, currency,
      excluded, exclude_reason, matched_rule_id, manual_excluded, raw_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      txn_date = excluded.txn_date,
      month_key = excluded.month_key,
      description = excluded.description,
      txn_type = excluded.txn_type,
      reporting_category = excluded.reporting_category,
      gross_cents = excluded.gross_cents,
      fee_cents = excluded.fee_cents,
      net_cents = excluded.net_cents,
      currency = excluded.currency,
      excluded = CASE WHEN payment_transactions.manual_excluded = 1 THEN payment_transactions.excluded ELSE excluded.excluded END,
      exclude_reason = CASE WHEN payment_transactions.manual_excluded = 1 THEN payment_transactions.exclude_reason ELSE excluded.exclude_reason END,
      matched_rule_id = CASE WHEN payment_transactions.manual_excluded = 1 THEN payment_transactions.matched_rule_id ELSE excluded.matched_rule_id END,
      raw_json = excluded.raw_json,
      updated_at = excluded.updated_at`
  ).run(
    row.id,
    row.provider,
    row.external_id,
    row.txn_date,
    row.month_key,
    row.description,
    row.txn_type,
    row.reporting_category,
    row.gross_cents,
    row.fee_cents,
    row.net_cents,
    row.currency,
    applied.excluded ? 1 : 0,
    applied.reason ?? null,
    applied.ruleId ?? null,
    row.raw_json,
    now,
    now
  );
}

async function stripeFetchAll(secretKey, startUnix, endUnix) {
  const all = [];
  let startingAfter = null;
  for (;;) {
    const params = new URLSearchParams({
      'created[gte]': String(startUnix),
      'created[lte]': String(endUnix),
      limit: '100',
    });
    if (startingAfter) params.set('starting_after', startingAfter);
    const res = await fetch(`https://api.stripe.com/v1/balance_transactions?${params}`, {
      headers: { Authorization: `Bearer ${secretKey}` },
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error?.message || 'Stripe API error');
    all.push(...(data.data || []));
    if (!data.has_more || !data.data?.length) break;
    startingAfter = data.data[data.data.length - 1].id;
  }
  return all;
}

function normalizeStripeTxn(bt) {
  const gross = bt.amount ?? 0;
  const fee = bt.fee ?? 0;
  const net = bt.net ?? gross - fee;
  const created = (bt.created ?? 0) * 1000;
  return {
    id: `stripe:${bt.id}`,
    provider: 'stripe',
    external_id: bt.id,
    txn_date: created,
    month_key: monthKeyFromMs(created),
    description: bt.description || bt.type || 'Stripe transaction',
    txn_type: bt.type || '',
    reporting_category: bt.reporting_category || '',
    gross_cents: gross,
    fee_cents: fee,
    net_cents: net,
    currency: (bt.currency || 'usd').toLowerCase(),
    raw_json: JSON.stringify(bt),
  };
}

async function paypalToken(creds) {
  const base = creds.sandbox ? 'https://api-m.sandbox.paypal.com' : 'https://api-m.paypal.com';
  const auth = Buffer.from(`${creds.clientId}:${creds.clientSecret}`).toString('base64');
  const res = await fetch(`${base}/v1/oauth2/token`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${auth}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
      'Accept-Language': 'en_US',
    },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      scope: PAYPAL_REPORTING_SCOPE,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = paypalApiError(data, 'PayPal auth failed');
    if (/insufficient permissions|permission_denied|not authorized/i.test(msg)) {
      throw new Error(
        `${msg} — In PayPal Developer Dashboard, open your REST app → Features → enable ` +
          '**Transaction Search**, save, then test again. Use sandbox credentials with sandbox mode on.'
      );
    }
    throw new Error(`${msg} — check Client ID, secret, and sandbox vs live mode`);
  }
  if (!data.access_token) throw new Error('PayPal auth returned no access token');
  const scopes = String(data.scope || '');
  if (scopes && !scopes.includes('reporting/search/read')) {
    throw new Error(
      'PayPal token is missing Transaction Search permission. Enable **Transaction Search** on your REST app in the Developer Dashboard, save, wait a few minutes, then test again.'
    );
  }
  return { token: data.access_token, base };
}

async function paypalFetchRange(base, token, startIso, endIso) {
  const all = [];
  let page = 1;
  let totalPages = 1;
  for (;;) {
    const params = new URLSearchParams({
      start_date: startIso,
      end_date: endIso,
      page_size: '500',
      page: String(page),
      fields: 'transaction_info,payer_info,cart_info',
      balance_affecting_records_only: 'Y',
    });
    const res = await fetch(`${base}/v1/reporting/transactions?${params}`, {
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'Accept-Language': 'en_US',
        'PayPal-Enforce-ISO8601-Format': 'true',
      },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(
        paypalApiError(
          data,
          `PayPal API error (${res.status}) — enable Transaction Search on your REST app`
        )
      );
    }
    const details = data.transaction_details || [];
    all.push(...details);
    totalPages = Math.max(1, Number(data.total_pages) || 1);
    if (page >= totalPages || details.length === 0) break;
    page++;
  }
  return all;
}

function paypalChunks(startMs, endMs) {
  const chunks = [];
  let cur = startMs;
  // PayPal allows max 31 days; use 30-day windows to avoid edge rejections.
  const maxRange = 30 * 24 * 60 * 60 * 1000;
  while (cur <= endMs) {
    const end = Math.min(cur + maxRange - 1, endMs);
    chunks.push({ start: cur, end });
    cur = end + 1;
  }
  return chunks;
}

function normalizePaypalTxn(detail) {
  const info = detail.transaction_info || {};
  const amount = info.transaction_amount || {};
  const fee = info.fee_amount || {};
  const grossVal = Number(amount.value || 0);
  const feeVal = Math.abs(Number(fee.value || 0));
  const grossCents = Math.round(grossVal * 100);
  const feeCents = Math.round(feeVal * 100);
  const netCents = grossCents - feeCents;
  const rawDate = info.transaction_initiation_date || info.transaction_updated_date;
  const created = parsePaypalDate(rawDate);
  const id = info.transaction_id || detail.transaction_id;
  if (!id) return null;
  const eventCode = info.transaction_event_code || '';
  const subject =
    detail.cart_info?.item_details?.[0]?.item_name ||
    detail.payer_info?.email_address ||
    info.transaction_subject ||
    eventCode;
  return {
    id: `paypal:${id}`,
    provider: 'paypal',
    external_id: id,
    txn_date: created,
    month_key: monthKeyFromMs(created),
    description: subject || `PayPal ${eventCode}`,
    txn_type: eventCode,
    reporting_category: info.transaction_status || '',
    gross_cents: grossCents,
    fee_cents: feeCents,
    net_cents: netCents,
    currency: (amount.currency_code || 'usd').toLowerCase(),
    raw_json: JSON.stringify(detail),
  };
}

export async function syncPaymentMonth(db, monthKey, options = {}) {
  const { startUnix, endUnix, startMs, endMs } = monthBounds(monthKey);
  const rules = db
    .prepare('SELECT * FROM payment_statement_rules WHERE enabled = 1 ORDER BY sort_order, id')
    .all();
  const results = { stripe: 0, paypal: 0, paypalFetched: 0, errors: [] };

  if (options.stripe !== false) {
    const secret = getStripeSecretKey(db);
    if (secret && !secret.includes('YOUR_')) {
      try {
        const txns = await stripeFetchAll(secret, startUnix, endUnix);
        for (const bt of txns) {
          const row = normalizeStripeTxn(bt);
          if (row.month_key !== monthKey) continue;
          upsertTransaction(db, row, rules);
          results.stripe++;
        }
      } catch (e) {
        results.errors.push(`Stripe: ${e.message}`);
      }
    }
  }

  if (options.paypal !== false) {
    const creds = getPaypalCredentials(db);
    if (creds.clientId && creds.clientSecret) {
      try {
        const { token, base } = await paypalToken(creds);
        for (const chunk of paypalChunks(startMs, endMs)) {
          const startIso = formatPaypalIsoDate(chunk.start);
          const endIso = formatPaypalIsoDate(chunk.end);
          const txns = await paypalFetchRange(base, token, startIso, endIso);
          results.paypalFetched += txns.length;
          for (const detail of txns) {
            const row = normalizePaypalTxn(detail);
            if (!row) continue;
            row.month_key = monthKey;
            upsertTransaction(db, row, rules);
            results.paypal++;
          }
        }
        if (results.paypalFetched === 0 && results.paypal === 0) {
          results.errors.push(
            `PayPal: API returned 0 transactions for ${monthKey} (${creds.sandbox ? 'sandbox' : 'live'}). ` +
              'Confirm sandbox mode matches your app, Transaction Search is enabled, and payments are 3+ hours old.'
          );
        }
      } catch (e) {
        results.errors.push(`PayPal: ${e.message}`);
      }
    } else {
      const partial = getPaypalCredentials(db);
      if (partial.clientId || partial.clientSecret) {
        results.errors.push('PayPal: Client ID and secret are both required');
      }
    }
  }

  return results;
}

/** Quick connectivity check (last 7 days). */
export async function testPaypalConnection(db) {
  const creds = getPaypalCredentials(db);
  if (!creds.clientId || !creds.clientSecret) {
    throw new Error('PayPal Client ID and secret are required');
  }
  const endMs = Date.now();
  const startMs = endMs - 7 * 24 * 60 * 60 * 1000;
  const { token, base } = await paypalToken(creds);
  const txns = await paypalFetchRange(
    base,
    token,
    formatPaypalIsoDate(startMs),
    formatPaypalIsoDate(endMs)
  );
  return {
    ok: true,
    sandbox: creds.sandbox,
    transactionCount: txns.length,
    message:
      txns.length > 0
        ? `Connected — found ${txns.length} transaction(s) in the last 7 days`
        : 'Connected — no transactions in the last 7 days (or still processing)',
  };
}

export { monthBounds, monthKeyFromMs };
