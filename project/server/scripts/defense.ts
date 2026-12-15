import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import bcrypt from 'bcryptjs';
import { createApp } from '../src/index';
import { attachLive } from '../src/live';
import { prisma } from '../src/db';
import { cleanupCodes } from '../src/services/codes';
import { config } from '../src/config';
import { LocalSmtpServer, createInboxHttpServer } from '../src/services/localSmtp';

const host = '127.0.0.1';
const url = new URL(config.databaseUrl);
if (url.hostname !== host || url.port !== '55432' || url.search !== '?schema=defense_20261215'
  || config.mail.host !== host || config.mail.port !== 1025 || process.env.NODE_ENV !== 'development') {
  throw Error('Start the isolated demo with project/demo.mjs');
}

const email = 'demo@restaurant.test';
const guest = await prisma.user.upsert({
  where: { email }, update: {},
  create: { email, role: 'guest', name: 'Демо Проверка', phone: '+79990000009',
    passwordHash: await bcrypt.hash('Restaurant2026!', 10) },
});
// The date is fixed in the printed demonstration script.
const startTime = new Date('2026-12-14T19:00:00+03:00');
const endTime = new Date('2026-12-14T21:00:00+03:00');
for (const [number, guestName] of [['5', 'Демо Неявка'], ['6', 'Демо Посадка']]) {
  const table = await prisma.table.findFirst({ where: { number, archived: false } });
  if (!table || await prisma.reservation.findFirst({ where: { guestName, startTime } })) continue;
  await prisma.reservation.create({ data: {
    tableId: table.id, userId: guest.id, guestName, guestPhone: '+79990000009',
    startTime, endTime, guestsCount: 2,
  } });
}

if (process.argv.includes('--prepare')) {
  console.log('Demo ready:', await prisma.user.count(), 'users,', await prisma.reservation.count(), 'reservations');
  await prisma.$disconnect();
  process.exit(0);
}

const smtp = new LocalSmtpServer({ host, port: config.mail.port });
await smtp.listen();
const inbox = createInboxHttpServer(smtp, host);
inbox.listen(1080, host);
await once(inbox, 'listening');
const server = createServer(createApp());
const live = attachLive(server);
server.listen(config.port, host);
await once(server, 'listening');
const timer = setInterval(() => {
  void cleanupCodes().catch(console.error);
  void prisma.bookingHold.deleteMany({ where: { expiresAt: { lte: new Date() } } }).catch(console.error);
}, 60_000);
console.log('Stop with Stop-Demo.bat or Ctrl+C');
for (const address of ['http://127.0.0.1:1080', 'http://127.0.0.1:3000']) {
  console.log(address);
  if (process.platform === 'win32') execFile('rundll32.exe', ['url.dll,FileProtocolHandler', address]);
}
let stopping = false;
const stopFile = process.env.DEMO_STOP_FILE;
const watcher = setInterval(() => {
  if (stopFile && existsSync(stopFile)) void shutdown();
}, 250);
async function shutdown() {
  if (stopping) return;
  stopping = true;
  clearInterval(watcher);
  clearInterval(timer);
  await Promise.all([
    new Promise<void>(resolve => inbox.close(() => resolve())),
    new Promise<void>(resolve => live.close(() => resolve())),
    smtp.close(),
  ]);
  await prisma.$disconnect();
}
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
