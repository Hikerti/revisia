import 'dotenv/config';
import { chromium } from '@playwright/test';
const password = process.env.QA_PASSWORD;
if (!password) throw new Error('Укажите QA_PASSWORD для локального демо-кабинета');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto('http://localhost:3001');
await page.getByLabel('Email', { exact: true }).fill('demo@gr.local');
await page.getByLabel('Пароль', { exact: true }).fill(password);
await page.getByRole('button', { name: 'Войти в кафе', exact: true }).click();
await page.getByRole('heading', { name: 'Обзор кофейни' }).waitFor();
const context = await page.request.get('http://localhost:3001/api/v1/me').then((r) => r.json());
if (context.sync.connected || context.cafe.name !== 'GR кофе · Демо') {
  await browser.close();
  throw new Error('Запись тестовых данных разрешена только в отдельном демо-кафе без Aqsi.');
}
await page.screenshot({ path: 'artifacts/dashboard-desktop.png', fullPage: true });
for (const [view, title] of [
  ['products', 'Товары'],
  ['ingredients', 'Ингредиенты'],
  ['expenses', 'Расходы'],
  ['employees', 'Сотрудники'],
  ['shifts', 'Смены'],
  ['inventories', 'Инвентаризации'],
  ['supplies', 'Поставки'],
  ['settings', 'Настройки'],
]) {
  await page.goto('http://localhost:3001/?view=' + view);
  await page.getByRole('heading', { name: title, exact: true }).waitFor();
  if (await page.getByRole('alert').count())
    throw new Error('Alert on ' + view + ': ' + (await page.getByRole('alert').allTextContents()));
}
await page.goto('http://localhost:3001/?view=ingredients');
await page.getByLabel('Поиск', { exact: true }).fill('МОЛОКО');
await page.waitForTimeout(250);
if ((await page.locator('.record').count()) !== 1) throw new Error('Cyrillic search failed');
await page.getByRole('button', { name: 'Сбросить', exact: true }).click();
await page.getByRole('button', { name: 'Добавить', exact: true }).click();
await page.getByLabel('Название / ФИО').fill('Тест браузера');
await page.getByLabel('Цена, ₽', { exact: true }).fill('0.15');
await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
await page.getByRole('dialog').waitFor({ state: 'hidden' });
await page.setViewportSize({ width: 360, height: 800 });
await page.goto('http://localhost:3001/?view=dashboard');
await page.getByRole('heading', { name: 'Обзор кофейни' }).waitFor();
await page.screenshot({ path: 'artifacts/dashboard-mobile.png', fullPage: true });
if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth))
  throw new Error('Mobile horizontal overflow');
await page.goto('http://localhost:3001/?view=inventories');
await page.getByRole('button', { name: 'Добавить', exact: true }).click();
await page.getByRole('dialog').waitFor();
await page.getByLabel('Название / ФИО').fill('Черновик браузера');
await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
await page.getByRole('dialog').waitFor({ state: 'hidden' });
await page.reload();
await page
  .getByRole('button', { name: /Черновик браузера/ })
  .first()
  .click();
await page.screenshot({ path: 'artifacts/inventory-mobile.png', fullPage: true });
if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth))
  throw new Error('Mobile dialog overflow');
await page.goto('http://localhost:3001/?view=shifts');
await page.getByRole('heading', { name: 'Смены', exact: true }).waitFor();
await page.screenshot({ path: 'artifacts/shifts-mobile.png', fullPage: true });
if (errors.length) throw new Error(errors.join('\n'));
await browser.close();
console.log(
  'Browser checks passed: all sections, Cyrillic search, ingredient creation, draft persistence, 360px layout, no JS errors.',
);
