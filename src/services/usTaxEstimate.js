/**
 * Simplified US federal + state estimated tax (not tax advice).
 * Uses standard deduction and bracket tables for the configured tax year.
 */

const STANDARD_DEDUCTION_2024 = {
  single: 14600,
  married_joint: 29200,
  married_separate: 14600,
  head_household: 21900,
};

const STANDARD_DEDUCTION_2025 = {
  single: 15000,
  married_joint: 30000,
  married_separate: 15000,
  head_household: 22500,
};

const FEDERAL_BRACKETS_2024 = {
  single: [
    [11600, 0.1],
    [47150, 0.12],
    [100525, 0.22],
    [191950, 0.24],
    [243725, 0.32],
    [609350, 0.35],
    [Infinity, 0.37],
  ],
  married_joint: [
    [23200, 0.1],
    [94300, 0.12],
    [201050, 0.22],
    [383900, 0.24],
    [487450, 0.32],
    [731200, 0.35],
    [Infinity, 0.37],
  ],
  married_separate: [
    [11600, 0.1],
    [47150, 0.12],
    [100525, 0.22],
    [191950, 0.24],
    [243725, 0.32],
    [365600, 0.35],
    [Infinity, 0.37],
  ],
  head_household: [
    [16550, 0.1],
    [63100, 0.12],
    [100500, 0.22],
    [191950, 0.24],
    [243700, 0.32],
    [609350, 0.35],
    [Infinity, 0.37],
  ],
};

/** Approximate flat / effective state income tax rates on taxable income. */
const STATE_INCOME_TAX_RATE = {
  AL: 0.05,
  AK: 0,
  AZ: 0.025,
  AR: 0.044,
  CA: 0.093,
  CO: 0.044,
  CT: 0.0699,
  DE: 0.066,
  FL: 0,
  GA: 0.0549,
  HI: 0.11,
  ID: 0.058,
  IL: 0.0495,
  IN: 0.0315,
  IA: 0.057,
  KS: 0.057,
  KY: 0.04,
  LA: 0.0425,
  ME: 0.0715,
  MD: 0.0575,
  MA: 0.05,
  MI: 0.0425,
  MN: 0.0985,
  MS: 0.05,
  MO: 0.048,
  MT: 0.0675,
  NE: 0.0684,
  NV: 0,
  NH: 0,
  NJ: 0.1075,
  NM: 0.059,
  NY: 0.0685,
  NC: 0.045,
  ND: 0.029,
  OH: 0.04,
  OK: 0.0475,
  OR: 0.099,
  PA: 0.0307,
  RI: 0.0599,
  SC: 0.064,
  SD: 0,
  TN: 0,
  TX: 0,
  UT: 0.0465,
  VT: 0.0875,
  VA: 0.0575,
  WA: 0,
  WV: 0.065,
  WI: 0.0765,
  WY: 0,
  DC: 0.1075,
};

const SE_TAX_RATE = 0.153;
const SE_TAXABLE_FACTOR = 0.9235;
const SS_WAGE_BASE_2024 = 168600;
const SS_WAGE_BASE_2025 = 176100;

function getStandardDeduction(year, filingStatus) {
  const table = year >= 2025 ? STANDARD_DEDUCTION_2025 : STANDARD_DEDUCTION_2024;
  return table[filingStatus] ?? table.single;
}

function getBrackets(year, filingStatus) {
  void year;
  return FEDERAL_BRACKETS_2024[filingStatus] ?? FEDERAL_BRACKETS_2024.single;
}

function taxFromBrackets(taxableIncome, brackets) {
  if (taxableIncome <= 0) return 0;
  let tax = 0;
  let prev = 0;
  for (const [limit, rate] of brackets) {
    const chunk = Math.min(taxableIncome, limit) - prev;
    if (chunk <= 0) break;
    tax += chunk * rate;
    prev = limit;
    if (taxableIncome <= limit) break;
  }
  return tax;
}

function calcSelfEmploymentTax(netProfitDollars, year) {
  if (netProfitDollars <= 0) return { seTax: 0, seDeduction: 0 };
  const seBase = netProfitDollars * SE_TAXABLE_FACTOR;
  const wageBase = year >= 2025 ? SS_WAGE_BASE_2025 : SS_WAGE_BASE_2024;
  const ssPortion = Math.min(seBase, wageBase) * 0.124;
  const medicarePortion = seBase * 0.029;
  const seTax = ssPortion + medicarePortion;
  return { seTax, seDeduction: seTax / 2 };
}

export const US_STATES = [
  ['AL', 'Alabama'], ['AK', 'Alaska'], ['AZ', 'Arizona'], ['AR', 'Arkansas'], ['CA', 'California'],
  ['CO', 'Colorado'], ['CT', 'Connecticut'], ['DE', 'Delaware'], ['FL', 'Florida'], ['GA', 'Georgia'],
  ['HI', 'Hawaii'], ['ID', 'Idaho'], ['IL', 'Illinois'], ['IN', 'Indiana'], ['IA', 'Iowa'],
  ['KS', 'Kansas'], ['KY', 'Kentucky'], ['LA', 'Louisiana'], ['ME', 'Maine'], ['MD', 'Maryland'],
  ['MA', 'Massachusetts'], ['MI', 'Michigan'], ['MN', 'Minnesota'], ['MS', 'Mississippi'], ['MO', 'Missouri'],
  ['MT', 'Montana'], ['NE', 'Nebraska'], ['NV', 'Nevada'], ['NH', 'New Hampshire'], ['NJ', 'New Jersey'],
  ['NM', 'New Mexico'], ['NY', 'New York'], ['NC', 'North Carolina'], ['ND', 'North Dakota'], ['OH', 'Ohio'],
  ['OK', 'Oklahoma'], ['OR', 'Oregon'], ['PA', 'Pennsylvania'], ['RI', 'Rhode Island'], ['SC', 'South Carolina'],
  ['SD', 'South Dakota'], ['TN', 'Tennessee'], ['TX', 'Texas'], ['UT', 'Utah'], ['VT', 'Vermont'],
  ['VA', 'Virginia'], ['WA', 'Washington'], ['WV', 'West Virginia'], ['WI', 'Wisconsin'], ['WY', 'Wyoming'],
  ['DC', 'District of Columbia'],
];

export function calculateUSTaxEstimate({
  netProfitCents,
  filingStatus = 'single',
  stateCode = '',
  taxYear = new Date().getFullYear(),
  includeSelfEmployment = true,
}) {
  const netProfit = Math.max(0, netProfitCents) / 100;
  let selfEmploymentTax = 0;
  let seDeduction = 0;

  if (includeSelfEmployment && netProfit > 0) {
    const se = calcSelfEmploymentTax(netProfit, taxYear);
    selfEmploymentTax = se.seTax;
    seDeduction = se.seDeduction;
  }

  const agi = Math.max(0, netProfit - seDeduction);
  const standardDed = getStandardDeduction(taxYear, filingStatus);
  const taxableIncome = Math.max(0, agi - standardDed);
  const brackets = getBrackets(taxYear, filingStatus);
  const federalIncomeTax = taxFromBrackets(taxableIncome, brackets);

  const state = String(stateCode || '').toUpperCase();
  const stateRate = STATE_INCOME_TAX_RATE[state] ?? 0;
  const stateTax = taxableIncome * stateRate;

  const totalEstimatedTax = federalIncomeTax + selfEmploymentTax + stateTax;
  const quarterlyInstallment = totalEstimatedTax / 4;
  const effectiveRate = netProfit > 0 ? totalEstimatedTax / netProfit : 0;
  const takeHomeAfterTax = netProfit - totalEstimatedTax;

  return {
    netProfitCents: Math.round(netProfit * 100),
    selfEmploymentTaxCents: Math.round(selfEmploymentTax * 100),
    federalIncomeTaxCents: Math.round(federalIncomeTax * 100),
    stateTaxCents: Math.round(stateTax * 100),
    totalEstimatedTaxCents: Math.round(totalEstimatedTax * 100),
    quarterlyInstallmentCents: Math.round(quarterlyInstallment * 100),
    takeHomeAfterTaxCents: Math.round(takeHomeAfterTax * 100),
    effectiveRate,
    stateRate,
    stateCode: state || null,
    filingStatus,
    taxYear,
    standardDeductionCents: Math.round(standardDed * 100),
    taxableIncomeCents: Math.round(taxableIncome * 100),
    disclaimer:
      'Estimated taxes for planning only. Consult a CPA for filing. State rates are simplified approximations.',
  };
}
