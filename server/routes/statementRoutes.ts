import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import { getDb, logAudit, uuid } from '../db.js';
import { requireAuth, type AuthenticatedRequest } from '../auth.js';
import { classifyWithMerchantAndKnn, parseStatementBuffer } from '../statementParser.js';
import { extractReceiptDetails } from '../aiService.js';

export const statementRouter = Router();

const uploadLimiter = rateLimit({
  windowMs: 60_000,
  limit: 12,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => (req as AuthenticatedRequest).auth!.userId,
  message: { error: 'Too many uploads. Try again in a minute.' },
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 8, fieldSize: 8 * 1024 },
});

function getUploadDir(userId: string): string {
  const dir = path.resolve(process.env.FINORA_UPLOAD_DIR || path.join(process.cwd(), 'data', 'uploads'), userId);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

const ALLOWED_STATEMENT_EXTS = new Set(['csv', 'xls', 'xlsx', 'pdf']);

statementRouter.get('/statements', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const list = db
    .prepare('SELECT * FROM statement_imports WHERE user_id = ? ORDER BY created_at DESC')
    .all(req.auth!.userId);
  res.json(list);
});

statementRouter.post('/statements/upload', requireAuth, uploadLimiter, upload.single('file'), async (req: AuthenticatedRequest, res) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: 'Please select a statement file to upload.' });
      return;
    }

    const safeName = path.basename(req.file.originalname);
    const ext = safeName.split('.').pop()?.toLowerCase() || '';
    if (!ALLOWED_STATEMENT_EXTS.has(ext)) {
      res.status(400).json({
        error: 'Unsupported file format. Please upload a PDF, CSV, XLS, or XLSX bank statement.',
      });
      return;
    }

    const parsedRows = await parseStatementBuffer(req.file.buffer, safeName);
    if (parsedRows.length === 0) {
      res.status(422).json({
        error: 'Your statement could not be processed or contained no recognizable transactions. Please check the file format and try again.',
      });
      return;
    }

    const statementId = uuid();
    const storagePath = path.join(getUploadDir(req.auth!.userId), `${statementId}-${safeName}`);
    fs.writeFileSync(storagePath, req.file.buffer);

    const db = getDb();
    const existingTx = db
      .prepare('SELECT transaction_date, amount, LOWER(title) as title FROM transactions WHERE user_id = ? AND is_deleted = 0')
      .all(req.auth!.userId) as Array<{ transaction_date: string; amount: string; title: string }>;

    const existingKeys = new Set(existingTx.map((t) => `${t.transaction_date}|${t.amount}`));

    db.exec('BEGIN');
    try {
      db.prepare(
        `INSERT INTO statement_imports (statement_id, user_id, file_name, file_format, file_size, storage_path, processing_status, total_rows, confirmed_rows)
         VALUES (?, ?, ?, ?, ?, ?, 'ready_for_review', ?, 0)`
      ).run(statementId, req.auth!.userId, safeName, ext.toUpperCase(), req.file.size, storagePath, parsedRows.length);

      const rowStmt = db.prepare(
        `INSERT INTO statement_rows
         (row_id, statement_id, user_id, raw_json, transaction_date, description, debit, credit, amount, reference_number, balance, suggested_type, suggested_category_id, confidence, is_duplicate_candidate, needs_review, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`
      );

      for (const r of parsedRows) {
        const isDup = existingKeys.has(`${r.transactionDate}|${r.amount}`) ? 1 : 0;
        const learned = classifyWithMerchantAndKnn(db, req.auth!.userId, r.description, r.suggestedType);
        const finalCatId = learned.categoryId ?? (r.needsReview ? null : r.suggestedCategoryId);
        const finalConfidence = learned.categoryId ? learned.confidence : r.confidence;
        const needsReview = learned.categoryId ? learned.needsReview : r.needsReview;
        rowStmt.run(
          uuid(),
          statementId,
          req.auth!.userId,
          r.rawJson,
          r.transactionDate,
          r.description,
          r.debit,
          r.credit,
          r.amount,
          r.referenceNumber,
          r.balance,
          r.suggestedType,
          finalCatId,
          finalConfidence,
          isDup,
          needsReview || isDup ? 1 : 0
        );
      }

      logAudit(db, req.auth!.userId, 'STATEMENT_UPLOADED', 'statement_import', statementId, {
        fileName: safeName,
        rows: parsedRows.length,
      });
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }

    res.status(201).json({
      statement_id: statementId,
      file_name: safeName,
      total_rows: parsedRows.length,
      processing_status: 'ready_for_review',
    });
  } catch (err: unknown) {
    if (err instanceof Error && err.message === 'UNSUPPORTED_FORMAT') {
      res.status(400).json({ error: 'Unsupported file format. Please upload PDF, CSV, XLS, or XLSX.' });
      return;
    }
    res.status(422).json({
      error: 'Your statement could not be processed. Please check the file format and try again.',
    });
  }
});

statementRouter.get('/statements/:id/status', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const stmt = db
    .prepare('SELECT * FROM statement_imports WHERE statement_id = ? AND user_id = ?')
    .get(req.params.id, req.auth!.userId);
  if (!stmt) {
    res.status(404).json({ error: 'Statement import not found.' });
    return;
  }
  res.json(stmt);
});

statementRouter.get('/statements/:id/transactions', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT r.*, c.category_name as suggested_category_name
       FROM statement_rows r
       LEFT JOIN categories c ON r.suggested_category_id = c.category_id AND (c.is_default = 1 OR c.user_id = r.user_id)
       WHERE r.statement_id = ? AND r.user_id = ?
       ORDER BY r.transaction_date DESC`
    )
    .all(req.params.id, req.auth!.userId)
    .map((r: Record<string, unknown>) => ({
      ...r,
      is_duplicate_candidate: Boolean(r.is_duplicate_candidate),
      needs_review: Boolean(r.needs_review),
    }));
  res.json(rows);
});

statementRouter.post('/statements/:id/confirm', requireAuth, (req: AuthenticatedRequest, res) => {
  const { rows } = req.body || {};
  if (!Array.isArray(rows)) {
    res.status(400).json({ error: 'Confirmed rows array is required.' });
    return;
  }

  const db = getDb();
  const imp = db
    .prepare('SELECT * FROM statement_imports WHERE statement_id = ? AND user_id = ?')
    .get(req.params.id, req.auth!.userId) as { statement_id: string } | undefined;

  if (!imp) {
    res.status(404).json({ error: 'Statement import not found.' });
    return;
  }

  let confirmedCount = 0;
  db.exec('BEGIN');
  try {
    const insertTx = db.prepare(
      `INSERT INTO transactions
       (transaction_id, user_id, title, amount, transaction_type, category_id, transaction_date, payment_method, description, notes, source, import_reference, classification_status, suggested_category_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'Bank Statement', ?, ?, 'statement', ?, 'pending', ?)`
    );

    for (const item of rows) {
      const dbRow = db
        .prepare('SELECT * FROM statement_rows WHERE row_id = ? AND statement_id = ? AND user_id = ?')
        .get(item.row_id, imp.statement_id, req.auth!.userId) as Record<string, unknown> | undefined;

      if (!dbRow || dbRow.status === 'confirmed') continue;
      if (item.skip) {
        db.prepare(`UPDATE statement_rows SET status = 'skipped' WHERE row_id = ?`).run(item.row_id);
        continue;
      }

      const finalType = String(item.transaction_type || dbRow.suggested_type);
      const finalCat = item.category_id ? String(item.category_id) : (dbRow.suggested_category_id as string | null);
      const title = String(item.title || dbRow.description).slice(0, 80);

      insertTx.run(
        uuid(),
        req.auth!.userId,
        title,
        String(dbRow.amount),
        finalType,
        null,
        String(dbRow.transaction_date),
        String(dbRow.description),
        dbRow.reference_number ? `Ref: ${dbRow.reference_number}` : '',
        `${imp.statement_id}:${String(dbRow.row_id)}`,
        finalCat
      );

      db.prepare(`UPDATE statement_rows SET status = 'confirmed' WHERE row_id = ?`).run(item.row_id);
      confirmedCount++;
    }

    db.prepare(
      `UPDATE statement_imports
       SET confirmed_rows = confirmed_rows + ?, processing_status = 'completed'
       WHERE statement_id = ?`
    ).run(confirmedCount, imp.statement_id);

    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }

  res.json({ confirmedCount, message: `${confirmedCount} transaction(s) imported and queued for Interactive Sort.` });
});

statementRouter.delete('/statements/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const imp = db
    .prepare('SELECT storage_path FROM statement_imports WHERE statement_id = ? AND user_id = ?')
    .get(req.params.id, req.auth!.userId) as { storage_path: string } | undefined;

  if (!imp) {
    res.status(404).json({ error: 'Statement import not found.' });
    return;
  }

  if (imp.storage_path && fs.existsSync(imp.storage_path)) {
    fs.unlinkSync(imp.storage_path);
  }
  db.prepare('DELETE FROM statement_imports WHERE statement_id = ? AND user_id = ?').run(req.params.id, req.auth!.userId);
  res.json({ message: 'Statement import deleted.' });
});

// --- RECEIPT SCANNER (OCR-01) ---
function receiptMimeType(buffer: Buffer): string | undefined {
  if (buffer.subarray(0, 5).toString() === '%PDF-') return 'application/pdf';
  if (buffer.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'image/png';
  if (buffer.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) return 'image/jpeg';
  if (buffer.subarray(0, 4).toString() === 'RIFF' && buffer.subarray(8, 12).toString() === 'WEBP') return 'image/webp';
  return undefined;
}

statementRouter.post('/receipts/scan', requireAuth, uploadLimiter, upload.single('file'), async (req: AuthenticatedRequest, res, next) => {
  if (!req.file) {
    res.status(400).json({ error: 'Please select a receipt image or PDF.' });
    return;
  }
  const mimeType = receiptMimeType(req.file.buffer);
  if (!mimeType) {
    res.status(415).json({ error: 'Receipt uploads must be PDF, PNG, JPEG, or WebP.' });
    return;
  }
  const safeName = path.basename(req.file.originalname);
  const docId = uuid();
  const storagePath = path.join(getUploadDir(req.auth!.userId), `${docId}-${safeName}`);
  try {
    const extracted = await extractReceiptDetails(req.file.buffer, mimeType, req.body?.allowGemini === 'true');
    fs.writeFileSync(storagePath, req.file.buffer);
    try {
      getDb().prepare(
        `INSERT INTO documents (document_id, user_id, document_name, document_type, storage_path, mime_type, file_size, processing_status, extracted_json)
         VALUES (?, ?, ?, 'Receipt', ?, ?, ?, 'ocr_preview', ?)`
      ).run(docId, req.auth!.userId, safeName, storagePath, mimeType, req.file.size, JSON.stringify(extracted));
    } catch (error) {
      fs.rmSync(storagePath, { force: true });
      throw error;
    }
    res.status(201).json({ document_id: docId, ...extracted });
  } catch (error) {
    next(error);
  }
});

// --- DOCUMENT VAULT (DOC-01) ---
statementRouter.get('/documents', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const { type, search, startDate, endDate } = req.query;
  let sql = 'SELECT document_id, user_id, document_name, document_type, mime_type, file_size, processing_status, uploaded_at FROM documents WHERE user_id = ?';
  const params: string[] = [req.auth!.userId];

  if (typeof type === 'string' && type && type !== 'All') {
    sql += ' AND document_type = ?';
    params.push(type);
  }
  if (typeof search === 'string' && search.trim()) {
    sql += ' AND LOWER(document_name) LIKE ?';
    params.push(`%${search.trim().toLowerCase()}%`);
  }
  if (typeof startDate === 'string' && startDate) {
    sql += ' AND date(uploaded_at) >= ?';
    params.push(startDate);
  }
  if (typeof endDate === 'string' && endDate) {
    sql += ' AND date(uploaded_at) <= ?';
    params.push(endDate);
  }

  sql += ' ORDER BY uploaded_at DESC';
  res.json(db.prepare(sql).all(...params));
});

statementRouter.post('/documents', requireAuth, uploadLimiter, upload.single('file'), (req: AuthenticatedRequest, res) => {
  if (!req.file) {
    res.status(400).json({ error: 'Please select a file to upload.' });
    return;
  }
  const safeName = path.basename(req.file.originalname);
  const docType = typeof req.body?.document_type === 'string' ? req.body.document_type : 'General';
  const docId = uuid();
  const storagePath = path.join(getUploadDir(req.auth!.userId), `${docId}-${safeName}`);
  fs.writeFileSync(storagePath, req.file.buffer);

  const db = getDb();
  db.prepare(
    `INSERT INTO documents (document_id, user_id, document_name, document_type, storage_path, mime_type, file_size, processing_status)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'stored')`
  ).run(docId, req.auth!.userId, safeName, docType, storagePath, req.file.mimetype, req.file.size);

  res.status(201).json({ document_id: docId, document_name: safeName, document_type: docType });
});

statementRouter.get('/documents/:id/download', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const doc = db
    .prepare('SELECT document_name, storage_path FROM documents WHERE document_id = ? AND user_id = ?')
    .get(req.params.id, req.auth!.userId) as { document_name: string; storage_path: string } | undefined;

  if (!doc || !fs.existsSync(doc.storage_path)) {
    res.status(404).json({ error: 'Document not found.' });
    return;
  }

  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Cache-Control', 'private, no-store');
  res.download(path.resolve(doc.storage_path), doc.document_name);
});

statementRouter.delete('/documents/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const doc = db
    .prepare('SELECT storage_path FROM documents WHERE document_id = ? AND user_id = ?')
    .get(req.params.id, req.auth!.userId) as { storage_path: string } | undefined;

  if (!doc) {
    res.status(404).json({ error: 'Document not found.' });
    return;
  }
  if (doc.storage_path && fs.existsSync(doc.storage_path)) {
    fs.unlinkSync(doc.storage_path);
  }
  db.prepare('DELETE FROM documents WHERE document_id = ? AND user_id = ?').run(req.params.id, req.auth!.userId);
  res.json({ message: 'Document removed from vault.' });
});
