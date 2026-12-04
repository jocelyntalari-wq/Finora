import React, { useEffect, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  Calendar,
  Info,
  PiggyBank,
  Shield,
  Sparkles,
  Target,
  Wallet,
  X,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiRequest } from '../lib/api';
import { formatINR } from '../../shared/finance';
import { t } from '../i18n/translations';
import type {
  Bill,
  Goal,
  HealthScoreResult,
  LanguageCode,
  SafeToSpendBreakdown,
  Transaction,
  UserProfile,
} from '../../shared/types';

interface OverviewResponse {
  savings: {
    income: string;
    expenses: string;
    netSavings: string;
    savingsRate: number | null;
    explanation: string;
  };
  netWorth: {
    totalAssets: string;
    totalLiabilities: string;
    netWorth: string;
  };
  safeToSpend: SafeToSpendBreakdown;
  healthScore: HealthScoreResult;
  insights: {
    behaviour: { label: string; insight: string; disclaimer: string };
    survival: { monthsCovered: number | null; remainingTarget: string; progressPercent: number; statusMessage: string };
  };
  spendingByCategory: Array<{ category: string; amount: number }>;
  cashflowTrend: Array<{ month: string; income: number; expenses: number; savings: number }>;
  counts: {
    transactions: number;
    pendingCategorisation: number;
    upcomingBills: number;
    activeGoals: number;
  };
}

interface Props {
  profile: UserProfile;
  language: LanguageCode;
  onNavigate: (tab: string) => void;
}

const CHART_COLORS = ['#6D28D9', '#0D9488', '#8B5CF6', '#14B8A6', '#F59E0B', '#EC4899'];

export const DashboardView: React.FC<Props> = ({ profile, language, onNavigate }) => {
  const [period, setPeriod] = useState<'monthly' | 'weekly' | 'all' | 'custom'>('all');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [recentTx, setRecentTx] = useState<Transaction[]>([]);
  const [bills, setBills] = useState<Bill[]>([]);
  const [goals, setGoals] = useState<Goal[]>([]);
  const [loading, setLoading] = useState(true);
  const [showSafeModal, setShowSafeModal] = useState(false);
  const [showScoreModal, setShowScoreModal] = useState(false);

  async function loadDashboard() {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      const now = new Date();
      if (period === 'monthly') {
        const start = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
        params.set('startDate', start);
      } else if (period === 'weekly') {
        const wk = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10);
        params.set('startDate', wk);
      } else if (period === 'custom') {
        if (customStart) params.set('startDate', customStart);
        if (customEnd) params.set('endDate', customEnd);
      }

      const qs = params.toString() ? `?${params.toString()}` : '';
      const [ov, txs, bl, gl] = await Promise.all([
        apiRequest<OverviewResponse>(`/analytics/overview${qs}`),
        apiRequest<Transaction[]>(`/transactions${qs}`),
        apiRequest<Bill[]>('/bills'),
        apiRequest<Goal[]>('/goals'),
      ]);
      setOverview(ov);
      setRecentTx(txs.slice(0, 6));
      setBills(bl.filter((b) => b.status !== 'Paid').slice(0, 4));
      setGoals(gl.slice(0, 4));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadDashboard();
  }, [period, customStart, customEnd, profile.financial_category]);

  const categoryBanner: Record<string, { title: string; subtitle: string; quickAction: string; targetTab: string }> = {
    Student: {
      title: 'Student Financial Workspace',
      subtitle: 'Track pocket money, scholarships, education expenses & student loans clearly.',
      quickAction: 'Review Education Loans',
      targetTab: 'payments',
    },
    Entrepreneur: {
      title: 'Entrepreneur & Freelance Workspace',
      subtitle: 'Monitor client revenue, business expenses, irregular income forecasts & tax estimates.',
      quickAction: 'Check Income Prediction',
      targetTab: 'insights',
    },
    Employee: {
      title: 'Salaried Employee Workspace',
      subtitle: 'Balance monthly salary, EMIs, SIP investments, Safe-to-Spend & FY 2025-26 tax savings.',
      quickAction: 'Open Tax Planner',
      targetTab: 'tools',
    },
    Household: {
      title: 'Household Financial Workspace',
      subtitle: 'Coordinate shared family bills, split expenses, joint budgets & member settlements.',
      quickAction: 'Manage Household Splits',
      targetTab: 'household',
    },
  };

  const banner = categoryBanner[profile.financial_category] || categoryBanner.Employee;

  return (
    <div className="space-y-6">
      {/* Category Header + Period Filters */}
      <div className="finora-card p-5 bg-gradient-to-r from-[#EDE9FE]/80 via-white to-[#F0FDFA]/80 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#6D28D9] mb-1">
            <Sparkles className="w-3.5 h-3.5" />
            {banner.title}
          </div>
          <h2 className="text-xl font-bold text-[#0F172A]">
            Hello, {profile.full_name}
          </h2>
          <p className="text-sm text-slate-600 mt-0.5">{banner.subtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(['all', 'monthly', 'weekly', 'custom'] as const).map((p) => (
            <button
              key={p}
              onClick={() => setPeriod(p)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition border ${
                period === p
                  ? 'bg-[#6D28D9] text-white border-[#6D28D9]'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
            >
              {p === 'all'
                ? 'All Recorded'
                : p === 'monthly'
                ? t(language, 'monthly')
                : p === 'weekly'
                ? t(language, 'weekly')
                : t(language, 'customRange')}
            </button>
          ))}
          <button
            onClick={() => onNavigate(banner.targetTab)}
            className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-[#0D9488] text-white hover:bg-[#0F766E] transition"
          >
            {banner.quickAction}
          </button>
        </div>
      </div>

      {period === 'custom' && (
        <div className="finora-card p-3 flex flex-wrap items-center gap-3 text-sm">
          <Calendar className="w-4 h-4 text-[#6D28D9]" />
          <label className="text-xs font-semibold text-slate-600">From:</label>
          <input
            type="date"
            value={customStart}
            onChange={(e) => setCustomStart(e.target.value)}
            className="border border-slate-200 rounded-lg px-2.5 py-1 text-xs"
          />
          <label className="text-xs font-semibold text-slate-600">To:</label>
          <input
            type="date"
            value={customEnd}
            onChange={(e) => setCustomEnd(e.target.value)}
            className="border border-slate-200 rounded-lg px-2.5 py-1 text-xs"
          />
        </div>
      )}

      {loading || !overview ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <div key={i} className="finora-card p-5 h-28 animate-pulse bg-slate-100" />
          ))}
        </div>
      ) : (
        <>
          {/* Pending categorisation callout if any */}
          {overview.counts.pendingCategorisation > 0 && (
            <div className="p-3.5 rounded-2xl bg-[#EDE9FE] border border-[#6D28D9]/20 flex flex-wrap items-center justify-between gap-3">
              <div className="text-sm text-[#0F172A]">
                <strong className="text-[#6D28D9]">{overview.counts.pendingCategorisation} transaction(s)</strong> need
                category confirmation.
              </div>
              <button
                onClick={() => onNavigate('statements')}
                className="px-3 py-1.5 rounded-xl bg-[#6D28D9] text-white text-xs font-semibold hover:bg-[#5B21B6]"
              >
                Open Drag & Drop Categoriser
              </button>
            </div>
          )}

          {/* Primary KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
            <div className="finora-card p-5">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                <span>{t(language, 'income')}</span>
                <ArrowUpRight className="w-4 h-4 text-[#0D9488]" />
              </div>
              <div className="mt-2 text-2xl font-bold text-[#0F172A]">
                {formatINR(overview.savings.income)}
              </div>
              <p className="mt-1 text-xs text-slate-500">
                Excludes internal transfers &amp; loan receipts
              </p>
            </div>

            <div className="finora-card p-5">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                <span>{t(language, 'expenses')}</span>
                <ArrowDownRight className="w-4 h-4 text-rose-500" />
              </div>
              <div className="mt-2 text-2xl font-bold text-[#0F172A]">
                {formatINR(overview.savings.expenses)}
              </div>
              <p className="mt-1 text-xs text-slate-500">
                Net consumption (adjusted for refunds)
              </p>
            </div>

            <div className="finora-card p-5">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                <span>{t(language, 'netSavings')}</span>
                <PiggyBank className="w-4 h-4 text-[#6D28D9]" />
              </div>
              <div className="mt-2 text-2xl font-bold text-[#0F172A]">
                {formatINR(overview.savings.netSavings)}
              </div>
              <p className="mt-1 text-xs text-slate-500">
                {overview.savings.savingsRate !== null
                  ? `Savings Rate: ${overview.savings.savingsRate}%`
                  : 'Record income to compute savings rate'}
              </p>
            </div>

            <div className="finora-card p-5 border-[#0D9488]/30 bg-[#F0FDFA]/40">
              <div className="flex items-center justify-between text-xs font-semibold text-[#0D9488]">
                <span>{t(language, 'safeToSpend')}</span>
                <button
                  onClick={() => setShowSafeModal(true)}
                  className="inline-flex items-center gap-1 underline hover:text-[#0F766E]"
                >
                  <Info className="w-3.5 h-3.5" /> Breakdown
                </button>
              </div>
              <div className="mt-2 text-2xl font-bold text-[#0F172A]">
                {formatINR(overview.safeToSpend.safeToSpend)}
              </div>
              <p className="mt-1 text-xs text-slate-600">
                Liquid funds minus unpaid bills, EMIs &amp; planned savings
              </p>
            </div>

            <div className="finora-card p-5 border-[#6D28D9]/25 bg-[#EDE9FE]/30">
              <div className="flex items-center justify-between text-xs font-semibold text-[#6D28D9]">
                <span>{t(language, 'healthScore')}</span>
                <button
                  onClick={() => setShowScoreModal(true)}
                  className="inline-flex items-center gap-1 underline hover:text-[#5B21B6]"
                >
                  <Shield className="w-3.5 h-3.5" /> Details
                </button>
              </div>
              <div className="mt-2 text-2xl font-bold text-[#0F172A]">
                {overview.healthScore.score !== null ? `${overview.healthScore.score} / 100` : 'Insufficient Data'}
              </div>
              <p className="mt-1 text-xs text-slate-600">
                Profile: {overview.insights.behaviour.label} (wellness indicator)
              </p>
            </div>

            <div className="finora-card p-5">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                <span>{t(language, 'netWorth')}</span>
                <Wallet className="w-4 h-4 text-[#6D28D9]" />
              </div>
              <div className="mt-2 text-2xl font-bold text-[#0F172A]">
                {formatINR(overview.netWorth.netWorth)}
              </div>
              <p className="mt-1 text-xs text-slate-500">
                Assets {formatINR(overview.netWorth.totalAssets)} − Debt {formatINR(overview.netWorth.totalLiabilities)}
              </p>
            </div>
          </div>

          {/* Charts */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7 finora-card p-5">
              <h3 className="text-sm font-bold text-[#0F172A] mb-4">Cash Flow Trend (Income vs Expenses)</h3>
              {overview.cashflowTrend.length === 0 ? (
                <div className="h-56 flex items-center justify-center text-sm text-slate-400">
                  Add transactions to visualize monthly cash flow.
                </div>
              ) : (
                <div className="h-60">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={overview.cashflowTrend}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                      <XAxis dataKey="month" tick={{ fontSize: 12 }} />
                      <YAxis tick={{ fontSize: 12 }} />
                      <Tooltip formatter={(val: number) => formatINR(val)} />
                      <Bar dataKey="income" name="Income" fill="#0D9488" radius={[6, 6, 0, 0]} />
                      <Bar dataKey="expenses" name="Expenses" fill="#6D28D9" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            <div className="lg:col-span-5 finora-card p-5">
              <h3 className="text-sm font-bold text-[#0F172A] mb-4">Spending by Category</h3>
              {overview.spendingByCategory.length === 0 ? (
                <div className="h-56 flex items-center justify-center text-sm text-slate-400">
                  No expenses recorded for this period.
                </div>
              ) : (
                <div className="h-60 flex items-center">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={overview.spendingByCategory}
                        dataKey="amount"
                        nameKey="category"
                        cx="50%"
                        cy="50%"
                        innerRadius={50}
                        outerRadius={80}
                        paddingAngle={3}
                      >
                        {overview.spendingByCategory.map((entry, idx) => (
                          <Cell key={entry.category} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                        ))}
                      </Pie>
                      <Tooltip formatter={(val: number) => formatINR(val)} />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          </div>

          {/* Bottom Panels: Recent Transactions, Goals, Upcoming Bills & Emergency Fund */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="finora-card p-5">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-bold text-[#0F172A]">{t(language, 'recentTransactions')}</h3>
                <button
                  onClick={() => onNavigate('transactions')}
                  className="text-xs font-semibold text-[#6D28D9] hover:underline"
                >
                  View all
                </button>
              </div>
              {recentTx.length === 0 ? (
                <p className="text-xs text-slate-500 py-4">No transactions yet. Add your first income or expense!</p>
              ) : (
                <div className="space-y-2.5">
                  {recentTx.map((tx) => (
                    <div key={tx.transaction_id} className="flex items-center justify-between text-xs py-1.5 border-b border-slate-100 last:border-0">
                      <div>
                        <p className="font-semibold text-[#0F172A]">{tx.title}</p>
                        <p className="text-slate-500">
                          {tx.transaction_date} • {tx.category_name || 'Uncategorised'}
                        </p>
                      </div>
                      <span
                        className={`font-bold ${
                          tx.transaction_type === 'Income' || tx.transaction_type === 'Refund'
                            ? 'text-[#0D9488]'
                            : 'text-[#0F172A]'
                        }`}
                      >
                        {tx.transaction_type === 'Income' || tx.transaction_type === 'Refund' ? '+' : '-'}
                        {formatINR(tx.amount)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="finora-card p-5">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-bold text-[#0F172A]">{t(language, 'goals')}</h3>
                <button
                  onClick={() => onNavigate('planning')}
                  className="text-xs font-semibold text-[#6D28D9] hover:underline"
                >
                  Manage
                </button>
              </div>
              {goals.length === 0 ? (
                <p className="text-xs text-slate-500 py-4">Create a savings goal to track progress here.</p>
              ) : (
                <div className="space-y-3">
                  {goals.map((g) => (
                    <div key={g.goal_id} className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span className="font-semibold text-[#0F172A] flex items-center gap-1">
                          <Target className="w-3.5 h-3.5 text-[#6D28D9]" />
                          {g.goal_name}
                        </span>
                        <span className="font-semibold text-[#6D28D9]">{g.progress_percent ?? 0}%</span>
                      </div>
                      <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-[#6D28D9] rounded-full"
                          style={{ width: `${Math.min(100, g.progress_percent ?? 0)}%` }}
                        />
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {formatINR(g.saved_amount)} of {formatINR(g.target_amount)}
                      </div>
                    </div>
                  ))}
                </div>
              )}
              <div className="mt-4 pt-3 border-t border-slate-100">
                <div className="flex justify-between text-xs font-semibold mb-1">
                  <span>{t(language, 'emergencyFund')}</span>
                  <span className="text-[#0D9488]">
                    {overview.insights.survival.monthsCovered !== null
                      ? `${overview.insights.survival.monthsCovered} mo covered`
                      : `${overview.insights.survival.progressPercent}% funded`}
                  </span>
                </div>
                <p className="text-[11px] text-slate-500">{overview.insights.survival.statusMessage}</p>
              </div>
            </div>

            <div className="finora-card p-5">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-bold text-[#0F172A]">{t(language, 'upcomingBills')}</h3>
                <button
                  onClick={() => onNavigate('payments')}
                  className="text-xs font-semibold text-[#6D28D9] hover:underline"
                >
                  Open Bills
                </button>
              </div>
              {bills.length === 0 ? (
                <p className="text-xs text-slate-500 py-4">No unpaid bills scheduled.</p>
              ) : (
                <div className="space-y-2.5">
                  {bills.map((b) => (
                    <div key={b.bill_id} className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 text-xs">
                      <div>
                        <p className="font-semibold text-[#0F172A]">{b.bill_name}</p>
                        <p className="text-slate-500">Due {b.due_date}</p>
                      </div>
                      <div className="text-right">
                        <p className="font-bold text-[#0F172A]">{formatINR(b.amount)}</p>
                        <span
                          className={`inline-block text-[10px] px-2 py-0.5 rounded-full font-semibold ${
                            b.status === 'Overdue'
                              ? 'bg-rose-100 text-rose-700'
                              : b.status === 'Due Today'
                              ? 'bg-amber-100 text-amber-700'
                              : 'bg-[#EDE9FE] text-[#6D28D9]'
                          }`}
                        >
                          {b.status}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </>
      )}

      {/* Safe-to-Spend Breakdown Modal */}
      {showSafeModal && overview && (
        <div className="fixed inset-0 bg-slate-900/40 z-50 flex items-center justify-center p-4">
          <div className="finora-card max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#0F172A]">Safe-to-Spend Breakdown</h3>
              <button onClick={() => setShowSafeModal(false)} className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="space-y-2 text-sm">
              <div className="flex justify-between">
                <span>Available Liquid Funds</span>
                <span className="font-semibold text-[#0D9488]">{formatINR(overview.safeToSpend.availableFunds)}</span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>− Unpaid Upcoming Bills</span>
                <span>{formatINR(overview.safeToSpend.upcomingBills)}</span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>− Remaining Essential Budgets</span>
                <span>{formatINR(overview.safeToSpend.remainingEssentialExpenses)}</span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>− Planned EMI Commitments</span>
                <span>{formatINR(overview.safeToSpend.plannedEmiCommitments)}</span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>− Planned Savings Contributions</span>
                <span>{formatINR(overview.safeToSpend.plannedSavingsContributions)}</span>
              </div>
              <div className="pt-2 border-t border-slate-200 flex justify-between font-bold text-base">
                <span>= Safe-to-Spend</span>
                <span className="text-[#6D28D9]">{formatINR(overview.safeToSpend.safeToSpend)}</span>
              </div>
            </div>
            <ul className="text-xs text-slate-500 space-y-1 list-disc pl-4">
              {overview.safeToSpend.notes.map((n, i) => (
                <li key={i}>{n}</li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {/* Financial Health Score Modal */}
      {showScoreModal && overview && (
        <div className="fixed inset-0 bg-slate-900/40 z-50 flex items-center justify-center p-4">
          <div className="finora-card max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#0F172A]">FINORA Financial Health Score</h3>
              <button onClick={() => setShowScoreModal(false)} className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-xl p-2.5">
              {overview.healthScore.disclaimer}
            </p>
            <div className="space-y-2.5">
              {overview.healthScore.factors.map((f) => (
                <div key={f.name} className="text-xs space-y-1">
                  <div className="flex justify-between font-semibold">
                    <span>{f.name}</span>
                    <span className="text-[#6D28D9]">
                      {f.score} / {f.maxScore}
                    </span>
                  </div>
                  <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#0D9488]"
                      style={{ width: `${(f.score / f.maxScore) * 100}%` }}
                    />
                  </div>
                  <p className="text-[11px] text-slate-500">{f.detail}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
