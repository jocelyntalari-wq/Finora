import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createHmac } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as XLSX from 'xlsx';
import { jsPDF } from 'jspdf';
import nodemailer from 'nodemailer';
import { getJwtSecret } from '../server/auth.js';
import { createApp } from '../server/index.js';
import { closeDb, getDb } from '../server/db.js';
import type { Express } from 'express';

let app: Express;
let tokenA = '';
let tokenB = '';
const uploadDir = mkdtempSync(path.join(tmpdir(), 'finora-api-test-'));
const previousUploadDir = process.env.FINORA_UPLOAD_DIR;

beforeAll(() => {
  process.env.FINORA_DB_PATH = ':memory:';
  process.env.FINORA_UPLOAD_DIR = uploadDir;
  app = createApp();
});

afterAll(() => {
  closeDb();
  rmSync(uploadDir, { recursive: true, force: true });
  if (previousUploadDir === undefined) delete process.env.FINORA_UPLOAD_DIR;
  else process.env.FINORA_UPLOAD_DIR = previousUploadDir;
});

describe('FINORA API Integration & Security Tests (SRS Section 13 & 14)', () => {
  it('TC-01, TC-02, TC-03: registers user, logs in, and rejects wrong password', async () => {
    const reg = await request(app).post('/api/auth/register').send({
      email: 'alice@finora.in',
      password: 'Password123',
      fullName: 'Alice Test',
      preferredLanguage: 'en',
      financialCategory: 'Student',
    });
    expect(reg.status).toBe(201);
    expect(reg.body.token).toBeTruthy();
    tokenA = reg.body.token;

    const badLogin = await request(app).post('/api/auth/login').send({
      email: 'alice@finora.in',
      password: 'WrongPassword',
    });
    expect(badLogin.status).toBe(401);

    const regB = await request(app).post('/api/auth/register').send({
      email: 'bob@finora.in',
      password: 'Password123',
      fullName: 'Bob Test',
    });
    tokenB = regB.body.token;
  });

  it('TC-04 to TC-07 & TC-19: creates, edits, deletes transactions and enforces cross-user isolation', async () => {
    const createTx = await request(app)
      .post('/api/transactions')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        title: 'Internship Stipend',
        amount: '25000',
        transaction_type: 'Income',
        category_id: 'cat-pocket-money',
        transaction_date: '2026-11-05',
      });
    expect(createTx.status).toBe(201);
    const txId = createTx.body.transaction_id;

    // Cross-user access denied (TC-19)
    const crossGet = await request(app)
      .get(`/api/transactions/${txId}`)
      .set('Authorization', `Bearer ${tokenB}`);
    expect(crossGet.status).toBe(404);

    // Edit transaction (TC-06)
    const editTx = await request(app)
      .put(`/api/transactions/${txId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ amount: '30000' });
    expect(editTx.status).toBe(200);
    expect(editTx.body.amount).toBe('30000.00');

    // Verify overview reflects updated income
    const ov1 = await request(app).get('/api/analytics/overview').set('Authorization', `Bearer ${tokenA}`);
    expect(ov1.body.savings.income).toBe('30000.00');

    // Delete transaction excludes from totals (TC-07)
    const delTx = await request(app)
      .delete(`/api/transactions/${txId}`)
      .set('Authorization', `Bearer ${tokenA}`);
    expect(delTx.status).toBe(200);

    const ov2 = await request(app).get('/api/analytics/overview').set('Authorization', `Bearer ${tokenA}`);
    expect(ov2.body.savings.income).toBe('0.00');
  });

  it('TC-08, TC-09: uploads valid CSV statement and rejects unsupported file format', async () => {
    const csv = 'Date,Description,Debit,Credit\n2026-11-10,Swiggy Order,450.00,0\n2026-11-11,Scholarship Credit,0,15000\n';
    const up = await request(app)
      .post('/api/statements/upload')
      .set('Authorization', `Bearer ${tokenA}`)
      .attach('file', Buffer.from(csv), 'statement.csv');

    expect(up.status).toBe(201);
    expect(up.body.total_rows).toBe(2);

    const badUp = await request(app)
      .post('/api/statements/upload')
      .set('Authorization', `Bearer ${tokenA}`)
      .attach('file', Buffer.from('not valid'), 'virus.exe');
    expect(badUp.status).toBe(400);
  });

  it('TC-10, TC-11: categorises transaction and undoes categorisation', async () => {
    const tx = await request(app)
      .post('/api/transactions')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        title: 'Zomato Lunch',
        amount: '320',
        transaction_type: 'Expense',
        transaction_date: '2026-11-12',
      });
    const txId = tx.body.transaction_id;

    const assign = await request(app)
      .put(`/api/transactions/${txId}/category`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ category_id: 'cat-food', action: 'manual' });
    expect(assign.status).toBe(200);
    expect(assign.body.category_id).toBe('cat-food');

    const undo = await request(app)
      .post('/api/categorisation/undo')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(undo.status).toBe(200);
  });

  it('TC-20, TC-21, TC-23: queries FINORABOT, runs non-mutating simulation, switches language & category safely', async () => {
    const bot = await request(app)
      .post('/api/ai/chat')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ question: 'How much did I spend this month?' });
    expect(bot.status).toBe(200);
    expect(bot.body.answer).toContain('320.00');

    const sim = await request(app)
      .post('/api/ai/simulate')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ scenarioType: 'Salary Increase', monthlyIncomeDelta: '20000', monthsHorizon: 6 });
    expect(sim.status).toBe(200);
    expect(sim.body.isSimulation).toBe(true);

    // Switch language & category without deleting transactions
    const langRes = await request(app)
      .put('/api/profile/language')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ preferred_language: 'te' });
    expect(langRes.status).toBe(200);

    const catRes = await request(app)
      .put('/api/profile/category')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ financial_category: 'Entrepreneur' });
    expect(catRes.status).toBe(200);

    const txs = await request(app).get('/api/transactions').set('Authorization', `Bearer ${tokenA}`);
    expect(txs.body.length).toBeGreaterThan(0);
  });

  it('sends a recovery code through the Brevo SMTP configuration', async () => {
    vi.stubEnv('BREVO_SMTP_LOGIN', 'test@smtp-brevo.com');
    vi.stubEnv('BREVO_SMTP_KEY', 'test-smtp-key');
    vi.stubEnv('FINORA_RESET_FROM', 'recovery@example.invalid');
    const sendMail = vi.fn().mockResolvedValue({});
    const transport = vi.spyOn(nodemailer, 'createTransport')
      .mockReturnValue({ sendMail } as unknown as ReturnType<typeof nodemailer.createTransport>);

    try {
      const email = 'brevo-test@example.invalid';
      const account = await request(app).post('/api/auth/register')
        .send({ email, password: 'OriginalPassword123', fullName: 'Brevo Test' });
      expect(account.status).toBe(201);
      const recovery = await request(app).post('/api/auth/request-password-reset').send({ email });
      expect(recovery.status).toBe(200);
      expect(transport).toHaveBeenCalledWith(expect.objectContaining({
        host: 'smtp-relay.brevo.com', port: 587, requireTLS: true,
        auth: { user: 'test@smtp-brevo.com', pass: 'test-smtp-key' },
      }));
      expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({
        from: 'recovery@example.invalid', to: email, text: expect.stringMatching(/\n\n\d{6}$/),
      }));
    } finally {
      transport.mockRestore();
      vi.unstubAllEnvs();
    }
  });

  it('resets passwords only with a current one-time code and invalidates older sessions', async () => {
    const email = 'recovery@finora.in';
    const original = await request(app).post('/api/auth/register')
      .send({ email, password: 'OriginalPassword123', fullName: 'Recovery Test' });
    expect(original.status).toBe(201);
    expect((await request(app).post('/api/auth/reset-password')
      .send({ email, newPassword: 'UpdatedPassword123' })).status).toBe(400);

    const code = '012345';
    const hash = createHmac('sha256', getJwtSecret()).update(JSON.stringify(['password-reset', email, code])).digest('hex');
    const seedCode = () => getDb().prepare(
      'INSERT INTO password_resets (token_hash, user_id, expires_at) VALUES (?, ?, unixepoch() + 900)'
    ).run(hash, original.body.userId);
    seedCode();
    const reset = { email, token: code, newPassword: 'UpdatedPassword123' };
    expect((await request(app).post('/api/auth/reset-password').send({ ...reset, email: 'alice@finora.in' })).status).toBe(400);
    for (let attempt = 0; attempt < 5; attempt++) {
      expect((await request(app).post('/api/auth/reset-password').send({ ...reset, token: '654321' })).status).toBe(400);
    }
    expect((await request(app).post('/api/auth/reset-password').send(reset)).status).toBe(400);
    getDb().prepare('DELETE FROM password_resets WHERE token_hash = ?').run(hash);
    seedCode();
    expect((await request(app).post('/api/auth/reset-password').send(reset)).status).toBe(200);
    expect((await request(app).post('/api/auth/reset-password').send(reset)).status).toBe(400);
    expect((await request(app).get('/api/profile')
      .set('Authorization', `Bearer ${original.body.token}`)).status).toBe(401);
    const login = await request(app).post('/api/auth/login').send({ email, password: reset.newPassword });
    expect(login.status).toBe(200);
    const authorization = `Bearer ${login.body.token}`;
    expect((await request(app).post('/api/auth/logout').set('Authorization', authorization)).status).toBe(200);
    expect((await request(app).get('/api/profile').set('Authorization', authorization)).status).toBe(401);
  });

  it('serves only authenticated owner downloads as attachments', async () => {
    const owner = `Bearer ${tokenA}`;
    const uploaded = await request(app).post('/api/documents').set('Authorization', owner)
      .attach('file', Buffer.from('<p>Finora sample document</p>'), {
        filename: 'example.html',
        contentType: 'text/html',
      });
    expect(uploaded.status).toBe(201);
    const url = `/api/documents/${uploaded.body.document_id}/download`;
    expect((await request(app).get(url).query({ token: tokenA })).status).toBe(401);
    expect((await request(app).get(url).set('Authorization', `Bearer ${tokenB}`)).status).toBe(404);
    const response = await request(app).get(url).set('Authorization', owner);
    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toBe('application/octet-stream');
    expect(response.headers['content-disposition']).toMatch(/^attachment;/);
    expect(response.body.toString()).toBe('<p>Finora sample document</p>');
  });

  it('isolates two demo workspaces with independent data', async () => {
    const first = await request(app).post('/api/auth/demo').send({ category: 'Student' });
    const second = await request(app).post('/api/auth/demo').send({ category: 'Employee' });
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(first.body.userId).not.toBe(second.body.userId);
    const firstProfile = await request(app).get('/api/profile').set('Authorization', `Bearer ${first.body.token}`);
    const secondProfile = await request(app).get('/api/profile').set('Authorization', `Bearer ${second.body.token}`);
    expect(firstProfile.body.financial_category).toBe('Student');
    expect(secondProfile.body.financial_category).toBe('Employee');
    const firstRecords = await request(app).get('/api/transactions').set('Authorization', `Bearer ${first.body.token}`);
    expect(firstRecords.body.length).toBeGreaterThan(0);
    const record = await request(app).get(`/api/transactions/${firstRecords.body[0].transaction_id}`)
      .set('Authorization', `Bearer ${second.body.token}`);
    expect(record.status).toBe(404);
  });

  it('enforces household membership on expense and settlement records', async () => {
    const owner = `Bearer ${tokenA}`;
    const createHousehold = async (name: string) => {
      const created = await request(app).post('/api/households').set('Authorization', owner)
        .send({ household_name: name });
      expect(created.status).toBe(201);
      const list = await request(app).get('/api/households').set('Authorization', owner);
      return list.body.find((row: { household_id: string }) => row.household_id === created.body.household_id);
    };
    const main = await createHousehold('Main household');
    const other = await createHousehold('Second household');
    const member = await request(app).post(`/api/households/${main.household_id}/members`)
      .set('Authorization', owner).send({ member_name: 'Bob Test', member_email: 'bob@finora.in', permission_level: 'editor' });
    expect(member.status).toBe(201);

    const expenses = `/api/households/${main.household_id}/expenses`;
    expect((await request(app).post(expenses).set('Authorization', owner)
      .send({ title: 'Groceries', total_amount: '500', paid_by_member_id: other.members[0].member_id })).status).toBe(400);
    expect((await request(app).post(expenses).set('Authorization', owner)
      .send({ title: 'Groceries', total_amount: '500', paid_by_member_id: main.members[0].member_id })).status).toBe(201);
    const settlements = `/api/households/${main.household_id}/settlements`;
    const payment = { amount: '250', payer_member_id: member.body.member_id };
    expect((await request(app).post(settlements).set('Authorization', owner)
      .send({ ...payment, receiver_member_id: other.members[0].member_id })).status).toBe(400);
    expect((await request(app).post(settlements).set('Authorization', owner)
      .send({ ...payment, receiver_member_id: main.members[0].member_id })).status).toBe(201);

    expect((await request(app).put(`/api/households/${main.household_id}/members/${member.body.member_id}`)
      .set('Authorization', owner).send({ invitation_status: 'pending' })).status).toBe(200);
    expect((await request(app).get(expenses).set('Authorization', `Bearer ${tokenB}`)).status).toBe(403);
  });

  it.each(['xls', 'xlsx'] as const)('imports a valid %s statement with the updated parser', async (format) => {
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
      ['Date', 'Description', 'Debit', 'Credit'],
      ['2026-11-04', 'Stationery', '120.00', ''],
    ]));
    const response = await request(app).post('/api/statements/upload')
      .set('Authorization', `Bearer ${tokenA}`)
      .attach('file', XLSX.write(workbook, { type: 'buffer', bookType: format }), `statement.${format}`);
    expect(response.status).toBe(201);
  });

  it('generates a PDF and imports its transaction text through the statement route', async () => {
    const pdf = new jsPDF();
    pdf.text('2026-11-04 Paid to Stationery DEBIT INR 120.00', 14, 20);
    const response = await request(app).post('/api/statements/upload')
      .set('Authorization', `Bearer ${tokenA}`)
      .attach('file', Buffer.from(pdf.output('arraybuffer')), 'statement.pdf');
    expect(response.status).toBe(201);
  });

  it('loads the main financial views with seeded demo data', async () => {
    const account = await request(app).post('/api/auth/demo').send({ category: 'Employee' });
    expect(account.status).toBe(200);
    for (const endpoint of [
      '/analytics/overview', '/analytics/safe-to-spend', '/analytics/health-score', '/analytics/reports',
      '/budgets', '/goals', '/wishlist', '/emergency', '/bills', '/loans', '/wealth', '/investments',
      '/calendar', '/households', '/alerts', '/challenges', '/learning', '/tax', '/profile/export',
    ]) {
      const response = await request(app).get(`/api${endpoint}`)
        .set('Authorization', `Bearer ${account.body.token}`);
      expect(response.status, endpoint).toBe(200);
    }
  });

  it('provides a manual receipt form without fabricating transaction details', async () => {
    const response = await request(app).post('/api/receipts/scan')
      .set('Authorization', `Bearer ${tokenA}`)
      .attach('file', Buffer.from('%PDF-1.7\n'), 'receipt.pdf');
    expect(response.status).toBe(201);
    expect(response.body.merchantName).toBe('');
    expect(response.body.amount).toBe('');
    expect(response.body.date).toBe('');
    const transaction = await request(app).post('/api/transactions')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        title: 'Stationery', amount: '120.00', transaction_type: 'Expense', transaction_date: '2026-11-04',
        category_id: 'cat-other', source: 'ocr', receipt_document_id: response.body.document_id,
      });
    expect(transaction.status).toBe(201);
  });
});
