import React, { useEffect, useRef, useState } from 'react';
import { DndContext, pointerWithin, rectIntersection, useDraggable, useDroppable, type DragEndEvent } from '@dnd-kit/core';
import { CSS } from '@dnd-kit/utilities';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  FileSpreadsheet,
  GripVertical,
  RotateCcw,
  SkipForward,
  Upload,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { formatINR } from '../../shared/finance';
import type { Category, Transaction } from '../../shared/types';

type SortCategory = Category & { financial_category?: string };

interface StatementRow {
  row_id: string;
  transaction_date: string;
  description: string;
  debit: string;
  credit: string;
  amount: string;
  suggested_type: string;
  suggested_category_id: string;
  suggested_category_name?: string;
  confidence: string;
  is_duplicate_candidate: boolean;
  needs_review: boolean;
  status: string;
}

function DraggableTxCard({ tx }: { tx: Transaction & { suggested_category_name?: string } }) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: tx.transaction_id,
  });

  const style = {
    transform: CSS.Translate.toString(transform),
    touchAction: 'none',
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...listeners}
      {...attributes}
      className={`finora-card p-2 sm:p-3 border-2 border-[#6D28D9]/40 bg-gradient-to-br from-white to-[#EDE9FE]/40 cursor-grab active:cursor-grabbing select-none ${
        isDragging ? 'shadow-2xl scale-[1.02] z-30' : 'shadow-md'
      }`}
    >
      <div className="text-center space-y-1">
        <div className="flex items-center justify-center gap-1 text-[10px] font-semibold text-[#6D28D9]">
          <GripVertical className="w-3.5 h-3.5 shrink-0" /> Drag to a category
        </div>
        <p className="text-[10px] text-slate-500">{tx.transaction_date}</p>
        <div className="text-xs sm:text-sm font-bold text-[#0F172A] truncate" title={tx.title}>{tx.title}</div>
        <p className="text-[10px] text-slate-500 truncate" title={tx.description || tx.payment_method}>{tx.description || tx.payment_method}</p>
        <div className="text-lg sm:text-2xl font-extrabold text-[#6D28D9] break-words">{formatINR(tx.amount)}</div>
        <div className="text-[10px] text-[#0D9488] font-semibold truncate">
          Suggested: {tx.suggested_category_name || 'Other'}
        </div>
      </div>
    </div>
  );
}

function CategoryDropZone({
  category,
  onTapAssign,
}: {
  category: SortCategory;
  onTapAssign: (categoryId: string) => void;
}) {
  const { isOver, setNodeRef } = useDroppable({ id: category.category_id });

  return (
    <button
      ref={setNodeRef}
      type="button"
      onClick={() => onTapAssign(category.category_id)}
      className={`w-full min-h-[44px] px-1 py-1.5 sm:px-2 rounded-2xl border text-center transition ${
        isOver
          ? 'bg-[#6D28D9] text-white border-[#6D28D9] scale-105 shadow-md'
          : 'bg-white border-slate-200 hover:border-[#6D28D9] hover:bg-[#EDE9FE]/40'
      }`}
    >
      <div className="text-[10px] sm:text-xs font-bold leading-tight break-words">{category.category_name}</div>
      <div className={`text-[10px] mt-0.5 ${isOver ? 'text-purple-100' : 'text-slate-400'}`}>
        Drop / tap
      </div>
    </button>
  );
}

export const StatementsSortView: React.FC = () => {
  const [tab, setTab] = useState<'sort' | 'upload'>('sort');
  const [queue, setQueue] = useState<Array<Transaction & { suggested_category_name?: string }>>([]);
  const [skipped, setSkipped] = useState<Array<Transaction & { suggested_category_name?: string }>>([]);
  const [categories, setCategories] = useState<SortCategory[]>([]);
  const [showSkipped, setShowSkipped] = useState(false);
  const [sortError, setSortError] = useState('');
  const [sortLoading, setSortLoading] = useState(true);
  const assigningRef = useRef(false);
  const [showMoreCats, setShowMoreCats] = useState(false);
  const [customCatName, setCustomCatName] = useState('');
  const [userFinCategory, setUserFinCategory] = useState<string>('');

  // Statement upload state
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const [activeStatementId, setActiveStatementId] = useState<string | null>(null);
  const [statementRows, setStatementRows] = useState<StatementRow[]>([]);
  const [rowChoices, setRowChoices] = useState<Record<string, { category_id: string; transaction_type: string; skip: boolean }>>({});
  const [importMessage, setImportMessage] = useState('');
  const [confirmingImport, setConfirmingImport] = useState(false);
  const confirmingImportRef = React.useRef(false);

  async function loadSortData() {
    const [q, sk, cats, profile] = await Promise.all([
      apiRequest<Array<Transaction & { suggested_category_name?: string }>>('/categorisation/queue'),
      apiRequest<Array<Transaction & { suggested_category_name?: string }>>('/categorisation/skipped'),
      apiRequest<SortCategory[]>('/categories'),
      apiRequest<{ financial_category?: string }>('/profile'),
    ]);
    setQueue(q);
    setSkipped(sk);
    setCategories(cats);
    setUserFinCategory(profile.financial_category || '');
  }

  useEffect(() => {
    loadSortData()
      .catch((err) => setSortError(err instanceof Error ? err.message : 'Unable to load sorting data.'))
      .finally(() => setSortLoading(false));
  }, []);

  const activeTx = showSkipped ? skipped[0] : queue[0];

  async function assignCategory(txId: string, categoryId: string, action: 'accept' | 'manual' | 'skip') {
    if (assigningRef.current) return;
    assigningRef.current = true;
    setSortError('');
    try {
      await apiRequest(`/transactions/${txId}/category`, {
        method: 'PUT',
        body: JSON.stringify({ category_id: categoryId, action }),
      });
      await loadSortData();
    } catch (err) {
      setSortError(err instanceof Error ? err.message : 'Unable to save category.');
    } finally {
      assigningRef.current = false;
    }
  }

  async function handleUndo() {
    try {
      await apiRequest('/categorisation/undo', { method: 'POST' });
      await loadSortData();
    } catch {
      // Ignore if undo stack is empty
    }
  }

  function handleDragEnd(event: DragEndEvent) {
    if (!activeTx || !event.over) return;
    assignCategory(activeTx.transaction_id, String(event.over.id), 'manual');
  }

  // Keyboard shortcuts for accessibility (CAT-01)
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (tab !== 'sort' || !activeTx) return;
      const target = e.target;
      if (target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(target.tagName))) return;
      if (e.key === 'ArrowRight') {
        assignCategory(activeTx.transaction_id, activeTx.suggested_category_id || 'cat-other', 'accept');
      } else if (e.key === 'ArrowLeft') {
        assignCategory(activeTx.transaction_id, '', 'skip');
      } else if (e.key.toLowerCase() === 'z' && (e.ctrlKey || e.metaKey)) {
        handleUndo();
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [tab, activeTx]);

  async function handleStatementUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadError('');
    setImportMessage('');
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await apiRequest<{ statement_id: string }>('/statements/upload', {
        method: 'POST',
        body: fd,
      });
      setActiveStatementId(res.statement_id);
      const rows = await apiRequest<StatementRow[]>(`/statements/${res.statement_id}/transactions`);
      setStatementRows(rows);
      const choices: Record<string, { category_id: string; transaction_type: string; skip: boolean }> = {};
      for (const r of rows) {
        choices[r.row_id] = {
          category_id: r.suggested_category_id || 'cat-other',
          transaction_type: r.suggested_type,
          skip: r.is_duplicate_candidate,
        };
      }
      setRowChoices(choices);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Statement upload failed.');
    } finally {
      setUploading(false);
    }
  }

  async function confirmStatementImport() {
    if (!activeStatementId || confirmingImportRef.current) return;
    confirmingImportRef.current = true;
    setConfirmingImport(true);
    setUploadError('');
    try {
      const payload = statementRows.map((r) => ({
        row_id: r.row_id,
        category_id: rowChoices[r.row_id]?.category_id || r.suggested_category_id,
        transaction_type: rowChoices[r.row_id]?.transaction_type || r.suggested_type,
        skip: rowChoices[r.row_id]?.skip ?? false,
      }));
      const res = await apiRequest<{ message: string }>(`/statements/${activeStatementId}/confirm`, {
        method: 'POST',
        body: JSON.stringify({ rows: payload }),
      });
      setImportMessage(res.message);
      setActiveStatementId(null);
      setStatementRows([]);
      await loadSortData();
      setShowSkipped(false);
      setTab('sort');
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Unable to import statement. Please retry or refresh.');
    } finally {
      confirmingImportRef.current = false;
      setConfirmingImport(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-[#0F172A]">Bank Statements &amp; Drag-and-Drop Categorisation</h2>
          <p className="text-xs text-slate-500">
            Upload CSV/Excel/PDF statements (never enter bank passwords or PINs) and sort transactions interactively.
          </p>
        </div>
        <div className="flex gap-2 bg-slate-100 p-1 rounded-xl">
          <button
            onClick={() => setTab('sort')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
              tab === 'sort' ? 'bg-white text-[#6D28D9] shadow-sm' : 'text-slate-600'
            }`}
          >
            Interactive Sort ({queue.length})
          </button>
          <button
            onClick={() => setTab('upload')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
              tab === 'upload' ? 'bg-white text-[#6D28D9] shadow-sm' : 'text-slate-600'
            }`}
          >
            Statement Upload
          </button>
        </div>
      </div>

      {tab === 'sort' ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex gap-2">
              <button
                onClick={() => setShowSkipped(false)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold border ${
                  !showSkipped ? 'bg-[#EDE9FE] border-[#6D28D9] text-[#6D28D9]' : 'bg-white border-slate-200'
                }`}
              >
                Pending Queue ({queue.length})
              </button>
              <button
                onClick={() => setShowSkipped(true)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold border ${
                  showSkipped ? 'bg-[#EDE9FE] border-[#6D28D9] text-[#6D28D9]' : 'bg-white border-slate-200'
                }`}
              >
                Review Skipped ({skipped.length})
              </button>
            </div>
            <button
              onClick={handleUndo}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold hover:bg-slate-50"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Undo
            </button>
          </div>

          {sortError && <p role="alert" className="text-xs text-rose-600">{sortError}</p>}
          {sortLoading ? (
            <div className="finora-card p-8 text-center text-sm text-slate-500">Loading transactions...</div>
          ) : sortError && !activeTx ? (
            <div className="finora-card p-8 text-center text-sm text-slate-500">Unable to load transactions. Refresh to retry.</div>
          ) : !activeTx ? (
            <div className="finora-card p-10 text-center space-y-2">
              <CheckCircle2 className="w-10 h-10 text-[#0D9488] mx-auto" />
              <h3 className="text-base font-bold">
                {showSkipped ? 'No skipped transactions to review' : 'All transactions are categorised!'}
              </h3>
              <p className="text-xs text-slate-500">
                Upload a bank statement or add an uncategorized manual transaction to continue sorting.
              </p>
            </div>
          ) : (
            <DndContext
              onDragEnd={handleDragEnd}
              collisionDetection={(args) => args.pointerCoordinates ? pointerWithin(args) : rectIntersection(args)}
            >
              {(() => {
                const isIncomeTx =
                  activeTx.transaction_type === 'Income' || activeTx.transaction_type === 'Refund';
                const filteredCats = categories.filter((c) => {
                  const typeOk =
                    c.category_type === 'both' ||
                    (isIncomeTx ? c.category_type === 'income' : c.category_type === 'expense');
                  const categoryProfile = c.financial_category || 'All';
                  const profileOk =
                    categoryProfile === 'All' ||
                    categoryProfile === userFinCategory;
                  return typeOk && profileOk;
                });
                const ringCats = filteredCats.slice(0, 8);
                const extraCats = filteredCats.slice(8);

                return (
                  <div className="space-y-4">
                    {/* Custom Category Bar */}
                    <div className="flex flex-wrap items-center justify-between gap-2 px-2">
                      <p className="text-xs text-slate-500">Choose a category for this transaction.</p>

                      <form
                        onSubmit={async (e) => {
                          e.preventDefault();
                          if (!customCatName.trim()) return;
                          await apiRequest('/categories', {
                            method: 'POST',
                            body: JSON.stringify({
                              category_name: customCatName.trim(),
                              category_type: isIncomeTx ? 'income' : 'expense',
                            }),
                          });
                          setCustomCatName('');
                          loadSortData();
                        }}
                        className="flex items-center gap-1.5"
                      >
                        <input
                          value={customCatName}
                          onChange={(e) => setCustomCatName(e.target.value)}
                          placeholder="+ Custom category"
                          className="px-2.5 py-1 rounded-lg border border-slate-200 text-xs w-36"
                        />
                        <button
                          type="submit"
                          className="px-2.5 py-1 rounded-lg bg-slate-800 text-white text-xs font-semibold"
                        >
                          Add
                        </button>
                      </form>
                    </div>

                    {/* One shared circular layout for desktop and mobile */}
                    <div className="overflow-x-auto pb-2">
                      <div className="relative isolate w-full min-w-[340px] max-w-[600px] aspect-square mx-auto">
                        <div
                          aria-hidden="true"
                          className="absolute rounded-full border border-dashed border-[#6D28D9]/25 pointer-events-none"
                          style={{ left: '12.5%', top: '12.5%', width: '75%', height: '75%' }}
                        />
                        {ringCats.map((cat, idx) => {
                          const angle = (idx / Math.max(ringCats.length, 1)) * 2 * Math.PI - Math.PI / 2;
                          const x = 50 + Math.cos(angle) * 37.5;
                          const y = 50 + Math.sin(angle) * 37.5;
                          return (
                            <div
                              key={cat.category_id}
                              style={{ left: `${x}%`, top: `${y}%`, width: '23%', transform: 'translate(-50%, -50%)' }}
                              className="absolute z-0"
                            >
                              <CategoryDropZone
                                category={cat}
                                onTapAssign={(cid) => assignCategory(activeTx.transaction_id, cid, 'manual')}
                              />
                            </div>
                          );
                        })}
                        <div
                          className="absolute z-10"
                          style={{ left: '50%', top: '50%', width: '45%', maxWidth: 270, transform: 'translate(-50%, -50%)' }}
                        >
                          <DraggableTxCard tx={activeTx} />
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center justify-center gap-3 max-w-xs mx-auto">
                      <button
                        type="button"
                        onClick={() => assignCategory(activeTx.transaction_id, '', 'skip')}
                        className="flex-1 py-2.5 px-3 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 inline-flex items-center justify-center gap-1.5"
                      >
                        <SkipForward className="w-4 h-4" /> Skip (←)
                      </button>
                      <button
                        type="button"
                        onClick={() => assignCategory(activeTx.transaction_id, activeTx.suggested_category_id || 'cat-other', 'accept')}
                        className="flex-1 py-2.5 px-3 rounded-xl bg-[#0D9488] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                      >
                        <Check className="w-4 h-4" /> Accept (→)
                      </button>
                    </div>

                    {/* More Categories Overflow */}
                    {extraCats.length > 0 && (
                      <div className="text-center space-y-2">
                        <button
                          type="button"
                          onClick={() => setShowMoreCats(!showMoreCats)}
                          className="text-xs font-semibold text-[#6D28D9] hover:underline"
                        >
                          {showMoreCats ? 'Hide Extra Categories' : `More Categories (${extraCats.length})`}
                        </button>
                        {showMoreCats && (
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 max-w-2xl mx-auto">
                            {extraCats.map((cat) => (
                              <CategoryDropZone
                                key={cat.category_id}
                                category={cat}
                                onTapAssign={(cid) => assignCategory(activeTx.transaction_id, cid, 'manual')}
                              />
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })()}
            </DndContext>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <div className="finora-card p-6 border-dashed border-2 border-[#6D28D9]/30 text-center space-y-3">
            <FileSpreadsheet className="w-10 h-10 text-[#6D28D9] mx-auto" />
            <div>
              <h3 className="text-base font-bold">Upload Bank Statement (CSV, XLS, XLSX, PDF)</h3>
              <p className="text-xs text-slate-500 mt-1">
                FINORA normalizes dates and amounts, detects duplicate candidates, flags internal transfers &amp; refunds,
                and lets you confirm before saving.
              </p>
            </div>
            <label className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#6D28D9] text-white text-sm font-semibold cursor-pointer hover:bg-[#5B21B6]">
              <Upload className="w-4 h-4" />
              {uploading ? 'Parsing Statement...' : 'Choose Statement File'}
              <input
                type="file"
                accept=".csv,.xls,.xlsx,.pdf"
                onChange={handleStatementUpload}
                className="hidden"
              />
            </label>
            {uploadError && <p className="text-xs text-rose-600 font-medium">{uploadError}</p>}
            {importMessage && <p className="text-xs text-[#0D9488] font-semibold">{importMessage}</p>}
          </div>

          {statementRows.length > 0 && (
            <div className="finora-card p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold">
                  Review Extracted Rows ({statementRows.length})
                </h3>
                <button
                  onClick={confirmStatementImport}
                  disabled={confirmingImport}
                  className="px-4 py-2 rounded-xl bg-[#0D9488] text-white text-xs font-semibold hover:bg-[#0F766E]"
                >
                  Import &amp; Start Sorting
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 border-b text-slate-500 uppercase">
                    <tr>
                      <th className="py-2 px-3">Date</th>
                      <th className="py-2 px-3">Description</th>
                      <th className="py-2 px-3">Amount</th>
                      <th className="py-2 px-3">Type</th>
                      <th className="py-2 px-3">Suggested Category</th>
                      <th className="py-2 px-3">Flags</th>
                      <th className="py-2 px-3">Skip</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {statementRows.map((r) => {
                      const ch = rowChoices[r.row_id] || {
                        category_id: r.suggested_category_id,
                        transaction_type: r.suggested_type,
                        skip: false,
                      };
                      return (
                        <tr key={r.row_id} className={ch.skip ? 'opacity-50 bg-slate-50' : ''}>
                          <td className="py-2 px-3 whitespace-nowrap">{r.transaction_date}</td>
                          <td className="py-2 px-3 font-medium">{r.description}</td>
                          <td className="py-2 px-3 font-bold">{formatINR(r.amount)}</td>
                          <td className="py-2 px-3">
                            <select
                              value={ch.transaction_type}
                              onChange={(e) =>
                                setRowChoices({
                                  ...rowChoices,
                                  [r.row_id]: { ...ch, transaction_type: e.target.value },
                                })
                              }
                              className="border rounded-lg px-2 py-1 bg-white"
                            >
                              {['Income', 'Expense', 'Internal Transfer', 'Refund', 'Loan Repayment', 'Investment Contribution'].map(
                                (tp) => (
                                  <option key={tp} value={tp}>
                                    {tp}
                                  </option>
                                )
                              )}
                            </select>
                          </td>
                          <td className="py-2 px-3">
                            <select
                              value={ch.category_id}
                              onChange={(e) =>
                                setRowChoices({
                                  ...rowChoices,
                                  [r.row_id]: { ...ch, category_id: e.target.value },
                                })
                              }
                              className="border rounded-lg px-2 py-1 bg-white"
                            >
                              {categories.map((c) => (
                                <option key={c.category_id} value={c.category_id}>
                                  {c.category_name}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="py-2 px-3">
                            {r.is_duplicate_candidate && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-semibold">
                                <AlertTriangle className="w-3 h-3" /> Duplicate?
                              </span>
                            )}
                            {!r.is_duplicate_candidate && r.needs_review && (
                              <span className="px-2 py-0.5 rounded-full bg-[#EDE9FE] text-[#6D28D9] font-semibold">
                                Review
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-3">
                            <input
                              type="checkbox"
                              checked={ch.skip}
                              onChange={(e) =>
                                setRowChoices({
                                  ...rowChoices,
                                  [r.row_id]: { ...ch, skip: e.target.checked },
                                })
                              }
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
