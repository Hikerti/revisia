import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { openDb, save, all, backup } from '../server/db.js';
import { createApp } from '../server/app.js';
import { digest, passwordHash, token } from '../server/auth.js';
import { setConfig } from '../server/aqsi.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const at = '2026-11-01T00:00:00.000Z';
test('a fresh installation can create its first owner once without email', async (t) => {
  const mailDisabled = process.env.MAIL_DISABLED;
  process.env.MAIL_DISABLED = 'true';
  const db = openDb(':memory:');
  t.after(() => {
    db.close();
    if (mailDisabled === undefined) delete process.env.MAIL_DISABLED;
    else process.env.MAIL_DISABLED = mailDisabled;
  });
  db.prepare('INSERT INTO cafes(id,name,created_at) VALUES(?,?,?)').run('first', 'GR кофе', at);
  setConfig(db, 'first', { key: 'encrypted', devices: ['device'], managed: true });
  const code = token(db, 'setup', '', 'first');
  const { app } = createApp(db);
  const owner = { email: 'owner@example.test', password: 'ownerPassword123' };
  assert.equal((await request(app).get('/api/v1/capabilities')).body.setupEnabled, true);
  assert.equal(
    (
      await request(app)
        .post('/api/v1/auth/setup')
        .send({ ...owner, token: '0'.repeat(64) })
    ).status,
    403,
  );
  const attempts = await Promise.all([
    request(app)
      .post('/api/v1/auth/setup')
      .send({ ...owner, token: code }),
    request(app)
      .post('/api/v1/auth/setup')
      .send({ ...owner, token: code }),
  ]);
  assert.deepEqual(attempts.map(({ status }) => status).sort(), [201, 403]);
  const cookie = attempts.find(({ status }) => status === 201)!.headers['set-cookie'][0];
  const me = await request(app).get('/api/v1/me').set('Cookie', cookie);
  assert.equal(me.status, 200);
  assert.equal(me.body.user.email, owner.email);
  assert.equal(me.body.cafe.id, 'first');
  assert.equal(me.body.sync.connected, true);
  assert.equal((await request(app).get('/api/v1/capabilities')).body.setupEnabled, false);
  assert.equal((await request(app).post('/api/v1/auth/login').send(owner)).status, 200);
});
async function setup() {
  const db = openDb(':memory:');
  for (const c of ['a', 'b']) {
    db.prepare('INSERT INTO cafes(id,name,created_at) VALUES(?,?,?)').run(c, c, at);
    db.prepare('INSERT INTO users(id,cafe_id,email,password,verified) VALUES(?,?,?,?,1)').run(
      c,
      c,
      c + '@test.ru',
      await passwordHash('testPassword123'),
    );
    db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(digest(c), c, '2099-01-01T00:00:00Z');
  }
  const { app } = createApp(db, {
    sync: async (cafe, _from, to) => {
      setConfig(db, cafe, { syncedThrough: to });
      return { count: 0 };
    },
  });
  return { db, app, a: () => request(app), cookie: 'gr_session=a' };
}
test('tenant isolation includes direct IDs, searches, references and document mutations', async () => {
  const { db, app, cookie } = await setup();
  const i = save(db, 'b', 'ingredients', {
    name: 'Секретное молоко',
    unit: 'мл',
    prices: [{ from: at, value: 1 }],
  });
  assert.equal(
    (
      await request(app)
        .get('/api/v1/records/ingredients/' + i.id)
        .set('Cookie', cookie)
    ).status,
    404,
  );
  assert.equal(
    (await request(app).get('/api/v1/records/ingredients?q=молоко').set('Cookie', cookie)).body
      .total,
    0,
  );
  assert.equal(
    (
      await request(app)
        .post('/api/v1/records/supplies')
        .set('Cookie', cookie)
        .send({
          name: 'Поставка',
          at,
          status: 'posted',
          lines: [{ ingredientId: i.id, quantity: 10 }],
        })
    ).status,
    404,
  );
  assert.equal(
    (await request(app).get('/api/v1/lookup').set('Cookie', cookie)).body.rows.length,
    0,
  );
  assert.equal(
    (
      await request(app)
        .post('/api/v1/records/ingredients/' + i.id + '/cancel')
        .set('Cookie', cookie)
    ).status,
    404,
  );
  db.close();
});
test('search Cyrillic and date filters before pagination', async () => {
  const { db, app, cookie } = await setup();
  for (let i = 0; i < 5; i++)
    save(db, 'a', 'ingredients', {
      name: 'МОЛОКО ' + i,
      unit: 'мл',
      prices: [{ from: at, value: 1 }],
    });
  const result = await request(app)
    .get('/api/v1/records/ingredients?q=молоко&page=2&pageSize=2&from=2020-01-01&to=2099-01-01')
    .set('Cookie', cookie);
  assert.equal(result.body.total, 5);
  assert.equal(result.body.rows.length, 2);
  assert.equal(result.body.page, 2);
  db.close();
});
test('inventory rejects blank counts, posting is atomic and not duplicated', async () => {
  const { db, app, cookie } = await setup();
  const i = save(db, 'a', 'ingredients', {
    name: 'Кофе',
    unit: 'г',
    prices: [{ from: at, value: 1 }],
    archived: false,
  });
  const draft = {
    name: 'Первый пересчёт',
    at,
    status: 'draft',
    initial: true,
    lines: [{ ingredientId: i.id, quantity: null }],
  };
  const created = await request(app)
    .post('/api/v1/records/inventories')
    .set('Cookie', cookie)
    .send(draft);
  assert.equal(created.status, 201);
  const id = created.body.id;
  assert.equal(
    (
      await request(app)
        .put('/api/v1/records/inventories/' + id)
        .set('Cookie', cookie)
        .send({ ...draft, status: 'posted' })
    ).status,
    400,
  );
  const body = { ...draft, status: 'posted', lines: [{ ingredientId: i.id, quantity: 1000 }] };
  assert.equal(
    (
      await request(app)
        .put('/api/v1/records/inventories/' + id)
        .set('Cookie', cookie)
        .send(body)
    ).status,
    200,
  );
  assert.equal(
    (
      await request(app)
        .put('/api/v1/records/inventories/' + id)
        .set('Cookie', cookie)
        .send(body)
    ).status,
    409,
  );
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM movements').get() as any).n, 1);
  db.close();
});
test('kilograms and liters work in ingredient prices, recipes and inventory', async (t) => {
  const { db, app, cookie } = await setup();
  t.after(() => db.close());
  const create = (kind: string, data: object) =>
    request(app)
      .post('/api/v1/records/' + kind)
      .set('Cookie', cookie)
      .send(data);
  const coffee = await create('ingredients', {
    name: 'Кофе',
    unit: 'кг',
    prices: [{ from: at, value: 2000 }],
  });
  const milk = await create('ingredients', {
    name: 'Молоко',
    unit: 'л',
    prices: [{ from: at, value: 120 }],
  });
  assert.equal(coffee.status, 201);
  assert.equal(milk.status, 201);
  const coffeeId = coffee.body.id;
  const milkId = milk.body.id;
  const initial = await create('inventories', {
    name: 'Первый пересчёт',
    at,
    status: 'posted',
    initial: true,
    lines: [
      { ingredientId: coffeeId, quantity: 1 },
      { ingredientId: milkId, quantity: 2 },
    ],
  });
  assert.equal(initial.status, 201);
  const supply = await create('supplies', {
    name: 'Поставка',
    at: '2026-11-02T00:00:00.000Z',
    status: 'posted',
    lines: [
      { ingredientId: coffeeId, quantity: 0.5 },
      { ingredientId: milkId, quantity: 1.5 },
    ],
  });
  assert.equal(supply.status, 201);
  const product = await create('products', {
    name: 'Латте',
    price: 250,
    recipes: [
      {
        from: at,
        lines: [
          { ingredientId: coffeeId, quantity: 0.018 },
          { ingredientId: milkId, quantity: 0.25 },
        ],
      },
    ],
  });
  assert.equal(product.status, 201);
  save(db, 'a', 'receipts', {
    at: '2026-11-03T00:00:00.000Z',
    type: 1,
    total: 250000,
    lines: [{ productId: product.body.id, quantity: 10, total: 250000 }],
  });
  const catalog = await request(app).get('/api/v1/records/products').set('Cookie', cookie);
  assert.equal(catalog.body.rows[0].cost.ingredients, 6600);
  const ingredients = await request(app).get('/api/v1/records/ingredients').set('Cookie', cookie);
  const balances = Object.fromEntries(
    ingredients.body.rows.map((r: any) => [r.data.unit, r.balance]),
  );
  assert.deepEqual(balances, { кг: 1.32, л: 1 });
});

test('changing grams to kilograms preserves inventory, recipe cost and price history', async (t) => {
  const { db, app, cookie } = await setup();
  t.after(() => db.close());
  const prices = [{ from: at, value: 2 }];
  const ingredient = save(db, 'a', 'ingredients', { name: 'Кофе', unit: 'г', prices });
  const line = { ingredientId: ingredient.id, quantity: 18 };
  const product = save(db, 'a', 'products', {
    name: 'Эспрессо',
    price: 180,
    markup: 100,
    recipes: [{ from: at, lines: [line] }],
  });
  const opening = save(db, 'a', 'inventories', {
    at,
    initial: true,
    status: 'posted',
    lines: [{ ...line, quantity: 1000 }],
  });
  save(db, 'a', 'receipts', {
    at: '2026-11-02T00:00:00.000Z',
    type: 1,
    total: 18000,
    lines: [{ productId: product.id, quantity: 1, total: 18000 }],
  });
  const end = '2026-11-03T00:00:00.000Z';
  const result = await request(app)
    .put('/api/v1/records/ingredients/' + ingredient.id)
    .set('Cookie', cookie)
    .send({
      ...ingredient.data,
      unit: 'кг',
      prices: [...prices, { from: end, value: 2400 }],
      _updatedAt: ingredient.updatedAt,
    });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.data.prices, [
    { from: at, value: 2000 },
    { from: end, value: 2400 },
  ]);
  assert.equal(all(db, 'a', 'products')[0].data.recipes[0].lines[0].quantity, 0.018);
  assert.equal(
    all(db, 'a', 'inventories').find((r) => r.id === opening.id)?.data.lines[0].quantity,
    1,
  );
  const movements = await request(app).get('/api/v1/movements').set('Cookie', cookie);
  assert.equal(movements.body.rows.find((row: any) => row.category === 'sale').cost, 3600);
  const ingredients = await request(app).get('/api/v1/records/ingredients').set('Cookie', cookie);
  assert.equal(ingredients.body.rows[0].balance, 0.982);
  const stale = await request(app)
    .post('/api/v1/records/supplies')
    .set('Cookie', cookie)
    .send({ name: 'Поставка', at: end, lines: [line], _ingredientUnits: { [ingredient.id]: 'г' } });
  assert.equal(stale.status, 409);
});

test('an inexact conversion is atomic and archived ingredients remain accessible', async (t) => {
  const { db, app, cookie } = await setup();
  t.after(() => db.close());
  const ingredient = save(db, 'a', 'ingredients', {
    name: 'Молоко',
    unit: 'мл',
    prices: [{ from: at, value: 0.1 }],
  });
  const product = save(db, 'a', 'products', {
    name: 'Раф',
    recipes: [{ from: at, lines: [{ ingredientId: ingredient.id, quantity: 10.5 }] }],
  });
  const path = '/api/v1/records/ingredients/' + ingredient.id;
  const edit = (data: object) =>
    request(app)
      .put(path)
      .set('Cookie', cookie)
      .send({ ...ingredient.data, ...data });
  assert.equal((await edit({ unit: 'л' })).status, 409);
  assert.equal((await edit({ unit: 'кг' })).status, 409);
  assert.deepEqual(all(db, 'a', 'products'), [product]);
  assert.equal((await edit({ archived: true })).status, 200);
  assert.equal(
    (await request(app).get('/api/v1/records/ingredients').set('Cookie', cookie)).body.total,
    0,
  );
  const archived = await request(app)
    .get('/api/v1/records/ingredients?status=archived')
    .set('Cookie', cookie);
  assert.equal(archived.body.rows[0].id, ingredient.id);
  assert.equal((await request(app).get(path).set('Cookie', cookie)).body.data.unit, 'мл');
  assert.equal((await edit({ archived: false })).status, 200);
  assert.equal(
    (await request(app).get('/api/v1/records/ingredients').set('Cookie', cookie)).body.total,
    1,
  );
});

test('failed sync blocks inventory posting, preserving draft', async () => {
  const { db, cookie } = await setup();
  const { app } = createApp(db, {
    sync: async () => {
      throw Object.assign(new Error('Нет связи'), { status: 502 });
    },
  });
  const i = save(db, 'a', 'ingredients', {
    name: 'Кофе',
    unit: 'г',
    prices: [{ from: at, value: 1 }],
    archived: false,
  });
  const response = await request(app)
    .post('/api/v1/records/inventories')
    .set('Cookie', cookie)
    .send({
      name: 'Начало',
      at,
      status: 'posted',
      initial: true,
      lines: [{ ingredientId: i.id, quantity: 0 }],
    });
  assert.equal(response.status, 502);
  assert.equal(all(db, 'a', 'inventories').length, 0);
  db.close();
});
test('immutable histories and overlapping shifts', async () => {
  const { db, app, cookie } = await setup();
  const emp = save(db, 'a', 'employees', {
    name: 'Анна',
    phone: '',
    rates: [{ from: at, value: 100 }],
    archived: false,
  });
  const changed = await request(app)
    .put('/api/v1/records/employees/' + emp.id)
    .set('Cookie', cookie)
    .send({ ...emp.data, rates: [{ from: at, value: 200 }] });
  assert.equal(changed.status, 400);
  const shift = {
    name: 'Смена',
    employeeId: emp.id,
    start: '2026-11-03T05:00:00Z',
    end: '2026-11-03T10:00:00Z',
    status: 'planned',
  };
  assert.equal(
    (await request(app).post('/api/v1/records/shifts').set('Cookie', cookie).send(shift)).status,
    201,
  );
  assert.equal(
    (await request(app).post('/api/v1/records/shifts').set('Cookie', cookie).send(shift)).status,
    409,
  );
  db.close();
});
test('CSRF, cookie authentication and one-time reset token', async () => {
  const { db, app, cookie } = await setup();
  assert.equal((await request(app).get('/api/v1/me')).status, 401);
  assert.equal(
    (
      await request(app)
        .post('/api/v1/auth/logout')
        .set('Cookie', cookie)
        .set('Origin', 'https://evil.example')
    ).status,
    403,
  );
  const t = token(db, 'reset', 'a@test.ru', 'a');
  assert.equal(
    (await request(app).post('/api/v1/auth/reset').send({ token: t, password: 'newPassword123' }))
      .status,
    200,
  );
  assert.equal((await request(app).get('/api/v1/me').set('Cookie', cookie)).status, 401);
  assert.equal(
    (
      await request(app)
        .post('/api/v1/auth/reset')
        .send({ token: t, password: 'anotherPassword123' })
    ).status,
    400,
  );
  db.close();
});
test('backup can be opened and retains records', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'gr-backup-'));
  const db = openDb(join(dir, 'app.sqlite'));
  db.prepare('INSERT INTO cafes(id,name,created_at) VALUES(?,?,?)').run('a', 'Кафе', at);
  save(db, 'a', 'ingredients', { name: 'Кофе' });
  const file = await backup(db, join(dir, 'backups'));
  db.close();
  const restored = openDb(file);
  assert.equal(all(restored, 'a')[0].data.name, 'Кофе');
  assert.equal(restored.pragma('integrity_check', { simple: true }), 'ok');
  restored.close();
  rmSync(dir, { recursive: true, force: true });
});

test('retrying a creation with the same request key returns the same document', async () => {
  const { db, app, cookie } = await setup();
  const key = 'repeat-request-1234567890';
  const data = { name: 'Молоко', unit: 'мл', prices: [{ from: at, value: 0.1 }] };
  const first = await request(app)
    .post('/api/v1/records/ingredients')
    .set('Cookie', cookie)
    .set('Idempotency-Key', key)
    .send(data);
  const second = await request(app)
    .post('/api/v1/records/ingredients')
    .set('Cookie', cookie)
    .set('Idempotency-Key', key)
    .send(data);
  assert.equal(first.status, 201);
  assert.equal(second.status, 200);
  assert.equal(first.body.id, second.body.id);
  assert.equal(all(db, 'a', 'ingredients').length, 1);
  db.close();
});

test('registration verification and invite links are one-time and join the intended cafe', async () => {
  const { readdirSync, readFileSync } = await import('node:fs');
  const dir = mkdtempSync(join(tmpdir(), 'gr-auth-'));
  const previous = process.env.DATABASE_PATH;
  process.env.DATABASE_PATH = join(dir, 'app.sqlite');
  const db = openDb(':memory:');
  const { app } = createApp(db);
  try {
    const registered = await request(app).post('/api/v1/auth/register').send({
      email: 'owner@example.test',
      password: 'CoffeePassword123',
      cafeName: 'Новая кофейня',
    });
    assert.equal(registered.status, 201);
    assert.equal(
      (
        await request(app)
          .post('/api/v1/auth/login')
          .send({ email: 'owner@example.test', password: 'CoffeePassword123' })
      ).status,
      403,
    );
    const email = JSON.parse(
      readFileSync(join(dir, 'mail', readdirSync(join(dir, 'mail'))[0]), 'utf8'),
    );
    const link = new URL(email.text.match(/http[^\s]+/)[0]);
    const raw = link.searchParams.get('token');
    assert.equal((await request(app).post('/api/v1/auth/verify').send({ token: raw })).status, 200);
    assert.equal((await request(app).post('/api/v1/auth/verify').send({ token: raw })).status, 400);
    const login = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'owner@example.test', password: 'CoffeePassword123' });
    assert.equal(login.status, 200);
    const cookie = login.headers['set-cookie'][0].split(';')[0];
    assert.match(login.headers['set-cookie'][0], /HttpOnly/);
    const me = await request(app).get('/api/v1/me').set('Cookie', cookie);
    const invite = token(db, 'invite', 'staff@example.test', me.body.cafe.id);
    assert.equal(
      (
        await request(app)
          .post('/api/v1/auth/accept-invite')
          .send({ token: invite, password: 'StaffPassword123' })
      ).status,
      200,
    );
    assert.equal(
      (db.prepare('SELECT cafe_id FROM users WHERE email=?').get('staff@example.test') as any)
        .cafe_id,
      me.body.cafe.id,
    );
    assert.equal(
      (
        await request(app)
          .post('/api/v1/auth/accept-invite')
          .send({ token: invite, password: 'StaffPassword123' })
      ).status,
      400,
    );
  } finally {
    db.close();
    if (previous === undefined) delete process.env.DATABASE_PATH;
    else process.env.DATABASE_PATH = previous;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('server-managed Aqsi credential is private and cannot be replaced from browser', async () => {
  const { db, app, cookie } = await setup();
  setConfig(db, 'a', { key: 'encrypted-test-secret', managed: true, devices: ['serial-test'] });
  const me = await request(app).get('/api/v1/me').set('Cookie', cookie);
  assert.equal(me.body.sync.connected, true);
  assert.equal(me.body.sync.managed, true);
  assert.ok(!JSON.stringify(me.body).includes('encrypted-test-secret'));
  const changed = await request(app)
    .post('/api/v1/connection')
    .set('Cookie', cookie)
    .send({ key: 'replacement-secret', devices: ['another'] });
  assert.equal(changed.status, 409);
  const other = await request(app).get('/api/v1/me').set('Cookie', 'gr_session=b');
  assert.equal(other.body.sync.connected, false);
  assert.deepEqual(other.body.sync.devices, []);
  db.close();
});

test('changing password verifies current password and revokes other sessions and reset tokens', async () => {
  const { db, app, cookie } = await setup();
  const reset = token(db, 'reset', 'a@test.ru', 'a');
  const bad = await request(app)
    .post('/api/v1/account/password')
    .set('Cookie', cookie)
    .send({ currentPassword: 'wrong', newPassword: 'Replacement123!' });
  assert.equal(bad.status, 400);
  const changed = await request(app)
    .post('/api/v1/account/password')
    .set('Cookie', cookie)
    .send({ currentPassword: 'testPassword123', newPassword: 'Replacement123!' });
  assert.equal(changed.status, 200);
  assert.equal((await request(app).get('/api/v1/me').set('Cookie', cookie)).status, 401);
  const nextCookie = changed.headers['set-cookie'][0].split(';')[0];
  assert.equal((await request(app).get('/api/v1/me').set('Cookie', nextCookie)).status, 200);
  assert.equal(
    (
      await request(app)
        .post('/api/v1/auth/reset')
        .send({ token: reset, password: 'ShouldNotWork123' })
    ).status,
    400,
  );
  assert.equal(
    (
      await request(app)
        .post('/api/v1/auth/login')
        .send({ email: ' A@TEST.RU ', password: 'Replacement123!' })
    ).status,
    200,
  );
  db.close();
});

test('stale edits conflict, versions advance and invalid pagination is rejected', async () => {
  const { db, app, cookie } = await setup();
  const original = save(db, 'a', 'ingredients', {
    name: 'Кофе',
    unit: 'г',
    prices: [{ from: at, value: 1 }],
    archived: false,
  });
  const changed = await request(app)
    .put('/api/v1/records/ingredients/' + original.id)
    .set('Cookie', cookie)
    .send({ ...original.data, name: 'Кофе 2', _updatedAt: original.updatedAt });
  assert.equal(changed.status, 200);
  assert.ok(changed.body.updatedAt > original.updatedAt);
  const stale = await request(app)
    .put('/api/v1/records/ingredients/' + original.id)
    .set('Cookie', cookie)
    .send({ ...original.data, name: 'Затёртая запись', _updatedAt: original.updatedAt });
  assert.equal(stale.status, 409);
  assert.equal(all(db, 'a', 'ingredients')[0].data.name, 'Кофе 2');
  for (const query of ['page=NaN', 'page=0', 'pageSize=-1', 'pageSize=1000'])
    assert.equal(
      (
        await request(app)
          .get('/api/v1/records/ingredients?' + query)
          .set('Cookie', cookie)
      ).status,
      400,
    );
  db.close();
});

test('shift ending at midnight is excluded from the following day', async () => {
  const { db, app, cookie } = await setup();
  const emp = save(db, 'a', 'employees', { name: 'Анна', rates: [{ from: at, value: 100 }] });
  save(db, 'a', 'shifts', {
    name: 'Ночная',
    employeeId: emp.id,
    start: '2026-11-02T18:00:00Z',
    end: '2026-11-02T19:00:00Z',
    status: 'planned',
  });
  const result = await request(app)
    .get('/api/v1/records/shifts?from=2026-11-03&to=2026-11-03')
    .set('Cookie', cookie);
  assert.equal(result.status, 200);
  assert.equal(result.body.total, 0);
  db.close();
});

test('closed pilot disables email flows without disabling password login or tenant checks', async () => {
  const previous = process.env.MAIL_DISABLED;
  process.env.MAIL_DISABLED = 'true';
  const { db, app, cookie } = await setup();
  try {
    assert.equal((await request(app).get('/api/v1/capabilities')).body.emailEnabled, false);
    for (const path of [
      'auth/register',
      'auth/verify',
      'auth/request-verify',
      'auth/request-reset',
      'auth/reset',
      'auth/accept-invite',
      'invite',
    ])
      assert.equal(
        (
          await request(app)
            .post('/api/v1/' + path)
            .set('Cookie', cookie)
            .send({})
        ).status,
        403,
      );
    assert.equal((db.prepare('SELECT COUNT(*) AS n FROM users').get() as any).n, 2);
    assert.equal((db.prepare('SELECT COUNT(*) AS n FROM tokens').get() as any).n, 0);
    assert.equal(
      (
        await request(app)
          .post('/api/v1/auth/login')
          .send({ email: 'a@test.ru', password: 'testPassword123' })
      ).status,
      200,
    );
    assert.equal((await request(app).get('/api/v1/me')).status, 401);
    assert.equal(
      (await request(app).get('/api/v1/me').set('Cookie', cookie)).body.emailEnabled,
      false,
    );
  } finally {
    db.close();
    if (previous === undefined) delete process.env.MAIL_DISABLED;
    else process.env.MAIL_DISABLED = previous;
  }
});
