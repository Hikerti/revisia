import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { DateTime } from 'luxon';
import { openDb, save } from '../server/db.js';
import { passwordHash } from '../server/auth.js';
import { rebuild } from '../server/accounting.js';
if (process.env.NODE_ENV === 'production') throw new Error('Демо-данные запрещены в production');
const password = process.env.QA_PASSWORD;
if (!password || password.length < 10 || password.length > 128)
  throw new Error('Укажите QA_PASSWORD из 10–128 символов в локальном .env');
const db = openDb();
const email = 'demo@gr.local';
if (db.prepare('SELECT id FROM users WHERE email=?').get(email)) {
  console.log('Аккаунт уже существует; данные не изменены');
  process.exit(0);
}
const cafe = randomUUID(),
  now = DateTime.now().setZone('Asia/Yekaterinburg'),
  from = now.startOf('month').toUTC().toISO()!;
db.prepare('INSERT INTO cafes(id,name,created_at) VALUES(?,?,?)').run(cafe, 'GR кофе · Демо', from);
db.prepare('INSERT INTO users(id,cafe_id,email,password,verified) VALUES(?,?,?,?,1)').run(
  randomUUID(),
  cafe,
  email,
  await passwordHash(password),
);
const coffee = save(db, cafe, 'ingredients', {
  name: 'Кофе в зёрнах',
  unit: 'г',
  prices: [{ from, value: 1.65 }],
  archived: false,
});
const milk = save(db, cafe, 'ingredients', {
  name: 'Молоко 3,2%',
  unit: 'мл',
  prices: [{ from, value: 0.098 }],
  archived: false,
});
const cup = save(db, cafe, 'ingredients', {
  name: 'Стакан 300 мл',
  unit: 'шт',
  prices: [{ from, value: 7.5 }],
  archived: false,
});
const syrup = save(db, cafe, 'ingredients', {
  name: 'Сироп ванильный',
  unit: 'мл',
  prices: [{ from, value: 0.42 }],
  archived: false,
});
const latte = save(db, cafe, 'products', {
  name: 'Латте 300 мл',
  price: 250,
  markup: 120,
  externalId: 'demo-latte',
  archived: false,
  recipes: [
    {
      from,
      lines: [
        { ingredientId: coffee.id, quantity: 18 },
        { ingredientId: milk.id, quantity: 220 },
        { ingredientId: cup.id, quantity: 1 },
      ],
    },
  ],
});
const cap = save(db, cafe, 'products', {
  name: 'Капучино 200 мл',
  price: 220,
  markup: 100,
  externalId: 'demo-cap',
  archived: false,
  recipes: [
    {
      from,
      lines: [
        { ingredientId: coffee.id, quantity: 18 },
        { ingredientId: milk.id, quantity: 140 },
        { ingredientId: cup.id, quantity: 1 },
      ],
    },
  ],
});
const employee = save(db, cafe, 'employees', {
  name: 'Анна Смирнова',
  phone: '+7 900 000-00-00',
  rates: [{ from, value: 230 }],
  archived: false,
});
save(db, cafe, 'employees', {
  name: 'Михаил Котов',
  phone: '+7 900 000-00-01',
  rates: [{ from, value: 250 }],
  archived: false,
});
save(db, cafe, 'expenses', { name: 'Аренда', amounts: [{ from, value: 30000 }], archived: false });
save(db, cafe, 'expenses', {
  name: 'Коммунальные услуги',
  amounts: [{ from, value: 6500 }],
  archived: false,
});
save(db, cafe, 'inventories', {
  name: 'Начальные остатки',
  at: from,
  status: 'posted',
  initial: true,
  note: 'Демонстрационные данные',
  lines: [
    { ingredientId: coffee.id, quantity: 5000 },
    { ingredientId: milk.id, quantity: 20000 },
    { ingredientId: cup.id, quantity: 500 },
    { ingredientId: syrup.id, quantity: 2000 },
  ],
});
for (let day = 1; day <= now.day; day++) {
  const at = now.set({ day, hour: 10, minute: 0, second: 0, millisecond: 0 }).toUTC().toISO()!;
  const count = 12 + day * 3;
  save(db, cafe, 'receipts', {
    name: `Чек №${day}`,
    externalId: `demo-${day}`,
    at,
    type: 1,
    total: count * 25000 + 8 * 22000,
    review: false,
    lines: [
      {
        positionId: '1',
        productId: latte.id,
        name: latte.data.name,
        quantity: count,
        total: count * 25000,
        price: 25000,
      },
      {
        positionId: '2',
        productId: cap.id,
        name: cap.data.name,
        quantity: 8,
        total: 8 * 22000,
        price: 22000,
      },
    ],
  });
  if (day < now.day)
    save(db, cafe, 'shifts', {
      name: 'Утренняя смена',
      employeeId: employee.id,
      start: at,
      end: DateTime.fromISO(at).plus({ hours: 8 }).toISO(),
      actualStart: at,
      actualEnd: DateTime.fromISO(at).plus({ hours: 8 }).toISO(),
      status: 'confirmed',
    });
}
save(db, cafe, 'supplies', {
  name: 'Поставка молока',
  at: now.startOf('month').plus({ days: 2, hours: 8 }).toUTC().toISO(),
  status: 'posted',
  note: '20 упаковок по 1000 мл',
  lines: [{ ingredientId: milk.id, quantity: 20000 }],
});
rebuild(db, cafe);
db.close();
console.log('Демо: demo@gr.local. Используйте пароль из QA_PASSWORD.');
