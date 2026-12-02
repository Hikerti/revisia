import { z } from 'zod';
import { DateTime } from 'luxon';
export const kinds = [
  'ingredients',
  'products',
  'employees',
  'expenses',
  'shifts',
  'supplies',
  'writeoffs',
  'inventories',
  'returns',
  'receipts',
] as const;
export type Kind = (typeof kinds)[number];
export type Row = {
  id: string;
  cafeId: string;
  kind: Kind;
  createdAt: string;
  updatedAt: string;
  data: any;
};
const instant = z.iso
  .datetime({ offset: true })
  .refine((v) => DateTime.fromISO(v, { setZone: true }).isValid, 'Некорректная дата');
const name = z.string().trim().min(1, 'Введите название').max(200);
export const quantity = z
  .number()
  .finite()
  .nonnegative()
  .max(1e6)
  .refine(
    (v) => Math.abs(v * 1000 - Math.round(v * 1000)) < 0.0001,
    'Не более 3 знаков после запятой',
  );
const positive = quantity.refine((v) => v > 0, 'Количество должно быть больше нуля');
export const price = z
  .number()
  .finite()
  .nonnegative()
  .max(1e6)
  .refine(
    (v) => Math.abs(v * 10000 - Math.round(v * 10000)) < 0.0001,
    'Не более 4 знаков после запятой',
  );
const revision = z.object({ from: instant, value: price });
const revisions = z
  .array(revision)
  .min(1)
  .refine((v) => new Set(v.map((x) => x.from)).size === v.length, 'Даты версий должны отличаться');
const line = z.object({ ingredientId: z.string().min(1), quantity: positive });
const lines = z
  .array(line)
  .min(1)
  .refine(
    (v) => new Set(v.map((x) => x.ingredientId)).size === v.length,
    'Позиции не должны повторяться',
  );
const doc = {
  name,
  at: instant,
  status: z.enum(['draft', 'posted', 'cancelled']).default('draft'),
  note: z.string().max(1000).default(''),
};
export const ingredientUnit = z.enum(['г', 'кг', 'мл', 'л', 'шт']);
export const schemas: Record<string, z.ZodType> = {
  ingredients: z.object({
    name,
    unit: ingredientUnit,
    prices: revisions,
    archived: z.boolean().default(false),
  }),
  products: z.object({
    name,
    externalId: z.string().default(''),
    price,
    markup: z.number().min(0).max(10000).default(100),
    recipes: z.array(z.object({ from: instant, lines })).default([]),
    archived: z.boolean().default(false),
  }),
  employees: z.object({
    name,
    phone: z.string().max(40),
    rates: revisions,
    archived: z.boolean().default(false),
  }),
  expenses: z.object({ name, amounts: revisions, archived: z.boolean().default(false) }),
  shifts: z
    .object({
      name,
      employeeId: z.string(),
      start: instant,
      end: instant,
      actualStart: instant.nullable().default(null),
      actualEnd: instant.nullable().default(null),
      status: z.enum(['planned', 'confirmed', 'cancelled']).default('planned'),
    })
    .superRefine((v, c) => {
      if (Date.parse(v.end) <= Date.parse(v.start))
        c.addIssue({ code: 'custom', path: ['end'], message: 'Конец должен быть после начала' });
      if (
        v.status === 'confirmed' &&
        (!v.actualStart || !v.actualEnd || Date.parse(v.actualEnd) <= Date.parse(v.actualStart))
      )
        c.addIssue({
          code: 'custom',
          path: ['actualEnd'],
          message: 'Введите фактическое начало и окончание',
        });
    }),
  supplies: z.object({ ...doc, lines }),
  writeoffs: z.object({
    ...doc,
    lines,
    note: z.string().trim().min(1, 'Укажите причину').max(1000),
  }),
  returns: z.object({ ...doc, receiptId: z.string().min(1), lines }),
  inventories: z.object({
    ...doc,
    initial: z.boolean().default(false),
    lines: z.array(z.object({ ingredientId: z.string(), quantity: quantity.nullable() })).min(1),
  }),
};
export function latest<T extends { from: string }>(versions: T[], at: string): T | undefined {
  return versions
    .filter((v) => Date.parse(v.from) <= Date.parse(at))
    .sort((a, b) => Date.parse(b.from) - Date.parse(a.from))[0];
}
export function fail(message: string, status = 400): never {
  throw Object.assign(new Error(message), { status });
}
export function timezone(value: string) {
  return DateTime.now().setZone(value).isValid;
}
