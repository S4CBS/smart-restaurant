import { Router } from 'express';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../db';
import { HttpError, inventory, route } from '../http';
import { requireAuth, requireRole } from '../middleware/auth';
import { bookingChanged, layoutChanged } from '../live';
import { hasPolygonSelfIntersection, polygonArea } from '../../../shared/floor-plan';

export const layout = Router();
const editors = requireRole('constructor', 'admin');
const id = z.string().uuid();
const coordinate = z.number().finite().min(-10000).max(10000);
const size = z.number().positive().max(5000);
const point = z.object({ x: coordinate, y: coordinate });
const number = z.string().trim().min(1).max(20);
const label = z.string().trim().min(1).max(100);
const rotation = z.number().finite().min(-360).max(360);
const table = point.extend({ id, zoneId: id, number, seats: z.number().int().min(1).max(100),
  shape: z.enum(['round','square','rect','oval']), w: size, h: size, rotation, isReservable: z.boolean(),
  minSeats: z.number().int().min(1).max(100).optional(),
  chairSides: z.enum(['all','top','bottom','left','right','none']).optional(),
});
const zone = z.object({ id, floorId: id, name: label, type: z.enum(['main','veranda','vip','service','bar','banquet','entry']),
  color: z.string().regex(/^#[\da-f]{6}$/i), polygon: z.array(point).min(3).max(100), isActive: z.boolean(), isReservable: z.boolean(),
  description: z.string().max(1000).optional(), photoUrl: z.literal('').or(z.string().url().regex(/^https?:\/\//i).max(500)).optional(),
  opacity: z.number().min(0).max(1).optional(),
  tables: z.array(table).max(150), decors: z.array(point.extend({ id: z.string().max(80), label: z.string().max(120), w: size, h: size,
    type: z.enum(['bar','door','pillar','stage','partition','sofa','bench','counter','stove','sink','fridge','wc','basin','plant','chair']), rotation: rotation.optional() })).max(150).optional(),
});
const segment = z.object({ x1: coordinate, x2: coordinate, y1: coordinate, y2: coordinate });
const geometry = z.array(z.object({ id, name: label, number: z.number().int().min(-20).max(99),
  width: size.optional(), height: size.optional(), zones: z.array(zone).max(24),
  walls: z.array(segment).max(200).optional(), windows: z.array(segment).max(200).optional(),
  labels: z.array(point.extend({ id: z.string().max(80), text: label })).max(80).optional(),
})).min(1).max(12).superRefine((floors, ctx) => {
  const identities = new Set<string>();
  const numbers = new Set<number>();
  const add = (value: string, path: (string | number)[]) => {
    if (identities.has(value)) ctx.addIssue({ code: 'custom', path: [...path, 'id'], message: 'Повторяющийся идентификатор' });
    identities.add(value);
  };
  for (const [i, floor] of floors.entries()) {
    add(floor.id, [i]);
    if (numbers.has(floor.number)) ctx.addIssue({ code: 'custom', path: [i, 'number'], message: 'Повторяющийся номер этажа' });
    numbers.add(floor.number);
    for (const [j, area] of floor.zones.entries()) {
      const zonePath = [i, 'zones', j];
      add(area.id, zonePath);
      if (area.floorId !== floor.id) ctx.addIssue({ code: 'custom', path: [...zonePath, 'floorId'], message: 'Неверный этаж зоны' });
      if (polygonArea(area.polygon) <= 0) {
        ctx.addIssue({ code: 'custom', path: [...zonePath, 'polygon'], message: 'Полигон зоны должен иметь ненулевую площадь' });
      } else if (hasPolygonSelfIntersection(area.polygon)) {
        ctx.addIssue({ code: 'custom', path: [...zonePath, 'polygon'], message: 'Полигон зоны не должен самопересекаться' });
      }
      const tableNumbers = new Set<string>();
      for (const [k, seat] of area.tables.entries()) {
        const tablePath = [...zonePath, 'tables', k];
        add(seat.id, tablePath);
        if (seat.zoneId !== area.id) ctx.addIssue({ code: 'custom', path: [...tablePath, 'zoneId'], message: 'Неверная зона стола' });
        const normalizedNumber = seat.number.trim().toLowerCase();
        if (tableNumbers.has(normalizedNumber)) {
          ctx.addIssue({ code: 'custom', path: [...tablePath, 'number'], message: 'Повторяющийся номер стола в зоне' });
        }
        tableNumbers.add(normalizedNumber);
      }
    }
  }
});
type Geometry = z.infer<typeof geometry>;
function parseGeometry(body: unknown): Geometry {
  const result = geometry.safeParse(body, { error: z.locales.ru().localeError });
  if (!result.success) {
    const issue = result.error.issues[0];
    const path = issue.path.reduce<string>((name, part) => typeof part === 'number' ? name + '[' + part + ']' : name + '.' + String(part), 'floors');
    throw new HttpError(422, 'INVALID_LAYOUT', path + ' — ' + issue.message);
  }
  return result.data;
}
layout.post('/validate', requireAuth, editors, route(async (req, res) => {
  res.json(parseGeometry(req.body));
}));
async function workspace(tx: Prisma.TransactionClient = prisma) {
  const state = await tx.layoutWorkspace.findUnique({ where: { id: 1 } });
  if (!state) throw new HttpError(503, 'LAYOUT_UNAVAILABLE', 'Планировка ещё не настроена.');
  return state;
}
const lease = () => new Date(Date.now() + 45_000);

function expectEditor(state: Awaited<ReturnType<typeof workspace>>, sessionId: string, version: number) {
  if (state.editorId !== sessionId || !state.editUntil || +state.editUntil <= Date.now()) {
    throw new HttpError(423, 'LAYOUT_LOCKED', 'Получите право редактирования схемы.');
  }
  if (state.version !== version) throw new HttpError(409, 'VERSION_MISMATCH', 'Черновик был изменён. Загрузите его заново.');
}

layout.get('/floors', route(async (_req, res) => {
  const state = await workspace();
  const floors = (state.published as Geometry).map(floor => ({
    ...floor, zones: floor.zones.filter(zone => zone.type !== 'service'),
  }));
  res.json(floors);
}));

layout.get('/staff-floors', requireAuth, requireRole('manager', 'admin'), route(async (_req, res) => {
  res.json((await workspace()).published);
}));

layout.get('/draft', requireAuth, editors, route(async (req, res) => {
  const state = await workspace();
  res.json({ floors: state.draft ?? state.published, revision: state.revision, version: state.version,
    locked: Boolean(state.editorId && state.editorId !== req.user!.sessionId && state.editUntil && +state.editUntil > Date.now()) });
}));

layout.put('/lock', requireAuth, editors, route(async (req, res) => {
  const sessionId = req.user!.sessionId;
  const wasLocked = await inventory(async tx => {
    const state = await workspace(tx);
    if (state.editorId && state.editorId !== sessionId && state.editUntil && +state.editUntil > Date.now()) {
      throw new HttpError(423, 'LAYOUT_LOCKED', 'Схему уже редактирует другой пользователь.');
    }
    await tx.layoutWorkspace.update({ where: { id: 1 }, data: { editorId: sessionId, editUntil: lease() } });
    return state.editorId === sessionId;
  });
  if (!wasLocked) layoutChanged();
  res.json({ ok: true });
}));

layout.delete('/lock', requireAuth, editors, route(async (req, res) => {
  const result = await inventory(tx => tx.layoutWorkspace.updateMany({ where: { id: 1, editorId: req.user!.sessionId },
    data: { editorId: null, editUntil: null } }));
  if (result.count) layoutChanged();
  res.status(204).end();
}));

layout.post('/lock/takeover', requireAuth, requireRole('admin'), route(async (req, res) => {
  const sessionId = req.user!.sessionId;
  await inventory(async tx => {
    await workspace(tx);
    await tx.layoutWorkspace.update({ where: { id: 1 }, data: { editorId: sessionId, editUntil: lease() } });
    await tx.auditLog.create({ data: { userId: req.user!.id, action: 'TAKEOVER_LAYOUT_LOCK', entityType: 'layout', entityId: '1' } });
  });
  layoutChanged();
  res.json({ ok: true });
}));

const draftInput = z.object({ floors: z.unknown(), version: z.number().int().positive() });
layout.put('/draft', requireAuth, editors, route(async (req, res) => {
  const raw = draftInput.parse(req.body);
  const input = { floors: parseGeometry(raw.floors), version: raw.version };
  const updated = await inventory(async tx => {
    const state = await workspace(tx);
    expectEditor(state, req.user!.sessionId, input.version);
    return tx.layoutWorkspace.update({ where: { id: 1 }, data: { draft: input.floors, version: { increment: 1 }, editUntil: lease() } });
  });
  res.json({ version: updated.version });
}));

export async function publish(tx: Prisma.TransactionClient, floors: Geometry, authorId: string | null, revision: number, version: number, comment: string) {
  const seats = new Map(floors.flatMap(f => f.zones.flatMap(z => z.tables.map(t => [t.id, t] as const))));
  const activeZones = new Set(floors.flatMap(floor => floor.zones.filter(zone =>
    zone.isActive && zone.isReservable && !['entry', 'service'].includes(zone.type)).map(zone => zone.id)));
  const bookings = await tx.reservation.findMany({ where: { endTime: { gt: new Date() }, status: { in: ['confirmed', 'seated'] } },
    include: { table: { select: { seats: true } } } });
  const conflicts = bookings.filter(r => {
    const next = seats.get(r.tableId);
    return !next || !next.isReservable || !activeZones.has(next.zoneId) || next.seats < r.table.seats;
  });
  if (conflicts.length) throw new HttpError(409, 'LAYOUT_HAS_BOOKINGS',
    'Перенесите брони перед публикацией: ' + conflicts.map(r => r.id.slice(0, 8)).join(', '), conflicts.map(r => r.id));
  const pending = await tx.bookingHold.findMany({ where: { expiresAt: { gt: new Date() } } });
  const guestZones = new Set(floors.flatMap(floor => floor.zones.filter(zone =>
    zone.isActive && zone.isReservable && !['entry', 'service', 'banquet'].includes(zone.type)).map(zone => zone.id)));
  if (pending.some(hold => {
    const table = seats.get(hold.tableId);
    return !table?.isReservable || !guestZones.has(table.zoneId) || table.seats < hold.guests || (table.minSeats ?? 1) > hold.guests;
  })) {
    throw new HttpError(409, 'LAYOUT_HAS_HOLDS', 'Дождитесь окончания активного оформления броней.');
  }

  // Park existing floor numbers while the new order is applied. Historical
  // tables remain reachable by old reservations even after removal from the map.
  const stored = await tx.floor.findMany({ select: { id: true, number: true } });
  const lowest = Math.min(-100, ...stored.map(floor => floor.number));
  for (const [index, floor] of stored.filter(floor => floor.number >= -20).entries()) {
    await tx.floor.update({ where: { id: floor.id }, data: { number: lowest - index - 1 } });
  }
  await tx.table.updateMany({ where: { id: { notIn: [...seats.keys()] } }, data: { archived: true } });
  for (const [sortOrder, floor] of floors.entries()) {
    const data = { number: floor.number, name: floor.name, sortOrder };
    await tx.floor.upsert({ where: { id: floor.id }, create: { id: floor.id, ...data }, update: data });
    for (const [sort, area] of floor.zones.entries()) {
      const { id: zoneId, tables, decors, opacity, ...fields } = area;
      const data = { ...fields, sortOrder: sort, description: fields.description ?? null, photoUrl: fields.photoUrl ?? null };
      await tx.zone.upsert({ where: { id: zoneId }, create: { id: zoneId, ...data }, update: data });
      for (const seat of tables) {
        const { id: tableId, chairSides, ...fields } = seat;
        const data = { ...fields, minSeats: seat.minSeats ? Math.min(seat.minSeats, seat.seats) : null, archived: false };
        await tx.table.upsert({ where: { id: tableId }, create: { id: tableId, ...data }, update: data });
      }
    }
  }
  await tx.layoutRelease.create({ data: { revision, snapshot: floors, authorId, comment } });
  await tx.layoutWorkspace.upsert({ where: { id: 1 },
    create: { id: 1, published: floors, revision, version },
    update: { published: floors, draft: Prisma.DbNull, revision, version, editUntil: lease() },
  });
  if (authorId) await tx.auditLog.create({ data: { userId: authorId, action: 'PUBLISH_LAYOUT', entityType: 'layout', entityId: String(revision), payload: { comment } } });
  return { floors, revision, version };
}

layout.post('/publish', requireAuth, editors, route(async (req, res) => {
  const raw = draftInput.extend({ comment: z.string().trim().max(255).default('') }).parse(req.body);
  const input = { floors: parseGeometry(raw.floors), version: raw.version, comment: raw.comment };
  const published = await inventory(async tx => {
    const state = await workspace(tx);
    expectEditor(state, req.user!.sessionId, input.version);
    return publish(tx, input.floors, req.user!.id, state.revision + 1, state.version + 1, input.comment);
  });
  layoutChanged();
  bookingChanged();
  res.json(published);
}));

layout.get('/revisions', requireAuth, requireRole('constructor','manager','admin'), route(async (_req, res) => {
  res.json(await prisma.layoutRelease.findMany({ select: { revision: true, comment: true, authorId: true, createdAt: true },
    orderBy: { revision: 'desc' }, take: 100 }));
}));

layout.get('/revisions/:revision', requireAuth, requireRole('constructor','manager','admin'), route(async (req, res) => {
  const revision = z.coerce.number().int().positive().parse(req.params.revision);
  const release = await prisma.layoutRelease.findUnique({ where: { revision } });
  if (!release) throw new HttpError(404, 'NOT_FOUND', 'Ревизия не найдена.');
  res.json(release);
}));

layout.post('/revisions/:revision/restore', requireAuth, editors, route(async (req, res) => {
  const revision = z.coerce.number().int().positive().parse(req.params.revision);
  const { version } = draftInput.pick({ version: true }).parse(req.body);
  const restored = await inventory(async tx => {
    const state = await workspace(tx);
    expectEditor(state, req.user!.sessionId, version);
    const release = await tx.layoutRelease.findUnique({ where: { revision } });
    if (!release) throw new HttpError(404, 'NOT_FOUND', 'Ревизия не найдена.');
    return publish(tx, geometry.parse(release.snapshot), req.user!.id, state.revision + 1, state.version + 1, 'Откат к версии ' + revision);
  });
  layoutChanged();
  bookingChanged();
  res.json(restored);
}));
