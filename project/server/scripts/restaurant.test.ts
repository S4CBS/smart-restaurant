import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import test from 'node:test';
import { io, type Socket } from 'socket.io-client';
import { handleError } from '../src/http';
import { overlaps } from '../src/routes/booking';
import { guestMayCancel, mayMarkNoShow } from '../../shared/visit-rules';
import type { MockFloor } from '../../shared/floor-plan';

const origin = process.env.TEST_URL ?? 'http://127.0.0.1:4180';
const password = 'Restaurant2026!';

function nextEvent(socket: Socket, type: string) {
  return new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => {
      socket.off(type, listener);
      reject(new Error('No socket event: ' + type));
    }, 5000);
    function listener() {
      clearTimeout(timeout);
      resolve();
    }
    socket.once(type, listener);
  });
}

async function request(path: string, method = 'GET', body?: unknown, token?: string, headers?: Record<string, string>) {
  const response = await fetch(origin + '/api' + path, { method, headers: {
    'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers,
  }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: response.status, data: response.status === 204 ? null : await response.json(), cookie: response.headers.get('set-cookie') };
}

function expectStatus(result: { status: number; data: unknown }, status: number) {
  assert.equal(result.status, status, JSON.stringify(result.data));
}
async function account(role: string) {
  const result = await request('/auth/login', 'POST', { email: role + '@restaurant.test', password });
  expectStatus(result, 200);
  return result.data.accessToken as string;
}
const slot = (start: number, minutes = 120) => ({
  startTime: new Date(start).toISOString(), endTime: new Date(start + minutes * 60_000).toISOString(), guests: 2,
});
const available = (input: ReturnType<typeof slot>) => request('/v1/booking/availability?' + new URLSearchParams({
  ...input, guests: String(input.guests),
}));
const bookingPath = '/v1/booking/reservations';

test('availability query reserves a strict 15-minute buffer at both boundaries', () => {
  const startTime = new Date('2027-01-01T20:00:00Z');
  const endTime = new Date('2027-01-01T22:00:00Z');
  assert.deepEqual(overlaps({ startTime, endTime, guests: 1 }), {
    startTime: { lt: new Date('2027-01-01T22:15:00Z') },
    endTime: { gt: new Date('2027-01-01T19:45:00Z') },
  });
});

test('cancellation and no-show windows include their exact cutoffs', () => {
  const start = new Date('2027-01-01T20:00:00Z');
  const deadline = +start - 60 * 60_000;
  assert.equal(guestMayCancel(start, deadline - 1), true);
  assert.equal(guestMayCancel(start, deadline), true);
  assert.equal(guestMayCancel(start, deadline + 1), false);
  const missed = +start + 20 * 60_000;
  assert.equal(mayMarkNoShow(start, missed - 1), false);
  assert.equal(mayMarkNoShow(start, missed), true);
  assert.equal(mayMarkNoShow(start, missed + 1), true);
});

test('registration, refresh rotation, session revocation and password reset', async () => {
  const email = randomUUID() + '@restaurant.test';
  const registration = await request('/auth/register/request', 'POST', { email, name: 'Тестовый гость' });
  expectStatus(registration, 200);
  assert.match(registration.data.devCode, /^\d{6}$/);
  const created = await request('/auth/register/verify', 'POST', { email, code: registration.data.devCode, password });
  expectStatus(created, 201);
  const first = created.cookie!.split(';')[0];
  const refreshed = await request('/auth/refresh', 'POST', undefined, undefined, { Cookie: first });
  expectStatus(refreshed, 200);
  assert.notEqual(refreshed.cookie!.split(';')[0], first);
  expectStatus(await request('/auth/refresh', 'POST', undefined, undefined, { Cookie: first }), 401);
  const token = refreshed.data.accessToken;
  const sessions = await request('/auth/sessions', 'GET', undefined, token);
  expectStatus(sessions, 200);
  assert.equal(sessions.data.sessions.length, 1);
  expectStatus(await request('/auth/logout', 'POST', undefined, token), 200);
  expectStatus(await request('/auth/me', 'GET', undefined, token), 401);
  const reset = await request('/auth/password/request', 'POST', { email });
  expectStatus(reset, 200);
  expectStatus(await request('/auth/password/reset', 'POST', { email, code: reset.data.devCode, password: 'UpdatedPwd2026!' }), 200);
  expectStatus(await request('/auth/login', 'POST', { email, password }), 401);
  expectStatus(await request('/auth/login', 'POST', { email, password: 'UpdatedPwd2026!' }), 200);
});

test('guest reservations, concurrent holds, live updates, role isolation and publishing protection', async () => {
  const [guest, contender, constructor, manager, admin] = await Promise.all(['guest', 'guest', 'constructor', 'manager', 'admin'].map(account));
  const provision = await request('/v1/layout/floors');
  expectStatus(provision, 200);
  const floors = provision.data as MockFloor[];
  assert.ok(floors.length > 1);
  assert.ok(floors.every(floor => floor.zones.every(zone => zone.type !== 'service')));
  const tables = floors.flatMap(floor => floor.zones.filter(zone => zone.isActive && zone.isReservable)
    .flatMap(zone => zone.tables.filter(table => table.isReservable && table.seats >= 2)));
  assert.ok(tables.length >= 2);
  const start = Date.now() + 72 * 3_600_000 + Math.floor(Math.random() * 600_000);
  const interval = slot(start);
  const statuses = await available(interval);
  const free = tables.filter(table => statuses.data[table.id] === 'available');
  assert.ok(free.length >= 2);
  const [table, destination] = free;
  const floor = floors.find(item => item.zones.some(zone => zone.id === table.zoneId))!;
  const occupancy = (time: number, token: string) => request('/v1/booking/occupancy?' + new URLSearchParams({
    floorId: floor.id, at: new Date(time).toISOString(),
  }), 'GET', undefined, token);
  expectStatus(await occupancy(start, guest), 403);
  expectStatus(await request('/v1/layout/draft', 'GET', undefined, guest), 403);
  expectStatus(await request('/v1/layout/validate', 'POST', floors, guest), 403);
  expectStatus(await request('/v1/admin/users', 'GET', undefined, manager), 403);
  expectStatus(await request(bookingPath, 'GET', undefined, constructor), 403);
  expectStatus(await request(bookingPath), 401);
  expectStatus(await request('/v1/booking/holds', 'POST', { ...interval, tableId: table.id, guests: 99 }, guest), 422);

  const socket = io(origin, { autoConnect: false, transports: ['websocket'] });

  const connected = nextEvent(socket, 'connect');
  socket.connect();
  let hold: string;
  let owner: string;
  try {
    await connected;
    const event = nextEvent(socket, 'booking:changed');
    const results = await Promise.all([guest, contender].map(token => request('/v1/booking/holds', 'POST', { ...interval, tableId: table.id }, token)));
    await event;
    assert.deepEqual(results.map(result => result.status).sort(), [201, 409]);
    const winner = results.findIndex(result => result.status === 201);
    hold = results[winner].data.id;
    owner = [guest, contender][winner];
    const other = [guest, contender][1 - winner];
    expectStatus(await request(bookingPath, 'POST', { holdId: hold, guestPhone: '+79991234567' }, other), 409);
    assert.equal((await available(interval)).data[table.id], 'occupied');
    assert.deepEqual((await occupancy(start, manager)).data[table.id], { state: 'held' });
    expectStatus(await request('/v1/layout/lock', 'PUT', undefined, constructor), 200);
    try {
      const { data: draft } = await request('/v1/layout/draft', 'GET', undefined, constructor);
      const areas = (draft.floors as MockFloor[]).flatMap(floor => floor.zones);
      areas.find(zone => zone.id === table.zoneId)!.isReservable = false;
      const publish = await request('/v1/layout/publish', 'POST', { floors: draft.floors, version: draft.version }, constructor);
      expectStatus(publish, 409);
      assert.equal(publish.data.error, 'LAYOUT_HAS_HOLDS');
    } finally { expectStatus(await request('/v1/layout/lock', 'DELETE', undefined, constructor), 204); }
  } finally { socket.disconnect(); }

  const confirmation = { holdId: hold, guestPhone: '+79991234567', comment: 'У окна' };
  const attempts = await Promise.all([1, 2].map(() => request(bookingPath, 'POST', confirmation, owner)));
  assert.deepEqual(attempts.map(result => result.status).sort(), [200, 201]);
  assert.deepEqual(attempts[0].data, attempts[1].data);
  const id = attempts[0].data.id;
  assert.equal((await occupancy(start, manager)).data[table.id].reservation.id, id);
  assert.equal((await occupancy(start + 120 * 60_000, manager)).data[table.id].state, 'cleaning');
  assert.deepEqual((await occupancy(start + 135 * 60_000, manager)).data[table.id], { state: 'available' });
  expectStatus(await request(bookingPath, 'POST', confirmation, owner === guest ? contender : guest), 409);
  expectStatus(await request(bookingPath + '/' + id + '/status', 'PATCH', { status: 'no_show' }, manager), 409);
  assert.equal((await available(slot(start + 134 * 60_000))).data[table.id], 'occupied');
  assert.equal((await available(slot(start + 135 * 60_000))).data[table.id], 'available');
  assert.ok((await request(bookingPath, 'GET', undefined, owner)).data.some((item: { id: string }) => item.id === id));

  expectStatus(await request('/v1/layout/lock', 'PUT', undefined, constructor), 200);
  try {
    expectStatus(await request('/v1/layout/lock', 'PUT', undefined, admin), 423);
    const draft = (await request('/v1/layout/draft', 'GET', undefined, constructor)).data;
    const imported = structuredClone(draft.floors);
    imported[0].name = 'Пробный импорт';
    const validation = await request('/v1/layout/validate', 'POST', imported, constructor);
    expectStatus(validation, 200);
    assert.equal(validation.data[0].name, imported[0].name);
    const unchanged = await request('/v1/layout/draft', 'GET', undefined, constructor);
    assert.deepEqual(unchanged.data, draft);
    const destructive: MockFloor[] = structuredClone(draft.floors);
    destructive.forEach(floor => floor.zones.forEach(zone => { zone.tables = zone.tables.filter(item => item.id !== table.id); }));
    const rejected = await request('/v1/layout/publish', 'POST', { floors: destructive, version: draft.version, comment: 'Конфликт' }, constructor);
    expectStatus(rejected, 409);
    assert.equal(rejected.data.error, 'LAYOUT_HAS_BOOKINGS');
    assert.ok(rejected.data.details.includes(id));
    const saved = await request('/v1/layout/draft', 'PUT', { floors: draft.floors, version: draft.version }, constructor);
    expectStatus(saved, 200);
    expectStatus(await request('/v1/layout/draft', 'PUT', { floors: draft.floors, version: draft.version }, constructor), 409);
    const published = await request('/v1/layout/publish', 'POST', { floors: draft.floors, version: saved.data.version, comment: 'Тестовая ревизия' }, constructor);
    expectStatus(published, 200);
    expectStatus(await request('/v1/layout/revisions/' + draft.revision + '/restore', 'POST', { version: published.data.version }, constructor), 200);
  } finally { expectStatus(await request('/v1/layout/lock', 'DELETE', undefined, constructor), 204); }

  expectStatus(await request(bookingPath + '/' + id + '/move', 'PATCH', { ...interval, tableId: destination.id }, guest), 403);
  const moved = await request(bookingPath + '/' + id + '/move', 'PATCH', { ...interval, tableId: destination.id }, manager);
  expectStatus(moved, 200);
  assert.equal(moved.data.tableId, destination.id);
  expectStatus(await request(bookingPath + '/' + id + '/status', 'PATCH', { status: 'cancelled' }, manager), 422);
  expectStatus(await request(bookingPath + '/' + id + '/status', 'PATCH', { status: 'cancelled' }, owner), 200);

  const unknown = await request(bookingPath, 'POST', { ...interval, tableId: table.id, guestName: 'Гость по телефону', guestPhone: '+79991112233' }, manager);
  expectStatus(unknown, 201);
  expectStatus(await request(bookingPath + '/' + unknown.data.id + '/status', 'PATCH', { status: 'cancelled', reason: 'Гость позвонил' }, manager), 200);
  const audits = await request('/v1/admin/audit', 'GET', undefined, manager);
  expectStatus(audits, 200);
  assert.equal(audits.data.filter((item: { action: string; entityId: string }) => item.action === 'CREATE_RESERVATION' && item.entityId === id).length, 1);
  assert.ok(audits.data.some((item: { action: string; entityId: string }) => item.action === 'MOVE_RESERVATION' && item.entityId === id));
});

test('role changes apply to existing access tokens and blocking revokes sessions', async () => {
  const email = randomUUID() + '@restaurant.test';
  const admin = await account('admin');
  const { data: { devCode } } = await request('/auth/register/request', 'POST', { email, name: 'Смена роли' });
  const created = await request('/auth/register/verify', 'POST', { email, code: devCode, password });
  expectStatus(created, 201);
  const path = '/v1/admin/users/' + created.data.user.id;
  expectStatus(await request(path, 'PATCH', { role: 'manager' }, admin), 200);
  expectStatus(await request('/v1/admin/audit', 'GET', undefined, created.data.accessToken), 200);
  expectStatus(await request(path, 'PATCH', { isBlocked: true }, admin), 200);
  expectStatus(await request('/auth/me', 'GET', undefined, created.data.accessToken), 401);
  expectStatus(await request('/auth/login', 'POST', { email, password }), 403);
});

test('layout validation rejects self-intersecting polygons and duplicate table numbers; admin can take over lock', async () => {
  const constructor = await account('constructor');
  const admin = await account('admin');
  const draft = (await request('/v1/layout/draft', 'GET', undefined, constructor)).data;

  const selfIntersecting: MockFloor[] = structuredClone(draft.floors);
  selfIntersecting[0].zones[0].polygon = [
    { x: 0, y: 0 },
    { x: 100, y: 100 },
    { x: 100, y: 0 },
    { x: 0, y: 100 },
  ];
  expectStatus(await request('/v1/layout/validate', 'POST', selfIntersecting, constructor), 422);

  const duplicateTable: MockFloor[] = structuredClone(draft.floors);
  const firstZone = duplicateTable[0].zones.find(z => z.tables.length >= 2);
  if (firstZone) {
    firstZone.tables[1].number = firstZone.tables[0].number;
    expectStatus(await request('/v1/layout/validate', 'POST', duplicateTable, constructor), 422);
  }

  expectStatus(await request('/v1/layout/lock', 'PUT', undefined, constructor), 200);
  try {
    expectStatus(await request('/v1/layout/lock/takeover', 'POST', undefined, constructor), 403);
    expectStatus(await request('/v1/layout/lock/takeover', 'POST', undefined, admin), 200);
  } finally {
    await request('/v1/layout/lock', 'DELETE', undefined, admin);
    await request('/v1/layout/lock', 'DELETE', undefined, constructor);
  }

  // Test handleError maps 55P03 and P2028 to 409 LOCK_TIMEOUT
  let capturedStatus = 0;
  let capturedBody: { error?: string } = {};
  const fakeRes = {
    status(code: number) { capturedStatus = code; return this; },
    json(body: { error?: string }) { capturedBody = body; return this; },
  };
  handleError(Object.assign(new Error('lock timeout'), { meta: { code: '55P03' } }), {} as never, fakeRes as never, (() => {}) as never);
  assert.equal(capturedStatus, 409);
  assert.equal(capturedBody.error, 'LOCK_TIMEOUT');
  handleError(Object.assign(new Error('Transaction API error'), { code: 'P2028' }), {} as never, fakeRes as never, (() => {}) as never);
  assert.equal(capturedStatus, 409);
  assert.equal(capturedBody.error, 'LOCK_TIMEOUT');
});
