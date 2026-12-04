import React, { useEffect, useState } from 'react';
import { CalendarDays, CheckCircle, Landmark, Plus, Receipt, Trash2 } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { formatINR } from '../../shared/finance';
import type { Bill, Loan } from '../../shared/types';

export const PaymentsView: React.FC = () => {
  const [bills, setBills] = useState<Bill[]>([]);
  const [loans, setLoans] = useState<Loan[]>([]);
  const [events, setEvents] = useState<Array<{ event_id: string; title: string; event_type: string; amount: string; event_date: string; source: string }>>([]);

  const [billForm, setBillForm] = useState({ bill_name: '', amount: '', due_date: '', frequency: 'monthly', is_essential: true });
  const [loanForm, setLoanForm] = useState({ loan_name: '', loan_type: 'Education', principal_amount: '', interest_rate: '8.5', emi_amount: '', start_date: new Date().toISOString().slice(0, 10) });
  const [payAmounts, setPayAmounts] = useState<Record<string, string>>({});
  const [calForm, setCalForm] = useState({ title: '', event_type: 'Reminder', amount: '', event_date: '' });

  async function load() {
    const [b, l, ev] = await Promise.all([
      apiRequest<Bill[]>('/bills'),
      apiRequest<Loan[]>('/loans'),
      apiRequest<Array<{ event_id: string; title: string; event_type: string; amount: string; event_date: string; source: string }>>('/calendar'),
    ]);
    setBills(b);
    setLoans(l);
    setEvents(ev);
  }

  useEffect(() => {
    load();
  }, []);

  async function addBill(e: React.FormEvent) {
    e.preventDefault();
    await apiRequest('/bills', { method: 'POST', body: JSON.stringify(billForm) });
    setBillForm({ bill_name: '', amount: '', due_date: '', frequency: 'monthly', is_essential: true });
    load();
  }

  async function markBillPaid(id: string) {
    await apiRequest(`/bills/${id}`, { method: 'PUT', body: JSON.stringify({ status: 'Paid' }) });
    load();
  }

  async function addLoan(e: React.FormEvent) {
    e.preventDefault();
    await apiRequest('/loans', { method: 'POST', body: JSON.stringify(loanForm) });
    setLoanForm({ loan_name: '', loan_type: 'Education', principal_amount: '', interest_rate: '8.5', emi_amount: '', start_date: new Date().toISOString().slice(0, 10) });
    load();
  }

  async function recordLoanPayment(loanId: string, defaultEmi: string) {
    const amt = payAmounts[loanId] || defaultEmi;
    if (!amt || Number(amt) <= 0) return;
    await apiRequest(`/loans/${loanId}/payments`, {
      method: 'POST',
      body: JSON.stringify({ amount: amt, payment_date: new Date().toISOString().slice(0, 10) }),
    });
    setPayAmounts({ ...payAmounts, [loanId]: '' });
    load();
  }

  async function addCalEvent(e: React.FormEvent) {
    e.preventDefault();
    await apiRequest('/calendar', { method: 'POST', body: JSON.stringify(calForm) });
    setCalForm({ title: '', event_type: 'Reminder', amount: '', event_date: '' });
    load();
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-[#0F172A]">Bills, Subscriptions, Loans &amp; Financial Calendar</h2>
        <p className="text-xs text-slate-500">Manage recurring obligations, track reducing-balance loan payments, and view upcoming dates.</p>
      </div>

      {/* Bills */}
      <div className="finora-card p-5 space-y-4">
        <h3 className="text-base font-bold flex items-center gap-2 text-[#6D28D9]">
          <Receipt className="w-5 h-5" /> Bills &amp; Subscriptions
        </h3>
        <form onSubmit={addBill} className="grid grid-cols-1 sm:grid-cols-5 gap-2">
          <input required placeholder="Bill / Subscription" value={billForm.bill_name} onChange={(e) => setBillForm({ ...billForm, bill_name: e.target.value })} className="px-3 py-2 rounded-xl border border-slate-200 text-xs" />
          <input required type="number" min="1" placeholder="Amount ₹" value={billForm.amount} onChange={(e) => setBillForm({ ...billForm, amount: e.target.value })} className="px-3 py-2 rounded-xl border border-slate-200 text-xs" />
          <input required type="date" value={billForm.due_date} onChange={(e) => setBillForm({ ...billForm, due_date: e.target.value })} className="px-3 py-2 rounded-xl border border-slate-200 text-xs" />
          <select value={billForm.frequency} onChange={(e) => setBillForm({ ...billForm, frequency: e.target.value })} className="px-3 py-2 rounded-xl border border-slate-200 text-xs bg-white">
            <option value="monthly">Monthly</option>
            <option value="quarterly">Quarterly</option>
            <option value="yearly">Yearly</option>
            <option value="one_time">One-time</option>
          </select>
          <button className="px-3 py-2 rounded-xl bg-[#6D28D9] text-white text-xs font-semibold inline-flex items-center justify-center gap-1">
            <Plus className="w-3.5 h-3.5" /> Confirm &amp; Add Bill
          </button>
        </form>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {bills.map((b) => (
            <div key={b.bill_id} className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between">
              <div>
                <p className="font-bold text-sm">{b.bill_name}</p>
                <p className="text-xs text-slate-500">Due {b.due_date} • {b.frequency}</p>
                <p className="text-sm font-bold text-[#0F172A] mt-1">{formatINR(b.amount)}</p>
              </div>
              <div className="flex flex-col items-end gap-1.5">
                <span className={`text-[10px] px-2 py-0.5 rounded-full font-semibold ${b.status === 'Paid' ? 'bg-emerald-100 text-emerald-700' : 'bg-[#EDE9FE] text-[#6D28D9]'}`}>
                  {b.status}
                </span>
                {b.status !== 'Paid' && (
                  <button onClick={() => markBillPaid(b.bill_id)} className="text-xs text-[#0D9488] font-semibold inline-flex items-center gap-1 hover:underline">
                    <CheckCircle className="w-3.5 h-3.5" /> Mark Paid
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Loans */}
      <div className="finora-card p-5 space-y-4">
        <h3 className="text-base font-bold flex items-center gap-2 text-[#6D28D9]">
          <Landmark className="w-5 h-5" /> Loans &amp; Debt Management
        </h3>
        <form onSubmit={addLoan} className="grid grid-cols-1 sm:grid-cols-6 gap-2">
          <input required placeholder="Loan Name" value={loanForm.loan_name} onChange={(e) => setLoanForm({ ...loanForm, loan_name: e.target.value })} className="px-3 py-2 rounded-xl border border-slate-200 text-xs" />
          <select value={loanForm.loan_type} onChange={(e) => setLoanForm({ ...loanForm, loan_type: e.target.value })} className="px-3 py-2 rounded-xl border border-slate-200 text-xs bg-white">
            {['Education', 'Personal', 'Home', 'Vehicle', 'Credit Card', 'Family Borrowing', 'Personal Lending'].map((lt) => (
              <option key={lt} value={lt}>{lt}</option>
            ))}
          </select>
          <input required type="number" min="1" placeholder="Principal ₹" value={loanForm.principal_amount} onChange={(e) => setLoanForm({ ...loanForm, principal_amount: e.target.value })} className="px-3 py-2 rounded-xl border border-slate-200 text-xs" />
          <input required type="number" step="0.1" placeholder="Rate %" value={loanForm.interest_rate} onChange={(e) => setLoanForm({ ...loanForm, interest_rate: e.target.value })} className="px-3 py-2 rounded-xl border border-slate-200 text-xs" />
          <input required type="number" min="0" placeholder="EMI ₹" value={loanForm.emi_amount} onChange={(e) => setLoanForm({ ...loanForm, emi_amount: e.target.value })} className="px-3 py-2 rounded-xl border border-slate-200 text-xs" />
          <button className="px-3 py-2 rounded-xl bg-[#6D28D9] text-white text-xs font-semibold">Add Loan</button>
        </form>

        <div className="space-y-3">
          {loans.map((l) => (
            <div key={l.loan_id} className="p-4 rounded-xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <p className="font-bold text-sm">{l.loan_name} <span className="text-xs font-normal text-slate-500">({l.loan_type} • {l.interest_rate}% p.a.)</span></p>
                <p className="text-xs text-slate-600 mt-0.5">
                  Outstanding: <strong className="text-[#6D28D9]">{formatINR(l.outstanding_balance)}</strong> of {formatINR(l.principal_amount)} • EMI: {formatINR(l.emi_amount)}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  placeholder={l.emi_amount}
                  value={payAmounts[l.loan_id] || ''}
                  onChange={(e) => setPayAmounts({ ...payAmounts, [l.loan_id]: e.target.value })}
                  className="w-28 px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs bg-white"
                />
                <button
                  onClick={() => recordLoanPayment(l.loan_id, l.emi_amount)}
                  className="px-3 py-1.5 rounded-lg bg-[#0D9488] text-white text-xs font-semibold"
                >
                  Record Payment
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Financial Calendar */}
      <div className="finora-card p-5 space-y-4">
        <h3 className="text-base font-bold flex items-center gap-2 text-[#6D28D9]">
          <CalendarDays className="w-5 h-5" /> Financial Calendar
        </h3>
        <form onSubmit={addCalEvent} className="grid grid-cols-1 sm:grid-cols-4 gap-2">
          <input required placeholder="Event Title" value={calForm.title} onChange={(e) => setCalForm({ ...calForm, title: e.target.value })} className="px-3 py-2 rounded-xl border border-slate-200 text-xs" />
          <select value={calForm.event_type} onChange={(e) => setCalForm({ ...calForm, event_type: e.target.value })} className="px-3 py-2 rounded-xl border border-slate-200 text-xs bg-white">
            <option value="Income">Income Date</option>
            <option value="EMI">EMI Date</option>
            <option value="Savings">Savings Contribution</option>
            <option value="Reminder">Reminder</option>
          </select>
          <input required type="date" value={calForm.event_date} onChange={(e) => setCalForm({ ...calForm, event_date: e.target.value })} className="px-3 py-2 rounded-xl border border-slate-200 text-xs" />
          <button className="px-3 py-2 rounded-xl bg-[#6D28D9] text-white text-xs font-semibold">Add Event</button>
        </form>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
          {events.map((ev) => (
            <div key={`${ev.source}-${ev.event_id}`} className="p-3 rounded-xl border border-slate-200 flex items-center justify-between text-xs">
              <div>
                <p className="font-bold text-[#0F172A]">{ev.title}</p>
                <p className="text-slate-500">{ev.event_date} • {ev.event_type}</p>
              </div>
              <div className="flex items-center gap-2">
                {Number(ev.amount) > 0 && <span className="font-bold text-[#6D28D9]">{formatINR(ev.amount)}</span>}
                {ev.source === 'custom' && (
                  <button
                    onClick={async () => {
                      await apiRequest(`/calendar/${ev.event_id}`, { method: 'DELETE' });
                      load();
                    }}
                    className="text-slate-400 hover:text-rose-600"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
