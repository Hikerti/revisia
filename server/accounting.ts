import Decimal from 'decimal.js';
import { DateTime } from 'luxon';
import { all, audit, type DB, type Row } from './db.js';
import { latest } from './model.js';
const safeInteger = (n: number) => {
  if (!Number.isSafeInteger(n))
    throw Object.assign(new Error('Сумма или количество превышает точность учёта'), {
      status: 400,
    });
  return n;
};
export const scaled = (n: number) =>
  safeInteger(new Decimal(n).mul(1000).toDecimalPlaces(0).toNumber());
export const money = (q: number, p: number) =>
  safeInteger(new Decimal(q).mul(p).mul(100).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber());
export type Movement = {
  id: string;
  ingredientId: string;
  sourceId: string;
  at: string;
  quantity: number;
  cost: number | null;
  category: string;
};
export function ledger(rows: Row[]) {
  const ingredients = new Map(rows.filter((r) => r.kind === 'ingredients').map((r) => [r.id, r]));
  const products = new Map(rows.filter((r) => r.kind === 'products').map((r) => [r.id, r]));
  const inventories = rows
    .filter((r) => r.kind === 'inventories' && r.data.status === 'posted')
    .sort((a, b) => Date.parse(a.data.at) - Date.parse(b.data.at));
  const initial = inventories.find((r) => r.data.initial);
  const from = initial?.data.at;
  const movements: Movement[] = [];
  const balances: Record<string, number> = {};
  const incomplete = new Set<string>();
  const events = rows
    .filter(
      (r) =>
        ['receipts', 'supplies', 'writeoffs', 'returns', 'inventories'].includes(r.kind) &&
        (r.kind === 'receipts' || r.data.status === 'posted'),
    )
    .sort(
      (a, b) =>
        Date.parse(a.data.at) - Date.parse(b.data.at) ||
        (a.kind === 'inventories' ? (a.data.initial ? -1 : 1) : 0) -
          (b.kind === 'inventories' ? (b.data.initial ? -1 : 1) : 0) ||
        a.id.localeCompare(b.id),
    );
  const add = (
    r: Row,
    ingredientId: string,
    q: number,
    category: string,
    idx: number,
    charge = true,
  ) => {
    const ingredient = ingredients.get(ingredientId);
    const p = ingredient && latest<any>(ingredient.data.prices, r.data.at);
    const cost = charge && q !== 0 ? (p ? money(Math.abs(q) / 1000, p.value) : null) : 0;
    if (cost === null) incomplete.add(r.id);
    movements.push({
      id: `${r.id}:${idx}`,
      ingredientId,
      sourceId: r.id,
      at: r.data.at,
      quantity: q,
      cost,
      category,
    });
    balances[ingredientId] = (balances[ingredientId] || 0) + q;
  };
  for (const r of events) {
    if (!from || Date.parse(r.data.at) < Date.parse(from)) continue;
    if (r.kind === 'receipts') {
      if (r.data.type !== 1 || r.data.review) continue;
      let idx = 0;
      for (const item of r.data.lines) {
        const product = products.get(item.productId);
        const recipe = product && latest<any>(product.data.recipes, r.data.at);
        if (!recipe) {
          incomplete.add(r.id);
          continue;
        }
        for (const line of recipe.lines)
          add(
            r,
            line.ingredientId,
            -scaled(new Decimal(line.quantity).mul(item.quantity).toNumber()),
            'sale',
            idx++,
          );
      }
    } else if (r.kind === 'inventories') {
      for (const [idx, line] of r.data.lines.entries()) {
        if (line.quantity === null) continue;
        const delta = scaled(line.quantity) - (balances[line.ingredientId] || 0);
        add(
          r,
          line.ingredientId,
          delta,
          r.data.initial ? 'opening' : 'inventory',
          idx,
          !r.data.initial,
        );
      }
    } else
      for (const [idx, line] of r.data.lines.entries())
        add(
          r,
          line.ingredientId,
          scaled(line.quantity) * (r.kind === 'writeoffs' ? -1 : 1),
          r.kind,
          idx,
          r.kind === 'writeoffs',
        );
  }
  return { movements, balances, incomplete: [...incomplete], start: from || null };
}
export function rebuild(db: DB, cafe: string) {
  const result = ledger(all(db, cafe));
  const previous = db
    .prepare("SELECT id,quantity,cost FROM movements WHERE cafe_id=? AND category='inventory'")
    .all(cafe) as any[];
  for (const m of result.movements.filter((m) => m.category === 'inventory')) {
    const old = previous.find((p) => p.id === m.id);
    if (old && (old.quantity !== m.quantity || old.cost !== m.cost))
      audit(db, cafe, null, 'reconcile', m.sourceId, {
        ingredientId: m.ingredientId,
        before: old,
        after: m,
      });
  }
  db.prepare('DELETE FROM movements WHERE cafe_id=?').run(cafe);
  const insert = db.prepare('INSERT INTO movements VALUES(?,?,?,?,?,?,?,?)');
  for (const m of result.movements)
    insert.run(m.id, cafe, m.ingredientId, m.sourceId, m.at, m.quantity, m.cost, m.category);
  return result;
}
export function period(query: any, zone: string) {
  const now = DateTime.now().setZone(zone);
  const start = query.from
    ? DateTime.fromISO(String(query.from), { zone }).startOf('day')
    : now.startOf('month');
  const end = query.to
    ? DateTime.fromISO(String(query.to), { zone }).plus({ days: 1 }).startOf('day')
    : now.plus({ days: 1 }).startOf('day');
  if (!start.isValid || !end.isValid || end <= start)
    throw Object.assign(new Error('Некорректный диапазон дат'), { status: 400 });
  return { from: start.toUTC().toISO()!, to: end.toUTC().toISO()! };
}
export function report(rows: Row[], from: string, to: string, zone: string) {
  const l = ledger(rows);
  const inRange = (at: string) =>
    Date.parse(at) >= Date.parse(from) && Date.parse(at) < Date.parse(to);
  const receipts = rows.filter(
    (r) => r.kind === 'receipts' && inRange(r.data.at) && !r.data.review,
  );
  let sales = 0,
    refunds = 0,
    units = 0;
  const daily: Record<string, { sales: number; refunds: number }> = {};
  const productStats: Record<string, { quantity: number; revenue: number }> = {};
  for (const r of receipts) {
    const day = DateTime.fromISO(r.data.at).setZone(zone).toISODate()!;
    daily[day] ??= { sales: 0, refunds: 0 };
    if (r.data.type === 1) {
      sales += r.data.total;
      daily[day].sales += r.data.total;
      for (const line of r.data.lines) {
        units += line.quantity;
        const p = (productStats[line.productId || 'unmapped'] ??= { quantity: 0, revenue: 0 });
        p.quantity += line.quantity;
        p.revenue += line.total;
      }
    }
    if (r.data.type === 2) {
      refunds += r.data.total;
      daily[day].refunds += r.data.total;
    }
  }
  const movements = l.movements.filter((m) => inRange(m.at));
  const ingredients = movements
    .filter((m) => m.category === 'sale')
    .reduce((s, m) => s + (m.cost || 0), 0);
  const losses = movements
    .filter((m) => m.category === 'writeoffs' || (m.category === 'inventory' && m.quantity < 0))
    .reduce((s, m) => s + (m.cost || 0), 0);
  let salary = new Decimal(0),
    expenses = new Decimal(0);
  const incomplete: string[] = [];
  const employees = new Map(rows.filter((r) => r.kind === 'employees').map((r) => [r.id, r]));
  for (const s of rows.filter((r) => r.kind === 'shifts' && r.data.status === 'confirmed')) {
    const a = Math.max(Date.parse(s.data.actualStart), Date.parse(from)),
      b = Math.min(Date.parse(s.data.actualEnd), Date.parse(to));
    if (a >= b) continue;
    const rates = employees.get(s.data.employeeId)?.data.rates || [];
    const cuts = [
      a,
      ...rates.map((x: any) => Date.parse(x.from)).filter((n: number) => n > a && n < b),
      b,
    ].sort((a, b) => a - b);
    for (let i = 0; i < cuts.length - 1; i++) {
      const rate = latest<any>(rates, new Date(cuts[i]).toISOString());
      if (!rate) {
        incomplete.push(s.id);
        continue;
      }
      salary = salary.add(new Decimal(cuts[i + 1] - cuts[i]).div(3600000).mul(rate.value).mul(100));
    }
  }
  for (
    let day = DateTime.fromISO(from).setZone(zone).startOf('day');
    day.toMillis() < Date.parse(to);
    day = day.plus({ days: 1 })
  ) {
    const a = Math.max(day.toMillis(), Date.parse(from)),
      b = Math.min(day.plus({ days: 1 }).toMillis(), Date.parse(to));
    for (const expense of rows.filter((r) => r.kind === 'expenses')) {
      const vs = expense.data.amounts;
      const cuts = [
        a,
        ...vs.map((x: any) => Date.parse(x.from)).filter((n: number) => n > a && n < b),
        b,
      ].sort((a, b) => a - b);
      for (let i = 0; i < cuts.length - 1; i++) {
        const v = latest<any>(vs, new Date(cuts[i]).toISOString());
        if (v)
          expenses = expenses.add(
            new Decimal(v.value)
              .mul(100)
              .div(day.daysInMonth!)
              .mul(cuts[i + 1] - cuts[i])
              .div(day.plus({ days: 1 }).toMillis() - day.toMillis()),
          );
      }
    }
  }
  const wage = salary.toDecimalPlaces(0).toNumber(),
    overhead = expenses.toDecimalPlaces(0).toNumber();
  const problems = [
    ...new Set([
      ...incomplete,
      ...l.incomplete.filter((id) => {
        const r = rows.find((r) => r.id === id);
        return r && inRange(r.data.at);
      }),
      ...rows
        .filter((r) => r.kind === 'receipts' && r.data.review && inRange(r.data.at))
        .map((r) => r.id),
    ]),
  ];
  const complete = !!l.start && Date.parse(from) >= Date.parse(l.start) && !problems.length;
  return {
    sales,
    refunds,
    ingredients,
    losses,
    salary: wage,
    expenses: overhead,
    profit: complete ? sales - refunds - ingredients - losses - wage - overhead : null,
    knownProfit: sales - refunds - ingredients - losses - wage - overhead,
    complete,
    problems,
    units,
    overheadPerUnit: units ? (wage + overhead) / units : null,
    daily: Object.entries(daily)
      .sort()
      .map(([date, value]) => ({ date, ...value })),
    productStats,
    balances: l.balances,
    start: l.start,
  };
}
export function productCost(product: Row, rows: Row[], at: string, overhead: number | null) {
  const recipe = latest<any>(product.data.recipes, at);
  let cost = 0;
  let complete = !!recipe;
  for (const line of recipe?.lines || []) {
    const ing = rows.find((r) => r.id === line.ingredientId);
    const p = ing && latest<any>(ing.data.prices, at);
    if (!p) complete = false;
    else cost += money(line.quantity, p.value);
  }
  const full = complete && overhead !== null ? Math.round(cost + overhead) : null;
  return {
    ingredients: complete ? cost : null,
    full,
    recommended: full === null ? null : Math.round(full * (1 + product.data.markup / 100)),
    actualMarkup: full ? Math.round(((product.data.price * 100) / full - 1) * 100) : null,
  };
}
