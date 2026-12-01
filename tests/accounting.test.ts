import test from 'node:test';
import assert from 'node:assert/strict';
import { ledger, report, productCost, money, period } from '../server/accounting.js';
import type { Row } from '../server/model.js';
const from = '2026-11-01T00:00:00Z';
let counter = 0;
const r = (kind: any, data: any, id = String(++counter)): Row => ({
  id,
  cafeId: 'a',
  kind,
  data,
  createdAt: from,
  updatedAt: from,
});
function fixture() {
  return [
    r('ingredients', { name: 'Кофе', unit: 'г', prices: [{ from, value: 2 }] }, 'i'),
    r(
      'products',
      {
        recipes: [{ from, lines: [{ ingredientId: 'i', quantity: 18 }] }],
        price: 200,
        markup: 100,
      },
      'p',
    ),
    r(
      'inventories',
      { at: from, initial: true, status: 'posted', lines: [{ ingredientId: 'i', quantity: 1000 }] },
      'opening',
    ),
    r(
      'supplies',
      {
        at: '2026-11-02T00:00:00Z',
        status: 'posted',
        lines: [{ ingredientId: 'i', quantity: 500 }],
      },
      'supply',
    ),
    r(
      'receipts',
      {
        at: '2026-11-03T00:00:00Z',
        type: 1,
        total: 200000,
        lines: [{ productId: 'p', quantity: 10, total: 200000 }],
      },
      'sale',
    ),
    r(
      'writeoffs',
      {
        at: '2026-11-04T00:00:00Z',
        status: 'posted',
        lines: [{ ingredientId: 'i', quantity: 20 }],
      },
      'waste',
    ),
  ];
}
test('inventory: 1000 + 500 - 180 - 20; physical count 1250 => shortage 50', () => {
  const rows = fixture();
  assert.equal(ledger(rows).balances.i, 1300000);
  rows.push(
    r(
      'inventories',
      {
        at: '2026-11-05T00:00:00Z',
        status: 'posted',
        lines: [{ ingredientId: 'i', quantity: 1250 }],
      },
      'count',
    ),
  );
  const l = ledger(rows);
  assert.equal(l.balances.i, 1250000);
  assert.equal(l.movements.find((x) => x.sourceId === 'count')?.quantity, -50000);
  assert.equal(l.movements.find((x) => x.sourceId === 'count')?.cost, 10000);
});
test('late receipt changes reconciliation, not confirmed physical count', () => {
  const rows = fixture();
  rows.push(
    r(
      'inventories',
      {
        at: '2026-11-05T00:00:00Z',
        status: 'posted',
        lines: [{ ingredientId: 'i', quantity: 1250 }],
      },
      'count',
    ),
  );
  rows.push(
    r(
      'receipts',
      {
        at: '2026-11-04T10:00:00Z',
        type: 1,
        total: 20000,
        lines: [{ productId: 'p', quantity: 1, total: 20000 }],
      },
      'late',
    ),
  );
  const l = ledger(rows);
  assert.equal(l.balances.i, 1250000);
  assert.equal(l.movements.find((x) => x.sourceId === 'count')?.quantity, -32000);
});
test('refund does not restore ingredients, purchase is not an expense twice', () => {
  const rows = fixture();
  rows.push(
    r('receipts', { at: '2026-11-04T00:00:00Z', type: 2, total: 20000, lines: [] }, 'refund'),
  );
  const result = report(rows, from, '2026-11-06T00:00:00Z', 'UTC');
  assert.equal(result.refunds, 20000);
  assert.equal(result.ingredients, 36000);
  assert.equal(result.losses, 4000);
  assert.equal(result.profit, 140000);
  assert.equal(ledger(rows).balances.i, 1300000);
});
test('price history and missing recipes are explicit', () => {
  const rows = fixture();
  rows[0].data.prices.push({ from: '2026-11-04T00:00:00Z', value: 3 });
  assert.equal(report(rows, from, '2026-11-06T00:00:00Z', 'UTC').ingredients, 36000);
  rows[1].data.recipes = [];
  const result = report(rows, from, '2026-11-06T00:00:00Z', 'UTC');
  assert.equal(result.complete, false);
  assert.equal(result.profit, null);
  assert.equal(productCost(rows[1], rows, from, null).full, null);
});
test('10 days of November accrue 10/30 rent and salary splits at midnight/rate change', () => {
  const rows = fixture();
  rows.push(r('expenses', { amounts: [{ from, value: 30000 }] }));
  rows.push(
    r(
      'employees',
      {
        rates: [
          { from, value: 100 },
          { from: '2026-11-02T00:00:00Z', value: 200 },
        ],
      },
      'employee',
    ),
  );
  rows.push(
    r('shifts', {
      employeeId: 'employee',
      status: 'confirmed',
      actualStart: '2026-11-01T23:00:00Z',
      actualEnd: '2026-11-02T01:00:00Z',
    }),
  );
  const result = report(rows, from, '2026-11-11T00:00:00Z', 'UTC');
  assert.equal(result.expenses, 1000000);
  assert.equal(result.salary, 30000);
});
test('period boundaries, zero sales and exact rounding', () => {
  assert.deepEqual(period({ from: '2026-11-01', to: '2026-11-01' }, 'Asia/Yekaterinburg'), {
    from: '2026-10-31T19:00:00.000Z',
    to: '2026-11-01T19:00:00.000Z',
  });
  assert.equal(money(3, 0.005), 2);
  const rows = fixture().filter((x) => x.kind !== 'receipts');
  assert.equal(report(rows, from, '2026-11-02T00:00:00Z', 'UTC').overheadPerUnit, null);
});
