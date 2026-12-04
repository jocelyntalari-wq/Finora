import React, { useEffect, useState } from 'react';
import { jsPDF } from 'jspdf';
import { Bell, Check, Download, FileDown, Shield, Trash2, X } from 'lucide-react';
import { apiRequest, setToken } from '../lib/api';
import { formatINR } from '../../shared/finance';
import type { FinancialCategory, LanguageCode, Transaction, UserProfile } from '../../shared/types';

interface Props {
  mode: 'reports' | 'settings';
  profile: UserProfile;
  language: LanguageCode;
  onProfileUpdated: () => void;
  onLoggedOut: () => void;
}

export const ReportsSettingsView: React.FC<Props> = ({
  mode,
  profile,
  language,
  onProfileUpdated,
  onLoggedOut,
}) => {
  const [alerts, setAlerts] = useState<Array<{ alert_id: string; alert_type: string; alert_message: string; severity: string; read_status: boolean }>>([]);
  const [reportData, setReportData] = useState<{
    generatedAt: string;
    savings: { income: string; expenses: string; netSavings: string; savingsRate: number | null };
    netWorth: { totalAssets: string; totalLiabilities: string; netWorth: string };
    transactions: Transaction[];
  } | null>(null);

  const [fullName, setFullName] = useState(profile.full_name);
  const [occupation, setOccupation] = useState(profile.occupation);
  const [saveMsg, setSaveMsg] = useState('');

  async function loadReportsAndAlerts() {
    const [al, rep] = await Promise.all([
      apiRequest<typeof alerts>('/alerts'),
      apiRequest<typeof reportData>('/analytics/reports'),
    ]);
    setAlerts(al);
    setReportData(rep);
  }

  useEffect(() => {
    if (mode === 'reports') loadReportsAndAlerts();
  }, [mode]);

  function exportCsv() {
    if (!reportData) return;
    const header = 'Date,Title,Type,Category,Method,Amount\n';
    const csvCell = (value: unknown) => {
      const text = String(value ?? '');
      const safeText = /^[\s\uFEFF]*[=+@\-????]|^[\t\r\n]/u.test(text) ? `'${text}` : text;
      return `"${safeText.replace(/"/g, '""')}"`;
    };
    const rows = reportData.transactions
      .map((t) =>
        [t.transaction_date, t.title, t.transaction_type, t.category_name, t.payment_method, t.amount]
          .map(csvCell).join(',')
      )
      .join('\n');
    const blob = new Blob([header + rows], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `finora-report-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function exportPdf() {
    if (!reportData) return;
    const doc = new jsPDF();
    doc.setFontSize(18);
    doc.text('FINORA Financial Summary Report', 14, 20);
    doc.setFontSize(10);
    doc.text(`Account: ${profile.full_name} (${profile.financial_category})`, 14, 28);
    doc.text(`Generated: ${reportData.generatedAt.slice(0, 10)}`, 14, 34);

    doc.setFontSize(12);
    doc.text(`Earned Income: INR ${reportData.savings.income}`, 14, 46);
    doc.text(`Net Expenses: INR ${reportData.savings.expenses}`, 14, 54);
    doc.text(`Net Savings: INR ${reportData.savings.netSavings}`, 14, 62);
    doc.text(`Net Worth: INR ${reportData.netWorth.netWorth}`, 14, 70);

    doc.setFontSize(11);
    doc.text('Recent Transactions:', 14, 84);
    let y = 92;
    for (const tx of reportData.transactions.slice(0, 18)) {
      doc.setFontSize(9);
      doc.text(`${tx.transaction_date} | ${tx.title.slice(0, 32)} | ${tx.transaction_type} | INR ${tx.amount}`, 14, y);
      y += 7;
      if (y > 275) break;
    }
    doc.save(`finora-summary-${new Date().toISOString().slice(0, 10)}.pdf`);
  }

  if (mode === 'reports') {
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold text-[#0F172A]">Reports, Analytics &amp; Smart Alerts</h2>
            <p className="text-xs text-slate-500">Export verified PDF/CSV financial reports and manage proactive notifications.</p>
          </div>
          <div className="flex gap-2">
            <button onClick={exportCsv} className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold hover:bg-slate-50">
              <FileDown className="w-4 h-4 text-[#0D9488]" /> Export CSV
            </button>
            <button onClick={exportPdf} className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#6D28D9] text-white text-xs font-semibold hover:bg-[#5B21B6]">
              <Download className="w-4 h-4" /> Export PDF
            </button>
          </div>
        </div>

        {/* Smart Alerts */}
        <div className="finora-card p-5 space-y-3">
          <h3 className="text-sm font-bold flex items-center gap-2 text-[#6D28D9]">
            <Bell className="w-4 h-4" /> Smart Alerts Center ({alerts.length})
          </h3>
          {alerts.length === 0 ? (
            <p className="text-xs text-slate-500">No active alerts right now.</p>
          ) : (
            <div className="space-y-2">
              {alerts.map((al) => (
                <div
                  key={al.alert_id}
                  className={`p-3 rounded-xl border text-xs flex items-center justify-between gap-3 ${
                    al.severity === 'critical'
                      ? 'bg-rose-50 border-rose-200'
                      : al.severity === 'warning'
                      ? 'bg-amber-50 border-amber-200'
                      : 'bg-slate-50 border-slate-200'
                  }`}
                >
                  <div>
                    <span className="font-bold uppercase text-[10px] tracking-wider">{al.alert_type.replace('_', ' ')}</span>
                    <p className="mt-0.5 text-[#0F172A]">{al.alert_message}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    {!al.read_status && (
                      <button
                        onClick={async () => {
                          await apiRequest(`/alerts/${al.alert_id}/read`, { method: 'PUT' });
                          loadReportsAndAlerts();
                        }}
                        className="p-1 text-[#0D9488]"
                        title="Mark Read"
                      >
                        <Check className="w-4 h-4" />
                      </button>
                    )}
                    <button
                      onClick={async () => {
                        await apiRequest(`/alerts/${al.alert_id}/dismiss`, { method: 'PUT' });
                        loadReportsAndAlerts();
                      }}
                      className="p-1 text-slate-400 hover:text-rose-600"
                      title="Dismiss"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {reportData && (
          <div className="finora-card p-5 space-y-3">
            <h3 className="text-sm font-bold text-[#0F172A]">Financial Summary Snapshot</h3>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-slate-50">
                <p className="text-slate-500">Earned Income</p>
                <p className="font-bold text-base text-[#0D9488]">{formatINR(reportData.savings.income)}</p>
              </div>
              <div className="p-3 rounded-xl bg-slate-50">
                <p className="text-slate-500">Net Expenses</p>
                <p className="font-bold text-base">{formatINR(reportData.savings.expenses)}</p>
              </div>
              <div className="p-3 rounded-xl bg-slate-50">
                <p className="text-slate-500">Net Savings</p>
                <p className="font-bold text-base text-[#6D28D9]">{formatINR(reportData.savings.netSavings)}</p>
              </div>
              <div className="p-3 rounded-xl bg-slate-50">
                <p className="text-slate-500">Net Worth</p>
                <p className="font-bold text-base">{formatINR(reportData.netWorth.netWorth)}</p>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h2 className="text-xl font-bold text-[#0F172A]">Settings &amp; Privacy Controls</h2>
        <p className="text-xs text-slate-500">
          Switch languages or user category anytime without losing financial records.
        </p>
      </div>

      {saveMsg && <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-700 font-semibold">{saveMsg}</div>}

      <div className="finora-card p-5 space-y-4 text-xs">
        <h3 className="text-sm font-bold text-[#6D28D9]">Profile &amp; Category</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="font-semibold">Full Name</label>
            <input value={fullName} onChange={(e) => setFullName(e.target.value)} className="w-full mt-1 px-3 py-2 rounded-xl border" />
          </div>
          <div>
            <label className="font-semibold">Occupation</label>
            <input value={occupation} onChange={(e) => setOccupation(e.target.value)} className="w-full mt-1 px-3 py-2 rounded-xl border" />
          </div>
        </div>
        <button
          onClick={async () => {
            await apiRequest('/profile', { method: 'PUT', body: JSON.stringify({ full_name: fullName, occupation }) });
            setSaveMsg('Profile updated.');
            onProfileUpdated();
          }}
          className="px-4 py-2 rounded-xl bg-[#6D28D9] text-white font-semibold"
        >
          Save Profile
        </button>

        <div className="pt-3 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="font-semibold block mb-1.5">Interface Language (LANG-01)</label>
            <select
              value={language}
              onChange={async (e) => {
                await apiRequest('/profile/language', { method: 'PUT', body: JSON.stringify({ preferred_language: e.target.value }) });
                setSaveMsg('Language preference saved.');
                onProfileUpdated();
              }}
              className="w-full px-3 py-2 rounded-xl border bg-white"
            >
              <option value="en">English</option>
              <option value="te">తెలుగు (Telugu)</option>
              <option value="hi">हिन्दी (Hindi)</option>
            </select>
          </div>
          <div>
            <label className="font-semibold block mb-1.5">User Category (USER-01)</label>
            <select
              value={profile.financial_category}
              onChange={async (e) => {
                await apiRequest('/profile/category', {
                  method: 'PUT',
                  body: JSON.stringify({ financial_category: e.target.value as FinancialCategory }),
                });
                setSaveMsg('User category updated — all existing transactions preserved.');
                onProfileUpdated();
              }}
              className="w-full px-3 py-2 rounded-xl border bg-white"
            >
              <option value="Student">Student</option>
              <option value="Entrepreneur">Entrepreneur</option>
              <option value="Employee">Employee</option>
              <option value="Household">Household</option>
            </select>
          </div>
        </div>
      </div>

      <div className="finora-card p-5 space-y-3 text-xs">
        <h3 className="text-sm font-bold flex items-center gap-2 text-[#0D9488]">
          <Shield className="w-4 h-4" /> Data Ownership &amp; Account Deletion
        </h3>
        <div className="flex flex-wrap gap-3">
          <button
            onClick={async () => {
              const data = await apiRequest('/profile/export');
              const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url;
              a.download = 'finora-full-export.json';
              a.click();
              URL.revokeObjectURL(url);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-slate-200 font-semibold hover:bg-slate-50"
          >
            <Download className="w-4 h-4 text-[#0D9488]" /> Export All My Data (JSON)
          </button>

          <button
            onClick={async () => {
              if (!confirm('Permanently delete your FINORA account and all financial data? This cannot be undone.')) return;
              await apiRequest('/profile', { method: 'DELETE' });
              setToken(null);
              onLoggedOut();
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 text-white font-semibold hover:bg-rose-700"
          >
            <Trash2 className="w-4 h-4" /> Delete Account Permanently
          </button>
        </div>
      </div>
    </div>
  );
};
