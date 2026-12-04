import React, { useState } from 'react';
import { ArrowRight, CheckCircle2, PlayCircle, Sparkles } from 'lucide-react';
import { apiRequest } from '../lib/api';
import type { FinancialCategory, UserProfile } from '../../shared/types';

interface Props {
  profile: UserProfile;
  onCompleted: () => void;
}

const STEPS = [
  {
    title: 'Plan Your Money',
    desc: 'Set category budgets, track upcoming bills & EMIs, and know your exact Safe-to-Spend balance.',
  },
  {
    title: 'Track & Categorise Effortlessly',
    desc: 'Upload CSV, Excel, or PDF bank statements and sort transactions with drag-and-drop cards.',
  },
  {
    title: 'Simulate & Grow',
    desc: 'Build your Emergency Fund, track Net Worth, ask FINORABOT, and run What-If life simulations.',
  },
];

export const OnboardingWizard: React.FC<Props> = ({ profile, onCompleted }) => {
  const [occupation, setOccupation] = useState(profile.occupation || '');
  const [incomeFreq, setIncomeFreq] = useState<UserProfile['income_frequency']>(
    profile.income_frequency || 'monthly'
  );
  const [category, setCategory] = useState<FinancialCategory>(profile.financial_category);
  const [startingBalance, setStartingBalance] = useState('');
  const [saving, setSaving] = useState(false);

  async function handleFinish(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await apiRequest('/profile/category', {
        method: 'PUT',
        body: JSON.stringify({ financial_category: category }),
      });
      await apiRequest('/profile', {
        method: 'PUT',
        body: JSON.stringify({
          occupation,
          income_frequency: incomeFreq,
          onboarding_completed: true,
        }),
      });
      if (startingBalance && Number(startingBalance) > 0) {
        await apiRequest('/wealth/assets', {
          method: 'POST',
          body: JSON.stringify({
            asset_name: 'Primary Bank / Cash Balance',
            asset_type: 'Bank Balance',
            recorded_value: startingBalance,
            valuation_date: new Date().toISOString().slice(0, 10),
          }),
        });
      }
      onCompleted();
    } finally {
      setSaving(false);
    }
  }

  async function handleSkip() {
    await apiRequest('/profile', {
      method: 'PUT',
      body: JSON.stringify({ onboarding_completed: true }),
    });
    onCompleted();
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
      <div className="finora-card max-w-2xl w-full p-6 sm:p-8 space-y-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#6D28D9] bg-[#EDE9FE] px-2.5 py-1 rounded-full">
              <Sparkles className="w-3.5 h-3.5" /> Welcome to FINORA
            </span>
            <h2 className="text-2xl font-extrabold text-[#0F172A] mt-2">
              Quick Financial Profile Setup
            </h2>
            <p className="text-xs text-slate-600 mt-1">
              Personalise your dashboard in 30 seconds — you can change any of this later in Settings.
            </p>
          </div>
          <button
            type="button"
            onClick={handleSkip}
            className="text-xs font-semibold text-slate-500 hover:text-[#6D28D9]"
          >
            Skip tour
          </button>
        </div>

        {/* Interactive 3-step product intro */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {STEPS.map((s, i) => (
            <div key={s.title} className="p-3.5 rounded-xl bg-[#EDE9FE]/40 border border-[#6D28D9]/15 space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-bold text-[#6D28D9]">
                <PlayCircle className="w-4 h-4" /> Step {i + 1}
              </div>
              <p className="text-xs font-bold text-[#0F172A]">{s.title}</p>
              <p className="text-[11px] text-slate-600 leading-relaxed">{s.desc}</p>
            </div>
          ))}
        </div>

        <form onSubmit={handleFinish} className="space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="font-semibold text-slate-700">Financial Category</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as FinancialCategory)}
                className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 bg-white"
              >
                <option value="Student">Student</option>
                <option value="Entrepreneur">Entrepreneur</option>
                <option value="Employee">Employee</option>
                <option value="Household">Household</option>
              </select>
            </div>
            <div>
              <label className="font-semibold text-slate-700">Income Frequency</label>
              <select
                value={incomeFreq}
                onChange={(e) => setIncomeFreq(e.target.value as UserProfile['income_frequency'])}
                className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 bg-white"
              >
                <option value="monthly">Monthly Salary / Allowance</option>
                <option value="weekly">Weekly</option>
                <option value="irregular">Irregular / Freelance / Business</option>
                <option value="allowance">Pocket Money / Scholarship</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="font-semibold text-slate-700">Occupation / Role (optional)</label>
              <input
                value={occupation}
                onChange={(e) => setOccupation(e.target.value)}
                placeholder="e.g., B.Tech Student, Designer, Manager"
                className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200"
              />
            </div>
            <div>
              <label className="font-semibold text-slate-700">Current Liquid Bank/Cash Balance (₹, optional)</label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={startingBalance}
                onChange={(e) => setStartingBalance(e.target.value)}
                placeholder="Used for Safe-to-Spend & Net Worth"
                className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200"
              />
            </div>
          </div>

          <div className="flex items-center justify-between pt-2">
            <span className="inline-flex items-center gap-1 text-[11px] text-[#0D9488] font-medium">
              <CheckCircle2 className="w-3.5 h-3.5" /> No bank passwords or PINs required
            </span>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white font-semibold"
            >
              {saving ? 'Saving...' : 'Launch My FINORA Dashboard'}
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
