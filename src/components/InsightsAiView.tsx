import React, { useEffect, useState } from 'react';
import { Bot, BrainCircuit, Send, Sliders, TrendingUp } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { formatINR } from '../../shared/finance';

interface InsightsResponse {
  behaviour: { label: string; insight: string; disclaimer: string };
  incomePrediction: {
    status: 'available' | 'insufficient_data';
    predictedNextMonth: string | null;
    confidence: string | null;
    assumptions: string[];
  };
  lifestyleInflation: {
    status: 'available' | 'insufficient_data';
    incomeGrowthPct: number | null;
    expenseGrowthPct: number | null;
    detected: boolean;
    insight: string;
  };
  survival: {
    monthsCovered: number | null;
    avgMonthlyEssential: string;
    statusMessage: string;
  };
}

export const InsightsAiView: React.FC<{ onNavigate?: (tab: string) => void }> = ({ onNavigate }) => {
  const [messages, setMessages] = useState<Array<{ role: string; content: string }>>([]);
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [insights, setInsights] = useState<InsightsResponse | null>(null);

  const [simForm, setSimForm] = useState({
    scenarioType: 'Salary Increase',
    monthlyIncomeDelta: '15000',
    monthlyExpenseDelta: '3000',
    oneTimeCost: '0',
    newLoanPrincipal: '0',
    newLoanMonthlyEmi: '0',
    monthsHorizon: 12,
  });
  const [simResult, setSimResult] = useState<{
    isSimulation: boolean;
    note: string;
    baseline: { monthlyIncome: string; monthlyExpenses: string; monthlyNetSavings: string; netWorth: string };
    simulated: { monthlyIncome: string; monthlyExpenses: string; monthlyNetSavings: string; projectedNetWorthAfterHorizon: string };
  } | null>(null);

  async function load() {
    const [hist, ins] = await Promise.all([
      apiRequest<Array<{ role: string; content: string }>>('/ai/history'),
      apiRequest<InsightsResponse>('/ai/insights', { method: 'POST' }),
    ]);
    setMessages(hist);
    setInsights(ins);
  }

  useEffect(() => {
    load();
  }, []);

  async function askBot(e: React.FormEvent) {
    e.preventDefault();
    if (!question.trim()) return;
    const q = question;
    setQuestion('');
    setAsking(true);
    setMessages((m) => [...m, { role: 'user', content: q }]);
    try {
      const res = await apiRequest<{ answer: string }>('/ai/chat', {
        method: 'POST',
        body: JSON.stringify({ question: q }),
      });
      setMessages((m) => [...m, { role: 'assistant', content: res.answer }]);
    } finally {
      setAsking(false);
    }
  }

  async function runSim(e: React.FormEvent) {
    e.preventDefault();
    const res = await apiRequest<typeof simResult>('/ai/simulate', {
      method: 'POST',
      body: JSON.stringify(simForm),
    });
    setSimResult(res);
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-[#0F172A]">FINORABOT AI Assistant, Behavioural Insights &amp; What-If Simulator</h2>
        <p className="text-xs text-slate-500">
          AI responses use only your authorised FINORA data and clearly distinguish deterministic records from estimates.
        </p>
      </div>

      {/* Analytics Cards: Behaviour, Income Prediction, Lifestyle Inflation, Survival */}
      {insights && (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
          <div className="finora-card p-4 space-y-1.5">
            <span className="text-xs font-bold text-[#6D28D9] flex items-center gap-1">
              <BrainCircuit className="w-4 h-4" /> Financial Behaviour
            </span>
            <p className="text-base font-bold">{insights.behaviour.label}</p>
            <p className="text-xs text-slate-600">{insights.behaviour.insight}</p>
            <p className="text-[10px] text-slate-400">{insights.behaviour.disclaimer}</p>
          </div>

          <div className="finora-card p-4 space-y-1.5">
            <span className="text-xs font-bold text-[#0D9488] flex items-center gap-1">
              <TrendingUp className="w-4 h-4" /> Income Prediction
            </span>
            <p className="text-base font-bold">
              {insights.incomePrediction.predictedNextMonth
                ? `${formatINR(insights.incomePrediction.predictedNextMonth)} / mo`
                : 'Insufficient Data'}
            </p>
            {insights.incomePrediction.confidence && (
              <span className="inline-block text-[10px] px-2 py-0.5 rounded-full bg-[#F0FDFA] text-[#0D9488] font-semibold">
                Confidence: {insights.incomePrediction.confidence}
              </span>
            )}
            <p className="text-[11px] text-slate-600">{insights.incomePrediction.assumptions[0]}</p>
          </div>

          <div className="finora-card p-4 space-y-1.5">
            <span className="text-xs font-bold text-[#6D28D9]">Lifestyle Inflation</span>
            <p className="text-base font-bold">
              {insights.lifestyleInflation.status === 'available'
                ? insights.lifestyleInflation.detected
                  ? 'Detected'
                  : 'Aligned'
                : 'Insufficient Data'}
            </p>
            <p className="text-xs text-slate-600">{insights.lifestyleInflation.insight}</p>
          </div>

          <div className="finora-card p-4 space-y-1.5">
            <span className="text-xs font-bold text-[#0D9488]">Monthly Survival Calculator</span>
            <p className="text-base font-bold">
              {insights.survival.monthsCovered !== null
                ? `${insights.survival.monthsCovered} Months Covered`
                : 'Cannot Calculate'}
            </p>
            <p className="text-xs text-slate-600">{insights.survival.statusMessage}</p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* FINORABOT Chat */}
        <div className="lg:col-span-6 finora-card p-5 flex flex-col h-[460px]">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <h3 className="text-sm font-bold flex items-center gap-2 text-[#6D28D9]">
              <Bot className="w-5 h-5" /> FINORABOT Chat
            </h3>
            <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#EDE9FE] text-[#6D28D9] font-semibold">
              Authorised Data Only
            </span>
          </div>

          <div className="flex-1 overflow-y-auto py-3 space-y-3 text-xs">
            {messages.length === 0 && (
              <div className="text-slate-500 space-y-2 p-3 bg-slate-50 rounded-xl">
                <p className="font-semibold text-[#0F172A]">Try asking FINORABOT:</p>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    'How much did I spend this month?',
                    'What is my Safe-to-Spend?',
                    'Show upcoming bills',
                    'Explain my Health Score',
                  ].map((sample) => (
                    <button
                      key={sample}
                      onClick={() => setQuestion(sample)}
                      className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:border-[#6D28D9] text-left"
                    >
                      {sample}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {messages.map((m, idx) => (
              <div
                key={idx}
                className={`p-3 rounded-2xl whitespace-pre-wrap ${
                  m.role === 'user'
                    ? 'bg-[#6D28D9] text-white ml-8'
                    : 'bg-slate-100 text-[#0F172A] mr-8'
                }`}
              >
                {m.content}
              </div>
            ))}
            {asking && <div className="text-slate-400 italic">FINORABOT is checking your authorised records...</div>}
          </div>

          <form onSubmit={askBot} className="pt-3 border-t border-slate-100 flex gap-2">
            <input
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Ask about spending, bills, goals, Safe-to-Spend..."
              className="flex-1 px-3 py-2 rounded-xl border border-slate-200 text-xs"
            />
            <button
              disabled={asking}
              className="px-4 py-2 rounded-xl bg-[#6D28D9] text-white text-xs font-semibold inline-flex items-center gap-1"
            >
              <Send className="w-3.5 h-3.5" /> Ask
            </button>
          </form>
          {onNavigate && (
            <div className="pt-2 flex flex-wrap gap-2 text-[11px]">
              <button
                type="button"
                onClick={() => onNavigate('planning')}
                className="px-2.5 py-1 rounded-lg bg-[#EDE9FE] text-[#6D28D9] font-semibold hover:bg-[#DDD6FE]"
              >
                + Create Budget / Goal from Suggestion
              </button>
              <button
                type="button"
                onClick={() => onNavigate('payments')}
                className="px-2.5 py-1 rounded-lg bg-[#F0FDFA] text-[#0D9488] font-semibold"
              >
                Manage Upcoming Bills
              </button>
            </div>
          )}
        </div>

        {/* What-If Simulator */}
        <div className="lg:col-span-6 finora-card p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold flex items-center gap-2 text-[#0D9488]">
              <Sliders className="w-4 h-4" /> What-If Financial Simulator
            </h3>
            <span className="text-[11px] px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-semibold">
              Non-Mutating Sandbox
            </span>
          </div>

          <form onSubmit={runSim} className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div>
              <label className="font-semibold text-slate-600">Life Event Scenario</label>
              <select
                value={simForm.scenarioType}
                onChange={(e) => setSimForm({ ...simForm, scenarioType: e.target.value })}
                className="w-full mt-1 px-2.5 py-2 rounded-xl border bg-white"
              >
                {['Salary Increase', 'Job Loss', 'Marriage', 'Relocation', 'Business Creation', 'Vehicle Purchase', 'House Purchase', 'Education Loan'].map(
                  (sc) => (
                    <option key={sc} value={sc}>{sc}</option>
                  )
                )}
              </select>
            </div>
            <div>
              <label className="font-semibold text-slate-600">Horizon (Months)</label>
              <input
                type="number"
                min="1"
                max="60"
                value={simForm.monthsHorizon}
                onChange={(e) => setSimForm({ ...simForm, monthsHorizon: Number(e.target.value) })}
                className="w-full mt-1 px-2.5 py-2 rounded-xl border"
              />
            </div>
            <div>
              <label className="font-semibold text-slate-600">Monthly Income Change (₹)</label>
              <input
                type="number"
                value={simForm.monthlyIncomeDelta}
                onChange={(e) => setSimForm({ ...simForm, monthlyIncomeDelta: e.target.value })}
                className="w-full mt-1 px-2.5 py-2 rounded-xl border"
              />
            </div>
            <div>
              <label className="font-semibold text-slate-600">Monthly Expense Change (₹)</label>
              <input
                type="number"
                value={simForm.monthlyExpenseDelta}
                onChange={(e) => setSimForm({ ...simForm, monthlyExpenseDelta: e.target.value })}
                className="w-full mt-1 px-2.5 py-2 rounded-xl border"
              />
            </div>
            <div>
              <label className="font-semibold text-slate-600">One-Time Cost (₹)</label>
              <input
                type="number"
                value={simForm.oneTimeCost}
                onChange={(e) => setSimForm({ ...simForm, oneTimeCost: e.target.value })}
                className="w-full mt-1 px-2.5 py-2 rounded-xl border"
              />
            </div>
            <div>
              <label className="font-semibold text-slate-600">New Loan EMI / Month (₹)</label>
              <input
                type="number"
                value={simForm.newLoanMonthlyEmi}
                onChange={(e) => setSimForm({ ...simForm, newLoanMonthlyEmi: e.target.value })}
                className="w-full mt-1 px-2.5 py-2 rounded-xl border"
              />
            </div>
            <button className="sm:col-span-2 py-2.5 rounded-xl bg-[#0D9488] text-white font-semibold hover:bg-[#0F766E]">
              Run Simulation (Actual Records Unchanged)
            </button>
          </form>

          {simResult && (
            <div className="p-4 rounded-xl bg-[#F0FDFA] border border-[#0D9488]/30 space-y-2 text-xs">
              <p className="font-bold text-[#0D9488]">{simResult.note}</p>
              <div className="grid grid-cols-2 gap-3 pt-1">
                <div>
                  <p className="font-semibold text-slate-500">Current Baseline</p>
                  <p>Savings/mo: <strong>{formatINR(simResult.baseline.monthlyNetSavings)}</strong></p>
                  <p>Net Worth: <strong>{formatINR(simResult.baseline.netWorth)}</strong></p>
                </div>
                <div>
                  <p className="font-semibold text-[#6D28D9]">Simulated Projection</p>
                  <p>Savings/mo: <strong>{formatINR(simResult.simulated.monthlyNetSavings)}</strong></p>
                  <p>Projected Net Worth: <strong>{formatINR(simResult.simulated.projectedNetWorthAfterHorizon)}</strong></p>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
