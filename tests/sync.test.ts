import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { openDb, all, save } from '../server/db.js';
import { encrypt } from '../server/auth.js';
import { syncService, setConfig } from '../server/aqsi.js';
test('Aqsi uses GET, pagination, sanitization, idempotent imports and unified concurrent jobs', async () => {
  process.env.ENCRYPTION_KEY = randomBytes(32).toString('base64');
  const db = openDb(':memory:');
  db.prepare('INSERT INTO cafes(id,name,created_at) VALUES(?,?,?)').run(
    'a',
    'Кафе',
    '2026-11-01T00:00:00Z',
  );
  setConfig(db, 'a', { key: encrypt('test-key'), devices: ['serial'] });
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (url: any, init: any) => {
    calls++;
    assert.equal(init.method, undefined);
    const u = new URL(url);
    assert.equal(u.origin, 'https://api.aqsi.ru');
    if (u.pathname.includes('Goods'))
      return new Response(
        JSON.stringify({
          pages: 2,
          rows: [{ id: 'g' + u.searchParams.get('pageNumber'), name: 'Кофе', price: 100 }],
        }),
      );
    return new Response(
      JSON.stringify({
        pages: 1,
        rows: [
          {
            id: 'r1',
            variant: 'receipt',
            isNonFiscal: false,
            info: {
              typeId: 1,
              number: 1,
              dateTime: '2026-11-02T00:00:00Z',
              sum: 10000,
              customerInfo: { email: 'private@example.test' },
              deviceSerialNumber: 'serial',
            },
            positions: [
              {
                id: 'p1',
                externalId: 'g0',
                info: {
                  calculationTypeId: 4,
                  name: 'Кофе',
                  quantity: 1,
                  totalAmount: 10000,
                  finalPrice: 10000,
                },
              },
            ],
          },
        ],
      }),
    );
  };
  try {
    const service = syncService(db);
    await Promise.all([service.sync('a'), service.sync('a')]);
    assert.equal(calls, 3);
    assert.equal(all(db, 'a', 'products').length, 2);
    assert.equal(all(db, 'a', 'receipts').length, 1);
    const receipt = all(db, 'a', 'receipts')[0];
    assert.ok(receipt.data.lines[0].productId);
    assert.ok(!JSON.stringify(receipt).includes('private@example'));
    const product = all(db, 'a', 'products')[0];
    save(
      db,
      'a',
      'products',
      { ...product.data, markup: 150, authorId: 'local-author' },
      product.id,
    );
    const untouchedAt = '2026-10-01T00:00:00.000Z';
    db.prepare('UPDATE records SET updated_at=? WHERE id=?').run(untouchedAt, product.id);
    await service.sync('a');
    assert.equal(all(db, 'a', 'receipts').length, 1);
    assert.equal(all(db, 'a', 'receipts')[0].id, receipt.id);
    const preserved = all(db, 'a', 'products').find((p) => p.id === product.id)!;
    assert.equal(preserved.updatedAt, untouchedAt);
    assert.equal(preserved.data.markup, 150);
    assert.equal(preserved.data.authorId, 'local-author');
  } finally {
    globalThis.fetch = originalFetch;
    db.close();
  }
});

test('sync catches up after long downtime and queues explicit ranges behind automatic sync', async () => {
  process.env.ENCRYPTION_KEY = randomBytes(32).toString('base64');
  const db = openDb(':memory:');
  db.prepare('INSERT INTO cafes(id,name,created_at) VALUES(?,?,?)').run(
    'a',
    'Кафе',
    '2026-01-01T00:00:00Z',
  );
  const checkpoint = new Date(Date.now() - 30 * 86400000).toISOString();
  setConfig(db, 'a', { key: encrypt('test-key'), devices: ['serial'], syncedThrough: checkpoint });
  const originalFetch = globalThis.fetch;
  const ranges: string[] = [];
  globalThis.fetch = async (url: any) => {
    const u = new URL(url);
    if (u.pathname.includes('Receipts'))
      ranges.push(u.searchParams.get('filtered.processedAtTzFrom')!);
    return new Response(JSON.stringify({ pages: 1, rows: [] }));
  };
  try {
    const service = syncService(db);
    await Promise.all([
      service.sync('a'),
      service.sync('a', '2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z'),
    ]);
    assert.deepEqual(ranges, [checkpoint, '2026-01-01T00:00:00Z']);
    await service.drain();
  } finally {
    globalThis.fetch = originalFetch;
    db.close();
  }
});
