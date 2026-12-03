import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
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

test('guest books from the map, sees the reservation after reload and cancels it', async ({ page }) => {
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
  await page.getByRole('button', { name: 'Подтвердить бронь' }).click();
  await expect(page.getByRole('dialog', { name: 'Бронь подтверждена' })).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'Мои брони' }).click();
  const booking = page.getByRole('article').filter({ hasText: 'Стол 1 · 2 чел.' });
  await expect(booking).toBeVisible();
  await booking.getByRole('button', { name: 'Отменить' }).click();
  await page.getByRole('button', { name: 'Отменить бронь' }).click();
  await expect(booking).toHaveCount(0);
  await page.getByRole('button', { name: 'История' }).click();
  await expect(page.getByRole('article').filter({ hasText: 'Стол 1 · 2 чел.' }).first()).toContainText('Отменена');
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
  await page.getByRole('button', { name: 'Список', exact: true }).click();
  const active = page.getByRole('button', { name: new RegExp(guestName + '.*Подтверждена') });
  await active.click();
  await page.getByRole('dialog', { name: 'Бронирование' }).getByRole('button', { name: 'Отменить', exact: true }).click();
  const cancellation = page.getByRole('dialog', { name: 'Отменить бронь' });
  await cancellation.getByLabel('Причина отмены').fill('Проверка отмены');
  await cancellation.getByRole('button', { name: 'Подтвердить отмену' }).click();
  await expect(active).toHaveCount(0);
});

test('constructor can load, save and publish the draft and see its revision history', async ({ page }) => {
  await page.goto('/');
  await login(page, 'constructor');
  await page.getByRole('button', { name: 'Конструктор', exact: true }).click();
  await page.getByRole('button', { name: 'Редактировать схему' }).click();
  await expect(page.getByRole('button', { name: 'Сохранить черновик' })).toBeVisible();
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
