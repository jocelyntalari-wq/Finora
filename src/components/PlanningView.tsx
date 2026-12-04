import React, { useEffect, useState } from 'react';
import { ArrowRightCircle, Heart, PiggyBank, Plus, ShieldAlert, Target, Trash2 } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { calculateGoalProgress, formatINR } from '../../shared/finance';
import type { Budget, Category, Goal, WishlistItem } from '../../shared/types';

export const PlanningView: React.FC = () => {
  const [budgets, setBudgets] = useState<Array<Budget & { exceeded_threshold?: boolean }>>([]);
  const [goals, setGoals] = useState<Goal[]>([]);
  const [wishlist, setWishlist] = useState<WishlistItem[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [emergency, setEmergency] = useState<{ target_amount: string; current_amount: string; history: Array<{ entry_id: string; entry_type: string; amount: string; note: string; created_at: string }> }>({
    target_amount: '150000',
    current_amount: '0',
    history: [],
  });

  // Forms
  const [bForm, setBForm] = useState({ budget_name: '', category_id: 'cat-food', budget_amount: '', alert_threshold: '80' });
  const [gForm, setGForm] = useState({ goal_name: '', target_amount: '', target_date: '', priority: 'high' });
  const [wForm, setWForm] = useState({ item_name: '', price: '', description: '', image_url: '' });
  const [emgInput, setEmgInput] = useState('');
  const [emgNote, setEmgNote] = useState('');
  const [emgTargetInput, setEmgTargetInput] = useState('');
  const [contribAmounts, setContribAmounts] = useState<Record<string, string>>({});

  async function load() {
    const [b, g, w, e, cats] = await Promise.all([
      apiRequest<Array<Budget & { exceeded_threshold?: boolean }>>('/budgets'),
      apiRequest<Goal[]>('/goals'),
      apiRequest<WishlistItem[]>('/wishlist'),
      apiRequest<{ target_amount: string; current_amount: string; history: Array<{ entry_id: string; entry_type: string; amount: string; note: string; created_at: string }> }>('/emergency'),
      apiRequest<Category[]>('/categories'),
    ]);
    setBudgets(b);
    setGoals(g);
    setWishlist(w);
    setEmergency(e);
    setEmgTargetInput(e.target_amount);
    setCategories(cats);
  }

  useEffect(() => {
    load();
  }, []);

  async function addBudget(e: React.FormEvent) {
    e.preventDefault();
    const now = new Date();
    const start = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
    const end = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-28`;
    await apiRequest('/budgets', {
      method: 'POST',
      body: JSON.stringify({
        ...bForm,
        start_date: start,
        end_date: end,
        alert_threshold: Number(bForm.alert_threshold) || 80,
      }),
    });
    setBForm({ budget_name: '', category_id: 'cat-food', budget_amount: '', alert_threshold: '80' });
    load();
  }

  async function addGoal(e: React.FormEvent) {
    e.preventDefault();
    await apiRequest('/goals', { method: 'POST', body: JSON.stringify(gForm) });
    setGForm({ goal_name: '', target_amount: '', target_date: '', priority: 'high' });
    load();
  }

  async function contributeGoal(goalId: string, entryType: 'contribution' | 'withdrawal') {
    const amt = contribAmounts[goalId];
    if (!amt) return;
    await apiRequest(`/goals/${goalId}/contributions`, {
      method: 'POST',
      body: JSON.stringify({ amount: amt, entry_type: entryType }),
    });
    setContribAmounts({ ...contribAmounts, [goalId]: '' });
    load();
  }

  async function addWishlist(e: React.FormEvent) {
    e.preventDefault();
    await apiRequest('/wishlist', { method: 'POST', body: JSON.stringify(wForm) });
    setWForm({ item_name: '', price: '', description: '', image_url: '' });
    load();
  }

  async function convertWishlist(id: string) {
    await apiRequest(`/wishlist/${id}/convert`, { method: 'POST' });
    load();
  }

  async function updateEmergencyEntry(entryType: 'contribution' | 'withdrawal') {
    if (!emgInput) return;
    if (entryType === 'withdrawal' && !emgNote.trim()) {
      alert('Please provide a reason for the emergency fund withdrawal.');
      return;
    }
    await apiRequest('/emergency/entry', {
      method: 'POST',
      body: JSON.stringify({
        amount: emgInput,
        entry_type: entryType,
        note: emgNote.trim() || 'Contribution',
      }),
    });
    setEmgInput('');
    setEmgNote('');
    load();
  }

  async function saveEmergencyTarget() {
    if (!emgTargetInput) return;
    await apiRequest('/emergency', { method: 'PUT', body: JSON.stringify({ target_amount: emgTargetInput }) });
    load();
  }

  const emgPct = calculateGoalProgress(emergency.current_amount, emergency.target_amount);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-[#0F172A]">Budgets, Goals, Wishlist &amp; Emergency Fund</h2>
        <p className="text-xs text-slate-500">Set category limits, track long-term goals, convert wishlist items, and build your safety net.</p>
      </div>

      {/* Budgets */}
      <div className="finora-card p-5 space-y-4">
        <h3 className="text-base font-bold flex items-center gap-2 text-[#6D28D9]">
          <PiggyBank className="w-5 h-5" /> Category Budgets
        </h3>
        <form onSubmit={addBudget} className="grid grid-cols-1 sm:grid-cols-5 gap-2">
          <input
            required
            placeholder="Budget Name"
            value={bForm.budget_name}
            onChange={(e) => setBForm({ ...bForm, budget_name: e.target.value })}
            className="px-3 py-2 rounded-xl border border-slate-200 text-xs"
          />
          <select
            value={bForm.category_id}
            onChange={(e) => setBForm({ ...bForm, category_id: e.target.value })}
            className="px-3 py-2 rounded-xl border border-slate-200 text-xs bg-white"
          >
            {categories.map((c) => (
              <option key={c.category_id} value={c.category_id}>
                {c.category_name}
              </option>
            ))}
          </select>
          <input
            required
            type="number"
            min="1"
            placeholder="Limit (₹)"
            value={bForm.budget_amount}
            onChange={(e) => setBForm({ ...bForm, budget_amount: e.target.value })}
            className="px-3 py-2 rounded-xl border border-slate-200 text-xs"
          />
          <input
            type="number"
            min="10"
            max="100"
            placeholder="Alert %"
            value={bForm.alert_threshold}
            onChange={(e) => setBForm({ ...bForm, alert_threshold: e.target.value })}
            className="px-3 py-2 rounded-xl border border-slate-200 text-xs"
          />
          <button className="px-3 py-2 rounded-xl bg-[#6D28D9] text-white text-xs font-semibold inline-flex items-center justify-center gap-1">
            <Plus className="w-3.5 h-3.5" /> Add Budget
          </button>
        </form>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {budgets.map((b) => (
            <div key={b.budget_id} className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
              <div className="flex justify-between items-start">
                <div>
                  <p className="font-bold text-sm">{b.budget_name}</p>
                  <p className="text-xs text-slate-500">{b.category_name}</p>
                </div>
                <button
                  onClick={async () => {
                    await apiRequest(`/budgets/${b.budget_id}`, { method: 'DELETE' });
                    load();
                  }}
                  className="text-slate-400 hover:text-rose-600"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
              <div className="h-2 bg-slate-200 rounded-full overflow-hidden">
                <div
                  className={`h-full rounded-full ${b.exceeded_threshold ? 'bg-rose-500' : 'bg-[#0D9488]'}`}
                  style={{ width: `${Math.min(100, b.percent_used || 0)}%` }}
                />
              </div>
              <div className="flex justify-between text-xs">
                <span>
                  Spent: <strong>{formatINR(b.spent_amount || 0)}</strong> ({b.percent_used || 0}%)
                </span>
                <span>
                  Remaining: <strong className={Number(b.remaining_amount) < 0 ? 'text-rose-600' : 'text-[#0D9488]'}>{formatINR(b.remaining_amount || 0)}</strong>
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Goals + Emergency Fund */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 finora-card p-5 space-y-4">
          <h3 className="text-base font-bold flex items-center gap-2 text-[#6D28D9]">
            <Target className="w-5 h-5" /> Financial Goals
          </h3>
          <form onSubmit={addGoal} className="grid grid-cols-1 sm:grid-cols-4 gap-2">
            <input
              required
              placeholder="Goal Name"
              value={gForm.goal_name}
              onChange={(e) => setGForm({ ...gForm, goal_name: e.target.value })}
              className="px-3 py-2 rounded-xl border border-slate-200 text-xs"
            />
            <input
              required
              type="number"
              min="1"
              placeholder="Target ₹"
              value={gForm.target_amount}
              onChange={(e) => setGForm({ ...gForm, target_amount: e.target.value })}
              className="px-3 py-2 rounded-xl border border-slate-200 text-xs"
            />
            <input
              required
              type="date"
              value={gForm.target_date}
              onChange={(e) => setGForm({ ...gForm, target_date: e.target.value })}
              className="px-3 py-2 rounded-xl border border-slate-200 text-xs"
            />
            <button className="px-3 py-2 rounded-xl bg-[#6D28D9] text-white text-xs font-semibold">
              Add Goal
            </button>
          </form>

          <div className="space-y-3">
            {goals.map((g) => (
              <div key={g.goal_id} className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="font-bold text-sm">{g.goal_name}</p>
                    <p className="text-xs text-slate-500">
                      Target: {formatINR(g.target_amount)} • Due {g.target_date} • Status: {g.status}
                    </p>
                  </div>
                  <span className="text-sm font-extrabold text-[#6D28D9]">{g.progress_percent ?? 0}%</span>
                </div>
                <div className="h-2 bg-slate-200 rounded-full overflow-hidden">
                  <div className="h-full bg-[#6D28D9]" style={{ width: `${Math.min(100, g.progress_percent ?? 0)}%` }} />
                </div>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <input
                    type="number"
                    min="1"
                    placeholder="Amount ₹"
                    value={contribAmounts[g.goal_id] || ''}
                    onChange={(e) => setContribAmounts({ ...contribAmounts, [g.goal_id]: e.target.value })}
                    className="w-28 px-2.5 py-1 rounded-lg border border-slate-200 text-xs bg-white"
                  />
                  <button
                    onClick={() => contributeGoal(g.goal_id, 'contribution')}
                    className="px-2.5 py-1 rounded-lg bg-[#0D9488] text-white text-xs font-semibold"
                  >
                    + Contribute
                  </button>
                  <button
                    onClick={() => contributeGoal(g.goal_id, 'withdrawal')}
                    className="px-2.5 py-1 rounded-lg border border-slate-300 text-xs font-semibold"
                  >
                    − Withdraw
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Emergency Fund */}
        <div className="lg:col-span-5 finora-card p-5 space-y-4">
          <h3 className="text-base font-bold flex items-center gap-2 text-[#0D9488]">
            <ShieldAlert className="w-5 h-5" /> Emergency Fund
          </h3>
          <div className="p-4 rounded-xl bg-[#F0FDFA] border border-[#0D9488]/30 space-y-2">
            <div className="flex justify-between text-sm font-bold">
              <span>Current: {formatINR(emergency.current_amount)}</span>
              <span className="text-[#0D9488]">{emgPct}%</span>
            </div>
            <div className="h-2.5 bg-white rounded-full overflow-hidden">
              <div className="h-full bg-[#0D9488]" style={{ width: `${emgPct}%` }} />
            </div>
            <p className="text-xs text-slate-600">Target: {formatINR(emergency.target_amount)}</p>
          </div>

          <div className="flex gap-2">
            <input
              type="number"
              value={emgTargetInput}
              onChange={(e) => setEmgTargetInput(e.target.value)}
              placeholder="Target ₹"
              className="flex-1 px-3 py-1.5 rounded-xl border border-slate-200 text-xs"
            />
            <button onClick={saveEmergencyTarget} className="px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold">
              Update Target
            </button>
          </div>

          <div className="space-y-2">
            <div className="flex gap-2">
              <input
                type="number"
                value={emgInput}
                onChange={(e) => setEmgInput(e.target.value)}
                placeholder="Amount ₹"
                className="flex-1 px-3 py-1.5 rounded-xl border border-slate-200 text-xs"
              />
              <button onClick={() => updateEmergencyEntry('contribution')} className="px-3 py-1.5 rounded-xl bg-[#0D9488] text-white text-xs font-semibold">
                Add
              </button>
              <button onClick={() => updateEmergencyEntry('withdrawal')} className="px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold">
                Withdraw
              </button>
            </div>
            <input
              type="text"
              value={emgNote}
              onChange={(e) => setEmgNote(e.target.value)}
              placeholder="Reason / Note (required for withdrawals)"
              className="w-full px-3 py-1.5 rounded-xl border border-slate-200 text-xs"
            />
          </div>

          <div className="space-y-1 max-h-40 overflow-y-auto text-xs">
            {emergency.history.map((h) => (
              <div key={h.entry_id} className="flex justify-between py-1 border-b border-slate-100">
                <span className="capitalize text-slate-600">{h.entry_type}{h.note ? ` — ${h.note}` : ''}</span>
                <span className="font-semibold">{formatINR(h.amount)}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Wishlist */}
      <div className="finora-card p-5 space-y-4">
        <h3 className="text-base font-bold flex items-center gap-2 text-[#6D28D9]">
          <Heart className="w-5 h-5" /> Wishlist
        </h3>
        <form onSubmit={addWishlist} className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <input
            required
            placeholder="Item Name (e.g., MacBook Air, iPhone)"
            value={wForm.item_name}
            onChange={(e) => setWForm({ ...wForm, item_name: e.target.value })}
            className="px-3 py-2 rounded-xl border border-slate-200 text-xs"
          />
          <input
            required
            type="number"
            min="1"
            placeholder="Price ₹"
            value={wForm.price}
            onChange={(e) => setWForm({ ...wForm, price: e.target.value })}
            className="px-3 py-2 rounded-xl border border-slate-200 text-xs"
          />
          <input
            placeholder="Description (optional)"
            value={wForm.description}
            onChange={(e) => setWForm({ ...wForm, description: e.target.value })}
            className="px-3 py-2 rounded-xl border border-slate-200 text-xs"
          />
          <div className="flex gap-2">
            <input
              type="url"
              placeholder="Image URL (optional, for preview)"
              value={wForm.image_url}
              onChange={(e) => setWForm({ ...wForm, image_url: e.target.value })}
              className="flex-1 px-3 py-2 rounded-xl border border-slate-200 text-xs"
            />
            <button className="px-3 py-2 rounded-xl bg-[#6D28D9] text-white text-xs font-semibold whitespace-nowrap">
              Add to Wishlist
            </button>
          </div>
        </form>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {wishlist.map((w) => (
            <div key={w.wishlist_id} className="rounded-xl border border-slate-200 overflow-hidden flex flex-col">
              {w.image_path && (
                <img
                  src={w.image_path}
                  alt={w.item_name}
                  className="w-full h-32 object-cover bg-slate-100"
                  onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }}
                />
              )}
              <div className="p-3.5 flex flex-col justify-between gap-2 flex-1">
              <div>
                <div className="flex justify-between">
                  <p className="font-bold text-sm">{w.item_name}</p>
                  <span className="font-bold text-sm text-[#6D28D9]">{formatINR(w.price)}</span>
                </div>
                <p className="text-xs text-slate-500 mt-0.5">{w.description}</p>
              </div>
              <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-xs">
                <span className="px-2 py-0.5 rounded-full bg-slate-100 font-medium">{w.status}</span>
                {w.status === 'wanted' && (
                  <button
                    onClick={() => convertWishlist(w.wishlist_id)}
                    className="inline-flex items-center gap-1 text-[#0D9488] font-semibold hover:underline"
                  >
                    <ArrowRightCircle className="w-3.5 h-3.5" /> Convert to Goal
                  </button>
                )}
              </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
