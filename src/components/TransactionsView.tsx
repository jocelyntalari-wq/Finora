import React, { useEffect, useState } from 'react';
import { Edit2, Plus, Search, Trash2, X } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { formatINR } from '../../shared/finance';
import type { Category, Transaction, TransactionType } from '../../shared/types';

const TX_TYPES: TransactionType[] = [
  'Income',
  'Expense',
  'Internal Transfer',
  'Refund',
  'Loan Received',
  'Loan Repayment',
  'Savings Contribution',
  'Investment Contribution',
];

export const TransactionsView: React.FC = () => {
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [search, setSearch] = useState('');
  const [filterType, setFilterType] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<Transaction | null>(null);
  const [error, setError] = useState('');

  const [form, setForm] = useState({
    title: '',
    amount: '',
    transaction_type: 'Expense' as TransactionType,
    category_id: 'cat-food',
    transaction_date: new Date().toISOString().slice(0, 10),
    payment_method: 'UPI',
    description: '',
    notes: '',
  });

  async function load() {
    const params = new URLSearchParams();
    if (search.trim()) params.set('search', search.trim());
    if (filterType) params.set('type', filterType);
    const qs = params.toString() ? `?${params.toString()}` : '';
    const [txs, cats] = await Promise.all([
      apiRequest<Transaction[]>(`/transactions${qs}`),
      apiRequest<Category[]>('/categories'),
    ]);
    setTransactions(txs);
    setCategories(cats);
  }

  useEffect(() => {
    load();
  }, [search, filterType]);

  function openNew() {
    setEditing(null);
    setForm({
      title: '',
      amount: '',
      transaction_type: 'Expense',
      category_id: categories[0]?.category_id || 'cat-food',
      transaction_date: new Date().toISOString().slice(0, 10),
      payment_method: 'UPI',
      description: '',
      notes: '',
    });
    setError('');
    setShowForm(true);
  }

  function openEdit(tx: Transaction) {
    setEditing(tx);
    setForm({
      title: tx.title,
      amount: tx.amount,
      transaction_type: tx.transaction_type,
      category_id: tx.category_id || '',
      transaction_date: tx.transaction_date,
      payment_method: tx.payment_method,
      description: tx.description,
      notes: tx.notes,
    });
    setError('');
    setShowForm(true);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    try {
      if (editing) {
        await apiRequest(`/transactions/${editing.transaction_id}`, {
          method: 'PUT',
          body: JSON.stringify(form),
        });
      } else {
        await apiRequest('/transactions', {
          method: 'POST',
          body: JSON.stringify(form),
        });
      }
      setShowForm(false);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save transaction.');
    }
  }

  async function handleDelete(id: string) {
    if (!confirm('Delete this transaction? It will be excluded from all financial totals.')) return;
    await apiRequest(`/transactions/${id}`, { method: 'DELETE' });
    await load();
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-[#0F172A]">Transactions</h2>
          <p className="text-xs text-slate-500">
            Track Income, Expenses, Internal Transfers, Refunds, Loans &amp; Contributions with decimal precision.
          </p>
        </div>
        <button
          onClick={openNew}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#6D28D9] text-white text-sm font-semibold hover:bg-[#5B21B6]"
        >
          <Plus className="w-4 h-4" /> Add Transaction
        </button>
      </div>

      {/* Filters */}
      <div className="finora-card p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by title or description..."
            className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 text-sm"
          />
        </div>
        <select
          value={filterType}
          onChange={(e) => setFilterType(e.target.value)}
          className="px-3 py-2 rounded-xl border border-slate-200 text-sm bg-white"
        >
          <option value="">All Types</option>
          {TX_TYPES.map((tp) => (
            <option key={tp} value={tp}>
              {tp}
            </option>
          ))}
        </select>
      </div>

      {/* Table */}
      <div className="finora-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-500">
              <tr>
                <th className="py-3 px-4">Date</th>
                <th className="py-3 px-4">Title</th>
                <th className="py-3 px-4">Type</th>
                <th className="py-3 px-4">Category</th>
                <th className="py-3 px-4">Method</th>
                <th className="py-3 px-4 text-right">Amount (₹)</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {transactions.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-400">
                    No matching transactions found.
                  </td>
                </tr>
              ) : (
                transactions.map((tx) => (
                  <tr key={tx.transaction_id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 text-xs text-slate-500 whitespace-nowrap">{tx.transaction_date}</td>
                    <td className="py-3 px-4">
                      <p className="font-semibold text-[#0F172A]">{tx.title}</p>
                      {tx.description && <p className="text-xs text-slate-500">{tx.description}</p>}
                    </td>
                    <td className="py-3 px-4">
                      <span className="text-xs px-2 py-0.5 rounded-full bg-[#EDE9FE] text-[#6D28D9] font-medium">
                        {tx.transaction_type}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600">{tx.category_name || 'Uncategorised'}</td>
                    <td className="py-3 px-4 text-xs text-slate-500">{tx.payment_method}</td>
                    <td
                      className={`py-3 px-4 text-right font-bold whitespace-nowrap ${
                        tx.transaction_type === 'Income' || tx.transaction_type === 'Refund'
                          ? 'text-[#0D9488]'
                          : 'text-[#0F172A]'
                      }`}
                    >
                      {formatINR(tx.amount)}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <button
                        onClick={() => openEdit(tx)}
                        className="p-1.5 text-slate-500 hover:text-[#6D28D9]"
                        title="Edit"
                      >
                        <Edit2 className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => handleDelete(tx.transaction_id)}
                        className="p-1.5 text-slate-500 hover:text-rose-600"
                        title="Delete"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add/Edit Modal */}
      {showForm && (
        <div className="fixed inset-0 bg-slate-900/40 z-50 flex items-center justify-center p-4">
          <div className="finora-card max-w-lg w-full p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-bold">{editing ? 'Edit Transaction' : 'New Transaction'}</h3>
              <button onClick={() => setShowForm(false)} className="text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>
            {error && <div className="mb-3 p-2.5 rounded-xl bg-rose-50 text-rose-700 text-xs">{error}</div>}
            <form onSubmit={handleSave} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-semibold text-slate-600">Title</label>
                  <input
                    required
                    value={form.title}
                    onChange={(e) => setForm({ ...form, title: e.target.value })}
                    className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 text-sm"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-600">Amount (₹)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={form.amount}
                    onChange={(e) => setForm({ ...form, amount: e.target.value })}
                    className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-semibold text-slate-600">Type</label>
                  <select
                    value={form.transaction_type}
                    onChange={(e) => setForm({ ...form, transaction_type: e.target.value as TransactionType })}
                    className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 text-sm bg-white"
                  >
                    {TX_TYPES.map((tp) => (
                      <option key={tp} value={tp}>
                        {tp}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-600">Category</label>
                  <select
                    value={form.category_id}
                    onChange={(e) => setForm({ ...form, category_id: e.target.value })}
                    className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 text-sm bg-white"
                  >
                    <option value="">Uncategorised</option>
                    {categories.map((c) => (
                      <option key={c.category_id} value={c.category_id}>
                        {c.category_name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-semibold text-slate-600">Date</label>
                  <input
                    type="date"
                    required
                    value={form.transaction_date}
                    onChange={(e) => setForm({ ...form, transaction_date: e.target.value })}
                    className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 text-sm"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-600">Payment Method</label>
                  <select
                    value={form.payment_method}
                    onChange={(e) => setForm({ ...form, payment_method: e.target.value })}
                    className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 text-sm bg-white"
                  >
                    {['UPI', 'Bank Transfer', 'Debit Card', 'Credit Card', 'Cash', 'NetBanking', 'Auto-Debit'].map(
                      (m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      )
                    )}
                  </select>
                </div>
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-600">Description</label>
                <input
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 text-sm"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowForm(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-sm font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-[#6D28D9] text-white text-sm font-semibold hover:bg-[#5B21B6]"
                >
                  Save Transaction
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
