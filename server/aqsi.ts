import { z } from 'zod';
import { DateTime } from 'luxon';
import { all, save, audit, type DB } from './db.js';
import { rebuild } from './accounting.js';
import { decrypt } from './auth.js';
import { fail } from './model.js';
const pageSchema = z.object({
  pages: z.number().int().nonnegative().max(10000),
  rows: z.array(z.unknown()),
});
const goodSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  price: z.number().finite().nonnegative(),
});
const positionSchema = z.object({
  id: z.string(),
  externalId: z.string().nullish(),
  modifiers: z.array(z.unknown()).nullish(),
  info: z.object({
    name: z.string(),
    quantity: z.number().positive().finite(),
    totalAmount: z.number().int().nonnegative().safe(),
    finalPrice: z.number().int().nonnegative().safe(),
    calculationTypeId: z.number().int(),
  }),
});
const receiptSchema = z.object({
  id: z.string().min(1),
  originalId: z.string().nullish(),
  variant: z.string(),
  isNonFiscal: z.boolean(),
  info: z.object({
    number: z.number(),
    typeId: z.number().int(),
    dateTime: z.iso.datetime({ offset: true }),
    sum: z.number().int().nonnegative().safe(),
    deviceSerialNumber: z.string(),
  }),
  positions: z.array(positionSchema).min(1),
});
export function config(db: DB, cafe: string): any {
  const r = db.prepare('SELECT config FROM cafes WHERE id=?').get(cafe) as any;
  return JSON.parse(r.config);
}
export function setConfig(db: DB, cafe: string, patch: any) {
  db.prepare('UPDATE cafes SET config=? WHERE id=?').run(
    JSON.stringify({ ...config(db, cafe), ...patch }),
    cafe,
  );
}
export async function aqsiGet(key: string, path: string, query: Record<string, any> = {}) {
  const url = new URL('https://api.aqsi.ru/pub' + path);
  for (const [k, v] of Object.entries(query)) url.searchParams.set(k, String(v));
  const r = await fetch(url, {
    headers: { 'x-client-key': 'Application ' + key },
    signal: AbortSignal.timeout(20000),
    redirect: 'error',
  });
  if (!r.ok)
    throw Object.assign(
      new Error(r.status === 429 ? 'Aqsi ограничил частоту запросов' : `Aqsi: ошибка ${r.status}`),
      { status: 502 },
    );
  return r.json() as Promise<any>;
}
export function syncService(db: DB) {
  const running = new Map<string, Promise<any>>();
  async function run(cafe: string, from?: string, to?: string) {
    const cfg = config(db, cafe);
    if (!cfg.key || !cfg.devices?.length) fail('Подключите Aqsi и выберите кассы', 409);
    const key = decrypt(cfg.key);
    const end = to || new Date().toISOString();
    const overlap = DateTime.fromISO(end).minus({ days: 7 }).toMillis();
    const checkpoint = Date.parse(cfg.syncedThrough || '');
    const start =
      from ||
      new Date(Math.min(overlap, Number.isFinite(checkpoint) ? checkpoint : overlap)).toISOString();
    setConfig(db, cafe, { pending: { from: start, to: end }, syncState: 'running' });
    try {
      const goods: any[] = [];
      for (let page = 0; ; page++) {
        const response = await aqsiGet(key, '/v2/Goods/list', { pageNumber: page });
        pageSchema.parse(response);
        goods.push(...response.rows.map((g: any) => goodSchema.parse(g)));
        if (page + 1 >= response.pages || !response.rows.length) break;
        if (page >= 9999) throw new Error('Слишком много страниц каталога');
      }
      const receipts: any[] = [];
      for (const device of cfg.devices)
        for (let page = 1; ; page++) {
          const response = await aqsiGet(key, '/v4/Receipts', {
            pageSize: 100,
            page,
            'filtered.deviceSerialNumber': device,
            'filtered.processedAtTzFrom': start,
            'filtered.processedAtTzTo': end,
          });
          pageSchema.parse(response);
          receipts.push(...response.rows.map((r: any) => receiptSchema.parse(r)));
          if (page >= response.pages || !response.rows.length) break;
          if (page >= 9999) throw new Error('Слишком много страниц чеков');
        }
      db.transaction(() => {
        for (const g of goods) {
          const existing = all(db, cafe, 'products').find(
            (r) => r.data.externalId === String(g.id),
          );
          save(
            db,
            cafe,
            'products',
            {
              ...existing?.data,
              name: g.name,
              externalId: String(g.id),
              price: Number(g.price || 0),
              markup: existing?.data.markup ?? 100,
              recipes: existing?.data.recipes || [],
              archived: existing?.data.archived || false,
            },
            existing?.id,
          );
        }
        const products = all(db, cafe, 'products');
        const existingReceipts = all(db, cafe, 'receipts');
        for (const r of receipts) {
          const existing = existingReceipts.find((x) => x.data.externalId === r.id);
          const type = r.info.typeId;
          const oldLines = existing?.data.lines || [];
          const lines = (r.positions || []).map((p: any, i: number) => ({
            externalId: String(p.externalId || ''),
            positionId: String(p.id || i),
            name: p.info.name,
            quantity: p.info.quantity,
            total: p.info.totalAmount,
            price: p.info.finalPrice,
            productId:
              oldLines.find((x: any) => x.positionId === String(p.id || i))?.productId ||
              products.find((x) => x.data.externalId === String(p.externalId))?.id ||
              null,
          }));
          const review =
            r.variant !== 'receipt' ||
            ![1, 2].includes(type) ||
            r.isNonFiscal ||
            (r.positions || []).some(
              (p: any) => p.info.calculationTypeId !== 4 || p.modifiers?.length,
            );
          const imported = save(
            db,
            cafe,
            'receipts',
            {
              name: `Чек №${r.info.number}`,
              externalId: r.id,
              originalId: r.originalId || null,
              at: r.info.dateTime,
              type,
              total: r.info.sum,
              review,
              lines,
              device: r.info.deviceSerialNumber,
            },
            existing?.id,
          );
          if (!existing) existingReceipts.push(imported);
        }
        rebuild(db, cafe);
        audit(db, cafe, null, 'sync', null, { count: receipts.length, from: start, to: end });
        setConfig(db, cafe, {
          lastSync: new Date().toISOString(),
          syncedThrough: end,
          error: null,
          pending: null,
          syncState: 'idle',
          failures: 0,
          nextAttempt: null,
        });
      })();
      return { count: receipts.length };
    } catch (e) {
      const failures = (cfg.failures || 0) + 1;
      setConfig(db, cafe, {
        syncState: 'error',
        error: e instanceof Error ? e.message : 'Ошибка обмена',
        failures,
        nextAttempt: new Date(
          Date.now() + Math.min(3600000, 60000 * 2 ** Math.min(failures, 6)),
        ).toISOString(),
      });
      throw e;
    }
  }
  return {
    async drain() {
      await Promise.allSettled([...running.values()]);
    },
    sync(cafe: string, from?: string, to?: string): Promise<any> {
      const active = running.get(cafe);
      if (active) return from || to ? active.then(() => this.sync(cafe, from, to)) : active;
      const p = run(cafe, from, to).finally(() => running.delete(cafe));
      running.set(cafe, p);
      return p;
    },
    async tick() {
      const cafes = db.prepare('SELECT id FROM cafes').all() as any[];
      for (const c of cafes) {
        const cfg = config(db, c.id);
        if (cfg.key && (!cfg.nextAttempt || Date.parse(cfg.nextAttempt) <= Date.now()))
          try {
            await this.sync(c.id, cfg.pending?.from, cfg.pending?.to);
          } catch {
            /* error is persisted, key never logged */
          }
      }
    },
  };
}
