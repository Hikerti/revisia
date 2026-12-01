import 'dotenv/config';
import { chromium, expect } from '@playwright/test';
import Database from 'better-sqlite3';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
const password = process.env.QA_PASSWORD;
if (!password) throw new Error('Укажите QA_PASSWORD аккаунта в локальном .env');
const dir = mkdtempSync(join(tmpdir(), 'gr-qa-'));
const copy = join(dir, 'qa.sqlite');
const source = new Database(process.env.DATABASE_PATH || './data/gr-coffee.sqlite', {
  readonly: true,
});
await source.backup(copy);
source.close();
chmodSync(copy, 0o600);
const db = new Database(copy);
db.prepare("UPDATE cafes SET config='{}'").run();
db.prepare('DELETE FROM sessions').run();
db.prepare('DELETE FROM tokens').run();
db.close();
const child = spawn(process.execPath, ['--import', 'tsx', 'scripts/qa-server.ts'], {
  env: {
    ...process.env,
    NODE_ENV: 'test',
    APP_URL: 'http://localhost:3101',
    QA_DATABASE: copy,
    DATABASE_PATH: copy,
    SMTP_HOST: '',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
process.once('exit', () => {
  if (child.exitCode === null) child.kill('SIGTERM');
  rmSync(dir, { recursive: true, force: true });
});
await new Promise<void>((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('QA startup timeout')), 10000);
  child.stdout.on('data', (d) => {
    if (String(d).includes('QA_READY')) {
      clearTimeout(timer);
      resolve();
    }
  });
  child.on('exit', (code) => {
    clearTimeout(timer);
    reject(new Error('QA exited ' + code));
  });
});
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
page.setDefaultTimeout(8000);
const failures: { name: string; error: string }[] = [],
  passes: string[] = [],
  jsErrors: string[] = [];
page.on('pageerror', (e) => jsErrors.push(e.message));
const base = 'http://localhost:3101';
mkdirSync('artifacts/qa', { recursive: true });
async function check(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    passes.push(name);
    console.log('PASS', name);
  } catch (e) {
    const error = (e as Error).message;
    failures.push({ name, error });
    console.log('FAIL', name, error.slice(0, 300));
    await page.screenshot({ path: `artifacts/qa/failure-${failures.length}.png`, fullPage: true });
  }
}
async function view(v: string) {
  await page.goto(base + '/?view=' + v);
  await page.locator('.page-heading').waitFor();
}
try {
  await page.goto(base);
  await page.getByLabel('Email', { exact: true }).fill(process.env.QA_EMAIL || 'demo@gr.local');
  await page.getByLabel('Пароль', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Войти в кафе', exact: true }).click();
  await page.getByRole('heading', { name: 'Обзор кофейни', exact: true }).waitFor();
  await check('all sections with current Aqsi data', async () => {
    for (const v of [
      'dashboard',
      'products',
      'ingredients',
      'employees',
      'expenses',
      'shifts',
      'inventories',
      'supplies',
      'settings',
    ]) {
      await view(v);
      await expect(page.locator('.page-heading')).toBeVisible();
      await expect(page.locator('.alert.error')).toHaveCount(0);
    }
  });
  await check('real products: pagination and Cyrillic search', async () => {
    await view('products');
    await expect(page.locator('.record')).toHaveCount(20);
    await page.getByRole('button', { name: 'Следующая страница' }).click();
    await expect(page.locator('.pagination')).toContainText('страница 2');
    await page.getByLabel('Поиск', { exact: true }).fill('КАПУЧИНО');
    await expect(page.locator('.pagination')).toContainText('страница 1');
    await expect(page.locator('.record-title').first()).toContainText(/капучино/i);
    await page.reload();
    await expect(page.getByLabel('Поиск', { exact: true })).toHaveValue('КАПУЧИНО');
  });
  await check('receipt details and date filters', async () => {
    await page.goto(base + '/?view=products&tab=receipts&from=2026-11-01&to=2026-11-08');
    await page.locator('.record-title').first().click();
    await expect(page.getByRole('dialog')).toContainText('Итого после скидок');
    await page.getByRole('button', { name: 'Закрыть', exact: true }).click();
  });
  await check('unsaved recipe is not silently discarded', async () => {
    await view('products');
    await page.locator('.record-title').first().click();
    await page.getByLabel('Название / ФИО').fill('QA unsaved title');
    let prompted = false;
    page.once('dialog', async (d) => {
      prompted = true;
      await d.dismiss();
    });
    await page.getByRole('button', { name: 'Закрыть', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    expect(prompted).toBeTruthy();
    page.once('dialog', (d) => d.accept());
    await page.getByRole('button', { name: 'Закрыть', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });
  await check('create ingredient and preserve historical price', async () => {
    await view('ingredients');
    await page.getByRole('button', { name: 'Добавить', exact: true }).click();
    await page.getByLabel('Название / ФИО').fill('QA Кофе');
    await page.getByLabel('Цена, ₽', { exact: true }).fill('1.25');
    await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page
      .getByRole('button', { name: /QA Кофе/ })
      .first()
      .click();
    await expect(page.getByRole('dialog')).toContainText('1,25');
    await page.getByRole('button', { name: 'Закрыть', exact: true }).click();
  });
  await check('mobile screens do not overflow horizontally', async () => {
    await page.setViewportSize({ width: 360, height: 800 });
    for (const v of ['dashboard', 'products', 'shifts', 'settings', 'inventories']) {
      await view(v);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        v,
      ).toBeTruthy();
    }
    await page.screenshot({ path: 'artifacts/qa/mobile.png', fullPage: true });
    await page.setViewportSize({ width: 1440, height: 1000 });
  });
  await check('blank inventory blocks posting; draft persists', async () => {
    await view('inventories');
    await page.getByRole('button', { name: 'Добавить', exact: true }).click();
    await page.getByLabel('Название / ФИО').fill('QA Inventory');
    await page.getByLabel('Начальная инвентаризация').check();
    await page
      .getByRole('dialog')
      .getByLabel('Статус документа', { exact: true })
      .selectOption('posted');
    await page.getByRole('button', { name: 'Провести документ', exact: true }).click();
    await expect(page.getByRole('dialog')).toContainText('Посчитайте все позиции');
    await page
      .getByRole('dialog')
      .getByLabel('Статус документа', { exact: true })
      .selectOption('draft');
    await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.reload();
    await page
      .getByRole('button', { name: /QA Inventory/ })
      .first()
      .click();
    await expect(page.getByLabel('Название / ФИО')).toHaveValue('QA Inventory');
    await page.getByRole('button', { name: 'Закрыть', exact: true }).click();
  });
  await check('list error does not show stale rows', async () => {
    await view('products');
    await expect(page.locator('.record').first()).toBeVisible();
    await page.route('**/api/v1/records/products?**', (r) =>
      r.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'QA offline' }),
      }),
    );
    await page.getByLabel('Поиск', { exact: true }).fill('new filter');
    await expect(page.locator('.alert.error')).toContainText('QA offline');
    await expect(page.locator('.record')).toHaveCount(0);
    await page.unroute('**/api/v1/records/products?**');
  });
  await check('calendar respects period and shows shifts spanning midnight', async () => {
    const employee = await page.request.post(base + '/api/v1/records/employees', {
      data: {
        name: 'QA Бариста',
        phone: '',
        rates: [{ from: '2026-11-01T00:00:00Z', value: 200 }],
      },
    });
    expect(employee.status()).toBe(201);
    const id = (await employee.json()).id;
    for (const [name, start, end] of [
      ['QA Ночная', '2026-11-03T23:00:00+05:00', '2026-11-04T02:00:00+05:00'],
      ['QA Вне периода', '2026-11-10T10:00:00+05:00', '2026-11-10T18:00:00+05:00'],
    ]) {
      const r = await page.request.post(base + '/api/v1/records/shifts', {
        data: { name, employeeId: id, start, end, status: 'planned' },
      });
      expect(r.status()).toBe(201);
    }
    await page.goto(base + '/?view=shifts&from=2026-11-03&to=2026-11-04&q=QA');
    await expect(page.locator('.calendar-event').filter({ hasText: 'QA Ночная' })).toHaveCount(2);
    await expect(page.locator('.calendar-event').filter({ hasText: 'QA Вне периода' })).toHaveCount(
      0,
    );
    await page.setViewportSize({ width: 360, height: 800 });
    await page
      .locator('.calendar-day:not(.outside) .day-number')
      .filter({ hasText: /^4$/ })
      .click();
    await expect(page.locator('.day-agenda')).toContainText('QA Ночная');
    await page.screenshot({ path: 'artifacts/qa/calendar-mobile.png', fullPage: true });
    await page.setViewportSize({ width: 1440, height: 1000 });
  });
  await check('password form rejects wrong current password and keeps session', async () => {
    await view('settings');
    await page.getByLabel('Текущий пароль', { exact: true }).fill('wrong');
    await page.getByLabel('Новый пароль', { exact: true }).fill('QaReplacement123!');
    await page.getByLabel('Повторите новый пароль', { exact: true }).fill('QaReplacement123!');
    await page.getByRole('button', { name: 'Изменить пароль', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('Неверный текущий пароль');
    await view('dashboard');
    await expect(page.getByRole('heading', { name: 'Обзор кофейни', exact: true })).toBeVisible();
  });
  await check('no browser JavaScript exceptions', async () => expect(jsErrors).toEqual([]));
  await view('dashboard');
  await page.screenshot({ path: 'artifacts/qa/dashboard-desktop.png', fullPage: false });
} finally {
  await browser.close();
  child.kill('SIGTERM');
  await new Promise((r) => child.once('exit', r));
  rmSync(dir, { recursive: true, force: true });
  writeFileSync(
    'artifacts/qa/results.json',
    JSON.stringify({ passes, failures, jsErrors }, null, 2),
  );
}
console.log(JSON.stringify({ passed: passes.length, failed: failures.length }));
if (failures.length) process.exitCode = 1;
