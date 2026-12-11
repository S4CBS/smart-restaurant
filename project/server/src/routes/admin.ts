import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db';
import { HttpError, inventory, route } from '../http';
import { requireAuth, requireRole } from '../middleware/auth';

export const admin = Router();
const admins = requireRole('admin');
const userFields = { id: true, name: true, email: true, role: true, isBlocked: true, createdAt: true } as const;

admin.get('/users', requireAuth, admins, route(async (_req, res) => {
  const users = await prisma.user.findMany({ select: { ...userFields, _count: { select: { reservations: { where: { status: 'no_show' } } } } },
    orderBy: { createdAt: 'desc' }, take: 200 });
  res.json(users);
}));

admin.patch('/users/:id', requireAuth, admins, route(async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const input = z.object({ role: z.enum(['guest','constructor','manager','admin']).optional(), isBlocked: z.boolean().optional() })
    .refine(fields => Object.keys(fields).length > 0).parse(req.body);
  if (id === req.user!.id) throw new HttpError(422, 'SELF_CHANGE', 'Для изменения вашего аккаунта нужен другой администратор.');
  const result = await inventory(async tx => {
    const existing = await tx.user.findUnique({ where: { id } });
    if (!existing) throw new HttpError(404, 'NOT_FOUND', 'Пользователь не найден.');
    const updated = await tx.user.update({ where: { id }, data: input, select: userFields });
    if (updated.isBlocked) await tx.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
    await tx.auditLog.create({ data: { userId: req.user!.id, action: 'UPDATE_USER', entityType: 'user', entityId: id, payload: input } });
    return updated;
  });
  res.json(result);
}));

admin.get('/audit', requireAuth, requireRole('manager','admin'), route(async (_req, res) => {
  res.json(await prisma.auditLog.findMany({ orderBy: { createdAt: 'desc' }, take: 200,
    include: { user: { select: { name: true } } } }));
}));
