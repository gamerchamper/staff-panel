import { getSetting, setSetting } from '../permissionService.js';

const KEYS = {
  stripeSecret: 'payment_stripe_secret_key',
  paypalClientId: 'payment_paypal_client_id',
  paypalSecret: 'payment_paypal_client_secret',
  paypalSandbox: 'payment_paypal_sandbox',
  taxState: 'payment_tax_state',
  taxFilingStatus: 'payment_tax_filing_status',
  taxYear: 'payment_tax_year',
  selfEmployment: 'payment_self_employment_tax',
};

function maskSecret(value) {
  if (!value || value.length < 8) return value ? '••••••••' : '';
  return `••••••••${value.slice(-4)}`;
}

function isMaskedInput(value) {
  if (!value || !String(value).trim()) return true;
  const t = String(value).trim();
  return /^[•*.\s]+$/.test(t) || t.includes('YOUR_');
}

export function getPaymentConfig(db) {
  const stripeKey = getSetting(db, KEYS.stripeSecret, '');
  const paypalId = getSetting(db, KEYS.paypalClientId, '');
  const paypalSecret = getSetting(db, KEYS.paypalSecret, '');
  return {
    stripe: {
      configured: !!(stripeKey && !stripeKey.includes('YOUR_')),
      secretSet: !!stripeKey,
    },
    paypal: {
      configured: !!(paypalId && paypalSecret),
      clientId: paypalId,
      clientIdSet: !!paypalId,
      secretSet: !!paypalSecret,
      sandbox: getSetting(db, KEYS.paypalSandbox, 'false') === 'true',
    },
    tax: {
      state: String(getSetting(db, KEYS.taxState, '') || '').trim().toUpperCase(),
      filingStatus: getSetting(db, KEYS.taxFilingStatus, 'single') || 'single',
      taxYear: Number(getSetting(db, KEYS.taxYear, '')) || new Date().getFullYear(),
      selfEmployment: getSetting(db, KEYS.selfEmployment, 'true') !== 'false',
    },
  };
}

export function getPaymentConfigPublic(db) {
  const cfg = getPaymentConfig(db);
  return {
    stripe: { configured: cfg.stripe.configured, secretSet: cfg.stripe.secretSet },
    paypal: {
      configured: cfg.paypal.configured,
      clientId: cfg.paypal.clientId,
      clientIdSet: cfg.paypal.clientIdSet,
      secretSet: cfg.paypal.secretSet,
      sandbox: cfg.paypal.sandbox,
    },
    tax: cfg.tax,
  };
}

export function getStripeSecretKey(db) {
  return getSetting(db, KEYS.stripeSecret, '');
}

export function getPaypalCredentials(db) {
  return {
    clientId: getSetting(db, KEYS.paypalClientId, ''),
    clientSecret: getSetting(db, KEYS.paypalSecret, ''),
    sandbox: getSetting(db, KEYS.paypalSandbox, 'false') === 'true',
  };
}

export function savePaymentConfig(db, body) {
  if (body.stripeSecretKey != null && !isMaskedInput(body.stripeSecretKey)) {
    setSetting(db, KEYS.stripeSecret, String(body.stripeSecretKey).trim());
  }
  if (body.paypalClientId != null) {
    setSetting(db, KEYS.paypalClientId, String(body.paypalClientId).trim());
  }
  if (body.paypalClientSecret != null && !isMaskedInput(body.paypalClientSecret)) {
    setSetting(db, KEYS.paypalSecret, String(body.paypalClientSecret).trim());
  }
  if (body.paypalSandbox != null) {
    setSetting(db, KEYS.paypalSandbox, body.paypalSandbox ? 'true' : 'false');
  }
  if (body.taxState != null) {
    setSetting(db, KEYS.taxState, String(body.taxState || '').trim().toUpperCase());
  }
  if (body.taxFilingStatus != null) {
    setSetting(db, KEYS.taxFilingStatus, String(body.taxFilingStatus || 'single'));
  }
  if (body.taxYear != null) {
    setSetting(db, KEYS.taxYear, String(Number(body.taxYear) || new Date().getFullYear()));
  }
  if (body.selfEmploymentTax != null) {
    setSetting(db, KEYS.selfEmployment, body.selfEmploymentTax ? 'true' : 'false');
  }
  return getPaymentConfigPublic(db);
}

export { maskSecret };
