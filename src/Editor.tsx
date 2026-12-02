import { useState, useEffect, useRef } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { X, Plus, Trash2 } from 'lucide-react';
import { DateTime } from 'luxon';
import { Button } from './components/ui/button';
import { api, send, rub, num } from './api';
export const titles: Record<string, string> = {
  ingredients: 'Ингредиенты',
  products: 'Товары',
  employees: 'Сотрудники',
  expenses: 'Расходы',
  shifts: 'Смены',
  supplies: 'Поставки',
  writeoffs: 'Списания',
  inventories: 'Инвентаризации',
  returns: 'Возвраты на склад',
  receipts: 'Чеки',
};
export const statusNames: Record<string, string> = {
  draft: 'Черновик',
  posted: 'Проведён',
  cancelled: 'Отменён',
  planned: 'Запланирована',
  confirmed: 'Подтверждена',
};
export function Editor({
  kind,
  row,
  lookup,
  zone,
  onClose,
  onSaved,
}: {
  kind: string;
  row: any;
  lookup: any[];
  zone: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [requestKey] = useState(() => crypto.randomUUID());
  const now = DateTime.now().setZone(zone).toFormat("yyyy-MM-dd'T'HH:mm");
  const old = row?.data;
  const ingredientSnapshot = useRef<any[]>([]);
  if (!ingredientSnapshot.current.length)
    ingredientSnapshot.current = lookup.filter((r) => r.kind === 'ingredients');
  const ingredients = ingredientSnapshot.current;
  const [data, setData] = useState<any>(() => ({
    ...old,
    name: old?.name || '',
    unit: old?.unit || 'г',
    phone: old?.phone || '',
    markup: old?.markup ?? 100,
    price: old?.price || 0,
    note: old?.note || '',
    status: old?.status || (kind === 'shifts' ? 'planned' : 'draft'),
    employeeId: old?.employeeId || '',
    receiptId: old?.receiptId || '',
    initial: old?.initial || false,
  }));
  const local = (s?: string) =>
    s ? DateTime.fromISO(s).setZone(zone).toFormat("yyyy-MM-dd'T'HH:mm") : now;
  const [date, setDate] = useState(local(old?.at));
  const [from, setFrom] = useState(now);
  const [value, setValue] = useState('');
  const [start, setStart] = useState(local(old?.start));
  const [end, setEnd] = useState(local(old?.end));
  const [actualStart, setActualStart] = useState(old?.actualStart ? local(old.actualStart) : '');
  const [actualEnd, setActualEnd] = useState(old?.actualEnd ? local(old.actualEnd) : '');
  const [lines, setLines] = useState<any[]>(() =>
    kind === 'inventories'
      ? old?.lines ||
        lookup
          .filter((r) => r.kind === 'ingredients' && !r.data.archived)
          .map((r) => ({ ingredientId: r.id, quantity: null }))
      : kind === 'products'
        ? old?.recipes?.at(-1)?.lines || []
        : old?.lines || [],
  );
  const [error, setError] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [changeRecipe, setChangeRecipe] = useState(!old?.recipes?.length);
  const editable = !['posted', 'cancelled'].includes(old?.status);
  const set = (key: string, v: any) => setData((previous: any) => ({ ...previous, [key]: v }));
  const iso = (v: string) => DateTime.fromISO(v, { zone }).toUTC().toISO();
  const snapshot = JSON.stringify({
    data,
    date,
    from,
    value,
    start,
    end,
    actualStart,
    actualEnd,
    lines,
    changeRecipe,
  });
  const initialSnapshot = useRef(snapshot);
  const dirty = editable && snapshot !== initialSnapshot.current;
  function requestClose() {
    if (busy) return;
    if (!dirty || window.confirm('Есть несохранённые изменения. Закрыть без сохранения?'))
      onClose();
  }
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const field = (label: string, key: string, type = 'text') => (
    <label className="field">
      {label}
      <input
        type={type}
        value={data[key] ?? ''}
        disabled={!editable}
        onChange={(e) => set(key, type === 'number' ? Number(e.target.value) : e.target.value)}
        step="any"
      />
      {fields[key] && <small className="error">{fields[key]}</small>}
    </label>
  );
  const revisionField = ({ ingredients: 'prices', employees: 'rates', expenses: 'amounts' } as any)[
    kind
  ];
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setFields({});
    try {
      let payload: any = { ...data };
      if (revisionField) {
        payload[revisionField] = old?.[revisionField] || [];
        if (value !== '')
          payload[revisionField] = [
            ...payload[revisionField],
            { from: iso(from), value: Number(value) },
          ];
      }
      if (kind === 'products') {
        payload.recipes = old?.recipes || [];
        if (changeRecipe)
          payload.recipes = [
            ...payload.recipes,
            {
              from: iso(from),
              lines: lines.map((l) => ({
                ingredientId: l.ingredientId,
                quantity: Number(l.quantity),
              })),
            },
          ];
      }
      if (['supplies', 'writeoffs', 'returns', 'inventories'].includes(kind))
        payload = {
          ...payload,
          at: iso(date),
          lines: lines.map((l) => ({
            ingredientId: l.ingredientId,
            quantity: l.quantity === null || l.quantity === '' ? null : Number(l.quantity),
          })),
        };
      if (kind === 'shifts')
        payload = {
          ...payload,
          start: iso(start),
          end: iso(end),
          actualStart: actualStart ? iso(actualStart) : null,
          actualEnd: actualEnd ? iso(actualEnd) : null,
        };
      if (old) payload._updatedAt = row.updatedAt;
      if (payload.lines || (kind === 'products' && changeRecipe)) {
        const ids = new Set(lines.map((line) => line.ingredientId));
        payload._ingredientUnits = Object.fromEntries(
          ingredients
            .filter((ingredient) => ids.has(ingredient.id))
            .map((ingredient) => [ingredient.id, ingredient.data.unit]),
        );
      }
      await send(`/records/${kind}${row ? '/' + row.id : ''}`, payload, row ? 'PUT' : 'POST', {
        'Idempotency-Key': requestKey,
      });
      onSaved();
      onClose();
    } catch (e: any) {
      setError(e.message);
      setFields(e.fields || {});
    } finally {
      setBusy(false);
    }
  }
  async function toggleIngredientArchive() {
    if (
      !old.archived &&
      !confirm('Удалить ингредиент из активного списка? Его можно вернуть из архива.')
    )
      return;
    if (dirty && !confirm('Изменения в карточке не сохранены. Продолжить?')) return;
    setBusy(true);
    setError('');
    setFields({});
    try {
      await send(
        `/records/ingredients/${row.id}`,
        { ...old, archived: !old.archived, _updatedAt: row.updatedAt },
        'PUT',
      );
      onSaved();
      onClose();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  const [balances, setBalances] = useState<Record<string, number>>({});
  useEffect(() => {
    if (kind !== 'inventories') return;
    let active = true;
    const at = iso(date);
    if (at)
      api('/inventory-preview?' + new URLSearchParams({ at, exclude: row?.id || '' }))
        .then((r) => active && setBalances(r.balances))
        .catch(() => {});
    return () => {
      active = false;
    };
  }, [kind, date, row?.id]);
  return (
    <Dialog.Root open onOpenChange={(v) => !v && requestClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="overlay" />
        <Dialog.Content className="dialog">
          <header className="dialog-head">
            <div>
              <span className="eyebrow">{titles[kind]}</span>
              <Dialog.Title>{row ? 'Карточка записи' : 'Новая запись'}</Dialog.Title>
            </div>
            <Dialog.Close asChild>
              <Button variant="ghost" aria-label="Закрыть">
                <X size={20} />
              </Button>
            </Dialog.Close>
          </header>
          <Dialog.Description className="muted">
            {editable
              ? 'Заполните данные. История цен и проведённых операций сохраняется.'
              : 'Документ проведён. Для исправления отмените его и создайте новый.'}
          </Dialog.Description>
          <form onSubmit={submit} className="editor-form">
            {field('Название / ФИО', 'name')}
            {kind === 'ingredients' && (
              <label className="field">
                Базовая единица
                <select
                  value={data.unit}
                  disabled={busy}
                  onChange={(e) => set('unit', e.target.value)}
                >
                  <option>г</option>
                  <option value="кг">кг</option>
                  <option>мл</option>
                  <option value="л">л</option>
                  <option>шт</option>
                </select>
                {old && old.unit !== data.unit && (
                  <small className="muted">
                    При смене г ↔ кг или мл ↔ л история цен и количества пересчитываются.
                  </small>
                )}
              </label>
            )}
            {kind === 'employees' && field('Телефон', 'phone', 'tel')}
            {revisionField && (
              <section className="form-section">
                <h3>
                  {kind === 'employees'
                    ? 'Часовая ставка'
                    : kind === 'expenses'
                      ? 'Месячная сумма'
                      : 'Цена за базовую единицу'}
                </h3>
                {old?.[revisionField]?.map((v: any) => (
                  <div className="history-line" key={v.from}>
                    <span>
                      {DateTime.fromISO(v.from).setZone(zone).toFormat('dd.MM.yyyy HH:mm')}
                    </span>
                    <strong>
                      {rub(v.value * 100)}
                      {kind === 'ingredients' ? ` / ${old.unit}` : ''}
                    </strong>
                  </div>
                ))}
                <div className="form-grid">
                  <label className="field">
                    {old ? 'Новая цена' : 'Цена'},{' '}
                    {kind === 'ingredients' ? `₽ / ${data.unit}` : '₽'}
                    {old ? ' (необязательно)' : ''}
                    <input
                      type="number"
                      min="0"
                      step="0.0001"
                      value={value}
                      required={!old}
                      onChange={(e) => setValue(e.target.value)}
                    />
                    {fields[revisionField] && (
                      <small className="error">{fields[revisionField]}</small>
                    )}
                  </label>
                  <label className="field">
                    Действует с
                    <input
                      type="datetime-local"
                      value={from}
                      onChange={(e) => setFrom(e.target.value)}
                      required
                    />
                  </label>
                </div>
              </section>
            )}
            {kind === 'products' && (
              <>
                {row && (
                  <section className="form-section">
                    <h3>Себестоимость за текущий месяц</h3>
                    <div className="history-line">
                      <span>Ингредиенты / полная</span>
                      <strong>
                        {rub(row.cost?.ingredients)} / {rub(row.cost?.full)}
                      </strong>
                    </div>
                    <div className="history-line">
                      <span>Рекомендуемая цена</span>
                      <strong>{rub(row.cost?.recommended)}</strong>
                    </div>
                    {old?.recipes?.at(-1)?.lines.map((l: any) => (
                      <div className="history-line" key={l.ingredientId}>
                        <span>{lookup.find((r) => r.id === l.ingredientId)?.data.name}</span>
                        <strong>
                          {l.quantity} {lookup.find((r) => r.id === l.ingredientId)?.data.unit}
                        </strong>
                      </div>
                    ))}
                    <p className="muted">
                      Версий рецепта: {old?.recipes?.length || 0}. История сохраняется.
                    </p>
                  </section>
                )}
                <div className="form-grid">
                  {field('Цена продажи, ₽', 'price', 'number')}
                  {field('Наценка, %', 'markup', 'number')}
                </div>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={changeRecipe}
                    onChange={(e) => setChangeRecipe(e.target.checked)}
                  />{' '}
                  {old ? 'Добавить новую версию рецепта' : 'Составить рецепт'}
                </label>
                {changeRecipe && (
                  <label className="field">
                    Рецепт действует с
                    <input
                      type="datetime-local"
                      value={from}
                      onChange={(e) => setFrom(e.target.value)}
                    />
                  </label>
                )}
              </>
            )}
            {['supplies', 'writeoffs', 'returns', 'inventories'].includes(kind) && (
              <>
                <div className="form-grid">
                  <label className="field">
                    Дата операции
                    <input
                      type="datetime-local"
                      value={date}
                      onChange={(e) => setDate(e.target.value)}
                      disabled={!editable}
                    />
                  </label>
                  <label className="field">
                    Статус
                    <select
                      aria-label="Статус документа"
                      value={data.status}
                      disabled={!editable}
                      onChange={(e) => set('status', e.target.value)}
                    >
                      <option value="draft">Черновик</option>
                      <option value="posted">Провести</option>
                      {old?.status === 'cancelled' && <option value="cancelled">Отменён</option>}
                    </select>
                  </label>
                </div>
                {kind === 'inventories' && (
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={data.initial}
                      disabled={!editable}
                      onChange={(e) => set('initial', e.target.checked)}
                    />
                    Начальная инвентаризация
                  </label>
                )}
                {kind === 'returns' && field('ID чека возврата', 'receiptId')}
                {field(kind === 'writeoffs' ? 'Причина списания' : 'Комментарий', 'note')}
              </>
            )}
            {(['supplies', 'writeoffs', 'returns', 'inventories'].includes(kind) ||
              (kind === 'products' && changeRecipe)) && (
              <section className="form-section">
                <h3>
                  {kind === 'products' ? 'Состав на одну порцию' : 'Позиции'}{' '}
                  <span className="muted">{lines.length}</span>
                </h3>
                {kind === 'inventories' && (
                  <p className="muted">Пусто — ещё не посчитано. Нулевой остаток укажите явно.</p>
                )}
                {lines.map((l, i) => {
                  const ing = ingredients.find((r) => r.id === l.ingredientId);
                  return (
                    <div className="ingredient-line" key={i}>
                      <label className="field">
                        Ингредиент
                        <select
                          disabled={!editable || kind === 'inventories'}
                          value={l.ingredientId}
                          required
                          onChange={(e) =>
                            setLines(
                              lines.map((x, j) =>
                                j === i ? { ...x, ingredientId: e.target.value } : x,
                              ),
                            )
                          }
                        >
                          <option value="">Выберите ингредиент</option>
                          {ingredients
                            .filter((r) => !r.data.archived || r.id === l.ingredientId)
                            .map((r) => (
                              <option key={r.id} value={r.id}>
                                {r.data.name}
                              </option>
                            ))}
                        </select>
                      </label>
                      <label className="field">
                        Количество, {ing?.data.unit || 'ед.'}
                        <input
                          type="number"
                          min="0"
                          step={ing?.data.unit === 'шт' ? '1' : '0.001'}
                          value={l.quantity ?? ''}
                          disabled={!editable}
                          onChange={(e) =>
                            setLines(
                              lines.map((x, j) =>
                                j === i
                                  ? {
                                      ...x,
                                      quantity:
                                        e.target.value === '' ? null : Number(e.target.value),
                                    }
                                  : x,
                              ),
                            )
                          }
                        />
                        {fields[`lines.${i}.quantity`] && (
                          <small className="error">{fields[`lines.${i}.quantity`]}</small>
                        )}
                      </label>
                      {editable && kind !== 'inventories' && (
                        <Button
                          type="button"
                          variant="ghost"
                          aria-label="Удалить позицию"
                          onClick={() => setLines(lines.filter((_, j) => j !== i))}
                        >
                          <Trash2 size={16} />
                        </Button>
                      )}
                      {kind === 'inventories' && (
                        <div className="inventory-comparison">
                          <span>
                            Расчёт: {num((balances[l.ingredientId] || 0) / 1000)} {ing?.data.unit}
                          </span>
                          <strong>
                            {l.quantity === null
                              ? 'Ещё не посчитано'
                              : data.initial
                                ? 'Начальный остаток'
                                : `Разница: ${num(Number(l.quantity) - (balances[l.ingredientId] || 0) / 1000)} ${ing?.data.unit}`}
                          </strong>
                        </div>
                      )}
                      {kind === 'supplies' && editable && (
                        <div className="pack-input">
                          <label>
                            Упаковок
                            <input
                              type="number"
                              min="0"
                              step="1"
                              value={l.packs ?? ''}
                              onChange={(e) =>
                                setLines(
                                  lines.map((x, j) =>
                                    j === i
                                      ? {
                                          ...x,
                                          packs: Number(e.target.value),
                                          quantity: Number(e.target.value) * (x.packSize || 0),
                                        }
                                      : x,
                                  ),
                                )
                              }
                            />
                          </label>
                          <span>×</span>
                          <label>
                            Объём одной, {ing?.data.unit || 'ед.'}
                            <input
                              type="number"
                              min="0"
                              step="0.001"
                              value={l.packSize ?? ''}
                              onChange={(e) =>
                                setLines(
                                  lines.map((x, j) =>
                                    j === i
                                      ? {
                                          ...x,
                                          packSize: Number(e.target.value),
                                          quantity: Number(e.target.value) * (x.packs || 0),
                                        }
                                      : x,
                                  ),
                                )
                              }
                            />
                          </label>
                        </div>
                      )}
                    </div>
                  );
                })}
                {editable && kind !== 'inventories' && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setLines([...lines, { ingredientId: '', quantity: null }])}
                  >
                    <Plus size={16} />
                    Добавить ингредиент
                  </Button>
                )}
              </section>
            )}
            {kind === 'shifts' && (
              <>
                <label className="field">
                  Сотрудник
                  <select
                    value={data.employeeId}
                    onChange={(e) => set('employeeId', e.target.value)}
                    required
                  >
                    <option value="">Выберите сотрудника</option>
                    {lookup
                      .filter((r) => r.kind === 'employees')
                      .map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.data.name}
                        </option>
                      ))}
                  </select>
                </label>
                <div className="form-grid">
                  <label className="field">
                    Начало плана
                    <input
                      type="datetime-local"
                      value={start}
                      onChange={(e) => setStart(e.target.value)}
                    />
                  </label>
                  <label className="field">
                    Конец плана
                    <input
                      type="datetime-local"
                      value={end}
                      onChange={(e) => setEnd(e.target.value)}
                    />
                  </label>
                  <label className="field">
                    Начало факта
                    <input
                      type="datetime-local"
                      value={actualStart}
                      onChange={(e) => setActualStart(e.target.value)}
                    />
                  </label>
                  <label className="field">
                    Конец факта
                    <input
                      type="datetime-local"
                      value={actualEnd}
                      onChange={(e) => setActualEnd(e.target.value)}
                    />
                    {fields.actualEnd && <small className="error">{fields.actualEnd}</small>}
                  </label>
                </div>
                <label className="field">
                  Статус
                  <select value={data.status} onChange={(e) => set('status', e.target.value)}>
                    <option value="planned">Запланирована</option>
                    <option value="confirmed">Подтверждена</option>
                  </select>
                </label>
              </>
            )}
            {error && (
              <div className="alert error" role="alert">
                {error}
                {Object.entries(fields)
                  .filter(([k]) => !['name', 'actualEnd'].includes(k))
                  .map(([k, v]) => (
                    <div key={k}>{v}</div>
                  ))}
              </div>
            )}
            {row?.movements?.length > 0 && (
              <section>
                <h3>Отклонения</h3>
                {row.movements.map((m: any) => (
                  <div className="history-line" key={m.id}>
                    <span>{ingredients.find((r) => r.id === m.ingredientId)?.data.name}</span>
                    <strong>
                      {m.quantity / 1000 > 0 ? '+' : ''}
                      {m.quantity / 1000} · {rub(m.cost)}
                      {balances[m.ingredientId]
                        ? ` · ${((m.quantity / balances[m.ingredientId]) * 100).toFixed(1)}%`
                        : ''}
                    </strong>
                  </div>
                ))}
              </section>
            )}
            <footer className="dialog-footer">
              {kind === 'ingredients' && old && (
                <Button
                  type="button"
                  variant={old.archived ? 'outline' : 'danger'}
                  disabled={busy}
                  onClick={toggleIngredientArchive}
                >
                  {old.archived ? 'Вернуть из архива' : 'Удалить из списка'}
                </Button>
              )}
              {old && ['posted', 'confirmed', 'planned'].includes(old.status) && (
                <Button
                  type="button"
                  variant="danger"
                  disabled={busy}
                  onClick={async () => {
                    if (!confirm('Отменить документ? Изменение останется в истории.')) return;
                    try {
                      await send(`/records/${kind}/${row.id}/cancel`, {});
                      onSaved();
                      onClose();
                    } catch (e: any) {
                      setError(e.message);
                    }
                  }}
                >
                  Отменить документ
                </Button>
              )}
              {editable && (
                <Button disabled={busy} type="submit">
                  {busy
                    ? 'Сохраняем…'
                    : data.status === 'posted'
                      ? 'Провести документ'
                      : 'Сохранить'}
                </Button>
              )}
            </footer>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
