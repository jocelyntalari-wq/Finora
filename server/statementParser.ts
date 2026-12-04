import { parse as parseCsv } from 'csv-parse/sync';
import * as XLSX from 'xlsx';
import { Decimal } from 'decimal.js';
import type { DatabaseSync } from 'node:sqlite';
import { randomUUID as uuid } from 'node:crypto';
import type { TransactionType } from '../shared/types.js';

export interface ParsedStatementRow {
  rawJson: string;
  transactionDate: string;
  description: string;
  debit: string;
  credit: string;
  amount: string;
  referenceNumber: string | null;
  balance: string | null;
  suggestedType: TransactionType;
  suggestedCategoryId: string;
  confidence: 'high' | 'medium' | 'low';
  needsReview: boolean;
}

const KEYWORD_RULES: Array<{
  pattern: RegExp;
  type: TransactionType;
  categoryId: string;
  confidence: 'high' | 'medium';
}> = [
  { pattern: /\b(self transfer|own account|internal transfer|trf to self|sweep)\b/i, type: 'Internal Transfer', categoryId: 'cat-other', confidence: 'high' },
  { pattern: /\b(refund|reversal|cashback|returned|chargeback)\b/i, type: 'Refund', categoryId: 'cat-other', confidence: 'high' },
  { pattern: /\b(salary|payroll|stipend|scholarship|dividend|interest credit|client payment|invoice paid)\b/i, type: 'Income', categoryId: 'cat-salary', confidence: 'high' },
  { pattern: /\b(emi|loan repayment|home loan|edu loan|bajaj finserv|hdfc ltd emi)\b/i, type: 'Loan Repayment', categoryId: 'cat-emi', confidence: 'high' },
  { pattern: /\b(sip|mutual fund|zerodha|groww|ppf|nps|rd deposit)\b/i, type: 'Investment Contribution', categoryId: 'cat-savings', confidence: 'high' },
  { pattern: /\b(swiggy|zomato|restaurant|cafe|bakery|blinkit|zepto|bigbasket|dmart|grocery)\b/i, type: 'Expense', categoryId: 'cat-food', confidence: 'high' },
  { pattern: /\b(rent|landlord|nobroker|maintenance|society)\b/i, type: 'Expense', categoryId: 'cat-rent', confidence: 'high' },
  { pattern: /\b(uber|ola|rapido|irctc|metro|indigo|fuel|petrol|diesel|fastag)\b/i, type: 'Expense', categoryId: 'cat-travel', confidence: 'high' },
  { pattern: /\b(electricity|bescom|tata power|airtel|jio|broadband|wifi|water bill|gas bill|recharge)\b/i, type: 'Expense', categoryId: 'cat-bills', confidence: 'high' },
  { pattern: /\b(amazon|flipkart|myntra|ajio|shopping|mall|decathlon)\b/i, type: 'Expense', categoryId: 'cat-shopping', confidence: 'medium' },
  { pattern: /\b(apollo|pharmeasy|1mg|hospital|clinic|medical|pharmacy)\b/i, type: 'Expense', categoryId: 'cat-medical', confidence: 'high' },
  { pattern: /\b(netflix|spotify|hotstar|prime video|bookmyshow|pvr|inox)\b/i, type: 'Expense', categoryId: 'cat-entertainment', confidence: 'high' },
  { pattern: /\b(tuition|college|coursera|udemy|school|books|exam fee)\b/i, type: 'Expense', categoryId: 'cat-education', confidence: 'high' },
];

export function suggestClassification(
  description: string,
  debit: Decimal,
  credit: Decimal
): { suggestedType: TransactionType; suggestedCategoryId: string; confidence: 'high' | 'medium' | 'low'; needsReview: boolean } {
  for (const rule of KEYWORD_RULES) {
    if (rule.pattern.test(description)) {
      // Guard: if keyword says Income but it's actually a debit, mark uncertain
      if ((['Income', 'Refund'].includes(rule.type) && debit.gt(0) && credit.eq(0)) ||
          (['Expense', 'Loan Repayment', 'Investment Contribution'].includes(rule.type) && credit.gt(0) && debit.eq(0))) {
        return {
          suggestedType: credit.gt(0) ? 'Income' : 'Expense',
          suggestedCategoryId: 'cat-other',
          confidence: 'low',
          needsReview: true,
        };
      }
      return {
        suggestedType: rule.type,
        suggestedCategoryId: rule.categoryId,
        confidence: rule.confidence,
        needsReview: rule.confidence !== 'high',
      };
    }
  }

  // SRS 4.6: Do not assume all credits are income or all debits are expenses without flagging review
  if (credit.gt(0) && debit.eq(0)) {
    return {
      suggestedType: 'Income',
      suggestedCategoryId: 'cat-other',
      confidence: 'low',
      needsReview: true,
    };
  }

  return {
    suggestedType: 'Expense',
    suggestedCategoryId: 'cat-other',
    confidence: 'low',
    needsReview: true,
  };
}

function normalizeDate(raw: unknown): string {
  if (raw === null || raw === undefined) throw new Error('MISSING_OR_INVALID_TRANSACTION_DATE');
  if (typeof raw === 'number') {
    // Excel serial date
    const parsed = XLSX.SSF.parse_date_code(raw);
    if (parsed) {
      const m = String(parsed.m).padStart(2, '0');
      const d = String(parsed.d).padStart(2, '0');
      return `${parsed.y}-${m}-${d}`;
    }
  }
  const str = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) return str.slice(0, 10);
  const dmy = str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})$/);
  if (dmy) {
    const day = dmy[1].padStart(2, '0');
    const mon = dmy[2].padStart(2, '0');
    const yr = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3];
    return `${yr}-${mon}-${day}`;
  }
  const parsed = new Date(str);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString().slice(0, 10);
  }
  throw new Error('MISSING_OR_INVALID_TRANSACTION_DATE');
}

function parseAmount(raw: unknown): Decimal {
  if (raw === null || raw === undefined || raw === '') return new Decimal(0);
  const cleaned = String(raw).replace(/(?:INR|Rs\.?)/gi, '').replace(/[₹,\s]/g, '').replace(/^\((.*)\)$/, '-$1');
  if (!cleaned || !Number.isFinite(Number(cleaned))) return new Decimal(0);
  return new Decimal(cleaned).abs();
}

function pickField(record: Record<string, unknown>, candidates: string[]): unknown {
  const keys = Object.keys(record);
  for (const cand of candidates) {
    const found = keys.find((k) => k.toLowerCase().replace(/[^a-z0-9]/g, '') === cand);
    if (found !== undefined && record[found] !== undefined && record[found] !== '') {
      return record[found];
    }
  }
  return undefined;
}

function normalizeRecords(records: Array<Record<string, unknown>>): ParsedStatementRow[] {
  const rows: ParsedStatementRow[] = [];

  for (const rec of records) {
    const status = String(pickField(rec, ['status', 'transactionstatus']) || '').trim();
    if (/^(failed|pending|cancelled|canceled|declined|unsuccessful|expired)$/i.test(status)) continue;
    const dateVal = pickField(rec, ['transactiondate', 'txndate', 'date', 'valuedate']);
    const descVal = pickField(rec, ['description', 'narration', 'particulars', 'details', 'merchant', 'title', 'transactiondetails', 'name', 'counterparty']);
    const debitVal = pickField(rec, ['debit', 'withdrawal', 'withdrawalamt', 'debitamount', 'dr']);
    const creditVal = pickField(rec, ['credit', 'deposit', 'depositamt', 'creditamount', 'cr']);
    const amountVal = pickField(rec, ['amount', 'txnamount', 'value']);
    const typeVal = pickField(rec, ['type', 'drcr', 'transactiontype', 'direction']);
    const refVal = pickField(rec, ['referencenumber', 'refno', 'ref', 'utr', 'utrno', 'transactionid', 'chqno']);
    const balVal = pickField(rec, ['balance', 'closingbalance', 'availablebalance']);

    const description = descVal ? String(descVal).trim() : '';
    if (!description && !debitVal && !creditVal && !amountVal) continue;

    let debit = parseAmount(debitVal);
    let credit = parseAmount(creditVal);

    if (debit.eq(0) && credit.eq(0) && amountVal !== undefined) {
      const rawStr = String(amountVal).replace(/[₹,\s]/g, '');
      const typeStr = typeVal ? String(typeVal).toLowerCase() : '';
      const amt = parseAmount(amountVal);
      if (rawStr.startsWith('-') || /^(dr|debit|expense|paid|sent|payment sent)$/.test(typeStr.trim())) {
        debit = amt;
      } else if (/^(cr|credit|income|received|payment received|refund)$/.test(typeStr.trim()) || rawStr.startsWith('+')) {
        credit = amt;
      } else if (amt.gt(0)) {
        throw new Error('AMBIGUOUS_TRANSACTION_DIRECTION');
      }
    }

    if (credit.gt(0) && debit.gt(0)) throw new Error('AMBIGUOUS_TRANSACTION_DIRECTION');
    const finalAmount = credit.gt(0) ? credit : debit;
    if (finalAmount.lte(0)) continue;

    const date = normalizeDate(dateVal);
    if (!isValidIsoDate(date)) throw new Error('MISSING_OR_INVALID_TRANSACTION_DATE');
    const classification = suggestClassification(description || 'Bank Entry', debit, credit);

    rows.push({
      rawJson: JSON.stringify(rec),
      transactionDate: date,
      description: description || 'Unlabelled Bank Transaction',
      debit: debit.toFixed(2),
      credit: credit.toFixed(2),
      amount: finalAmount.toFixed(2),
      referenceNumber: refVal ? String(refVal).trim() : null,
      balance: balVal !== undefined ? parseAmount(balVal).toFixed(2) : null,
      suggestedType: classification.suggestedType,
      suggestedCategoryId: classification.suggestedCategoryId,
      confidence: classification.confidence,
      needsReview: classification.needsReview,
    });
  }

  return rows;
}

function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

// Supports text-based statements with an explicit debit/credit marker.
// Keep extraction separate so it can be tested without reading a private statement.
export function parseStatementText(text: string): ParsedStatementRow[] {
  const month = '(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)';
  const datePattern = `(?:\\d{4}-\\d{2}-\\d{2}|\\d{1,2}[/.-]\\d{1,2}[/.-]\\d{2,4}|${month}\\s+\\d{1,2},?\\s+\\d{4}|\\d{1,2}\\s+${month},?\\s+\\d{4})`;
  const dateAtStart = new RegExp(`^\\s*(${datePattern})(?=\\s|$)`, 'i');
  const amount = '((?:\\d{1,3}(?:,\\d{2,3})+|\\d+)(?:\\.\\d{1,2})?)';
  const currency = '(?:₹|INR|Rs\\.?)?';
  const marker = '(DEBIT|CREDIT|DR|CR)';
  const markerFirst = new RegExp(`\\b${marker}\\b\\s*${currency}\\s*${amount}(?![\\d,.])`, 'gi');
  const amountFirst = new RegExp(`${currency}\\s*${amount}\\s+${marker}\\b`, 'gi');
  const blocks: Array<{date: string; lines: string[]}> = [];
  for (const line of text.split(/\r?\n/).map(l => l.trim()).filter(Boolean)) {
    const match = line.match(dateAtStart);
    if (match) {
      blocks.push({date: match[1], lines: [line.slice(match[0].length).trim()]});
    } else if (blocks.length) {
      blocks[blocks.length - 1].lines.push(line);
    }
  }
  const rows: ParsedStatementRow[] = [];
  for (const block of blocks) {
    const body = block.lines.join(' ').replace(/\s+/g, ' ').trim();
    if (/\b(?:status\s*:?\s*(?:failed|pending|declined|cancelled|canceled)|payment failed|transaction failed)\b/i.test(body)) continue;
    // Do not guess an amount from reference IDs, balances or dates.
    const first = [...body.matchAll(markerFirst)];
    const second = first.length ? [] : [...body.matchAll(amountFirst)];
    if (first.length + second.length !== 1) {
      // Date-only headers are not transactions; a payment-looking block is an error.
      if (/\b(?:paid to|received from|debit|credit|transaction id|utr)\b|₹/i.test(body)) throw new Error('UNRECOGNIZED_PDF_TRANSACTION');
      continue;
    }
    const match = (first[0] || second[0]);
    const isCredit = /^(CR|CREDIT)$/i.test(first.length ? match[1] : match[2]);
    const amt = parseAmount(first.length ? match[2] : match[1]);
    if (amt.lte(0)) throw new Error('INVALID_PDF_AMOUNT');
    const date = normalizeDate(block.date.replace(/\./g, '/'));
    if (!isValidIsoDate(date)) throw new Error('MISSING_OR_INVALID_TRANSACTION_DATE');
    const withoutAmount = body.slice(0, match.index!) + ' ' + body.slice(match.index! + match[0].length);
    const paid = withoutAmount.match(/\b(Paid to|Received from|Refund from)\s+(.+?)(?=\s+(?:Transaction ID|UTR(?: No\.?)?|Paid by|Credited to|Status|Date Transaction Details|\d{1,2}:\d{2}\s*(?:AM|PM))\b|$)/i);
    let desc = paid ? `${paid[1]} ${paid[2]}` : withoutAmount.split(/\b(?:Transaction ID|UTR(?: No\.?)?|Paid by|Credited to|Status|Date Transaction Details)\b/i)[0];
    desc = desc.replace(/\b\d{1,2}:\d{2}\s*(?:AM|PM)?\b/gi, '').replace(/\s+/g, ' ').trim();
    if (!desc || /^(?:paid to|received from)$/i.test(desc)) throw new Error('MISSING_PDF_DESCRIPTION');
    if ((/\bpaid to\b/i.test(desc) && isCredit) || (/\breceived from\b/i.test(desc) && !isCredit)) throw new Error('AMBIGUOUS_TRANSACTION_DIRECTION');
    const ref = body.match(/\bUTR(?:\s*(?:No\.?|Number))?\s*[:#]?\s*([A-Z0-9]{6,})\b/i) || body.match(/\bTransaction ID\s*[:#]?\s*([A-Z0-9]{6,})\b/i);
    const debit = isCredit ? new Decimal(0) : amt;
    const credit = isCredit ? amt : new Decimal(0);
    const cls = suggestClassification(desc, debit, credit);
    rows.push({rawJson: JSON.stringify({rawBlock: body}), transactionDate: date, description: desc, debit: debit.toFixed(2), credit: credit.toFixed(2), amount: amt.toFixed(2), referenceNumber: ref?.[1] || null, balance: null, ...cls, needsReview: true});
  }
  return rows;
}

export async function parseStatementBuffer(
  buffer: Buffer,
  fileName: string
): Promise<ParsedStatementRow[]> {
  const ext = fileName.split('.').pop()?.toLowerCase() || '';

  if (ext === 'csv') {
    const text = buffer.toString('utf8');
    const records = parseCsv(text, {
      columns: true,
      bom: true,
      skip_empty_lines: true,
      trim: true,
      relax_column_count: true,
    }) as Array<Record<string, unknown>>;
    return normalizeRecords(records);
  }

  if (ext === 'xls' || ext === 'xlsx') {
    const wb = XLSX.read(buffer, { type: 'buffer' });
    const firstSheet = wb.SheetNames[0];
    if (!firstSheet) return [];
    const sheet = wb.Sheets[firstSheet];
    const records = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });
    return normalizeRecords(records);
  }

  if (ext === 'pdf') {
    const { PDFParse } = await import('pdf-parse');
    const reader = new PDFParse({ data: new Uint8Array(buffer) });
    try {
      const { text } = await reader.getText({ pageJoiner: '' });
      return parseStatementText(text);
    } finally {
      await reader.destroy();
    }
  }

  throw new Error('UNSUPPORTED_FORMAT');
}

const NOISE_TOKENS = new Set([
  'demo', 'paid', 'received', 'refund', 'upi', 'imps', 'neft', 'rtgs', 'pos', 'txn', 'ref', 'utr', 'pay', 'payment',
  'to', 'from', 'by', 'via', 'in', 'at', 'on', 'for', 'the', 'and', 'ltd', 'pvt',
  'okaxis', 'okicici', 'okhdfcbank', 'oksbi', 'ybl', 'ibl', 'axl',
]);

export function tokenizeDescription(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !NOISE_TOKENS.has(t));
}

export function normalizeMerchantKey(description: string): string {
  const tokens = tokenizeDescription(description);
  if (tokens.length === 0) return '';
  const known = ['swiggy', 'zomato', 'blinkit', 'zepto', 'uber', 'rapido', 'netflix', 'spotify'];
  const merchant = known.find(k => tokens.some(t => t === k || t === k + 'food' || t === k + 'delivery'));
  if (merchant) return merchant;
  return tokens.slice(0, 2).join(' ');
}

export function recordMerchantLearning(
  db: DatabaseSync,
  userId: string,
  description: string,
  transactionType: string,
  categoryId: string
): void {
  const merchantKey = normalizeMerchantKey(description);
  if (!merchantKey || !categoryId) return;
  db.prepare(
    `INSERT INTO merchant_category_rules (rule_id, user_id, merchant_key, category_id, transaction_type, hit_count, updated_at)
     VALUES (?, ?, ?, ?, ?, 1, datetime('now'))
     ON CONFLICT(user_id, merchant_key, transaction_type)
     DO UPDATE SET category_id = excluded.category_id, hit_count = hit_count + 1, updated_at = datetime('now')`
  ).run(uuid(), userId, merchantKey, categoryId, transactionType);
}

export function classifyWithMerchantAndKnn(
  db: DatabaseSync,
  userId: string,
  description: string,
  transactionType: string
): { categoryId: string | null; confidence: number; source: 'merchant_rule' | 'knn' | 'uncertain'; needsReview: boolean } {
  // KNN over confirmed user transaction history
  const history = db
    .prepare(
      `SELECT title, description, category_id FROM transactions
       WHERE user_id = ? AND transaction_type = ? AND category_id IS NOT NULL AND is_deleted = 0
         AND classification_status IN ('manual', 'confirmed', 'accepted')
       ORDER BY created_at DESC LIMIT 200`
    )
    .all(userId, transactionType) as Array<{ title: string; description: string; category_id: string }>;

  // Learn from current confirmed labels, so undo or deletion cannot leave a stale rule active.
  const merchantKey = normalizeMerchantKey(description);
  const exact = history.filter(row => merchantKey && normalizeMerchantKey(row.description || row.title) === merchantKey);
  const labels = new Set(exact.map(row => row.category_id));
  if (labels.size === 1) return {categoryId: exact[0].category_id, confidence: 0.96, source: 'merchant_rule', needsReview: false};
  if (labels.size > 1) return {categoryId: null, confidence: 0.2, source: 'uncertain', needsReview: true};

  if (history.length >= 3) {
    const targetTokens = new Set(tokenizeDescription(description));
    if (targetTokens.size > 0) {
      const scored = history
        .map((row) => {
          const rowTokens = new Set(tokenizeDescription(`${row.title} ${row.description}`));
          let overlap = 0;
          for (const t of targetTokens) {
            if (rowTokens.has(t)) overlap++;
          }
          const union = targetTokens.size + rowTokens.size - overlap;
          const sim = union > 0 ? overlap / union : 0;
          return { categoryId: row.category_id, sim };
        })
        .filter((s) => s.sim >= 0.3)
        .sort((a, b) => b.sim - a.sim)
        .slice(0, 5);

      if (scored.length >= 2 && scored[0].sim >= 0.5) {
        const votes = new Map<string, number>();
        let totalWeight = 0;
        for (const s of scored) {
          votes.set(s.categoryId, (votes.get(s.categoryId) || 0) + s.sim);
          totalWeight += s.sim;
        }
        const ranked = Array.from(votes.entries()).sort((a, b) => b[1] - a[1]);
        const best = ranked[0];
        const confidence = totalWeight > 0 ? best[1] / totalWeight : 0;
        if (confidence >= 0.7 && (best[1] - (ranked[1]?.[1] || 0)) / totalWeight >= 0.25) {
          return {
            categoryId: best[0],
            confidence: Number(confidence.toFixed(2)),
            source: 'knn',
            needsReview: true,
          };
        }
      }
    }
  }

  return { categoryId: null, confidence: 0.2, source: 'uncertain', needsReview: true };
}
