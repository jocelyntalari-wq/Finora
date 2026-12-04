import React, { useEffect, useState } from 'react';
import { Award, BookOpen, Calculator, CheckCircle, FileText, FolderLock, ScanLine, Trash2, Upload } from 'lucide-react';
import { apiRequest, downloadDocument } from '../lib/api';
import { formatINR } from '../../shared/finance';
import type { Category } from '../../shared/types';

const LESSONS = [
  {
    id: 'lesson-budget',
    title: '50/30/20 Budgeting & Safe-to-Spend',
    summary: 'Allocate 50% to needs, 30% to wants, and 20% to savings/debt repayment. Always reserve upcoming bills & EMIs before discretionary spending.',
    quizQ: 'Which obligations should be subtracted from available balance when computing Safe-to-Spend?',
    options: ['Only past dining expenses', 'Upcoming unpaid bills, EMIs & planned savings', 'Random stock price changes'],
    correctIdx: 1,
  },
  {
    id: 'lesson-compound',
    title: 'Compound Interest & Emergency Funds',
    summary: 'Maintain 3–6 months of essential expenses in a liquid emergency fund. Compound interest rewards consistent monthly SIPs over time.',
    quizQ: 'What is the recommended baseline target for an Emergency Fund?',
    options: ['3 to 6 months of essential expenses', '1 day of salary', '100% in illiquid real estate'],
    correctIdx: 0,
  },
  {
    id: 'lesson-tax',
    title: 'Indian Tax Regimes (New vs Old)',
    summary: 'The New Regime offers lower slab rates and a ₹75,000 standard deduction for salaried taxpayers, while the Old Regime allows 80C, 80D, and HRA exemptions.',
    quizQ: 'Which regime includes Section 80C deductions up to ₹1,50,000?',
    options: ['Old Tax Regime', 'Both regimes identically', 'Neither regime'],
    correctIdx: 0,
  },
];

export const ToolsVaultView: React.FC = () => {
  const [subTab, setSubTab] = useState<'receipt' | 'tax' | 'challenges' | 'learn' | 'vault'>('receipt');
  const [categories, setCategories] = useState<Category[]>([]);

  // Receipt OCR state
  const [ocrPreview, setOcrPreview] = useState<{
    document_id: string;
    merchantName: string;
    amount: string;
    date: string;
    suggestedCategoryId: string;
    taxAmount: string;
    items: string[];
    notice: string;
  } | null>(null);
  const [ocrSavedMsg, setOcrSavedMsg] = useState('');
  const [ocrError, setOcrError] = useState('');
  const [ocrLoading, setOcrLoading] = useState(false);
  const [allowGemini, setAllowGemini] = useState(false);

  // Tax state
  const [taxForm, setTaxForm] = useState({
    financial_year: 'FY 2025-26',
    regime: 'new',
    gross_income: '1200000',
    deduction_80c: '150000',
    deduction_80d: '25000',
    hra_exemption: '0',
    is_salaried: true,
  });
  const [taxResult, setTaxResult] = useState<{
    ruleVersion: string;
    taxableIncome: string;
    estimatedTax: string;
    rebate87A: string;
    cess4Percent: string;
    assumptions: string[];
  } | null>(null);

  // Challenges
  const [challenges, setChallenges] = useState<Array<{ challenge_id: string; challenge_name: string; challenge_type: string; target_amount: string; saved_amount: string; status: string }>>([]);
  const [chForm, setChForm] = useState({ challenge_name: '', challenge_type: '30-Day Challenge', target_amount: '5000', duration_days: 30 });
  const [chContrib, setChContrib] = useState<Record<string, string>>({});

  // Learning
  const [learnProgress, setLearnProgress] = useState<Array<{ lesson_id: string; completed: boolean; quiz_score: number | null }>>([]);
  const [quizAnswers, setQuizAnswers] = useState<Record<string, number>>({});

  // Vault
  const [docs, setDocs] = useState<Array<{ document_id: string; document_name: string; document_type: string; file_size: number; uploaded_at: string }>>([]);
  const [docSearch, setDocSearch] = useState('');
  const [docType, setDocType] = useState('General');
  const [docError, setDocError] = useState('');

  async function loadAll() {
    const [cats, ch, lp, dc] = await Promise.all([
      apiRequest<Category[]>('/categories'),
      apiRequest<typeof challenges>('/challenges'),
      apiRequest<typeof learnProgress>('/learning'),
      apiRequest<typeof docs>(`/documents${docSearch ? `?search=${encodeURIComponent(docSearch)}` : ''}`),
    ]);
    setCategories(cats);
    setChallenges(ch);
    setLearnProgress(lp);
    setDocs(dc);
  }

  useEffect(() => {
    loadAll();
  }, [docSearch]);

  async function handleReceiptUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    setOcrSavedMsg('');
    setOcrError('');
    setOcrPreview(null);
    setOcrLoading(true);
    const fd = new FormData();
    fd.append('file', file);
    fd.append('allowGemini', String(allowGemini));
    try {
      const preview = await apiRequest<typeof ocrPreview>('/receipts/scan', { method: 'POST', body: fd });
      setOcrPreview(preview);
      await loadAll();
    } catch (error) {
      setOcrError(error instanceof Error ? error.message : 'Receipt upload failed.');
    } finally {
      setOcrLoading(false);
    }
  }

  async function confirmReceiptTransaction(e: React.FormEvent) {
    e.preventDefault();
    if (!ocrPreview) return;
    setOcrError('');
    setOcrLoading(true);
    try {
      await apiRequest('/transactions', {
        method: 'POST',
        body: JSON.stringify({
          title: ocrPreview.merchantName,
          amount: ocrPreview.amount,
          transaction_type: 'Expense',
          category_id: ocrPreview.suggestedCategoryId,
          transaction_date: ocrPreview.date,
          payment_method: 'UPI',
          description: `Scanned receipt items: ${ocrPreview.items.join(', ')}`,
          source: 'ocr',
          receipt_document_id: ocrPreview.document_id,
        }),
      });
      setOcrSavedMsg('Receipt saved as an expense transaction.');
      setOcrPreview(null);
    } catch (error) {
      setOcrError(error instanceof Error ? error.message : 'Could not save the receipt transaction.');
    } finally {
      setOcrLoading(false);
    }
  }

  async function handleVaultUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    setDocError('');
    const fd = new FormData();
    fd.append('file', file);
    fd.append('document_type', docType);
    try {
      await apiRequest('/documents', { method: 'POST', body: fd });
      await loadAll();
    } catch (error) {
      setDocError(error instanceof Error ? error.message : 'Document upload failed.');
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-[#0F172A]">Receipt Scanner, Tax Planner, Challenges, Learning &amp; Vault</h2>
          <p className="text-xs text-slate-500">All-in-one financial utilities and secure document storage.</p>
        </div>
        <div className="flex flex-wrap gap-1.5 bg-slate-100 p-1 rounded-xl">
          {(
            [
              ['receipt', 'Receipt OCR', <ScanLine className="w-3.5 h-3.5" />],
              ['tax', 'Tax Planner', <Calculator className="w-3.5 h-3.5" />],
              ['challenges', 'Challenges', <Award className="w-3.5 h-3.5" />],
              ['learn', 'Learn', <BookOpen className="w-3.5 h-3.5" />],
              ['vault', 'Doc Vault', <FolderLock className="w-3.5 h-3.5" />],
            ] as const
          ).map(([id, label, icon]) => (
            <button
              key={id}
              onClick={() => setSubTab(id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 ${
                subTab === id ? 'bg-white text-[#6D28D9] shadow-sm' : 'text-slate-600'
              }`}
            >
              {icon} {label}
            </button>
          ))}
        </div>
      </div>

      {subTab === 'receipt' && (
        <div className="finora-card p-6 space-y-4">
          <h3 className="text-base font-bold text-[#6D28D9]">Receipt &amp; Invoice Scanner (OCR-01)</h3>
          <p className="text-xs text-slate-600">
            Upload a receipt and confirm its details before saving it as an expense.
          </p>
          <label className="flex items-center gap-2 text-xs text-slate-700">
            <input type="checkbox" checked={allowGemini} onChange={(e) => setAllowGemini(e.target.checked)} />
            Send this receipt to Google Gemini to extract its details
          </label>
          <label className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#6D28D9] text-white text-xs font-semibold cursor-pointer">
            <Upload className="w-4 h-4" /> {ocrLoading ? 'Working?' : 'Upload Receipt'}
            <input type="file" disabled={ocrLoading} accept="image/png,image/jpeg,image/webp,application/pdf" onChange={handleReceiptUpload} className="hidden" />
          </label>
          {ocrError && <p role="alert" className="text-xs text-rose-700">{ocrError}</p>}
          {ocrSavedMsg && <p className="text-xs font-semibold text-[#0D9488]">{ocrSavedMsg}</p>}

          {ocrPreview && (
            <form onSubmit={confirmReceiptTransaction} className="p-4 rounded-xl bg-[#EDE9FE]/40 border border-[#6D28D9]/30 space-y-3 text-xs">
              <p className="font-semibold text-amber-800 bg-amber-50 p-2 rounded-lg border border-amber-200">
                {ocrPreview.notice}
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div>
                  <label className="font-semibold">Merchant</label>
                  <input required value={ocrPreview.merchantName} onChange={(e) => setOcrPreview({ ...ocrPreview, merchantName: e.target.value })} className="w-full mt-1 px-2.5 py-1.5 rounded-lg border bg-white" />
                </div>
                <div>
                  <label className="font-semibold">Amount (₹)</label>
                  <input required type="number" min="0.01" step="0.01" value={ocrPreview.amount} onChange={(e) => setOcrPreview({ ...ocrPreview, amount: e.target.value })} className="w-full mt-1 px-2.5 py-1.5 rounded-lg border bg-white" />
                </div>
                <div>
                  <label className="font-semibold">Date</label>
                  <input required type="date" value={ocrPreview.date} onChange={(e) => setOcrPreview({ ...ocrPreview, date: e.target.value })} className="w-full mt-1 px-2.5 py-1.5 rounded-lg border bg-white" />
                </div>
                <div>
                  <label className="font-semibold">Category</label>
                  <select value={ocrPreview.suggestedCategoryId} onChange={(e) => setOcrPreview({ ...ocrPreview, suggestedCategoryId: e.target.value })} className="w-full mt-1 px-2.5 py-1.5 rounded-lg border bg-white">
                    {categories.map((c) => (
                      <option key={c.category_id} value={c.category_id}>{c.category_name}</option>
                    ))}
                  </select>
                </div>
              </div>
              <button disabled={ocrLoading} className="px-4 py-2 rounded-xl bg-[#0D9488] text-white font-semibold">
                Confirm &amp; Save Transaction
              </button>
            </form>
          )}
        </div>
      )}

      {subTab === 'tax' && (
        <div className="finora-card p-6 space-y-4">
          <h3 className="text-base font-bold text-[#6D28D9]">Indian Tax Planner (FY 2025-26 Estimator)</h3>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const res = await apiRequest<typeof taxResult>('/tax/calculate', {
                method: 'POST',
                body: JSON.stringify(taxForm),
              });
              setTaxResult(res);
            }}
            className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs"
          >
            <div>
              <label className="font-semibold">Tax Regime</label>
              <select value={taxForm.regime} onChange={(e) => setTaxForm({ ...taxForm, regime: e.target.value })} className="w-full mt-1 px-2.5 py-2 rounded-xl border bg-white">
                <option value="new">New Regime (FY 2025-26)</option>
                <option value="old">Old Regime</option>
              </select>
            </div>
            <div>
              <label className="font-semibold">Gross Annual Income (₹)</label>
              <input type="number" value={taxForm.gross_income} onChange={(e) => setTaxForm({ ...taxForm, gross_income: e.target.value })} className="w-full mt-1 px-2.5 py-2 rounded-xl border" />
            </div>
            <div>
              <label className="font-semibold">Sec 80C Deductions (Old Regime)</label>
              <input type="number" value={taxForm.deduction_80c} onChange={(e) => setTaxForm({ ...taxForm, deduction_80c: e.target.value })} className="w-full mt-1 px-2.5 py-2 rounded-xl border" />
            </div>
            <div>
              <label className="font-semibold">Sec 80D Health Insurance</label>
              <input type="number" value={taxForm.deduction_80d} onChange={(e) => setTaxForm({ ...taxForm, deduction_80d: e.target.value })} className="w-full mt-1 px-2.5 py-2 rounded-xl border" />
            </div>
            <div>
              <label className="font-semibold">HRA Exemption</label>
              <input type="number" value={taxForm.hra_exemption} onChange={(e) => setTaxForm({ ...taxForm, hra_exemption: e.target.value })} className="w-full mt-1 px-2.5 py-2 rounded-xl border" />
            </div>
            <div className="flex items-end">
              <button className="w-full py-2 rounded-xl bg-[#6D28D9] text-white font-semibold">Estimate Tax</button>
            </div>
          </form>

          {taxResult && (
            <div className="p-4 rounded-xl bg-[#F0FDFA] border border-[#0D9488]/30 space-y-2 text-xs">
              <div className="flex justify-between font-bold text-sm">
                <span>Estimated Total Tax ({taxResult.ruleVersion})</span>
                <span className="text-[#6D28D9]">{formatINR(taxResult.estimatedTax)}</span>
              </div>
              <p>Taxable Income: <strong>{formatINR(taxResult.taxableIncome)}</strong> • Sec 87A Rebate: <strong>{formatINR(taxResult.rebate87A)}</strong> • 4% Cess: <strong>{formatINR(taxResult.cess4Percent)}</strong></p>
              <ul className="list-disc pl-4 text-slate-600 space-y-0.5">
                {taxResult.assumptions.map((a, i) => <li key={i}>{a}</li>)}
              </ul>
            </div>
          )}
        </div>
      )}

      {subTab === 'challenges' && (
        <div className="finora-card p-6 space-y-4">
          <h3 className="text-base font-bold text-[#6D28D9]">Savings Challenges</h3>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await apiRequest('/challenges', { method: 'POST', body: JSON.stringify(chForm) });
              setChForm({ challenge_name: '', challenge_type: '30-Day Challenge', target_amount: '5000', duration_days: 30 });
              loadAll();
            }}
            className="grid grid-cols-1 sm:grid-cols-4 gap-2 text-xs"
          >
            <input required placeholder="Challenge Name" value={chForm.challenge_name} onChange={(e) => setChForm({ ...chForm, challenge_name: e.target.value })} className="px-2.5 py-2 rounded-xl border" />
            <select value={chForm.challenge_type} onChange={(e) => setChForm({ ...chForm, challenge_type: e.target.value })} className="px-2.5 py-2 rounded-xl border bg-white">
              <option>Daily Savings</option>
              <option>Weekly Savings</option>
              <option>30-Day Challenge</option>
              <option>No Unnecessary Shopping</option>
              <option>Custom Target</option>
            </select>
            <input required type="number" min="1" placeholder="Target ₹" value={chForm.target_amount} onChange={(e) => setChForm({ ...chForm, target_amount: e.target.value })} className="px-2.5 py-2 rounded-xl border" />
            <button className="px-3 py-2 rounded-xl bg-[#6D28D9] text-white font-semibold">Start Challenge</button>
          </form>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {challenges.map((c) => (
              <div key={c.challenge_id} className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2 text-xs">
                <div className="flex justify-between font-bold">
                  <span>{c.challenge_name}</span>
                  <span className="text-[#0D9488]">{c.status}</span>
                </div>
                <p>{formatINR(c.saved_amount)} / {formatINR(c.target_amount)} ({c.challenge_type})</p>
                <div className="flex gap-2">
                  <input type="number" placeholder="Add ₹" value={chContrib[c.challenge_id] || ''} onChange={(e) => setChContrib({ ...chContrib, [c.challenge_id]: e.target.value })} className="w-28 px-2 py-1 rounded-lg border bg-white" />
                  <button
                    onClick={async () => {
                      const amt = chContrib[c.challenge_id];
                      if (!amt) return;
                      await apiRequest(`/challenges/${c.challenge_id}/contribute`, { method: 'POST', body: JSON.stringify({ amount: amt }) });
                      setChContrib({ ...chContrib, [c.challenge_id]: '' });
                      loadAll();
                    }}
                    className="px-3 py-1 rounded-lg bg-[#0D9488] text-white font-semibold"
                  >
                    Contribute
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {subTab === 'learn' && (
        <div className="space-y-4">
          {LESSONS.map((l) => {
            const prog = learnProgress.find((p) => p.lesson_id === l.id);
            return (
              <div key={l.id} className="finora-card p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-[#6D28D9]">{l.title}</h3>
                  {prog?.completed && (
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#0D9488]">
                      <CheckCircle className="w-4 h-4" /> Completed (Score: {prog.quiz_score ?? 100}%)
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-600">{l.summary}</p>
                <div className="p-3 rounded-xl bg-slate-50 space-y-2 text-xs">
                  <p className="font-semibold">{l.quizQ}</p>
                  <div className="flex flex-col gap-1.5">
                    {l.options.map((opt, idx) => (
                      <label key={opt} className="inline-flex items-center gap-2 cursor-pointer">
                        <input
                          type="radio"
                          name={l.id}
                          checked={quizAnswers[l.id] === idx}
                          onChange={() => setQuizAnswers({ ...quizAnswers, [l.id]: idx })}
                        />
                        <span>{opt}</span>
                      </label>
                    ))}
                  </div>
                  <button
                    onClick={async () => {
                      const score = quizAnswers[l.id] === l.correctIdx ? 100 : 50;
                      await apiRequest('/learning/progress', {
                        method: 'POST',
                        body: JSON.stringify({ lesson_id: l.id, completed: true, quiz_score: score }),
                      });
                      loadAll();
                    }}
                    className="px-3 py-1.5 rounded-lg bg-[#6D28D9] text-white font-semibold"
                  >
                    Submit Quiz Answer
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {subTab === 'vault' && (
        <div className="finora-card p-6 space-y-4">
          <h3 className="text-base font-bold text-[#6D28D9]">Financial Document Vault</h3>
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <input
              placeholder="Search documents..."
              value={docSearch}
              onChange={(e) => setDocSearch(e.target.value)}
              className="flex-1 min-w-[180px] px-3 py-2 rounded-xl border"
            />
            <select value={docType} onChange={(e) => setDocType(e.target.value)} className="px-3 py-2 rounded-xl border bg-white">
              <option>General</option>
              <option>Tax Document</option>
              <option>Receipt</option>
              <option>Loan Agreement</option>
              <option>Insurance Policy</option>
            </select>
            <label className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#6D28D9] text-white font-semibold cursor-pointer">
              <Upload className="w-3.5 h-3.5" /> Upload Document
              <input type="file" onChange={handleVaultUpload} className="hidden" />
            </label>
          </div>
          {docError && <p role="alert" className="text-sm text-rose-700">{docError}</p>}
          <div className="space-y-2">
            {docs.map((d) => (
              <div key={d.document_id} className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between text-xs">
                <div className="flex items-center gap-2.5">
                  <FileText className="w-4 h-4 text-[#6D28D9]" />
                  <div>
                    <p className="font-bold">{d.document_name}</p>
                    <p className="text-slate-500">{d.document_type} • {(d.file_size / 1024).toFixed(1)} KB</p>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={async () => {
                      setDocError('');
                      try {
                        await downloadDocument(d.document_id, d.document_name);
                      } catch (error) {
                        setDocError(error instanceof Error ? error.message : 'Document download failed.');
                      }
                    }}
                    className="text-[#0D9488] font-semibold hover:underline"
                  >
                    Download
                  </button>
                  <button
                    onClick={async () => {
                      await apiRequest(`/documents/${d.document_id}`, { method: 'DELETE' });
                      loadAll();
                    }}
                    className="text-slate-400 hover:text-rose-600"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
