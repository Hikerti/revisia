import Decimal from 'decimal.js';
import { ledger } from './accounting.js';
import { all, save, type DB } from './db.js';
import { fail, price, quantity, type Row } from './model.js';

const units = new Map([
  ['г', { dimension: 'mass', scale: 1 }],
  ['кг', { dimension: 'mass', scale: 1000 }],
  ['мл', { dimension: 'volume', scale: 1 }],
  ['л', { dimension: 'volume', scale: 1000 }],
]);

export function convertIngredientUnit(db: DB, cafe: string, ingredient: Row, data: any) {
  const rows = all(db, cafe);
  const references = (line: { ingredientId?: string }) => line.ingredientId === ingredient.id;
  const related = rows.filter(
    (r) =>
      r.data.lines?.some(references) || r.data.recipes?.some((v: any) => v.lines.some(references)),
  );
  const from = units.get(ingredient.data.unit);
  const to = units.get(data.unit);
  if (!from || !to || from.dimension !== to.dimension) {
    if (related.length)
      fail('Для используемого ингредиента можно менять только г ↔ кг или мл ↔ л', 409);
    return data;
  }

  const factor = new Decimal(from.scale).div(to.scale);
  const convertLines = (lines: any[]) =>
    lines.map((line) => {
      if (!references(line) || line.quantity === null) return line;
      const converted = new Decimal(line.quantity).mul(factor).toNumber();
      if (!quantity.safeParse(converted).success)
        fail('Количество в рецепте или документе нельзя точно пересчитать в новую единицу', 409);
      return { ...line, quantity: converted };
    });
  const prices = ingredient.data.prices.map((version: { from: string; value: number }) => {
    const value = new Decimal(version.value).div(factor).toNumber();
    if (!price.safeParse(value).success)
      fail('Историю цен нельзя точно пересчитать в новую единицу', 409);
    return { ...version, value };
  });
  const changed = new Map<string, Row>();
  for (const row of related) {
    const source = row.data;
    const updated = source.recipes
      ? {
          ...source,
          recipes: source.recipes.map((recipe: any) => ({
            ...recipe,
            lines: convertLines(recipe.lines),
          })),
        }
      : { ...source, lines: convertLines(source.lines) };
    changed.set(row.id, { ...row, data: updated });
  }

  const history = { ...ingredient, data: { ...ingredient.data, unit: data.unit, prices } };
  const movements = (entries: Row[]) =>
    ledger(entries).movements.filter((m) => m.ingredientId === ingredient.id);
  const before = movements(rows);
  const after = new Map(
    movements(rows.map((r) => (r.id === ingredient.id ? history : (changed.get(r.id) ?? r)))).map(
      (m) => [m.id, m],
    ),
  );
  if (before.length !== after.size) fail('Смена единицы изменит учтённые движения', 409);
  for (const movement of before) {
    const converted = after.get(movement.id);
    if (
      !converted ||
      !new Decimal(movement.quantity).mul(factor).eq(converted.quantity) ||
      movement.cost !== converted.cost
    )
      fail('Смена единицы изменит количество или стоимость учтённых движений', 409);
  }
  const convertStoredMovement = db.prepare(
    'UPDATE movements SET quantity=? WHERE cafe_id=? AND id=? AND quantity=? AND cost IS ?',
  );
  for (const movement of before)
    convertStoredMovement.run(
      after.get(movement.id)!.quantity,
      cafe,
      movement.id,
      movement.quantity,
      movement.cost,
    );
  for (const row of changed.values()) save(db, cafe, row.kind, row.data, row.id);

  const convertedPrices = new Map(
    prices.map((version: { from: string; value: number }) => [version.from, version]),
  );
  return {
    ...data,
    prices: data.prices.map(
      (version: { from: string }) => convertedPrices.get(version.from) ?? version,
    ),
  };
}
