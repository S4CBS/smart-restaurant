import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, smtpConfigured } from './config';
import { authRouter } from './routes/auth';
import { layout } from './routes/layout';
import { booking } from './routes/booking';
import { admin } from './routes/admin';
import { prisma } from './db';
import { cleanupCodes } from './services/codes';
import { handleError } from './http';
import { attachLive } from './live';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);
  app.use(cors({ origin: config.webOrigins, credentials: true }));
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());

  app.get('/api/health', async (_req, res) => {
    const ok = await prisma.$queryRaw`SELECT 1`.then(() => true).catch(() => false);
    res.status(ok ? 200 : 503).json({ ok, service: 'smart-restaurant-api', database: ok ? 'up' : 'down' });
  });
  app.use(['/api/auth', '/api/v1/auth'], authRouter);
  app.use('/api/v1/layout', layout);
  app.use('/api/v1/booking', booking);
  app.use('/api/v1/admin', admin);
  app.use('/api', (_req, res) => res.status(404).json({ error: 'NOT_FOUND', message: 'Маршрут не найден.' }));
  if (process.env.WEB_DIST) {
    const web = path.resolve(process.env.WEB_DIST);
    app.use(express.static(web));
    app.get('*', (_req, res) => res.sendFile(path.join(web, 'index.html')));
  }
  app.use(handleError);
  return app;
}

const isEntrypoint = Boolean(process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url)));
if (isEntrypoint) {
  const server = createServer(createApp());
  const live = attachLive(server);
  server.listen(config.port, () => {
    console.info(`API: http://localhost:${config.port}`);
    console.info(`SMTP: ${smtpConfigured ? 'настроен' : 'режим разработки'}`);
  });

  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      live.close(() => void prisma.$disconnect().finally(() => process.exit(0)));
    });
  }
  setInterval(() => {
    void cleanupCodes().catch(console.error);
    void prisma.bookingHold.deleteMany({ where: { expiresAt: { lte: new Date() } } }).catch(console.error);
  }, 60_000).unref();
}
