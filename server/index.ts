import 'dotenv/config';
import dotenv from 'dotenv';
dotenv.config({ path: '.env.local', override: false });
import express from 'express';
import multer from 'multer';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import path from 'node:path';
import fs from 'node:fs';
import { getDb } from './db.js';
import { getJwtSecret } from './auth.js';
import { authRouter } from './routes/authRoutes.js';
import { coreRouter } from './routes/coreRoutes.js';
import { statementRouter } from './routes/statementRoutes.js';
import { wealthRouter } from './routes/wealthRoutes.js';
import { advancedRouter } from './routes/advancedRoutes.js';

export function createApp() {
  getJwtSecret();
  getDb();
  const app = express();

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          'connect-src': ["'self'", process.env.VITE_SUPABASE_URL || 'https://atoqzeatmqxwlamtsxba.supabase.co'],
          'upgrade-insecure-requests': process.env.NODE_ENV === 'production' ? [] : null,
        },
      },
    })
  );
  app.use(express.json({ limit: '2mb' }));

  const authLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many requests. Please try again in a moment.' },
  });

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'FINORA API' });
  });

  app.use('/api/auth', authLimiter);
  app.use('/api/auth/demo', rateLimit({
    windowMs: 60_000,
    limit: 6,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many demo sessions. Try again in a minute.' },
  }));
  app.use('/api', authRouter);
  app.use('/api', coreRouter);
  app.use('/api', statementRouter);
  app.use('/api', wealthRouter);
  app.use('/api', advancedRouter);

  // Serve built frontend in production
  const distDir = path.join(process.cwd(), 'dist');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api')) return next();
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  // Global error handler — never expose raw SQL or stack traces
  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (res.headersSent) return _next(err);
    if (err instanceof multer.MulterError) {
      const tooLarge = err.code === 'LIMIT_FILE_SIZE';
      res.status(tooLarge ? 413 : 400).json({
        error: tooLarge ? 'The file exceeds the 10 MB upload limit.' : 'Invalid upload request.',
      });
      return;
    }
    console.error('[FINORA API Error]', err);
    res.status(500).json({ error: 'An unexpected error occurred. Please try again.' });
  });

  return app;
}

const isMainModule =
  process.argv[1] && (process.argv[1].endsWith('index.ts') || process.argv[1].endsWith('index.js'));

if (isMainModule) {
  if (import.meta.url.endsWith('/index.js')) process.env.NODE_ENV ||= 'production';
  const port = Number(process.env.PORT) || 4000;
  const app = createApp();
  app.listen(port, () => {
    console.log(`FINORA API running on http://localhost:${port}`);
  });
}
