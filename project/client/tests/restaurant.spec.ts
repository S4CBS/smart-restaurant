import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';

const dateAfter = (days: number) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow' }).format(Date.now() + days * 86_400_000);

const password = 'Restaurant2026!';
async function login(page: Page, role: string) {
  await page.getByRole('button', { name: 'Войти', exact: true }).click();
  if (role === 'guest') await capture(page, 'auth-login');
  await page.getByLabel('Почта', { exact: true }).fill(role + '@restaurant.test');
  await page.getByLabel('Пароль', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Войти', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Сессии' })).toBeVisible();
}

async function capture(page: Page, name: string) {
  if (process.env.CAPTURE_DESIGN) {
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await page.screenshot({ path: path.join('docs', 'ui', name + '.png'), fullPage: true, animations: 'disabled' });
  }
}

test('guest recovers a lost confirmation after the hold deadline and cancels the saved booking', async ({ page }) => {
  await page.clock.install();
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Бронирование столика' })).toBeVisible();
  await login(page, 'guest');
  await page.getByLabel('Дата', { exact: true }).fill(dateAfter(2));
  await expect(page.getByText(/^Свободных столов: [1-9]/)).toBeVisible();
  await page.getByRole('button', { name: /^Стол 1, .*свободен/ }).click();
  await capture(page, 'booking');
  await page.getByRole('button', { name: 'Забронировать', exact: true }).click();
  await page.getByRole('textbox', { name: 'Телефон для связи' }).fill('+79995554433');
  await page.getByRole('textbox', { name: 'Пожелания' }).fill('Детский стульчик');
  let dropConfirmation = true;
  await page.route('**/api/v1/booking/reservations', async route => {
    if (!dropConfirmation || route.request().method() !== 'POST') return route.fallback();
    dropConfirmation = false;
    const response = await route.fetch();
    expect(response.status()).toBe(201);
    await route.abort('connectionreset');
  });
  await page.getByRole('button', { name: 'Подтвердить бронь' }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('Не удалось получить подтверждение');
  await page.clock.fastForward('05:01');
  await page.getByRole('button', { name: 'Проверить бронь' }).click();
  await expect(page.getByRole('dialog', { name: 'Бронь подтверждена' })).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'Мои брони' }).click();
  const booking = page.getByRole('article').filter({ hasText: 'Стол 1 · 2 чел.' });
  await expect(booking).toBeVisible();
  await booking.getByRole('button', { name: 'Отменить' }).click();
  await page.clock.setSystemTime(new Date(dateAfter(2) + 'T18:00:01+03:00'));
  await page.clock.fastForward(1100);
  await expect(page.getByRole('dialog')).toContainText('Время для онлайн-отмены истекло');
  await expect(page.getByRole('button', { name: 'Отменить бронь' })).toHaveCount(0);
  await page.clock.setSystemTime(new Date());
  await page.clock.fastForward(1100);
  await page.getByRole('button', { name: 'Отменить бронь' }).click();
  await expect(booking).toHaveCount(0);
  await page.getByRole('button', { name: 'История' }).click();
  await expect(page.getByRole('article').filter({ hasText: 'Стол 1 · 2 чел.' }).first()).toContainText('Отменена');
});

test('guest returns from an expired countdown and can select the same table again', async ({ page }) => {
  await page.goto('/');
  await login(page, 'guest');
  await page.getByLabel('Дата', { exact: true }).fill(dateAfter(8));
  await page.getByRole('button', { name: /^Стол 1, .*свободен/ }).click();
  await page.clock.install();
  const reserve = page.getByRole('button', { name: 'Забронировать', exact: true });
  await reserve.click();
  const dialog = page.getByRole('dialog', { name: 'Бронирование · стол 1' });
  await expect(dialog.getByText(/Стол удерживается ещё/)).toBeVisible();
  await page.clock.fastForward('05:01');
  await expect(dialog.getByText('Время удержания истекло.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Вернуться к выбору стола' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(reserve).toBeEnabled();
  await page.clock.setSystemTime(new Date());
  await reserve.click();
  await expect(dialog.getByText(/Стол удерживается ещё/)).toBeVisible();
  await dialog.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(reserve).toBeEnabled();
});

test('manager can create a booking, inspect it and cancel it with a reason', async ({ page }) => {
  await page.goto('/');
  await login(page, 'manager');
  await page.getByRole('button', { name: 'Журнал зала' }).click();
  const guestName = 'Гость ' + randomUUID().slice(0, 6);
  await page.getByLabel('Дата', { exact: true }).fill(dateAfter(6));
  await page.getByRole('button', { name: 'Новая бронь' }).click();
  const dialog = page.getByRole('dialog', { name: 'Новая бронь' });
  await dialog.getByLabel('Имя гостя').fill(guestName);
  await dialog.getByLabel('Телефон гостя').fill('+79994445566');
  await dialog.getByRole('button', { name: 'Сохранить' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('button', { name: new RegExp(guestName + ', стол') })).toHaveCount(1);
  await capture(page, 'manager');
  await page.getByLabel('Поиск по броням').fill('Отсутствующее имя');
  await page.getByRole('combobox', { name: 'Статус', exact: true }).selectOption('cancelled');
  await page.getByRole('button', { name: 'Схема', exact: true }).click();
  await page.getByRole('button', { name: /^Стол 1, .*занят$/ }).click();
  await expect(page.getByRole('dialog')).toContainText(guestName);
  await page.getByRole('button', { name: 'Закрыть' }).click();
  await page.getByLabel('Время на схеме').fill('21:15');
  await expect(page.getByRole('button', { name: /^Стол 1, .*свободен$/ })).toBeVisible();
  await page.getByRole('button', { name: 'Список', exact: true }).click();
  await page.getByLabel('Поиск по броням').clear();
  await page.getByRole('combobox', { name: 'Статус', exact: true }).selectOption('');
  const active = page.getByRole('button', { name: new RegExp(guestName + '.*Подтверждена') });
  await active.click();
  await page.getByRole('dialog', { name: 'Бронирование' }).getByRole('button', { name: 'Отменить', exact: true }).click();
  const cancellation = page.getByRole('dialog', { name: 'Отменить бронь' });
  await cancellation.getByLabel('Причина отмены').fill('Проверка отмены');
  await cancellation.getByRole('button', { name: 'Подтвердить отмену' }).click();
  await expect(active).toHaveCount(0);
});

test('constructor can load, save and publish while another employee browses in read-only mode', async ({ page, browser }) => {
  await page.goto('/');
  await login(page, 'constructor');
  await page.getByRole('button', { name: 'Конструктор', exact: true }).click();
  await page.getByRole('button', { name: 'Редактировать схему' }).click();
  await expect(page.getByRole('button', { name: 'Сохранить черновик' })).toBeVisible();
  const second = await browser.newContext({ baseURL: process.env.TEST_URL ?? 'http://127.0.0.1:4180' });
  const viewer = await second.newPage();
  await viewer.goto('/');
  await login(viewer, 'admin');
  await viewer.getByRole('button', { name: 'Конструктор', exact: true }).click();
  const editButton = viewer.getByRole('button', { name: 'Редактировать схему' });
  await expect(editButton).toBeDisabled();
  await viewer.getByRole('button', { name: /^2 этаж/ }).click();
  await expect(viewer.getByRole('button', { name: /^2 этаж/ })).toHaveAttribute('aria-pressed', 'true');
  await capture(page, 'constructor');
  await page.getByRole('button', { name: 'Сохранить черновик' }).click();
  await expect(page.getByRole('status')).toContainText('Черновик сохранён');
  await page.getByRole('button', { name: 'Опубликовать схему' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Опубликовать', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('опубликована');
  await page.getByRole('button', { name: 'История ревизий' }).click();
  await expect(page.getByRole('dialog', { name: 'История ревизий' })).toBeVisible();
  await page.getByRole('button', { name: 'Закрыть' }).click();
  await page.getByRole('button', { name: 'Выйти из редактора' }).click();
  await expect(page.getByRole('button', { name: 'Редактировать схему' })).toBeVisible();
  await expect(editButton).toBeEnabled();
  await second.close();
});

test('constructor can keep unsaved changes on navigation and discard them explicitly', async ({ page }) => {
  await page.goto('/');
  await login(page, 'constructor');
  const constructor = page.getByRole('button', { name: 'Конструктор', exact: true });
  const edit = page.getByRole('button', { name: 'Редактировать схему' });
  const settings = page.getByRole('button', { name: 'Этажи и зоны' });
  const name = page.getByLabel('Название этажа');
  const warning = page.getByText('Есть несохранённые изменения');
  await constructor.click();
  await edit.click();
  const table = page.getByRole('button', { name: /^Стол 1,/ });
  await table.click();
  const transform = await table.getAttribute('transform');
  const handle = table.locator('circle').filter({ has: page.locator('title', { hasText: 'Поворот стола' }) });
  const bounds = await handle.boundingBox();
  if (!bounds || !transform) throw new Error('Не найдена ручка поворота стола');
  const x = bounds.x + bounds.width / 2;
  const y = bounds.y + bounds.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 32, y + 28, { steps: 6 });
  await page.mouse.up();
  await expect(table).not.toHaveAttribute('transform', transform);
  await page.getByRole('button', { name: 'Отменить действие' }).click();
  await expect(table).toHaveAttribute('transform', transform);
  await expect(warning).toHaveCount(0);
  await settings.click();
  const original = await name.inputValue();
  await name.fill('Пробный зал');
  await expect(warning).toBeVisible();
  await page.getByRole('button', { name: 'Отменить действие' }).click();
  await expect(warning).toHaveCount(0);
  await page.getByRole('button', { name: 'Повторить действие' }).click();
  const booking = page.getByRole('button', { name: 'Бронирование', exact: true });
  page.once('dialog', async dialog => {
    expect(dialog.type()).toBe('confirm');
    await dialog.dismiss();
  });
  await booking.click();
  await expect(name).toHaveValue('Пробный зал');

  const reload = page.waitForEvent('dialog');
  await page.evaluate(() => { setTimeout(() => location.reload(), 0); });
  const dialog = await reload;
  expect(dialog.type()).toBe('beforeunload');
  await dialog.dismiss();
  await expect(name).toHaveValue('Пробный зал');

  page.once('dialog', dialog => dialog.accept());
  await booking.click();
  await expect(page.getByRole('heading', { name: 'Бронирование столика' })).toBeVisible();
  await constructor.click();
  await edit.click();
  await settings.click();
  await expect(name).toHaveValue(original);
  await name.fill('Черновик этажа');
  const save = page.getByRole('button', { name: 'Сохранить черновик' });
  await page.route('**/api/v1/layout/draft', route => route.abort('connectionreset'), { times: 1 });
  await save.click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(warning).toBeVisible();
  await expect(name).toHaveValue('Черновик этажа');
  await save.click();
  await expect(warning).toHaveCount(0);
  await name.fill(original);
  await save.click();
  await expect(warning).toHaveCount(0);
  await page.getByRole('button', { name: 'Выйти из редактора' }).click();
  await expect(edit).toBeEnabled();
});

test('constructor can correct an invalid import and undo an imported floor plan', async ({ page }) => {
  await page.goto('/');
  await login(page, 'constructor');
  await page.getByRole('button', { name: 'Конструктор', exact: true }).click();
  await page.getByRole('button', { name: 'Редактировать схему' }).click();
  await page.getByRole('button', { name: 'Этажи и зоны' }).click();
  const floorName = page.getByLabel('Название этажа');
  const original = await floorName.inputValue();
  await floorName.fill('Текущая правка');
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Экспорт' }).click();
  const file = await downloaded;
  const floors = JSON.parse(await readFile(await file.path(), 'utf8'));
  const upload = (json: string) => page.getByLabel('Импорт').setInputFiles({
    name: 'Планировка.json', mimeType: 'application/json', buffer: Buffer.from(json),
  });
  await upload('[');
  await expect(page.getByRole('alert')).toContainText('некорректный JSON');
  const wrong = structuredClone(floors);
  wrong[0].zones[0].floorId = randomUUID();
  await upload(JSON.stringify(wrong));
  await expect(page.getByRole('alert')).toContainText('floors[0].zones[0].floorId');
  await expect(floorName).toHaveValue('Текущая правка');
  floors[0].name = 'Импортированный зал';
  await upload(JSON.stringify(floors));
  await expect(floorName).toHaveValue('Импортированный зал');
  const undo = page.getByRole('button', { name: 'Отменить действие' });
  await undo.click();
  await expect(floorName).toHaveValue('Текущая правка');
  await undo.click();
  await expect(floorName).toHaveValue(original);
  await page.getByRole('button', { name: 'Выйти из редактора' }).click();
  await expect(page.getByRole('button', { name: 'Редактировать схему' })).toBeVisible();
});

test('ending the current session returns to the public booking view and clears private input', async ({ page }) => {
  await page.goto('/');
  await login(page, 'guest');
  await page.getByLabel('Дата', { exact: true }).fill(dateAfter(9));
  await page.getByRole('button', { name: /^Стол 1, .*свободен/ }).click();
  await page.getByRole('button', { name: 'Забронировать', exact: true }).click();
  await page.getByLabel('Телефон для связи').fill('+79995557777');
  await page.getByRole('dialog').press('Escape');
  const sessions = page.getByRole('button', { name: 'Сессии' });
  await sessions.click();
  const dialog = page.getByRole('dialog', { name: 'Активные сессии' });
  await dialog.press('Escape');
  await expect(sessions).toBeFocused();
  await sessions.click();
  await dialog.getByRole('button', { name: 'Выйти', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Войти', exact: true })).toBeVisible();
  await login(page, 'guest');
  await page.getByLabel('Дата', { exact: true }).fill(dateAfter(9));
  await page.getByRole('button', { name: /^Стол 1, .*свободен/ }).click();
  await page.getByRole('button', { name: 'Забронировать', exact: true }).click();
  await expect(page.getByLabel('Телефон для связи')).toHaveValue('');
  await page.getByRole('dialog').press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('mobile guest can browse the floor and tables without page overflow', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Схема зала' })).toBeVisible();
  await page.getByLabel('Дата', { exact: true }).fill(dateAfter(3));
  await page.getByRole('button', { name: 'Список' }).click();
  await expect(page.getByRole('button', { name: /^Стол 1, .*Свободен$/ })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.getByRole('button', { name: 'Схема', exact: true }).click();
  const plan = page.getByLabel('Прокручиваемая схема зала');
  const initialWidth = await plan.evaluate(element => element.scrollWidth);
  await page.getByRole('button', { name: 'Уменьшить масштаб' }).click();
  expect(await plan.evaluate(element => element.scrollWidth)).toBeLessThan(initialWidth);
  await page.getByRole('button', { name: 'Увеличить масштаб' }).click();
  await capture(page, 'booking-mobile');
});
