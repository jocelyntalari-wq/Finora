import { Decimal } from 'decimal.js';
import type { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { calculateSafeToSpend, formatINR } from '../shared/finance.js';
import type { Asset, Bill, Budget, Loan, Transaction } from '../shared/types.js';

type FinancialContext = { assets: Asset[]; bills: Bill[]; loans: Loan[]; budgets: Budget[]; transactions: Transaction[]; goals?: unknown[]; emergencyFund?: unknown; liabilities?: unknown[] };
const fields = ['balance','bills','essentials','emi','protectedFunds','emergency','goals'] as const;
type Inputs = Record<typeof fields[number], string>;
const localDay = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0,10);
function fingerprint(ctx: FinancialContext) {
  return createHash('sha256').update(JSON.stringify([localDay(),ctx.emergencyFund, ...[ctx.assets,ctx.bills,ctx.loans,ctx.budgets,ctx.transactions,ctx.goals || [],ctx.liabilities || []].map(rows => rows.map(r => JSON.stringify(r)).sort())])).digest('hex');
}
function ensureTable(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS finora_spending_setup (user_id TEXT PRIMARY KEY, inputs_json TEXT NOT NULL, reviewed_at TEXT NOT NULL, review_day TEXT NOT NULL, fingerprint TEXT NOT NULL)`);
}
function validateInputs(raw: unknown): Inputs | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string,unknown>;
  const result = {} as Inputs;
  for (const field of fields) {
    const val = obj[field];
    if (typeof val !== 'string' && typeof val !== 'number') return null;
    const str = String(val).trim();
    if (!/^\d{1,12}(\.\d{1,2})?$/.test(str)) return null;
    result[field] = new Decimal(str).toFixed(2);
  }
  return result;
}
export function getSpendingSetup(db: DatabaseSync, userId: string, ctx: FinancialContext) {
  ensureTable(db);
  const today = localDay();
  const [year,month] = today.slice(0,7).split('-').map(Number);
  const monthEnd = new Date(Date.UTC(year,month,0)).toISOString().slice(0,10);
  const suggestedBase = calculateSafeToSpend({liquidAssets:ctx.assets,bills:ctx.bills.filter(b => !b.due_date || b.due_date <= monthEnd),loans:ctx.loans,budgets:ctx.budgets,transactions:ctx.transactions,plannedSavingsMonthly:'0'});
  const suggested: Inputs = {balance:suggestedBase.availableFunds,bills:suggestedBase.upcomingBills,essentials:suggestedBase.remainingEssentialExpenses,emi:suggestedBase.plannedEmiCommitments,protectedFunds:'',emergency:'',goals:''};
  // Do not mistake a missing balance for a confirmed zero balance.
  if (!ctx.assets.some(a => ['Bank Balance','Cash','Savings'].includes(a.asset_type))) suggested.balance = '';
  const version = fingerprint(ctx);
  const row = db.prepare('SELECT inputs_json, reviewed_at, review_day, fingerprint FROM finora_spending_setup WHERE user_id = ?').get(userId) as {inputs_json:string;reviewed_at:string;review_day:string;fingerprint:string}|undefined;
  let inputs: Inputs|null = null;
  if (row) { try { inputs=validateInputs(JSON.parse(row.inputs_json)); } catch {} }
  const valid = !!inputs && row?.review_day===today && row?.fingerprint===version;
  const status = valid ? 'estimated' as const : row ? 'review_required' as const : 'setup_required' as const;
  const used = valid && inputs ? inputs : null;
  const d = (field:typeof fields[number]) => new Decimal(used?.[field] || '0');
  const planned = d('emergency').plus(d('goals'));
  const total = d('bills').plus(d('essentials')).plus(d('emi')).plus(d('protectedFunds')).plus(planned);
  const remainder = d('balance').minus(total);
  const confirmedLimit = used ? Decimal.max(0,remainder).toFixed(2) : null;
  const shortfall = used ? Decimal.max(0,remainder.neg()).toFixed(2) : null;
  const notes = used ? [
    `User-reviewed estimate through ${monthEnd}. Not live bank data or a guarantee. Reconfirm after any balance or obligation changes.`,
    `Protected existing funds: ${formatINR(d('protectedFunds'))}; emergency contribution: ${formatINR(d('emergency'))}; goal/other savings contributions: ${formatINR(d('goals'))}.`,
    `Total reserved: ${formatINR(total)}. Shortfall: ${formatINR(shortfall || '0')}.`
  ] : ['Safe-to-Spend unavailable: confirm current balances and remaining commitments in the dashboard setup. Zero in the legacy card is a placeholder, not a spending limit.'];
  return {status, confirmedLimit, shortfall, version, monthEnd, reviewedAt:row?.reviewed_at ?? null, inputs, suggested, totalReserved:used?total.toFixed(2):null,
    availableFunds:d('balance').toFixed(2),upcomingBills:d('bills').toFixed(2),remainingEssentialExpenses:d('essentials').toFixed(2),plannedEmiCommitments:d('emi').toFixed(2),plannedSavingsContributions:planned.toFixed(2),safeToSpend:confirmedLimit ?? '0.00',notes};
}
export function saveSpendingSetup(db: DatabaseSync, userId: string, ctx: FinancialContext, body: unknown) {
  const b = (body || {}) as Record<string,unknown>;
  const inputs = validateInputs(b.inputs);
  if (!inputs || b.confirmed !== true) return {error:'Enter every amount (zero if none) and confirm that balances and obligations are current and not double-counted.',status:400} as const;
  if (b.version !== fingerprint(ctx)) return {error:'Your financial records changed. Refresh and review the amounts again.',status:409} as const;
  ensureTable(db);
  db.prepare(`INSERT INTO finora_spending_setup(user_id,inputs_json,reviewed_at,review_day,fingerprint) VALUES(?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET inputs_json=excluded.inputs_json,reviewed_at=excluded.reviewed_at,review_day=excluded.review_day,fingerprint=excluded.fingerprint`).run(userId,JSON.stringify(inputs),new Date().toISOString(),localDay(),fingerprint(ctx));
  return {data:getSpendingSetup(db,userId,ctx)} as const;
}
export function spendingSetupAnswer(s: ReturnType<typeof getSpendingSetup>): string {
  if (s.confirmedLimit === null) return 'Safe-to-Spend is unavailable until you review and confirm current balances and remaining commitments in the dashboard Safe-to-Spend setup. No spending limit can be inferred from historical income.';
  return [`Your user-reviewed Safe-to-Spend estimate through ${s.monthEnd}: ${formatINR(s.confirmedLimit)}.`, `Available funds: ${formatINR(s.availableFunds)}. Total reserved: ${formatINR(s.totalReserved || '0')}. Shortfall: ${formatINR(s.shortfall || '0')}.`, ...s.notes].join('\n\n');
}
