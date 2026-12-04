import React, { useEffect, useState } from 'react';
import { Camera, Home, Plus, Trash2, TrendingUp, Users, Wallet } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { formatINR } from '../../shared/finance';
import type { Asset, Household, Investment, Liability, SharedExpense } from '../../shared/types';

export const WealthHouseholdView: React.FC<{ mode: 'wealth' | 'household' }> = ({ mode }) => {
  // Wealth state
  const [assets, setAssets] = useState<Asset[]>([]);
  const [liabilities, setLiabilities] = useState<Liability[]>([]);
  const [netWorthSummary, setNetWorthSummary] = useState({ totalAssets: '0', totalLiabilities: '0', netWorth: '0' });
  const [investments, setInvestments] = useState<Array<Investment & { profit_loss?: string; profit_loss_percent?: number }>>([]);
  const [invNote, setInvNote] = useState('');

  const [assetForm, setAssetForm] = useState({ asset_name: '', asset_type: 'Bank Balance', recorded_value: '' });
  const [liabForm, setLiabForm] = useState({ liability_name: '', liability_type: 'Loan', outstanding_amount: '' });
  const [invForm, setInvForm] = useState({ instrument_name: '', investment_type: 'Mutual Fund', invested_amount: '', current_value: '' });

  // Household state
  const [households, setHouseholds] = useState<Array<Household & { members: Array<{ member_id: string; member_name: string; member_email: string; role: string; permission_level: string }> }>>([]);
  const [selectedHhId, setSelectedHhId] = useState<string>('');
  const [hhExpenses, setHhExpenses] = useState<SharedExpense[]>([]);
  const [householdError, setHouseholdError] = useState('');
  const [inviteNotice, setInviteNotice] = useState('');
  const [settlementForm, setSettlementForm] = useState({ payer_member_id: '', receiver_member_id: '', amount: '' });
  const [settlementPending, setSettlementPending] = useState(false);
  const [memberBalances, setMemberBalances] = useState<Array<{ member_id: string; member_name: string; net_balance: string }>>([]);
  const [newHhName, setNewHhName] = useState('');
  const [inviteForm, setInviteForm] = useState({ member_name: '', member_email: '', permission_level: 'editor' });
  const [splitForm, setSplitForm] = useState({ title: '', total_amount: '', paid_by_member_id: '' });

  async function loadWealth() {
    const [w, inv] = await Promise.all([
      apiRequest<{ assets: Asset[]; liabilities: Liability[]; summary: { totalAssets: string; totalLiabilities: string; netWorth: string } }>('/wealth'),
      apiRequest<{ items: Array<Investment & { profit_loss?: string; profit_loss_percent?: number }>; summary: { dataSourceNote: string } }>('/investments'),
    ]);
    setAssets(w.assets);
    setLiabilities(w.liabilities);
    setNetWorthSummary(w.summary);
    setInvestments(inv.items);
    setInvNote(inv.summary.dataSourceNote);
  }

  async function loadHouseholds() {
    const list = await apiRequest<Array<Household & { members: Array<{ member_id: string; member_name: string; member_email: string; role: string; permission_level: string }> }>>('/households');
    setHouseholds(list);
    const activeId = list.some((household) => household.household_id === selectedHhId)
      ? selectedHhId : list[0]?.household_id || '';
    setSelectedHhId(activeId);
    if (activeId) {
      const exp = await apiRequest<{ expenses: SharedExpense[]; memberBalances: Array<{ member_id: string; member_name: string; net_balance: string }> }>(
        `/households/${activeId}/expenses`
      );
      setHhExpenses(exp.expenses);
      setMemberBalances(exp.memberBalances);
      const activeHh = list.find((h) => h.household_id === activeId);
      const members = activeHh?.members ?? [];
      setSplitForm((form) => ({
        ...form,
        paid_by_member_id: members.some((member) => member.member_id === form.paid_by_member_id)
          ? form.paid_by_member_id : members[0]?.member_id || '',
      }));
    } else {
      setHhExpenses([]);
      setMemberBalances([]);
    }
  }

  useEffect(() => {
    if (mode === 'wealth') {
      void loadWealth();
    } else {
      void loadHouseholds().catch((error) => setHouseholdError(error.message));
    }
  }, [mode, selectedHhId]);

  if (mode === 'wealth') {
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold text-[#0F172A]">Wealth, Net Worth &amp; Investment Portfolio</h2>
            <p className="text-xs text-slate-500">Track assets, liabilities, historical snapshots, and manual investment holdings.</p>
          </div>
          <button
            onClick={async () => {
              await apiRequest('/wealth/snapshot', { method: 'POST' });
              alert('Net worth snapshot saved for today.');
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#0D9488] text-white text-xs font-semibold"
          >
            <Camera className="w-4 h-4" /> Save Net Worth Snapshot
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="finora-card p-4">
            <p className="text-xs text-slate-500 font-semibold">Total Assets</p>
            <p className="text-2xl font-bold text-[#0D9488] mt-1">{formatINR(netWorthSummary.totalAssets)}</p>
          </div>
          <div className="finora-card p-4">
            <p className="text-xs text-slate-500 font-semibold">Total Liabilities</p>
            <p className="text-2xl font-bold text-rose-600 mt-1">{formatINR(netWorthSummary.totalLiabilities)}</p>
          </div>
          <div className="finora-card p-4 bg-[#EDE9FE]/40 border-[#6D28D9]/30">
            <p className="text-xs text-[#6D28D9] font-semibold">Net Worth (Assets − Liabilities)</p>
            <p className="text-2xl font-bold text-[#0F172A] mt-1">{formatINR(netWorthSummary.netWorth)}</p>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Assets */}
          <div className="finora-card p-5 space-y-3">
            <h3 className="text-sm font-bold flex items-center gap-2 text-[#0D9488]">
              <Wallet className="w-4 h-4" /> Assets
            </h3>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await apiRequest('/wealth/assets', { method: 'POST', body: JSON.stringify(assetForm) });
                setAssetForm({ asset_name: '', asset_type: 'Bank Balance', recorded_value: '' });
                loadWealth();
              }}
              className="grid grid-cols-1 sm:grid-cols-4 gap-2"
            >
              <input required placeholder="Asset Name" value={assetForm.asset_name} onChange={(e) => setAssetForm({ ...assetForm, asset_name: e.target.value })} className="px-2.5 py-1.5 rounded-xl border text-xs" />
              <select value={assetForm.asset_type} onChange={(e) => setAssetForm({ ...assetForm, asset_type: e.target.value })} className="px-2.5 py-1.5 rounded-xl border text-xs bg-white">
                {['Bank Balance', 'Cash', 'Savings', 'Fixed Deposit', 'Investment', 'Gold', 'Property', 'Other'].map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
              <input required type="number" min="0" placeholder="Value ₹" value={assetForm.recorded_value} onChange={(e) => setAssetForm({ ...assetForm, recorded_value: e.target.value })} className="px-2.5 py-1.5 rounded-xl border text-xs" />
              <button className="px-3 py-1.5 rounded-xl bg-[#0D9488] text-white text-xs font-semibold">Add Asset</button>
            </form>
            <div className="space-y-2">
              {assets.map((a) => (
                <div key={a.asset_id} className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 text-xs">
                  <div>
                    <p className="font-bold">{a.asset_name}</p>
                    <p className="text-slate-500">{a.asset_type}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-[#0D9488]">{formatINR(a.recorded_value)}</span>
                    <button
                      onClick={async () => {
                        await apiRequest(`/wealth/assets/${a.asset_id}`, { method: 'DELETE' });
                        loadWealth();
                      }}
                      className="text-slate-400 hover:text-rose-600"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Liabilities */}
          <div className="finora-card p-5 space-y-3">
            <h3 className="text-sm font-bold flex items-center gap-2 text-rose-600">
              <Wallet className="w-4 h-4" /> Liabilities
            </h3>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await apiRequest('/wealth/liabilities', { method: 'POST', body: JSON.stringify(liabForm) });
                setLiabForm({ liability_name: '', liability_type: 'Loan', outstanding_amount: '' });
                loadWealth();
              }}
              className="grid grid-cols-1 sm:grid-cols-4 gap-2"
            >
              <input required placeholder="Liability Name" value={liabForm.liability_name} onChange={(e) => setLiabForm({ ...liabForm, liability_name: e.target.value })} className="px-2.5 py-1.5 rounded-xl border text-xs" />
              <select value={liabForm.liability_type} onChange={(e) => setLiabForm({ ...liabForm, liability_type: e.target.value })} className="px-2.5 py-1.5 rounded-xl border text-xs bg-white">
                {['Loan', 'Credit Card Due', 'Outstanding EMI', 'Other Debt'].map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
              <input required type="number" min="0" placeholder="Amount ₹" value={liabForm.outstanding_amount} onChange={(e) => setLiabForm({ ...liabForm, outstanding_amount: e.target.value })} className="px-2.5 py-1.5 rounded-xl border text-xs" />
              <button className="px-3 py-1.5 rounded-xl bg-rose-600 text-white text-xs font-semibold">Add Liability</button>
            </form>
            <div className="space-y-2">
              {liabilities.map((l) => (
                <div key={l.liability_id} className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 text-xs">
                  <div>
                    <p className="font-bold">{l.liability_name}</p>
                    <p className="text-slate-500">{l.liability_type}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-rose-600">{formatINR(l.outstanding_amount)}</span>
                    <button
                      onClick={async () => {
                        await apiRequest(`/wealth/liabilities/${l.liability_id}`, { method: 'DELETE' });
                        loadWealth();
                      }}
                      className="text-slate-400 hover:text-rose-600"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Investments */}
        <div className="finora-card p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold flex items-center gap-2 text-[#6D28D9]">
              <TrendingUp className="w-4 h-4" /> Investment Portfolio
            </h3>
            <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-600">{invNote}</span>
          </div>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await apiRequest('/investments', { method: 'POST', body: JSON.stringify(invForm) });
              setInvForm({ instrument_name: '', investment_type: 'Mutual Fund', invested_amount: '', current_value: '' });
              loadWealth();
            }}
            className="grid grid-cols-1 sm:grid-cols-5 gap-2"
          >
            <input required placeholder="Instrument Name" value={invForm.instrument_name} onChange={(e) => setInvForm({ ...invForm, instrument_name: e.target.value })} className="px-2.5 py-1.5 rounded-xl border text-xs" />
            <select value={invForm.investment_type} onChange={(e) => setInvForm({ ...invForm, investment_type: e.target.value })} className="px-2.5 py-1.5 rounded-xl border text-xs bg-white">
              {['Mutual Fund', 'Stock', 'Fixed Deposit', 'Gold', 'PPF', 'Other'].map((t) => (
                <option key={t} value={t}>{t}</option>
              ))}
            </select>
            <input required type="number" min="1" placeholder="Invested ₹" value={invForm.invested_amount} onChange={(e) => setInvForm({ ...invForm, invested_amount: e.target.value })} className="px-2.5 py-1.5 rounded-xl border text-xs" />
            <input required type="number" min="0" placeholder="Current Value ₹" value={invForm.current_value} onChange={(e) => setInvForm({ ...invForm, current_value: e.target.value })} className="px-2.5 py-1.5 rounded-xl border text-xs" />
            <button className="px-3 py-1.5 rounded-xl bg-[#6D28D9] text-white text-xs font-semibold">Add Holding</button>
          </form>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {investments.map((i) => (
              <div key={i.investment_id} className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between text-xs">
                <div>
                  <p className="font-bold text-sm">{i.instrument_name}</p>
                  <p className="text-slate-500">{i.investment_type} • Invested {formatINR(i.invested_amount)}</p>
                </div>
                <div className="text-right">
                  <p className="font-bold text-sm">{formatINR(i.current_value)}</p>
                  <p className={Number(i.profit_loss) >= 0 ? 'text-[#0D9488] font-semibold' : 'text-rose-600 font-semibold'}>
                    {Number(i.profit_loss) >= 0 ? '+' : ''}{formatINR(i.profit_loss || 0)} ({i.profit_loss_percent}%)
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  const activeHh = households.find((h) => h.household_id === selectedHhId);
  const canManageMembers = activeHh?.permission_level === 'admin';
  const canRecord = canManageMembers || activeHh?.permission_level === 'editor';

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-[#0F172A]">Household &amp; Family Settlements</h2>
        <p className="text-xs text-slate-500">
          Personal transactions remain private by default; share and split only explicit household expenses with RBAC permissions.
        </p>
      </div>

      {/* Create Household */}
      <div className="finora-card p-5 flex flex-wrap items-center gap-3">
        <Home className="w-5 h-5 text-[#6D28D9]" />
        <input
          placeholder="New Household Group Name"
          value={newHhName}
          onChange={(e) => setNewHhName(e.target.value)}
          className="flex-1 min-w-[200px] px-3 py-2 rounded-xl border border-slate-200 text-xs"
        />
        <button
          onClick={async () => {
            if (!newHhName.trim()) return;
            await apiRequest('/households', { method: 'POST', body: JSON.stringify({ household_name: newHhName }) });
            setNewHhName('');
            loadHouseholds();
          }}
          className="px-4 py-2 rounded-xl bg-[#6D28D9] text-white text-xs font-semibold inline-flex items-center gap-1"
        >
          <Plus className="w-3.5 h-3.5" /> Create Household
        </button>
      </div>

      {householdError && <p role="alert" className="text-sm text-rose-700">{householdError}</p>}
      {activeHh && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Members & Balances */}
          <div className="lg:col-span-5 finora-card p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold flex items-center gap-2 text-[#6D28D9]">
                <Users className="w-4 h-4" /> {activeHh.household_name} Members
              </h3>
              {households.length > 1 && (
                <select
                  value={selectedHhId}
                  onChange={(e) => {
                    setHouseholdError('');
                    setInviteNotice('');
                    setHhExpenses([]);
                    setMemberBalances([]);
                    setSettlementForm({ payer_member_id: '', receiver_member_id: '', amount: '' });
                    setSelectedHhId(e.target.value);
                  }}
                  className="text-xs border rounded-lg px-2 py-1"
                >
                  {households.map((h) => (
                    <option key={h.household_id} value={h.household_id}>{h.household_name}</option>
                  ))}
                </select>
              )}
            </div>

            {canManageMembers && <form
              onSubmit={async (e) => {
                e.preventDefault();
                setHouseholdError('');
                setInviteNotice('');
                try {
                  const result = await apiRequest<{ invitation_status: string }>(`/households/${activeHh.household_id}/members`, {
                    method: 'POST',
                    body: JSON.stringify(inviteForm),
                  });
                  setInviteNotice(result.invitation_status === 'accepted'
                    ? 'Member linked to their FINORA account.'
                    : 'Member added for splitting expenses. Submit this form again after they create a FINORA account to give them access.');
                  setInviteForm({ member_name: '', member_email: '', permission_level: 'editor' });
                  await loadHouseholds();
                } catch (error) {
                  setHouseholdError(error instanceof Error ? error.message : 'Could not add the member.');
                }
              }}
              className="space-y-2"
            >
              <div className="grid grid-cols-2 gap-2">
                <input required placeholder="Member Name" value={inviteForm.member_name} onChange={(e) => setInviteForm({ ...inviteForm, member_name: e.target.value })} className="px-2.5 py-1.5 rounded-xl border text-xs" />
                <input required type="email" placeholder="Member Email" value={inviteForm.member_email} onChange={(e) => setInviteForm({ ...inviteForm, member_email: e.target.value })} className="px-2.5 py-1.5 rounded-xl border text-xs" />
              </div>
              <div className="flex gap-2">
                <select value={inviteForm.permission_level} onChange={(e) => setInviteForm({ ...inviteForm, permission_level: e.target.value })} className="flex-1 px-2.5 py-1.5 rounded-xl border text-xs bg-white">
                  <option value="editor">Editor (Can add shared expenses)</option>
                  <option value="viewer">Viewer (Read-only)</option>
                  <option value="admin">Admin</option>
                </select>
                <button className="px-3 py-1.5 rounded-xl bg-[#0D9488] text-white text-xs font-semibold">Add or Link Member</button>
              </div>
            </form>}
            {inviteNotice && <p role="status" className="text-xs text-slate-600">{inviteNotice}</p>}

            <div className="space-y-2 pt-2">
              {memberBalances.map((mb) => {
                const bal = Number(mb.net_balance);
                return (
                  <div key={mb.member_id} className="flex justify-between items-center p-2.5 rounded-xl bg-slate-50 text-xs">
                    <span className="font-bold">{mb.member_name}</span>
                    <span className={`font-bold ${bal >= 0 ? 'text-[#0D9488]' : 'text-rose-600'}`}>
                      {bal >= 0 ? `Gets ${formatINR(bal)}` : `Owes ${formatINR(Math.abs(bal))}`}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Shared Expenses & Splitting */}
          <div className="lg:col-span-7 finora-card p-5 space-y-4">
            <h3 className="text-sm font-bold text-[#0F172A]">Record Shared Expense (Equal Split)</h3>
            {canRecord && <form
              onSubmit={async (e) => {
                e.preventDefault();
                setHouseholdError('');
                try {
                  const payer = activeHh.members.find((member) => member.member_id === splitForm.paid_by_member_id);
                  await apiRequest(`/households/${activeHh.household_id}/expenses`, {
                    method: 'POST',
                    body: JSON.stringify({ ...splitForm, paid_by_member_id: payer?.member_id || activeHh.members[0]?.member_id }),
                  });
                  setSplitForm((form) => ({ ...form, title: '', total_amount: '' }));
                  await loadHouseholds();
                } catch (error) {
                  setHouseholdError(error instanceof Error ? error.message : 'Could not record the expense.');
                }
              }}
              className="grid grid-cols-1 sm:grid-cols-4 gap-2"
            >
              <input required placeholder="Expense Title" value={splitForm.title} onChange={(e) => setSplitForm({ ...splitForm, title: e.target.value })} className="px-2.5 py-1.5 rounded-xl border text-xs" />
              <input required type="number" min="0.01" step="0.01" placeholder="Total ₹" value={splitForm.total_amount} onChange={(e) => setSplitForm({ ...splitForm, total_amount: e.target.value })} className="px-2.5 py-1.5 rounded-xl border text-xs" />
              <select value={splitForm.paid_by_member_id} onChange={(e) => setSplitForm({ ...splitForm, paid_by_member_id: e.target.value })} className="px-2.5 py-1.5 rounded-xl border text-xs bg-white">
                {activeHh.members.map((m) => (
                  <option key={m.member_id} value={m.member_id}>Paid by {m.member_name}</option>
                ))}
              </select>
              <button className="px-3 py-1.5 rounded-xl bg-[#6D28D9] text-white text-xs font-semibold">Split Expense</button>
            </form>}
            {canRecord && activeHh.members.length > 1 && (
              <form
                className="space-y-2 border-t border-slate-200 pt-4"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (settlementPending) return;
                  setHouseholdError('');
                  setSettlementPending(true);
                  try {
                    await apiRequest(`/households/${activeHh.household_id}/settlements`, {
                      method: 'POST',
                      body: JSON.stringify(settlementForm),
                    });
                    setSettlementForm({ payer_member_id: '', receiver_member_id: '', amount: '' });
                    await loadHouseholds();
                  } catch (error) {
                    setHouseholdError(error instanceof Error ? error.message : 'Could not record the settlement.');
                  } finally {
                    setSettlementPending(false);
                  }
                }}
              >
                <h3 className="text-sm font-bold text-[#0F172A]">Record Settlement</h3>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                  <select aria-label="Paid by" required value={settlementForm.payer_member_id}
                    onChange={(e) => setSettlementForm({ ...settlementForm, payer_member_id: e.target.value })}
                    className="px-2.5 py-1.5 rounded-xl border text-xs bg-white">
                    <option value="">Paid by</option>
                    {activeHh.members.map((member) => (
                      <option key={member.member_id} value={member.member_id}>{member.member_name}</option>
                    ))}
                  </select>
                  <select aria-label="Paid to" required value={settlementForm.receiver_member_id}
                    onChange={(e) => setSettlementForm({ ...settlementForm, receiver_member_id: e.target.value })}
                    className="px-2.5 py-1.5 rounded-xl border text-xs bg-white">
                    <option value="">Paid to</option>
                    {activeHh.members.filter((member) => member.member_id !== settlementForm.payer_member_id).map((member) => (
                      <option key={member.member_id} value={member.member_id}>{member.member_name}</option>
                    ))}
                  </select>
                  <input aria-label="Amount paid in INR" required type="number" min="0.01" step="0.01" placeholder="Amount (INR)"
                    value={settlementForm.amount} onChange={(e) => setSettlementForm({ ...settlementForm, amount: e.target.value })}
                    className="px-2.5 py-1.5 rounded-xl border text-xs" />
                  <button disabled={settlementPending} className="px-3 py-1.5 rounded-xl bg-[#0D9488] text-white text-xs font-semibold">
                    Record Payment
                  </button>
                </div>
              </form>
            )}


            <div className="space-y-2">
              {hhExpenses.map((ex) => (
                <div key={ex.shared_expense_id} className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs flex justify-between items-center">
                  <div>
                    <p className="font-bold text-sm">{ex.title}</p>
                    <p className="text-slate-500">Paid by {ex.paid_by_name} on {ex.expense_date} ({ex.split_method} split)</p>
                  </div>
                  <span className="font-bold text-[#6D28D9] text-sm">{formatINR(ex.total_amount)}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
