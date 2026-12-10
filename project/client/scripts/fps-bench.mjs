import { chromium } from 'playwright';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const baseUrl = (process.env.TEST_URL || 'http://127.0.0.1:4180').replace(/\/$/, '');

const floorId = randomUUID();
const zoneId = randomUUID();
const tables = Array.from({ length: 100 }, (_, i) => {
  const col = i % 10;
  const row = Math.floor(i / 10);
  return {
    id: randomUUID(),
    zoneId,
    number: String(i + 1),
    seats: (i % 3) * 2 + 2,
    shape: (['square', 'round', 'rect', 'oval'])[i % 4],
    x: 80 + col * 110,
    y: 80 + row * 100,
    w: 72,
    h: 64,
    rotation: (i * 15) % 360,
    isReservable: true,
  };
});

const benchLayout = [
  {
    id: floorId,
    name: 'Бенчмарк 100 столов',
    number: 1,
    width: 1300,
    height: 1200,
    zones: [
      {
        id: zoneId,
        floorId,
        name: 'Основной зал',
        type: 'main',
        color: '#e2e8f0',
        polygon: [
          { x: 20, y: 20 },
          { x: 1260, y: 20 },
          { x: 1260, y: 1160 },
          { x: 20, y: 1160 },
        ],
        isActive: true,
        isReservable: true,
        tables,
      },
    ],
  },
];

const tmpFile = path.join(os.tmpdir(), 'bench-100-tables.json');
fs.writeFileSync(tmpFile, JSON.stringify(benchLayout), 'utf8');

const browser = await chromium.launch();
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await page.goto(baseUrl);
  await page.getByRole('button', { name: 'Войти', exact: true }).click();
  await page.getByLabel('Почта', { exact: true }).fill('constructor@restaurant.test');
  await page.getByLabel('Пароль', { exact: true }).fill('Restaurant2026!');
  await page.getByRole('button', { name: 'Войти', exact: true }).click();
  await page.getByRole('button', { name: 'Сессии' }).waitFor();
  await page.getByRole('button', { name: 'Конструктор', exact: true }).click();
  await page.getByRole('button', { name: 'Редактировать схему' }).click();
  await page.getByLabel('Импорт').setInputFiles(tmpFile);
  await page.getByRole('heading', { name: 'Бенчмарк 100 столов' }).waitFor();

  // Measure rAF frame deltas strictly during active drag on the 100-table SVG
  await page.evaluate(() => {
    window.__fpsDeltas = [];
    window.__fpsRunning = true;
    let last = performance.now();
    function step(now) {
      window.__fpsDeltas.push(now - last);
      last = now;
      if (window.__fpsRunning) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  });

  const tableEl = page.locator('svg g[aria-label^="Стол 1,"]').first();
  const box = await tableEl.boundingBox();
  if (!box) throw new Error('Table 1 SVG group not found');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 40; i++) {
    await page.mouse.move(box.x + box.width / 2 + i * 4, box.y + box.height / 2 + i * 2);
    await page.waitForTimeout(20);
  }
  await page.mouse.up();

  const metrics = await page.evaluate(() => {
    window.__fpsRunning = false;
    const deltas = window.__fpsDeltas.slice(1);
    const avg = deltas.reduce((a, b) => a + b, 0) / deltas.length;
    const sorted = [...deltas].sort((a, b) => a - b);
    const p95 = sorted[Math.floor((sorted.length - 1) * 0.95)] ?? avg;
    return {
      frames: deltas.length,
      avgFrameMs: Number(avg.toFixed(2)),
      p95FrameMs: Number(p95.toFixed(2)),
      maxFrameMs: Number(Math.max(...deltas).toFixed(2)),
      fps: Number((1000 / avg).toFixed(1)),
    };
  });
  console.log(JSON.stringify({ tablesCount: 100, ...metrics }, null, 2));
  if (metrics.fps < 50) process.exitCode = 1;
  page.once('dialog', d => d.accept().catch(() => {}));
  await page.getByRole('button', { name: 'Выйти', exact: true }).click().catch(() => {});
} finally {
  await browser.close();
  fs.rmSync(tmpFile, { force: true });
}
