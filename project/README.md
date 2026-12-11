# Запуск Smart Restaurant

Понадобятся Node.js 22 или новее и доступ к PostgreSQL. Приложение использует московское время, работает с несколькими этажами одного ресторана и хранит даты визитов в UTC.

## Разработка

Укажите подключение к базе в `project/server/.env` по примеру `project/server/.env.example`. Выполните в каталоге `project/server`:

```sh
npm ci
npm run db:generate
npm exec -- prisma migrate deploy
npm run db:seed
npm run dev
```

В отдельном терминале, в каталоге `project/client`:

```sh
npm ci
npm run dev
```

Откройте [локальный сайт](http://localhost:3000). Vite передаёт запросы API и Socket.IO серверу на порту 4000.

Для тестовых аккаунтов задайте `SEED_DEMO=true` перед начальной загрузкой данных. Почта для входа — `guest@restaurant.test`, `manager@restaurant.test`, `constructor@restaurant.test`, `admin@restaurant.test`. Пароль всех демонстрационных аккаунтов — `Restaurant2026!`. Для первого реального администратора используйте `ADMIN_EMAIL` и `ADMIN_PASSWORD`.

## Сборка и тестирование

Соберите клиент командой `npm run build` в `project/client`. Запустите сервер командой `npm start` в `project/server` с переменными `WEB_DIST=../client/dist` и `PORT=4180`. Express отдаст SPA, API и события с одного адреса.

Проверьте [доступность API](http://localhost:4180/api/health). Запустите `npm test` сначала в `project/server`, затем в `project/client`. Для браузерных тестов один раз установите Chromium командой `npm exec -- playwright install chromium` в каталоге клиента. Тесты используют отдельную базу или схему PostgreSQL с демо-данными и `DEV_RETURN_CODES=true`. Если поменяли адрес сервера, передайте тестам `TEST_URL`.

GitHub Actions мигрирует чистую базу PostgreSQL, запускает приложение и проверяет API, Socket.IO и Playwright. Успешный прогон сохраняет сборку клиента как артефакт.

## Приложение и документация

- [Сервер, переменные и миграции](server/README.md)
- [Экраны и состояния](client/README.md)
- [ТЗ](../2026-09-27-smart-restaurant-design.md)
- [Карта изменений](../memory.md)
