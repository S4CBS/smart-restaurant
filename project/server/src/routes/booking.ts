import { Router } from 'express';
import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../db';
import { HttpError, inventory, route } from '../http';
import { requireAuth, requireRole } from '../middleware/auth';
import { bookingChanged } from '../live';
import { sendBookingEmail } from '../services/mailer';
import { guestMayCancel, mayMarkNoShow } from '../../../shared/visit-rules';

export const booking = Router();
const staff = requireRole('manager', 'admin');
const uuid = z.string().uuid();
const contact = z.object({
  guestName: z.string().trim().min(2).max(120),
  guestPhone: z.string().trim().min(8).max(30).regex(/^[+\d ()-]+$/),
});
const slot = z.object({
  startTime: z.string().datetime({ offset: true }).transform(value => new Date(value)),
  endTime: z.string().datetime({ offset: true }).transform(value => new Date(value)),
  guests: z.coerce.number().int().min(1).max(100),
});
const choice = slot.extend({ tableId: uuid });
type Slot = z.infer<typeof slot>;
const buffer = 15 * 60_000;
const holdDuration = 5 * 60_000;

export function overlaps({ startTime, endTime }: Slot) {
  return { startTime: { lt: new Date(+endTime + buffer) }, endTime: { gt: new Date(+startTime - buffer) } };
}

function checkSlot({ startTime, endTime }: Slot) {
  const duration = +endTime - +startTime;
  if (duration < 30 * 60_000 || duration > 8 * 60 * 60_000 || +startTime < Date.now()
    || +startTime > Date.now() + 180 * 24 * 60 * 60_000) {
    throw new HttpError(422, 'INVALID_SLOT', 'Выберите будущий визит длительностью от 30 минут до 8 часов.');
  }
}

const staffOnly = ['service', 'entry', 'banquet'];
const busyStatus = ['confirmed', 'seated'] as const;

async function checkTable(tx: Prisma.TransactionClient, input: z.infer<typeof choice>, options: { holdId?: string; skipId?: string; staff?: boolean } = {}) {
  const table = await tx.table.findUnique({ where: { id: input.tableId }, include: { zone: true } });
  if (!table || table.archived || !table.isReservable || !table.zone.isActive || (['service', 'entry'].includes(table.zone.type) || !options.staff && (!table.zone.isReservable || table.zone.type === 'banquet'))) {
    throw new HttpError(409, 'TABLE_DISABLED', 'Этот стол недоступен для брони.');
  }
  if (table.seats < input.guests) throw new HttpError(422, 'CAPACITY', 'У стола недостаточно мест.');
  const overlap = overlaps(input);
  if (!options.staff && input.guests < (table.minSeats ?? 1)) throw new HttpError(422, 'CAPACITY', 'Этот стол рассчитан на большую компанию.');
  const reservation = await tx.reservation.findFirst({ where: {
    tableId: table.id, id: { not: options.skipId }, status: { in: [...busyStatus] }, ...overlap,
  } });
  const held = await tx.bookingHold.findFirst({ where: {
    tableId: table.id, id: { not: options.holdId }, expiresAt: { gt: new Date() }, ...overlap,
  } });
  if (reservation || held) throw new HttpError(409, 'TABLE_BUSY', 'Стол уже занят на выбранное время.');
}

booking.get('/availability', route(async (req, res) => {
  const input = slot.parse(req.query);
  checkSlot(input);
  const overlap = overlaps(input);
  const tables = await prisma.table.findMany({
    where: { archived: false, zone: { type: { not: 'service' } } },
    select: { id: true, seats: true, minSeats: true, isReservable: true, zone: { select: { isActive: true, isReservable: true, type: true } },
      holds: { where: { ...overlap, expiresAt: { gt: new Date() } }, select: { id: true }, take: 1 },
      reservations: { where: { ...overlap, status: { in: [...busyStatus] } }, select: { id: true }, take: 1 } },
  });
  res.json(Object.fromEntries(tables.map(table => [table.id,
    !table.isReservable || !table.zone.isActive || !table.zone.isReservable || staffOnly.includes(table.zone.type) ? 'disabled'
      : table.holds.length || table.reservations.length ? 'occupied'
      : table.seats < input.guests || input.guests < (table.minSeats ?? 1) ? 'not_suitable' : 'available'])));
}));

booking.post('/holds', requireAuth, requireRole('guest'), route(async (req, res) => {
  const input = choice.parse(req.body);
  checkSlot(input);
  const sessionId = req.user!.sessionId;
  const hold = await inventory(async tx => {
    await tx.bookingHold.deleteMany({ where: { OR: [{ sessionId }, { expiresAt: { lte: new Date() } }] } });
    await checkTable(tx, input);
    return tx.bookingHold.create({ data: { ...input, sessionId, expiresAt: new Date(Date.now() + holdDuration) } });
  });
  bookingChanged();
  res.status(201).json({ id: hold.id, expiresAt: hold.expiresAt });
}));

booking.delete('/holds/:id', requireAuth, route(async (req, res) => {
  const id = uuid.parse(req.params.id);
  await inventory(tx => tx.bookingHold.deleteMany({ where: { id, sessionId: req.user!.sessionId } }));
  bookingChanged();
  res.status(204).end();
}));

const include = { table: { include: { zone: true } }, user: { select: { name: true, phone: true, email: true } } } as const;
type WithDetails = Prisma.ReservationGetPayload<{ include: typeof include }>;
function present(r: WithDetails, manual = false) {
  return {
    id: r.id, tableId: r.tableId, tableNumber: r.table.number, floorId: r.table.zone.floorId, zoneId: r.table.zoneId,
    startTime: r.startTime, endTime: r.endTime, guestsCount: r.guestsCount, status: r.status, comment: r.comment,
    guestName: r.guestName || r.user.name, guestPhone: r.guestPhone || r.user.phone,
    guestEmail: manual || r.guestName ? undefined : r.user.email, cancellationReason: r.cancellationReason,
  };
}

booking.get('/occupancy', requireAuth, staff, route(async (req, res) => {
  const { floorId, at } = z.object({ floorId: uuid, at: z.string().datetime().transform(value => new Date(value)) }).parse(req.query);
  const active = { startTime: { lte: at }, endTime: { gt: new Date(+at - buffer) } };
  const tables = await prisma.table.findMany({
    where: { archived: false, zone: { floorId } },
    select: { id: true, isReservable: true, zone: { select: { isActive: true, type: true } },
      holds: { where: { ...active, expiresAt: { gt: new Date() } }, select: { id: true }, take: 1 },
      reservations: { where: { ...active, status: { in: [...busyStatus] } }, include, take: 1 } },
  });
  res.json(Object.fromEntries(tables.map(table => {
    const visit = table.reservations[0];
    if (visit) return [table.id, { state: +visit.endTime <= +at ? 'cleaning' : 'reserved', reservation: present(visit) }];
    if (table.holds.length) return [table.id, { state: 'held' }];
    const disabled = !table.isReservable || !table.zone.isActive || ['service', 'entry'].includes(table.zone.type);
    return [table.id, { state: disabled ? 'disabled' : 'available' }];
  })));
}));

booking.get('/reservations', requireAuth, requireRole('guest', 'manager', 'admin'), route(async (req, res) => {
  const params = z.object({ from: z.string().datetime(), to: z.string().datetime(), floorId: uuid,
    zoneId: uuid, status: z.enum(['confirmed', 'seated', 'completed', 'cancelled', 'no_show']) }).partial().parse(req.query);
  const own = req.user!.role === 'guest';
  const reservations = await prisma.reservation.findMany({
    where: { userId: own ? req.user!.id : undefined, status: params.status,
      ...(params.from ? { endTime: { gt: new Date(params.from) } } : {}),
      ...(params.to ? { startTime: { lt: new Date(params.to) } } : {}),
      ...(params.floorId || params.zoneId ? { table: { zoneId: params.zoneId, zone: { floorId: params.floorId } } } : {}) },
    include, orderBy: { startTime: own ? 'desc' : 'asc' }, take: 500,
  });
  res.json(reservations.map(r => present(r)));
}));

const comment = z.string().trim().max(1000).optional();

booking.post('/reservations', requireAuth, requireRole('guest', 'manager', 'admin'), route(async (req, res) => {
  const actor = req.user!;
  const manual = actor.role !== 'guest';
  const manualInput = manual ? choice.merge(contact).extend({ comment }).parse(req.body) : null;
  const guestInput = manual ? null : z.object({ holdId: uuid, guestPhone: contact.shape.guestPhone, comment }).parse(req.body);
  const confirmationKey = guestInput && createHash('sha256').update(actor.sessionId + ':' + guestInput.holdId.toLowerCase()).digest('hex');
  const { item, createdNow } = await inventory(async tx => {
    if (confirmationKey) {
      const existing = await tx.reservation.findUnique({ where: { confirmationKey }, include });
      if (existing) return { item: existing, createdNow: false };
    }
    const hold = guestInput && await tx.bookingHold.findFirst({
      where: { id: guestInput.holdId, sessionId: actor.sessionId, expiresAt: { gt: new Date() } },
    });
    const input = manualInput || hold;
    if (!input) throw new HttpError(409, 'HOLD_EXPIRED', 'Время удержания истекло. Выберите стол заново.');
    checkSlot(input);
    await checkTable(tx, input, { holdId: hold ? hold.id : undefined, staff: manual });
    const created = await tx.reservation.create({ data: {
      confirmationKey,
      tableId: input.tableId, userId: actor.id, startTime: input.startTime, endTime: input.endTime,
      guestsCount: input.guests, comment: manualInput?.comment ?? guestInput?.comment,
      guestName: manualInput?.guestName, guestPhone: manualInput?.guestPhone ?? guestInput?.guestPhone,
    }, include });
    if (hold) await tx.bookingHold.delete({ where: { id: hold.id } });
    await tx.auditLog.create({ data: { userId: actor.id, action: 'CREATE_RESERVATION', entityType: 'reservation', entityId: created.id } });
    return { item: created, createdNow: true };
  });
  if (createdNow) {
    bookingChanged();
    if (!manual) {
      void sendBookingEmail(item.user.email, item.table.number, item.startTime).catch((err) => {
        console.error('[mail] Ошибка отправки подтверждения', err);
        void prisma.auditLog.create({
          data: {
            userId: actor.id,
            action: 'BOOKING_EMAIL_FAILED',
            entityType: 'reservation',
            entityId: item.id,
            payload: { error: err instanceof Error ? err.message : 'SMTP error' },
          },
        }).catch(() => undefined);
      });
    }
  }
  res.status(createdNow ? 201 : 200).json(present(item, manual));
}));

booking.patch('/reservations/:id/move', requireAuth, staff, route(async (req, res) => {
  const id = uuid.parse(req.params.id);
  const destination = choice.omit({ guests: true }).parse(req.body);
  const item = await inventory(async tx => {
    const current = await tx.reservation.findUnique({ where: { id } });
    if (!current) throw new HttpError(404, 'NOT_FOUND', 'Бронь не найдена.');
    if (current.status !== 'confirmed') throw new HttpError(409, 'INVALID_STATUS', 'Перенести можно подтверждённую бронь.');
    const input = { ...destination, guests: current.guestsCount };
    checkSlot(input);
    await checkTable(tx, input, { skipId: id, staff: true });
    const updated = await tx.reservation.update({ where: { id }, data: destination, include });
    await tx.auditLog.create({ data: { userId: req.user!.id, action: 'MOVE_RESERVATION', entityType: 'reservation', entityId: id } });
    return updated;
  });
  bookingChanged();
  res.json(present(item));
}));

booking.patch('/reservations/:id/status', requireAuth, requireRole('guest', 'manager', 'admin'), route(async (req, res) => {
  const id = uuid.parse(req.params.id);
  const { status, reason } = z.object({
    status: z.enum(['cancelled', 'no_show', 'seated', 'completed']), reason: z.string().trim().min(2).max(500).optional(),
  }).parse(req.body);
  const actor = req.user!;
  const item = await inventory(async tx => {
    const current = await tx.reservation.findUnique({ where: { id } });
    const guest = actor.role === 'guest';
    if (!current || (guest && current.userId !== actor.id)) throw new HttpError(404, 'NOT_FOUND', 'Бронь не найдена.');
    if (guest && (status !== 'cancelled' || !guestMayCancel(current.startTime))) {
      throw new HttpError(403, 'CANCELLATION_WINDOW', 'Гость может отменить бронь не позднее чем за час до визита.');
    }
    const allowed = current.status === 'confirmed' && (status === 'cancelled' || status === 'seated' ||
      (status === 'no_show' && mayMarkNoShow(current.startTime)))
      || current.status === 'seated' && status === 'completed';
    if (!allowed) throw new HttpError(409, 'INVALID_STATUS', 'Этот переход статуса сейчас недоступен.');
    if (!guest && status === 'cancelled' && !reason) throw new HttpError(422, 'REASON_REQUIRED', 'Укажите причину отмены.');
    const updated = await tx.reservation.update({ where: { id }, data: {
      status, cancelledAt: status === 'cancelled' ? new Date() : undefined, cancellationReason: status === 'cancelled' ? reason : undefined,
    }, include });
    await tx.auditLog.create({ data: { userId: actor.id, action: 'RESERVATION_' + status.toUpperCase(), entityType: 'reservation', entityId: id } });
    return updated;
  });
  bookingChanged();
  res.json(present(item));
}));
