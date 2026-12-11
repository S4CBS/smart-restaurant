import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import test from 'node:test';
import { createInboxHttpServer, LocalSmtpServer } from '../src/services/localSmtp';
import { config } from '../src/config';

test('local SMTP server captures real Nodemailer code & booking emails, serves HTTP inbox, and simulates errors/timeouts', async () => {
  const smtp = new LocalSmtpServer({ host: '127.0.0.1', port: 0, username: 'dev@maison.local', password: 'local-smtp-password' });
  const port = await smtp.listen();
  const inbox = createInboxHttpServer(smtp, '127.0.0.1');
  await new Promise<void>((resolve) => inbox.listen(0, '127.0.0.1', resolve));
  const inboxAddr = inbox.address();
  const webPort = typeof inboxAddr === 'object' && inboxAddr ? inboxAddr.port : 0;
  const savedMail = { ...config.mail };

  // Point config dynamically before importing mailer
  process.env.SMTP_HOST = '127.0.0.1';
  process.env.SMTP_PORT = String(port);
  process.env.SMTP_SECURE = 'false';
  process.env.SMTP_USER = 'dev@maison.local';
  process.env.SMTP_PASS = 'local-smtp-password';
  process.env.SMTP_TIMEOUT_MS = '300';

  config.mail.host = '127.0.0.1';
  config.mail.port = port;
  config.mail.secure = false;
  config.mail.user = 'dev@maison.local';
  config.mail.pass = 'local-smtp-password';
  config.mail.timeoutMs = 300;

  const mailer = await import('../src/services/mailer');
  mailer.resetTransportForTest();

  try {
    // 1. Send verification code email via real TCP/SMTP
    await mailer.sendCodeEmail('guest@example.com', '482913', 'register');
    assert.equal(smtp.messages.length, 1);
    assert.deepEqual(smtp.messages[0].to, ['guest@example.com']);
    assert.match(smtp.messages[0].subject, /Код подтверждения регистрации/);
    assert.match(smtp.messages[0].text, /482913/);
    assert.match(smtp.messages[0].html, /482913/);

    // 2. Send booking confirmation email via real TCP/SMTP
    const visit = new Date('2026-12-20T16:00:00.000Z'); // 19:00 Europe/Moscow
    await mailer.sendBookingEmail('guest@example.com', '7', visit);
    assert.equal(smtp.messages.length, 2);
    assert.match(smtp.messages[1].subject, /Бронирование подтверждено/);
    assert.match(smtp.messages[1].text, /Номер стола: 7/);
    assert.match(smtp.messages[1].text, /19:00:00/);

    // 3. Verify HTTP inbox JSON & HTML endpoints
    const jsonRes = await fetch(`http://127.0.0.1:${webPort}/messages`);
    assert.equal(jsonRes.status, 200);
    const list = await jsonRes.json() as Array<{ subject: string }>;
    assert.equal(list.length, 2);

    const htmlRes = await fetch(`http://127.0.0.1:${webPort}/`);
    assert.equal(htmlRes.status, 200);
    const htmlBody = await htmlRes.text();
    assert.match(htmlBody, /482913/);

    // 4. Simulate 550 rejection from SMTP server
    smtp.setBehavior({ failDataCode: 550 });
    await assert.rejects(() => mailer.sendCodeEmail('guest@example.com', '111222', 'reset'), /550/);

    // 5. Simulate SMTP timeout (> 300ms socketTimeout)
    smtp.setBehavior({ failDataCode: undefined, delayDataMs: 600 });
    mailer.resetTransportForTest();
    await assert.rejects(() => mailer.sendBookingEmail('guest@example.com', '7', visit), /timeout/i);
  } finally {
    Object.assign(config.mail, savedMail);
    mailer.resetTransportForTest();
    await new Promise<void>((resolve) => inbox.close(() => resolve()));
    await smtp.close();
  }
});

test('full HTTP auth & booking flow sends emails via local SMTP and logs BOOKING_EMAIL_FAILED on SMTP error', async () => {
  const smtp = new LocalSmtpServer({ host: '127.0.0.1', port: 0 });
  const smtpPort = await smtp.listen();
  const savedMail = { ...config.mail };

  config.mail.host = '127.0.0.1';
  config.mail.port = smtpPort;
  config.mail.secure = false;
  config.mail.user = '';
  config.mail.pass = '';
  config.mail.timeoutMs = 1000;

  const mailer = await import('../src/services/mailer');
  mailer.resetTransportForTest();

  const { createApp } = await import('../src/index');
  const { prisma } = await import('../src/db');
  const appServer = http.createServer(createApp());
  await new Promise<void>((resolve) => appServer.listen(0, '127.0.0.1', resolve));
  const addr = appServer.address();
  const baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}/api`;

  const post = async (path: string, body: unknown, token?: string) => {
    const res = await fetch(baseUrl + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
    return { status: res.status, data: await res.json().catch(() => null) };
  };

  let testUserId: string | undefined;
  try {
    const email = `smtp-${randomUUID()}@restaurant.test`;
    const regReq = await post('/auth/register/request', { email, name: 'SMTP Тест' });
    assert.equal(regReq.status, 200);
    assert.equal(smtp.messages.length, 1);
    const codeMatch = smtp.messages[0].text.match(/\b(\d{6})\b/);
    assert.ok(codeMatch, '6-digit verification code must appear in local SMTP email');

    const verify = await post('/auth/register/verify', { email, code: codeMatch[1], password: 'Password123!' });
    assert.equal(verify.status, 201);
    testUserId = verify.data.user.id as string;
    const token = verify.data.accessToken as string;

    const floorsRes = await fetch(baseUrl + '/v1/layout/floors');
    const floors = await floorsRes.json() as Array<{ zones: Array<{ isActive: boolean; isReservable: boolean; type: string; tables: Array<{ id: string; isReservable: boolean }> }> }>;
    const table = floors.flatMap(f => f.zones).find(z => z.isActive && z.isReservable && !['entry', 'service', 'banquet'].includes(z.type))!.tables.find(t => t.isReservable)!;

    const start1 = new Date(Date.now() + 72 * 3600_000);
    const end1 = new Date(start1.getTime() + 2 * 3600_000);
    const hold1 = await post('/v1/booking/holds', { tableId: table.id, startTime: start1.toISOString(), endTime: end1.toISOString(), guests: 2 }, token);
    assert.equal(hold1.status, 201);

    const book1 = await post('/v1/booking/reservations', { holdId: hold1.data.id, guestPhone: '+79990001122' }, token);
    assert.equal(book1.status, 201);
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(smtp.messages.length, 2);
    assert.match(smtp.messages[1].subject, /Бронирование подтверждено/);

    // Simulate SMTP failure (550) during booking confirmation -> booking MUST succeed (201) + auditLog BOOKING_EMAIL_FAILED
    smtp.setBehavior({ failDataCode: 550 });
    const start2 = new Date(Date.now() + 96 * 3600_000);
    const end2 = new Date(start2.getTime() + 2 * 3600_000);
    const hold2 = await post('/v1/booking/holds', { tableId: table.id, startTime: start2.toISOString(), endTime: end2.toISOString(), guests: 2 }, token);
    assert.equal(hold2.status, 201);

    const book2 = await post('/v1/booking/reservations', { holdId: hold2.data.id, guestPhone: '+79990001122' }, token);
    assert.equal(book2.status, 201);
    await new Promise((r) => setTimeout(r, 200));

    const failedAudit = await prisma.auditLog.findFirst({
      where: { entityId: book2.data.id, action: 'BOOKING_EMAIL_FAILED' },
    });
    assert.ok(failedAudit, 'BOOKING_EMAIL_FAILED audit log must be created when SMTP fails');
  } finally {
    Object.assign(config.mail, savedMail);
    if (testUserId) {
      await prisma.auditLog.deleteMany({ where: { userId: testUserId } });
      await prisma.reservation.deleteMany({ where: { userId: testUserId } });
      await prisma.user.deleteMany({ where: { id: testUserId } });
    }
    mailer.resetTransportForTest();
    await new Promise<void>((resolve) => appServer.close(() => resolve()));
    await prisma.$disconnect();
    await smtp.close();
  }
});
