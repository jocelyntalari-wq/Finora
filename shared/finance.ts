import { Decimal } from 'decimal.js';
import type {
  Asset,
  Bill,
  Budget,
  EmergencyFund,
  Goal,
  HealthScoreResult,
  Liability,
  Loan,
  SafeToSpendBreakdown,
  Transaction,
} from './types.js';

Decimal.set({ precision: 20, rounding: Decimal.ROUND_HALF_UP });

export function toDecimal(val: string | number | Decimal | null | undefined): Decimal {
  if (val === null || val === undefined || val === '') return new Decimal(0);
  try {
    const parsed = new Decimal(val);
    return parsed.isFinite() ? parsed : new Decimal(0);
  } catch {
    return new Decimal(0);
  }
}

export function formatINR(val: string | number | Decimal): string {
  const num = toDecimal(val).toNumber();
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num);
}

/**
 * SRS 7.1: Total Income = Sum of confirmed Income transactions.
 * Excludes Internal Transfer and Loan Received from earned income.
 */
export function calculateTotalIncome(transactions: Transaction[]): Decimal {
  return transactions
    .filter((t) => !t.is_deleted && t.transaction_type === 'Income')
    .reduce((sum, t) => sum.plus(toDecimal(t.amount)), new Decimal(0));
}

/**
 * SRS 7.2: Total Expenses = Sum of confirmed Expense transactions adjusted for Refunds.
 * Does not count Savings Contribution and Investment Contribution as ordinary consumption expenses.
 */
export function calculateTotalExpenses(transactions: Transaction[]): Decimal {
  const grossExpenses = transactions
    .filter((t) => !t.is_deleted && t.transaction_type === 'Expense')
    .reduce((sum, t) => sum.plus(toDecimal(t.amount)), new Decimal(0));

  const refunds = transactions
    .filter((t) => !t.is_deleted && t.transaction_type === 'Refund')
    .reduce((sum, t) => sum.plus(toDecimal(t.amount)), new Decimal(0));

  const net = grossExpenses.minus(refunds);
  return net.isNegative() ? new Decimal(0) : net;
}

/**
 * SRS 7.3 & 7.4: Net Savings and Savings Rate.
 * Returns null savingsRate if income <= 0 to prevent misleading percentages.
 */
export function calculateSavingsSummary(transactions: Transaction[]): {
  income: string;
  expenses: string;
  netSavings: string;
  savingsRate: number | null;
  explanation: string;
} {
  const income = calculateTotalIncome(transactions);
  const expenses = calculateTotalExpenses(transactions);
  const netSavings = income.minus(expenses);
  const savingsRate = income.gt(0)
    ? Number(netSavings.div(income).times(100).toFixed(2))
    : null;

  return {
    income: income.toFixed(2),
    expenses: expenses.toFixed(2),
    netSavings: netSavings.toFixed(2),
    savingsRate,
    explanation:
      'Net Savings = Earned Income - Net Consumption Expenses. Actual bank balance changes may differ due to internal transfers, loan repayments, and investments.',
  };
}

/**
 * SRS 7.5: Budget Remaining = Budget Limit - Actual Category Spending.
 */
export function calculateBudgetMetrics(
  budget: Budget,
  transactions: Transaction[]
): { spent: string; remaining: string; percentUsed: number; exceededThreshold: boolean } {
  const limit = toDecimal(budget.budget_amount);
  const spent = transactions
    .filter(
      (t) =>
        !t.is_deleted &&
        t.transaction_type === 'Expense' &&
        t.category_id === budget.category_id &&
        t.transaction_date >= budget.start_date &&
        t.transaction_date <= budget.end_date
    )
    .reduce((sum, t) => sum.plus(toDecimal(t.amount)), new Decimal(0));

  const remaining = limit.minus(spent);
  const percentUsed = limit.gt(0) ? Number(spent.div(limit).times(100).toFixed(1)) : 0;
  return {
    spent: spent.toFixed(2),
    remaining: remaining.toFixed(2),
    percentUsed,
    exceededThreshold: percentUsed >= budget.alert_threshold,
  };
}

/**
 * SRS 7.6: Goal Progress = (Saved Amount / Target Amount) * 100, guarded against division by zero.
 */
export function calculateGoalProgress(savedAmount: string | number, targetAmount: string | number): number {
  const saved = toDecimal(savedAmount);
  const target = toDecimal(targetAmount);
  if (target.lte(0)) return 0;
  const pct = saved.div(target).times(100);
  return Number(Decimal.min(pct, new Decimal(100)).toFixed(1));
}

/**
 * SRS 7.7: Net Worth = Total Assets - Total Liabilities.
 */
export function calculateNetWorth(assets: Asset[], liabilities: Liability[]): {
  totalAssets: string;
  totalLiabilities: string;
  netWorth: string;
} {
  const totalAssets = assets.reduce((s, a) => s.plus(toDecimal(a.recorded_value)), new Decimal(0));
  const totalLiabilities = liabilities.reduce(
    (s, l) => s.plus(toDecimal(l.outstanding_amount)),
    new Decimal(0)
  );
  return {
    totalAssets: totalAssets.toFixed(2),
    totalLiabilities: totalLiabilities.toFixed(2),
    netWorth: totalAssets.minus(totalLiabilities).toFixed(2),
  };
}

/**
 * Historical planning estimate, not a guaranteed forecast or a bank balance.
 * Missing months remain unknown; months with recorded expenses and no income
 * are retained as zero recorded income. Calendar completion does not prove
 * complete statement coverage. Current and future months are excluded.
 */
export function calculateIrregularIncomePlan(
  transactions: Transaction[],
  asOf: string = new Date().toISOString().slice(0, 10)
): {
  months: Array<{ month: string; income: string }>;
  observedMonths: number;
  averageMonthlyIncome: string | null;
  conservativeMonthlyIncome: string | null;
  lowestMonthlyIncome: string | null;
  incomeStabilityPercent: number | null;
  status: 'insufficient_data' | 'provisional';
  notes: string[];
} {
  const current = asOf.slice(0, 7);
  const [year, month] = current.split('-').map(Number);
  const windowMonths = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(Date.UTC(year, month - 2 - i, 1));
    return d.toISOString().slice(0, 7);
  }).reverse();
  const totals = new Map<string, Decimal>();
  for (const tx of transactions) {
    if (tx.is_deleted || !['manual', 'accepted', 'confirmed'].includes(String(tx.classification_status))) continue;
    if (!['Income', 'Expense', 'Refund', 'Loan Repayment', 'Savings Contribution', 'Investment Contribution'].includes(tx.transaction_type)) continue;
    const key = tx.transaction_date.slice(0, 7);
    if (!windowMonths.includes(key)) continue;
    const amount = toDecimal(tx.amount);
    if (amount.lte(0)) continue;
    const previous = totals.get(key) ?? new Decimal(0);
    totals.set(key, tx.transaction_type === 'Income' ? previous.plus(amount) : previous);
  }
  const months = windowMonths.filter((m) => totals.has(m)).map((m) => ({ month: m, income: totals.get(m)!.toFixed(2) }));
  const values = months.map((m) => toDecimal(m.income)).sort((a, b) => a.cmp(b));
  const n = values.length;
  const mean = n ? values.reduce((sum, v) => sum.plus(v), new Decimal(0)).div(n) : null;
  // Lower quartile (nearest rank) deliberately avoids relying on high-income months.
  const baseline = n >= 3 ? values[Math.max(0, Math.ceil(n * 0.25) - 1)] : null;
  const variance = mean && n >= 3 ? values.reduce((sum, v) => sum.plus(v.minus(mean).pow(2)), new Decimal(0)).div(n) : null;
  const stability = mean && mean.gt(0) && variance !== null
    ? Number(Decimal.max(0, new Decimal(1).minus(variance.sqrt().div(mean))).times(100).toFixed(1)) : null;
  return {
    months,
    observedMonths: n,
    averageMonthlyIncome: mean?.toFixed(2) ?? null,
    conservativeMonthlyIncome: baseline?.toFixed(2) ?? null,
    lowestMonthlyIncome: values[0]?.toFixed(2) ?? null,
    incomeStabilityPercent: stability,
    status: baseline === null ? 'insufficient_data' : 'provisional',
    notes: [
      'Uses up to six prior calendar months with recorded, categorised activity. Current month is excluded.',
      'Months without records are unknown; recorded months may also be incomplete.',
      'The lower quartile is a conservative historical planning estimate, not a guaranteed income prediction.',
      'At least three observed prior months are required for a planning estimate.',
      'Stability is an internal variability indicator, not a validated risk score.',
    ],
  };
}

/**
 * SRS 4.9 & 7.8: Safe-to-Spend calculation avoiding double counting.
 */
export function calculateSafeToSpend(params: {
  liquidAssets: Asset[];
  bills: Bill[];
  loans: Loan[];
  budgets: Budget[];
  transactions: Transaction[];
  plannedSavingsMonthly: string;
}): SafeToSpendBreakdown {
  const liquid = params.liquidAssets.filter((a) => ['Bank Balance', 'Cash', 'Savings'].includes(a.asset_type));
  const availableFunds = Decimal.max(0, liquid.reduce((s, a) => s.plus(toDecimal(a.recorded_value)), new Decimal(0)));

  const unpaidBills = params.bills.filter((b) => String(b.status).toLowerCase() !== 'paid');
  const upcomingBillsTotal = unpaidBills.reduce((s, b) => s.plus(toDecimal(b.amount)), new Decimal(0));

  // Avoid double counting EMIs that are already entered as unpaid bills
  const billNamesLower = new Set(unpaidBills.map((b) => b.bill_name.toLowerCase()));
  const plannedEmi = params.loans
    .filter((l) => l.status === 'active' && l.loan_type !== 'Personal Lending')
    .filter((l) => !billNamesLower.has(l.loan_name.toLowerCase()))
    .reduce((s, l) => s.plus(toDecimal(l.emi_amount)), new Decimal(0));

  // Remaining essential budget obligations not yet paid as bills
  const today = new Date().toISOString().slice(0, 10);
  const essentialBudgets = params.budgets.filter((b) =>
    b.status === 'active' && b.start_date <= today && b.end_date >= today &&
    ['Rent', 'Food', 'Bills', 'Medical', 'Education', 'Groceries & Household', 'Utilities', 'Office Rent'].includes(b.category_name || '')
  );
  let remainingEssential = new Decimal(0);
  for (const b of essentialBudgets) {
    const m = calculateBudgetMetrics(b, params.transactions);
    const rem = toDecimal(m.remaining);
    if (rem.gt(0)) remainingEssential = remainingEssential.plus(rem);
  }
  // Bills cannot be matched reliably to a budget by their essential flag alone.
  // Keep both reserves unless the records provide a reliable explicit link.
  const plannedSavings = Decimal.max(0, toDecimal(params.plannedSavingsMonthly));
  const remainingAfterCommitments = availableFunds
    .minus(upcomingBillsTotal)
    .minus(remainingEssential)
    .minus(plannedEmi)
    .minus(plannedSavings);
  const safeToSpend = Decimal.max(0, remainingAfterCommitments);
  const shortfall = Decimal.max(0, remainingAfterCommitments.neg());

  return {
    availableFunds: availableFunds.toFixed(2),
    upcomingBills: upcomingBillsTotal.toFixed(2),
    remainingEssentialExpenses: remainingEssential.toFixed(2),
    plannedEmiCommitments: plannedEmi.toFixed(2),
    plannedSavingsContributions: plannedSavings.toFixed(2),
    safeToSpend: safeToSpend.toFixed(2),
    notes: [
      'Liquid funds include Bank Balance, Cash, and Savings accounts.',
      'Only active essential budgets covering today are reserved. All recorded unpaid bills are reserved; bill/budget overlap may make this estimate conservative.',
      liquid.length === 0 ? 'No liquid balance recorded. Add a current bank or cash balance before relying on this estimate.' : 'Uses recorded balances, not live bank data. Keep balances current and avoid listing the same account twice.',
      shortfall.gt(0) ? `Recorded funds are short of the listed commitments by ${formatINR(shortfall)}. Safe-to-Spend is zero.` : 'Recorded funds cover the listed commitments.',
      'Recorded savings balances may include earmarked funds; protect those amounts separately.',
      'Active loan EMIs matching an unpaid bill name are counted only once.',
    ],
  };
}

/**
 * SRS 4.28 & 7.9: Monthly Survival Calculator.
 */
export function calculateEmergencyCoverage(
  emergencyFund: EmergencyFund | null,
  averageMonthlyEssentialExpenses: string | number
): { monthsCovered: number | null; remainingTarget: string; progressPercent: number; statusMessage: string } {
  const current = toDecimal(emergencyFund?.current_amount);
  const target = toDecimal(emergencyFund?.target_amount);
  const essential = toDecimal(averageMonthlyEssentialExpenses);

  const remainingTarget = Decimal.max(new Decimal(0), target.minus(current)).toFixed(2);
  const progressPercent = target.gt(0)
    ? Number(Decimal.min(current.div(target).times(100), new Decimal(100)).toFixed(1))
    : 0;

  if (essential.lte(0)) {
    return {
      monthsCovered: null,
      remainingTarget,
      progressPercent,
      statusMessage: 'Average monthly essential expenses are zero or unavailable; survival months cannot be calculated.',
    };
  }

  const monthsCovered = Number(current.div(essential).toFixed(1));
  return {
    monthsCovered,
    remainingTarget,
    progressPercent,
    statusMessage: `Your emergency fund covers approximately ${monthsCovered} months of essential expenses.`,
  };
}

/**
 * SRS 4.14 & 7.10: Split loan payment into interest and principal using reducing balance.
 */
export function splitLoanPayment(
  outstandingBalance: string | number,
  annualRatePercent: string | number,
  paymentAmount: string | number
): { interestComponent: string; principalComponent: string; newBalance: string } {
  const balance = toDecimal(outstandingBalance);
  const monthlyRate = toDecimal(annualRatePercent).div(12).div(100);
  const payment = toDecimal(paymentAmount);

  const rawInterest = balance.times(monthlyRate);
  const interest = Decimal.min(payment, rawInterest);
  const principal = Decimal.max(new Decimal(0), payment.minus(interest));
  const newBalance = Decimal.max(new Decimal(0), balance.minus(principal));

  return {
    interestComponent: interest.toFixed(2),
    principalComponent: principal.toFixed(2),
    newBalance: newBalance.toFixed(2),
  };
}

/**
 * SRS 4.31 & 7.11: Configurable Financial Health Score (0-100).
 * Returns insufficient_data if fewer than 3 transactions exist.
 */
export function calculateHealthScore(params: {
  transactions: Transaction[];
  budgets: Budget[];
  emergencyFund: EmergencyFund | null;
  goals: Goal[];
  loans: Loan[];
  avgMonthlyEssential: string;
}): HealthScoreResult {
  const activeTx = params.transactions.filter((t) => !t.is_deleted);
  if (activeTx.length < 3) {
    return {
      score: null,
      status: 'insufficient_data',
      disclaimer:
        'FINORA Health Score is an internal wellness metric (not an official credit score). At least 3 recorded transactions are required.',
      factors: [],
    };
  }

  const savings = calculateSavingsSummary(activeTx);
  const incomePlan = calculateIrregularIncomePlan(activeTx);
  const monthlyIncome = incomePlan.conservativeMonthlyIncome === null ? null : toDecimal(incomePlan.conservativeMonthlyIncome);

  // 1. Savings behaviour (25 pts)
  let savingsPts = 10;
  if (savings.savingsRate !== null) {
    if (savings.savingsRate >= 30) savingsPts = 25;
    else if (savings.savingsRate >= 20) savingsPts = 21;
    else if (savings.savingsRate >= 10) savingsPts = 15;
    else if (savings.savingsRate > 0) savingsPts = 10;
    else savingsPts = 3;
  }

  // 2. Budget discipline (20 pts)
  let budgetPts = 12;
  if (params.budgets.length > 0) {
    const withinBudget = params.budgets.filter((b) => {
      const m = calculateBudgetMetrics(b, activeTx);
      return toDecimal(m.remaining).gte(0);
    }).length;
    budgetPts = Math.round((withinBudget / params.budgets.length) * 20);
  }

  // 3. Emergency fund (20 pts)
  const coverage = calculateEmergencyCoverage(params.emergencyFund, params.avgMonthlyEssential);
  let emgPts = 5;
  if (coverage.monthsCovered !== null) {
    if (coverage.monthsCovered >= 6) emgPts = 20;
    else if (coverage.monthsCovered >= 3) emgPts = 14;
    else if (coverage.monthsCovered >= 1) emgPts = 9;
    else emgPts = 3;
  }

  // 4. Debt management (20 pts)
  const totalEmi = params.loans
    .filter((l) => l.status === 'active' && l.loan_type !== 'Personal Lending')
    .reduce((s, l) => s.plus(toDecimal(l.emi_amount)), new Decimal(0));
  let debtPts = 20;
  if (monthlyIncome !== null && monthlyIncome.gt(0) && totalEmi.gt(0)) {
    const emiRatio = totalEmi.div(monthlyIncome).times(100).toNumber();
    if (emiRatio <= 15) debtPts = 18;
    else if (emiRatio <= 30) debtPts = 14;
    else if (emiRatio <= 45) debtPts = 8;
    else debtPts = 3;
  } else if (totalEmi.gt(0)) {
    debtPts = monthlyIncome === null ? 10 : 3;
  }

  // 5. Goal progress (15 pts)
  let goalPts = 8;
  if (params.goals.length > 0) {
    const avgProg =
      params.goals.reduce((s, g) => s + calculateGoalProgress(g.saved_amount, g.target_amount), 0) /
      params.goals.length;
    goalPts = Math.min(15, Math.max(4, Math.round((avgProg / 100) * 15)));
  }

  const totalScore = Math.min(100, Math.max(0, savingsPts + budgetPts + emgPts + debtPts + goalPts));

  return {
    score: totalScore,
    status: 'calculated',
    disclaimer:
      'FINORA Health Score is an educational wellness metric based on your recorded FINORA data and is not an official credit bureau score.',
    factors: [
      {
        name: 'Savings Behaviour',
        weight: 25,
        score: savingsPts,
        maxScore: 25,
        detail:
          savings.savingsRate !== null
            ? `Current savings rate is ${savings.savingsRate}%`
            : 'Insufficient income records for rate calculation',
      },
      {
        name: 'Budget Discipline',
        weight: 20,
        score: budgetPts,
        maxScore: 20,
        detail:
          params.budgets.length > 0
            ? `${params.budgets.length} active budget(s) evaluated`
            : 'Default baseline (create budgets for precise scoring)',
      },
      {
        name: 'Emergency Fund',
        weight: 20,
        score: emgPts,
        maxScore: 20,
        detail:
          coverage.monthsCovered !== null
            ? `Covers ${coverage.monthsCovered} months of essential expenses`
            : 'Set essential expenses to measure coverage months',
      },
      {
        name: 'Debt Management',
        weight: 20,
        score: debtPts,
        maxScore: 20,
        detail: totalEmi.gt(0)
          ? `Monthly EMI commitment: ${formatINR(totalEmi)}. ${monthlyIncome === null ? 'Insufficient history for monthly income comparison; provisional baseline points.' : `Compared with conservative recorded monthly income of ${formatINR(monthlyIncome)}.`}`
          : 'No active debt EMIs recorded',
      },
      {
        name: 'Goal Progress',
        weight: 15,
        score: goalPts,
        maxScore: 15,
        detail: `${params.goals.length} active savings goal(s) tracked`,
      },
    ],
  };
}

/**
 * SRS 4.23: Indian Tax Estimator (FY 2025-26 / AY 2026-27 Rule Version v2025.1).
 */
export function calculateIndianTaxEstimate(params: {
  annualIncome: string;
  regime: 'new' | 'old';
  deduction80C: string;
  deduction80D: string;
  hraExemption: string;
  isSalaried: boolean;
}): {
  ruleVersion: string;
  grossIncome: string;
  standardDeduction: string;
  totalDeductions: string;
  taxableIncome: string;
  slabTax: string;
  rebate87A: string;
  cess4Percent: string;
  estimatedTax: string;
  assumptions: string[];
} {
  const gross = toDecimal(params.annualIncome);
  const stdDed = params.isSalaried
    ? new Decimal(params.regime === 'new' ? 75000 : 50000)
    : new Decimal(0);

  let otherDed = new Decimal(0);
  if (params.regime === 'old') {
    const d80c = Decimal.min(new Decimal(150000), toDecimal(params.deduction80C));
    const d80d = Decimal.min(new Decimal(75000), toDecimal(params.deduction80D));
    const hra = toDecimal(params.hraExemption);
    otherDed = d80c.plus(d80d).plus(hra);
  }

  const totalDeductions = stdDed.plus(otherDed);
  const taxable = Decimal.max(new Decimal(0), gross.minus(totalDeductions));

  let tax = new Decimal(0);
  const t = taxable;

  if (params.regime === 'new') {
    // FY 2025-26 New Regime Slabs
    const slabs: Array<[number, number, number]> = [
      [0, 400000, 0],
      [400000, 800000, 0.05],
      [800000, 1200000, 0.1],
      [1200000, 1600000, 0.15],
      [1600000, 2000000, 0.2],
      [2000000, 2400000, 0.25],
      [2400000, Infinity, 0.3],
    ];
    for (const [low, high, rate] of slabs) {
      if (t.gt(low)) {
        const upper = high === Infinity ? t : Decimal.min(t, new Decimal(high));
        tax = tax.plus(upper.minus(low).times(rate));
      }
    }
  } else {
    const slabs: Array<[number, number, number]> = [
      [0, 250000, 0],
      [250000, 500000, 0.05],
      [500000, 1000000, 0.2],
      [1000000, Infinity, 0.3],
    ];
    for (const [low, high, rate] of slabs) {
      if (t.gt(low)) {
        const upper = high === Infinity ? t : Decimal.min(t, new Decimal(high));
        tax = tax.plus(upper.minus(low).times(rate));
      }
    }
  }

  // Section 87A Rebate
  let rebate = new Decimal(0);
  if (params.regime === 'new' && taxable.lte(1200000)) {
    rebate = Decimal.min(tax, new Decimal(60000));
  } else if (params.regime === 'old' && taxable.lte(500000)) {
    rebate = Decimal.min(tax, new Decimal(12500));
  }

  const afterRebate = Decimal.max(new Decimal(0), tax.minus(rebate));
  const cess = afterRebate.times(0.04);
  const totalTax = afterRebate.plus(cess);

  return {
    ruleVersion: 'IN-IT-FY2025-26-v1 (Estimated)',
    grossIncome: gross.toFixed(2),
    standardDeduction: stdDed.toFixed(2),
    totalDeductions: totalDeductions.toFixed(2),
    taxableIncome: taxable.toFixed(2),
    slabTax: tax.toFixed(2),
    rebate87A: rebate.toFixed(2),
    cess4Percent: cess.toFixed(2),
    estimatedTax: totalTax.toFixed(2),
    assumptions: [
      'Estimated calculation only — consult a Chartered Accountant before filing ITR.',
      params.regime === 'new'
        ? 'New Tax Regime (FY 2025-26 slabs with ₹75,000 standard deduction for salaried and Sec 87A rebate up to ₹12L taxable income).'
        : 'Old Tax Regime (₹50,000 standard deduction for salaried, 80C capped at ₹1.5L, 80D capped at ₹75k, Sec 87A rebate up to ₹5L).',
      '4% Health & Education Cess included; surcharge for income > ₹50L not modeled in quick estimator.',
    ],
  };
}
