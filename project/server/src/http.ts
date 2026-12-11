import type { Request, Response, NextFunction } from 'express';
import { ZodError } from 'zod';
import { prisma } from './db';
import type { Prisma } from '@prisma/client';

export class HttpError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) {
    super(message);
  }
}

export const route = (handler: (req: Request, res: Response) => Promise<unknown>) =>
  (req: Request, res: Response, next: NextFunction) => void handler(req, res).catch(next);

export function handleError(error: Error, _req: Request, res: Response, _next: NextFunction) {
  if ('type' in error && error.type === 'entity.too.large') {
    return res.status(413).json({ error: 'PAYLOAD_TOO_LARGE', message: 'Объём данных превышает 1 МБ. Уменьшите размер планировки.' });
  }
  if (error instanceof HttpError) {
    return res.status(error.status).json({ error: error.code, message: error.message, details: error.details });
  }
  if (error instanceof ZodError || error instanceof SyntaxError && 'body' in error) {
    return res.status(400).json({ error: 'VALIDATION', message: error instanceof ZodError
      ? 'Проверьте поле: ' + (error.issues[0]?.path.join('.') || 'параметры запроса') : 'Некорректный JSON.' });
  }
  const code = (error as { code?: unknown; meta?: { code?: unknown } }).code;
  const metaCode = (error as { meta?: { code?: unknown } }).meta?.code;
  const msg = error.message || '';
  if (code === 'P2028' || metaCode === '55P03' || msg.includes('55P03') || msg.toLowerCase().includes('lock timeout')) {
    return res.status(409).json({ error: 'LOCK_TIMEOUT', message: 'Сервер занят, повторите попытку.' });
  }
  console.error('[api]', error);
  return res.status(500).json({ error: 'INTERNAL', message: 'Внутренняя ошибка сервера.' });
}

// Booking, holds and publishing share a transaction lock. No transaction can
// change the available tables or inventory between a check and its write.
export function inventory<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>) {
  return prisma.$transaction(async tx => {
    await tx.$executeRaw`SET LOCAL lock_timeout = '2000ms'`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(42129731)`;
    return fn(tx);
  });
}
