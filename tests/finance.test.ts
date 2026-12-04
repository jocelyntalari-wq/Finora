import { describe, expect, it } from 'vitest';
import {
  calculateBudgetMetrics,
  calculateEmergencyCoverage,
  calculateGoalProgress,
  calculateHealthScore,
  calculateIndianTaxEstimate,
  calculateNetWorth,
  calculateSafeToSpend,
  calculateSavingsSummary,
  splitLoanPayment,
} from '../shared/finance.js';
import type { Asset, Bill, Budget, Goal, Liability, Loan, Transaction } from '../shared/types.js';

function makeTx(partial: Partial<Transaction>): Transaction {
  return {
    transaction_id: 'tx-1',
    user_id: 'u-1',
    title: 'Sample',
    amount: '100.00',
    transaction_type: 'Expense',
    category_id: 'cat-food',
    transaction_date: '2026-11-10',
    payment_method: 'UPI',
    description: '',
    notes: '',
    source: 'manual',
    import_reference: null,
    classification_status: 'manual',
    suggested_category_id: null,
    receipt_document_id: null,
    is_deleted: false,
    created_at: '',
    updated_at: '',
    ...partial,
  };
}

describe('FINORA Business Logic & Decimal Calculations (SRS Section 7)', () => {
  it('computes income, expenses (with refunds), net savings and excludes transfers/loans/deleted', () => {
    const txs: Transaction[] = [
      makeTx({ transaction_id: '1', transaction_type: 'Income', amount: '50000.00' }),
      makeTx({ transaction_id: '2', transaction_type: 'Internal Transfer', amount: '10000.00' }),
      makeTx({ transaction_id: '3', transaction_type: 'Loan Received', amount: '20000.00' }),
      makeTx({ transaction_id: '4', transaction_type: 'Expense', amount: '15000.25' }),
      makeTx({ transaction_id: '5', transaction_type: 'Refund', amount: '500.25' }),
      makeTx({ transaction_id: '6', transaction_type: 'Savings Contribution', amount: '5000.00' }),
      makeTx({ transaction_id: '7', transaction_type: 'Expense', amount: '9999.00', is_deleted: true }),
    ];

    const summary = calculateSavingsSummary(txs);
    expect(summary.income).toBe('50000.00');
    expect(summary.expenses).toBe('14500.00');
    expect(summary.netSavings).toBe('35500.00');
    expect(summary.savingsRate).toBe(71);
  });

  it('returns null savingsRate when income is zero', () => {
    const txs = [makeTx({ transaction_type: 'Expense', amount: '500' })];
    const summary = calculateSavingsSummary(txs);
    expect(summary.savingsRate).toBeNull();
  });

  it('calculates budget remaining and threshold alert accurately', () => {
    const budget: Budget = {
      budget_id: 'b-1',
      user_id: 'u-1',
      category_id: 'cat-food',
      budget_name: 'Food',
      budget_amount: '5000.00',
      start_date: '2026-11-01',
      end_date: '2026-11-30',
      alert_threshold: 80,
      rollover_enabled: false,
      status: 'active',
    };
    const txs = [
      makeTx({ category_id: 'cat-food', amount: '4200.00', transaction_date: '2026-11-05' }),
    ];
    const metrics = calculateBudgetMetrics(budget, txs);
    expect(metrics.spent).toBe('4200.00');
    expect(metrics.remaining).toBe('800.00');
    expect(metrics.percentUsed).toBe(84);
    expect(metrics.exceededThreshold).toBe(true);
  });

  it('guards goal progress against zero target', () => {
    expect(calculateGoalProgress('5000', '0')).toBe(0);
    expect(calculateGoalProgress('25000', '100000')).toBe(25);
  });

  it('computes net worth and safe-to-spend without double counting bills', () => {
    const assets: Asset[] = [
      { asset_id: 'a1', user_id: 'u1', asset_name: 'Bank', asset_type: 'Bank Balance', recorded_value: '100000.00', valuation_date: '2026-11-01' },
    ];
    const liabilities: Liability[] = [
      { liability_id: 'l1', user_id: 'u1', liability_name: 'Edu Loan', liability_type: 'Loan', outstanding_amount: '40000.00', recorded_date: '2026-11-01' },
    ];
    expect(calculateNetWorth(assets, liabilities).netWorth).toBe('60000.00');

    const bills: Bill[] = [
      { bill_id: 'bl1', user_id: 'u1', bill_name: 'Rent', bill_category: 'Rent', amount: '15000.00', due_date: '2026-11-28', frequency: 'monthly', status: 'Upcoming', reminder_enabled: true, is_essential: true },
    ];
    const loans: Loan[] = [
      { loan_id: 'ln1', user_id: 'u1', loan_name: 'Car Loan', loan_type: 'Vehicle', principal_amount: '200000', interest_rate: '9', emi_amount: '5000.00', payment_frequency: 'monthly', outstanding_balance: '150000', start_date: '2026-01-01', status: 'active' },
    ];

    const safe = calculateSafeToSpend({
      liquidAssets: assets,
      bills,
      loans,
      budgets: [],
      transactions: [],
      plannedSavingsMonthly: '10000.00',
    });
    expect(safe.safeToSpend).toBe('70000.00');
  });

  it('separates loan principal and interest accurately', () => {
    const split = splitLoanPayment('120000.00', '12.00', '10000.00');
    expect(split.interestComponent).toBe('1200.00');
    expect(split.principalComponent).toBe('8800.00');
    expect(split.newBalance).toBe('111200.00');
  });

  it('handles zero essential expenses safely in emergency survival calculator', () => {
    const res = calculateEmergencyCoverage({ emergency_id: 'e1', user_id: 'u1', target_amount: '100000', current_amount: '60000', updated_at: '' }, '0');
    expect(res.monthsCovered).toBeNull();
  });

  it('withholds Health Score when insufficient data exists', () => {
    const score = calculateHealthScore({
      transactions: [makeTx({})],
      budgets: [],
      emergencyFund: null,
      goals: [],
      loans: [],
      avgMonthlyEssential: '0',
    });
    expect(score.status).toBe('insufficient_data');
    expect(score.score).toBeNull();
  });

  it('computes Indian FY 2025-26 New Regime tax with 87A rebate up to 12L taxable', () => {
    const res = calculateIndianTaxEstimate({
      annualIncome: '1200000',
      regime: 'new',
      deduction80C: '0',
      deduction80D: '0',
      hraExemption: '0',
      isSalaried: true,
    });
    expect(res.taxableIncome).toBe('1125000.00');
    expect(res.estimatedTax).toBe('0.00');
  });
});
