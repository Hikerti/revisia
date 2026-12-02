import { useState, useEffect, useCallback } from 'react';
import { DateTime } from 'luxon';
import {
  LayoutDashboard,
  Coffee,
  Wallet,
  Users,
  CalendarDays,
  Leaf,
  ClipboardCheck,
  Truck,
  Settings,
  Search,
  Plus,
  RefreshCw,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Menu,
  LogOut,
  X,
  ArrowDownRight,
  Check,
  SlidersHorizontal,
} from 'lucide-react';
import * as Dialog from '@radix-ui/react-dialog';
import { Button } from './components/ui/button';
import { api, send, rub, num, effectiveValue } from './api';
import { Editor, titles, statusNames } from './Editor';
const navigation = [
  ['dashboard', 'Обзор', LayoutDashboard],
  ['products', 'Товары', Coffee],
  ['expenses', 'Расходы', Wallet],
  ['employees', 'Сотрудники', Users],
  ['shifts', 'Смены', CalendarDays],
  ['ingredients', 'Ингредиенты', Leaf],
  ['inventories', 'Инвентаризация', ClipboardCheck],
  ['supplies', 'Поставки', Truck],
  ['settings', 'Настройки', Settings],
] as const;
function Auth({ onSuccess }: { onSuccess: () => void }) {
  const query = new URLSearchParams(location.search);
  const action = query.get('action');
  const [mode, setMode] = useState(action || 'login');
  const [emailEnabled, setEmailEnabled] = useState(false);
  const [setupEnabled, setSetupEnabled] = useState(false);
  useEffect(() => {
    api('/capabilities')
      .then((c) => {
        setEmailEnabled(c.emailEnabled);
        setSetupEnabled(c.setupEnabled);
        setMode((current) => {
          if (current === 'setup') return c.setupEnabled ? current : 'login';
          return c.emailEnabled ? current : 'login';
        });
      })
      .catch(() => setMode('login'));
  }, []);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [setupCode, setSetupCode] = useState('');
  const [cafeName, setCafeName] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [fields, setFields] = useState<any>({});
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setFields({});
    setBusy(true);
    try {
      const path =
        mode === 'forgot'
          ? 'request-reset'
          : mode === 'resend'
            ? 'request-verify'
            : mode === 'invite'
              ? 'accept-invite'
              : mode;
      const result = await send('/auth/' + path, {
        email,
        password,
        cafeName,
        token: mode === 'setup' ? setupCode : query.get('token'),
      });
      if (mode === 'login' || mode === 'setup') {
        if (mode === 'setup') history.replaceState(null, '', '/');
        onSuccess();
      } else {
        setMessage(result.message || 'Готово. Теперь можно войти.');
        if (['verify', 'reset', 'invite'].includes(mode)) {
          history.replaceState(null, '', '/');
          setMode('login');
        }
      }
    } catch (e: any) {
      setError(e.message);
      setFields(e.fields || {});
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="auth-layout">
      <section className="auth-story">
        <div className="brand">
          <b>GR</b>
          <span>кофе / учёт</span>
        </div>
        <div>
          <span className="eyebrow">Меньше рутины. Больше кофе.</span>
          <h1>
            Всё, из чего
            <br />
            складывается
            <br />
            <em>ваша кофейня.</em>
          </h1>
          <p>
            Продажи, рецепты, команда и остатки.
            <br />
            Один спокойный взгляд на дела.
          </p>
        </div>
        <span className="auth-foot">Создано для ежедневной работы</span>
      </section>
      <section className="auth-form">
        <div className="mobile-brand brand">
          <b>GR</b>
          <span>кофе / учёт</span>
        </div>
        <span className="eyebrow">Добро пожаловать</span>
        <h2>
          {
            (
              {
                login: 'С возвращением',
                setup: 'Первый аккаунт',
                register: 'Ваша новая кофейня',
                forgot: 'Восстановление доступа',
                resend: 'Подтвердить почту',
                verify: 'Подтверждение почты',
                reset: 'Новый пароль',
                invite: 'Присоединиться к кафе',
              } as any
            )[mode]
          }
        </h2>
        <p className="muted">
          {mode === 'login'
            ? 'Войдите, чтобы посмотреть, как идут дела.'
            : 'Данные вашего кафе доступны только вашей команде.'}
        </p>
        <form onSubmit={submit}>
          {mode === 'setup' && (
            <label className="field">
              Код установки
              <input
                type="password"
                autoComplete="off"
                value={setupCode}
                onChange={(e) => setSetupCode(e.target.value)}
                required
              />
              {fields.token && <small className="error">{fields.token}</small>}
            </label>
          )}
          {mode === 'register' && (
            <label className="field">
              Название кафе
              <input value={cafeName} onChange={(e) => setCafeName(e.target.value)} required />
              {fields.cafeName && <small className="error">{fields.cafeName}</small>}
            </label>
          )}
          {!['verify', 'reset', 'invite'].includes(mode) && (
            <label className="field">
              Email
              <input
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
              {fields.email && <small className="error">{fields.email}</small>}
            </label>
          )}
          {['login', 'setup', 'register', 'reset', 'invite'].includes(mode) && (
            <label className="field">
              Пароль
              <input
                type="password"
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                minLength={10}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
              {fields.password && <small className="error">{fields.password}</small>}
            </label>
          )}
          {error && (
            <p role="alert" className="alert error">
              {error}
            </p>
          )}
          {message && <p className="alert success">{message}</p>}
          <Button className="full" disabled={busy}>
            {busy
              ? 'Подождите…'
              : mode === 'login'
                ? 'Войти в кафе'
                : mode === 'register'
                  ? 'Создать кафе'
                  : mode === 'setup'
                    ? 'Создать аккаунт'
                    : 'Продолжить'}
          </Button>
        </form>
        {setupEnabled && (
          <div className="auth-links">
            <button
              onClick={() => {
                setMode(mode === 'setup' ? 'login' : 'setup');
                setError('');
                setFields({});
              }}
            >
              {mode === 'setup' ? 'Вернуться ко входу' : 'Создать первый аккаунт'}
            </button>
          </div>
        )}
        {emailEnabled && (
          <div className="auth-links">
            <button
              onClick={() => {
                setMode(mode === 'register' ? 'login' : 'register');
                setError('');
              }}
            >
              {mode === 'register' ? 'Уже есть аккаунт? Войти' : 'Открыть своё кафе'}
            </button>
            <button onClick={() => setMode('forgot')}>Забыли пароль?</button>
            <button onClick={() => setMode('resend')}>Повторить письмо подтверждения</button>
          </div>
        )}
      </section>
    </main>
  );
}
export default function App() {
  const [me, setMe] = useState<any>(null);
  const [ready, setReady] = useState(false);
  const [params, setParams] = useState(() => new URLSearchParams(location.search));
  const [menu, setMenu] = useState(false);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const loadMe = useCallback(
    () =>
      api('/me')
        .then(setMe)
        .catch((e) => {
          if (e.status !== 401) setError(e.message);
          setMe(null);
        })
        .finally(() => setReady(true)),
    [],
  );
  useEffect(() => {
    loadMe();
  }, [loadMe]);
  useEffect(() => {
    const f = () => setParams(new URLSearchParams(location.search));
    addEventListener('popstate', f);
    return () => removeEventListener('popstate', f);
  }, []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(''), 5000);
    return () => clearTimeout(t);
  }, [toast]);
  useEffect(() => {
    if (!me) return;
    const timer = setInterval(() => {
      setRefresh((x) => x + 1);
      void loadMe();
    }, 60000);
    return () => clearInterval(timer);
  }, [!!me, loadMe]);
  const update = (patch: Record<string, string>, replace = false) => {
    const p = new URLSearchParams(location.search);
    for (const [k, v] of Object.entries(patch)) v ? p.set(k, v) : p.delete(k);
    history[replace ? 'replaceState' : 'pushState'](null, '', '?' + p);
    setParams(p);
  };
  const view = params.get('view') || 'dashboard';
  const navigate = (v: string) => {
    history.pushState(null, '', '?view=' + v);
    setParams(new URLSearchParams(location.search));
    setMenu(false);
  };
  const changed = () => {
    setRefresh((x) => x + 1);
    setToast('Изменения сохранены');
    loadMe();
  };
  async function sync() {
    setSyncing(true);
    setError('');
    try {
      await send('/sync', {});
      changed();
      setToast('Данные Aqsi обновлены');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setSyncing(false);
      loadMe();
    }
  }
  if (!ready) return <div className="loading-screen">GR кофе · Загружаем…</div>;
  if (!me)
    return (
      <>
        <Auth onSuccess={loadMe} />
        {error && <div className="toast error">{error}</div>}
      </>
    );
  return (
    <div className="app-shell">
      {menu && <div className="nav-scrim" onClick={() => setMenu(false)} />}
      <aside className={'sidebar ' + (menu ? 'open' : '')}>
        <a
          className="brand"
          href="?view=dashboard"
          onClick={(e) => {
            e.preventDefault();
            navigate('dashboard');
          }}
        >
          <b>GR</b>
          <span>
            кофе <small>ПРОСТОЙ УЧЁТ</small>
          </span>
        </a>
        <div className="cafe-switch">
          <span className="cafe-dot" />
          <div>
            <strong>{me.cafe.name}</strong>
            <small>Рабочее пространство</small>
          </div>
        </div>
        <nav>
          {navigation.map(([id, label, Icon]) => (
            <button key={id} className={view === id ? 'active' : ''} onClick={() => navigate(id)}>
              <Icon size={19} />
              <span>{label}</span>
              {view === id && <span className="nav-indicator" />}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="avatar">{me.user.email[0].toUpperCase()}</div>
          <div>
            <strong>{me.user.email}</strong>
            <small>Полный доступ</small>
          </div>
          <button
            aria-label="Выйти"
            onClick={async () => {
              await send('/auth/logout', {});
              setMe(null);
            }}
          >
            <LogOut size={17} />
          </button>
        </div>
      </aside>
      <main className="main">
        <header className="topbar">
          <div className="breadcrumb">
            <button className="mobile-menu" aria-label="Открыть меню" onClick={() => setMenu(true)}>
              <Menu />
            </button>
            <span>Моя кофейня</span>
            <span>/</span>
            <strong>{navigation.find((n) => n[0] === view)?.[1]}</strong>
          </div>
          <div className="topbar-right">
            <span className={'sync-label ' + (me.sync.error ? 'warning' : '')}>
              <i />
              {me.sync.error
                ? 'Ошибка Aqsi'
                : me.sync.lastSync
                  ? 'Обновлено ' +
                    DateTime.fromISO(me.sync.lastSync).setZone(me.cafe.timezone).toFormat('HH:mm')
                  : 'Aqsi не синхронизирован'}
            </span>
            <Button variant="outline" disabled={syncing} onClick={sync}>
              <RefreshCw size={15} className={syncing ? 'spin' : ''} />
              <span>{syncing ? 'Обновляем…' : 'Обновить'}</span>
            </Button>
          </div>
        </header>
        {error && (
          <div className="alert error page-alert" role="alert">
            {error}
            <button aria-label="Скрыть ошибку" onClick={() => setError('')}>
              <X size={16} />
            </button>
          </div>
        )}
        <div className="page-body">
          {view === 'dashboard' ? (
            <Dashboard
              params={params}
              update={update}
              refresh={refresh}
              me={me}
              navigate={navigate}
            />
          ) : view === 'settings' ? (
            <SettingsPage me={me} changed={changed} />
          ) : (
            <Records
              key={view}
              kind={view}
              params={params}
              update={update}
              refresh={refresh}
              me={me}
              changed={changed}
            />
          )}
        </div>
        <footer className="page-footer">
          GR кофе <span>У каждого грамма есть история.</span>
        </footer>
      </main>
      {toast && (
        <div className="toast">
          <Check size={18} />
          {toast}
        </div>
      )}
    </div>
  );
}
function DateFilters({
  params,
  update,
  defaults = false,
}: {
  params: URLSearchParams;
  update: any;
  defaults?: boolean;
}) {
  const now = DateTime.local();
  return (
    <div className="date-filter">
      <CalendarDays size={16} />
      <input
        aria-label="Дата с"
        type="date"
        value={params.get('from') || (defaults ? now.startOf('month').toISODate()! : '')}
        onChange={(e) => update({ from: e.target.value, page: '' })}
      />
      <span>—</span>
      <input
        aria-label="Дата по"
        type="date"
        value={params.get('to') || (defaults ? now.toISODate()! : '')}
        onChange={(e) => update({ to: e.target.value, page: '' })}
      />
    </div>
  );
}
function Dashboard({ params, update, refresh, me, navigate }: any) {
  const [report, setReport] = useState<any>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    api('/report?' + params)
      .then((r) => {
        if (alive) {
          setReport(r);
          setError('');
        }
      })
      .catch((e) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [params.toString(), refresh]);
  const cards = report
    ? [
        ['Выручка', report.sales, Coffee, 'green'],
        ['Прибыль', report.profit, ArrowUpRight, 'dark'],
        ['Ингредиенты', report.ingredients, Leaf, ''],
        ['Зарплата', report.salary, Users, ''],
        ['Прочие расходы', report.expenses, Wallet, ''],
        ['Потери', report.losses, ArrowDownRight, ''],
      ]
    : [];
  return (
    <>
      <div className="page-heading">
        <div>
          <span className="eyebrow">ДЕРЖИМ РУКУ НА ПУЛЬСЕ</span>
          <h1>Обзор кофейни</h1>
          <p>Всё важное о вашем бизнесе — в одном месте.</p>
        </div>
        <DateFilters params={params} update={update} defaults />
      </div>
      {error && <div className="alert error">{error}</div>}
      {!me.sync.connected && (
        <div className="onboarding">
          <div>
            <h3>Касса пока не подключена</h3>
            <p>После подключения Aqsi на сервере здесь появятся реальные продажи.</p>
          </div>
          <Button onClick={() => navigate('settings')}>
            Настройки интеграции <ArrowUpRight size={16} />
          </Button>
        </div>
      )}
      {report && !report.complete && (
        <div className="alert warning">
          {!report.start
            ? 'Складской учёт ещё не начат. Проведите начальную инвентаризацию.'
            : report.problems.length
              ? `Расчёт неполный: ${report.problems.length} записей требуют рецепта, цены или проверки.`
              : 'Период включает время до начала складского учёта.'}{' '}
          Прибыль появится после заполнения данных.
        </div>
      )}
      <div className="metrics">
        {cards.map(([label, value, Icon, color]: any) => (
          <article className={'metric ' + color} key={label}>
            <div className="metric-label">
              {label}
              <Icon size={18} />
            </div>
            <strong>{rub(value)}</strong>
            <span>
              {label === 'Выручка'
                ? `Возвраты: ${rub(report.refunds)}`
                : label === 'Прибыль'
                  ? 'После внесённых расходов'
                  : label === 'Ингредиенты'
                    ? 'По рецептам продаж'
                    : label === 'Зарплата'
                      ? 'Подтверждённые часы'
                      : label === 'Потери'
                        ? 'Списания и недостачи'
                        : 'Начислено за период'}
            </span>
          </article>
        ))}
      </div>
      <div className="dashboard-grid">
        <section className="panel">
          <header className="panel-head">
            <div>
              <h2>Как идут продажи</h2>
              <p>Выручка по дням, ₽</p>
            </div>
            <span className="legend">
              <i />
              Продажи
            </span>
          </header>
          {report?.daily.length ? (
            <div className="chart">
              {report.daily.map((d: any) => (
                <div className="bar-column" key={d.date}>
                  <span className="bar-value">{rub(d.sales)}</span>
                  <div
                    className="bar"
                    title={`${d.date}: ${rub(d.sales)}`}
                    style={{
                      height: Math.max(
                        3,
                        (d.sales / Math.max(...report.daily.map((x: any) => x.sales), 1)) * 165,
                      ),
                    }}
                  />
                  <span>{DateTime.fromISO(d.date).toFormat('dd.MM')}</span>
                </div>
              ))}
            </div>
          ) : (
            <Empty
              title="Здесь появится динамика продаж"
              text="Чеки из Aqsi сформируют график за выбранный период."
            />
          )}
        </section>
        <section className="panel summary-panel">
          <span className="eyebrow">ЗА ВЫБРАННЫЙ ПЕРИОД</span>
          <h2>В цифрах</h2>
          <div className="summary-line">
            <span>Продано единиц</span>
            <strong>{num(report?.units || 0)}</strong>
          </div>
          <div className="summary-line">
            <span>Средняя выручка на единицу</span>
            <strong>{report?.units ? rub(report.sales / report.units) : '—'}</strong>
          </div>
          <div className="summary-line">
            <span>Накладные на единицу</span>
            <strong>{rub(report?.overheadPerUnit)}</strong>
          </div>
          <div className="summary-note">
            <Leaf size={22} />
            <p>Точные рецепты помогают видеть реальную стоимость каждой чашки.</p>
          </div>
          <Button variant="outline" onClick={() => navigate('products')}>
            Перейти к товарам <ArrowUpRight size={16} />
          </Button>
        </section>
      </div>
      <section className="panel">
        <header className="panel-head">
          <h2>Быстрые действия</h2>
          <span className="muted">Порядок начинается с мелочей</span>
        </header>
        <div className="quick-actions">
          {[
            ['supplies', 'Принять поставку', 'Пополнить склад', Truck],
            ['inventories', 'Посчитать остатки', 'Сверить факт и расчёт', ClipboardCheck],
            ['shifts', 'Открыть календарь', 'Спланировать команду', CalendarDays],
          ].map(([v, title, text, Icon]: any) => (
            <button key={v} onClick={() => navigate(v)}>
              <Icon size={23} />
              <span>
                <strong>{title}</strong>
                <small>{text}</small>
              </span>
              <ArrowUpRight size={18} />
            </button>
          ))}
        </div>
      </section>
    </>
  );
}
function Empty({ title, text }: { title: string; text: string }) {
  return (
    <div className="empty">
      <Coffee size={30} />
      <h3>{title}</h3>
      <p>{text}</p>
    </div>
  );
}
function Records({ kind, params, update, refresh, me, changed }: any) {
  let actual = params.get('tab') || kind;
  if (
    ![
      kind,
      ...(kind === 'products'
        ? ['receipts']
        : kind === 'inventories'
          ? ['writeoffs', 'returns']
          : []),
    ].includes(actual)
  )
    actual = kind;
  const [result, setResult] = useState<any>(null),
    [lookup, setLookup] = useState<any[]>([]),
    [error, setError] = useState(''),
    [editing, setEditing] = useState<any>(undefined),
    [receipt, setReceipt] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [retry, setRetry] = useState(0);
  const zone = me.cafe.timezone;
  useEffect(() => {
    let alive = true;
    setLoading(true);
    setResult(null);
    setError('');
    Promise.all([api('/records/' + actual + '?' + params), api('/lookup')])
      .then(([r, l]) => {
        if (alive) {
          setResult(r);
          setLookup(l.rows);
        }
      })
      .catch((e) => alive && setError(e.message))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [actual, params.toString(), refresh, retry]);
  const isRef = ['products', 'ingredients', 'employees', 'expenses'].includes(actual);
  const tabs =
    kind === 'products'
      ? ['products', 'receipts']
      : kind === 'inventories'
        ? ['inventories', 'writeoffs', 'returns']
        : [];
  const name = (id: string) => lookup.find((x) => x.id === id)?.data.name || 'Не сопоставлено';
  const date = (r: any) =>
    DateTime.fromISO(r.data.at || r.data.start || r.updatedAt)
      .setZone(zone)
      .toFormat('dd.MM.yyyy HH:mm');
  const detail = (r: any) => {
    const d = r.data;
    switch (actual) {
      case 'products':
        return (
          <>
            <strong>{rub(d.price * 100)}</strong>
            <small>Полная себестоимость: {rub(r.cost?.full)}</small>
            <small>Рекомендуемая цена: {rub(r.cost?.recommended)}</small>
            <small>
              Наценка факт / цель: {r.cost?.actualMarkup ?? '—'}% / {d.markup}%
            </small>
            <button
              className="text-link"
              onClick={(e) => {
                e.stopPropagation();
                update({ tab: 'receipts', productId: r.id, page: '' });
              }}
            >
              Продажи товара
            </button>
          </>
        );
      case 'ingredients':
        return (
          <>
            <strong className={r.balance < 0 ? 'error' : ''}>
              {num(r.balance)} {d.unit}
            </strong>
            <small>
              Цена: {rub(effectiveValue(d.prices) == null ? null : effectiveValue(d.prices)! * 100)}{' '}
              / {d.unit}
            </small>
          </>
        );
      case 'employees':
        return (
          <>
            <strong>{d.phone || 'Без телефона'}</strong>
            <small>
              {rub(effectiveValue(d.rates) == null ? null : effectiveValue(d.rates)! * 100)} / час
            </small>
          </>
        );
      case 'expenses':
        return (
          <>
            <strong>
              {rub(effectiveValue(d.amounts) == null ? null : effectiveValue(d.amounts)! * 100)}
            </strong>
            <small>в месяц</small>
          </>
        );
      case 'shifts':
        return (
          <>
            <strong>{name(d.employeeId)}</strong>
            <small>
              {DateTime.fromISO(d.actualStart || d.start)
                .setZone(zone)
                .toFormat('HH:mm')}{' '}
              —{' '}
              {DateTime.fromISO(d.actualEnd || d.end)
                .setZone(zone)
                .toFormat('HH:mm')}
            </small>
          </>
        );
      case 'receipts':
        return (
          <>
            <strong>{rub(d.total)}</strong>
            <small>
              {d.type === 2 ? 'Возврат' : 'Продажа'} · {d.lines.length} поз.
            </small>
            {(d.review || d.lines.some((l: any) => !l.productId)) && (
              <span className="badge warning">Нужна проверка</span>
            )}
          </>
        );
      default:
        return (
          <>
            <strong>{d.lines.length} позиций</strong>
            <small>{d.note || '—'}</small>
          </>
        );
    }
  };
  return (
    <>
      <div className="page-heading">
        <div>
          <span className="eyebrow">{isRef ? 'ОСНОВА ВАШЕГО УЧЁТА' : 'ЕЖЕДНЕВНАЯ РАБОТА'}</span>
          <h1>{titles[actual]}</h1>
          <p>
            {
              (
                {
                  products: 'Каждый товар — от рецепта до прибыли.',
                  ingredients: 'Состав, стоимость и остатки на вашем складе.',
                  employees: 'Люди, с которыми начинается хороший день.',
                  shifts: 'Планируйте работу и учитывайте часы.',
                  expenses: 'Постоянные расходы под контролем.',
                  supplies: 'Всё, что приходит на ваш склад.',
                  inventories: 'Сверяйте расчётные остатки с фактическими.',
                  writeoffs: 'Фиксируйте потери и их причины.',
                  returns: 'Возвращайте пригодные товары на склад.',
                  receipts: 'История продаж и возвратов из Aqsi.',
                } as any
              )[actual]
            }
          </p>
        </div>
        {actual !== 'receipts' && (
          <Button onClick={() => setEditing(null)}>
            <Plus size={17} />
            Добавить
          </Button>
        )}
      </div>
      {tabs.length > 0 && (
        <div className="tabs">
          {tabs.map((t) => (
            <button
              key={t}
              className={actual === t ? 'selected' : ''}
              onClick={() =>
                update({ tab: t, page: '', status: '', productId: '', ingredientId: '' })
              }
            >
              {titles[t]}
            </button>
          ))}
        </div>
      )}
      <section className="panel list-panel">
        <div className="filters">
          <div className="search">
            <Search size={17} />
            <input
              aria-label="Поиск"
              placeholder="Поиск по названию…"
              value={params.get('q') || ''}
              onChange={(e) => update({ q: e.target.value, page: '' }, true)}
            />
          </div>
          <DateFilters params={params} update={update} />
          {isRef && (
            <select
              aria-label="Поле даты"
              value={params.get('dateField') || 'updatedAt'}
              onChange={(e) => update({ dateField: e.target.value, page: '' })}
            >
              <option value="updatedAt">Дата изменения</option>
              <option value="createdAt">Дата создания</option>
            </select>
          )}
          {actual === 'ingredients' && (
            <select
              aria-label="Видимость ингредиентов"
              value={params.get('status') || ''}
              onChange={(e) => update({ status: e.target.value, page: '' })}
            >
              <option value="">Активные</option>
              <option value="archived">Архив</option>
              <option value="all">Все ингредиенты</option>
            </select>
          )}
          {!isRef && (
            <select
              aria-label="Статус"
              value={params.get('status') || ''}
              onChange={(e) => update({ status: e.target.value, page: '' })}
            >
              <option value="">Все статусы</option>
              {(actual === 'shifts'
                ? ['planned', 'confirmed', 'cancelled']
                : actual === 'receipts'
                  ? ['review']
                  : ['draft', 'posted', 'cancelled']
              ).map((s) => (
                <option key={s} value={s}>
                  {statusNames[s] || 'Нужна проверка'}
                </option>
              ))}
            </select>
          )}
          {actual === 'shifts' && (
            <select
              aria-label="Сотрудник"
              value={params.get('employeeId') || ''}
              onChange={(e) => update({ employeeId: e.target.value, page: '' })}
            >
              <option value="">Все сотрудники</option>
              {lookup
                .filter((r) => r.kind === 'employees')
                .map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.data.name}
                  </option>
                ))}
            </select>
          )}
          {actual === 'receipts' && (
            <select
              aria-label="Товар"
              value={params.get('productId') || ''}
              onChange={(e) => update({ productId: e.target.value, page: '' })}
            >
              <option value="">Все товары</option>
              {lookup
                .filter((r) => r.kind === 'products')
                .map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.data.name}
                  </option>
                ))}
            </select>
          )}
          {['supplies', 'writeoffs', 'inventories', 'returns'].includes(actual) && (
            <select
              aria-label="Ингредиент"
              value={params.get('ingredientId') || ''}
              onChange={(e) => update({ ingredientId: e.target.value, page: '' })}
            >
              <option value="">Все ингредиенты</option>
              {lookup
                .filter((r) => r.kind === 'ingredients')
                .map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.data.name}
                  </option>
                ))}
            </select>
          )}
          <Button
            variant="ghost"
            onClick={() =>
              update({
                q: '',
                from: '',
                to: '',
                dateField: '',
                status: '',
                employeeId: '',
                ingredientId: '',
                productId: '',
                page: '',
              })
            }
          >
            Сбросить
          </Button>
        </div>
        {error && (
          <div className="alert error" role="alert">
            {error}{' '}
            <Button variant="outline" onClick={() => setRetry((x) => x + 1)}>
              Повторить
            </Button>
          </div>
        )}
        {actual === 'shifts' && (
          <Calendar
            rows={result?.rows || []}
            zone={zone}
            params={params}
            update={update}
            onOpen={setEditing}
          />
        )}
        {loading && (
          <p className="list-loading" role="status">
            Обновляем список…
          </p>
        )}
        {result?.rows.length ? (
          <>
            <div className="table-heading">
              <span>Наименование</span>
              <span>Показатели</span>
              <span>Дата / статус</span>
              <span />
            </div>
            <div className="record-list">
              {result.rows.map((r: any) => (
                <article className="record" key={r.id}>
                  <button
                    className="record-title"
                    onClick={() => (actual === 'receipts' ? setReceipt(r) : setEditing(r))}
                  >
                    <span className={'record-icon ' + actual}>
                      {actual === 'ingredients' ? (
                        <Leaf size={19} />
                      ) : actual === 'products' ? (
                        <Coffee size={19} />
                      ) : (
                        <ClipboardCheck size={19} />
                      )}
                    </span>
                    <span>
                      <strong>{r.data.name}</strong>
                      <small>
                        {actual === 'products'
                          ? r.data.recipes.length
                            ? 'Рецепт заполнен'
                            : 'Рецепт не задан'
                          : actual === 'ingredients'
                            ? r.data.unit
                            : r.data.externalId || 'Запись кафе'}
                      </small>
                    </span>
                  </button>
                  <div className="record-detail">{detail(r)}</div>
                  <div className="record-meta">
                    <span>{date(r)}</span>
                    {r.data.status && (
                      <span className={'badge ' + r.data.status}>{statusNames[r.data.status]}</span>
                    )}
                    {actual === 'ingredients' && r.data.archived && (
                      <span className="badge cancelled">В архиве</span>
                    )}
                  </div>
                  <Button
                    variant="ghost"
                    aria-label={'Открыть ' + r.data.name}
                    onClick={() => (actual === 'receipts' ? setReceipt(r) : setEditing(r))}
                  >
                    <ArrowUpRight size={18} />
                  </Button>
                </article>
              ))}
            </div>
            <div className="pagination">
              <span>
                Найдено {result.total} · страница {result.page}
              </span>
              <div>
                <Button
                  variant="outline"
                  aria-label="Предыдущая страница"
                  disabled={result.page <= 1}
                  onClick={() => update({ page: String(result.page - 1) })}
                >
                  <ChevronLeft size={17} />
                </Button>
                <Button
                  variant="outline"
                  aria-label="Следующая страница"
                  disabled={result.page * result.pageSize >= result.total}
                  onClick={() => update({ page: String(result.page + 1) })}
                >
                  <ChevronRight size={17} />
                </Button>
              </div>
            </div>
          </>
        ) : (
          !loading &&
          !error && (
            <Empty
              title={result?.totalAll ? 'Ничего не найдено' : 'Пока здесь пусто'}
              text={
                result?.totalAll
                  ? 'Измените поиск или диапазон дат.'
                  : actual === 'receipts'
                    ? 'Подключите Aqsi и обновите данные.'
                    : 'Добавьте первую запись, чтобы начать учёт.'
              }
            />
          )
        )}
      </section>
      {editing !== undefined && (
        <Editor
          kind={actual}
          row={editing}
          lookup={lookup}
          zone={zone}
          onClose={() => setEditing(undefined)}
          onSaved={changed}
        />
      )}{' '}
      {receipt && (
        <Receipt
          row={receipt}
          lookup={lookup}
          zone={zone}
          onClose={() => setReceipt(null)}
          changed={changed}
        />
      )}
    </>
  );
}
function Calendar({ rows, zone, params, update, onOpen }: any) {
  const month = DateTime.fromISO(params.get('from') || DateTime.now().setZone(zone).toISODate(), {
    zone,
  }).startOf('month');
  const first = month.minus({ days: month.weekday - 1 });
  const [selected, setSelected] = useState('');
  const [calendarRows, setCalendarRows] = useState<any[]>([]);
  const [calendarError, setCalendarError] = useState('');
  useEffect(() => {
    let live = true;
    setCalendarRows([]);
    setCalendarError('');
    const p = new URLSearchParams(params);
    p.set('from', params.get('from') || month.toISODate()!);
    p.set('to', params.get('to') || month.endOf('month').toISODate()!);
    p.set('pageSize', '100');
    (async () => {
      const complete: any[] = [];
      let page = 1;
      for (;;) {
        p.set('page', String(page));
        const response = await api('/records/shifts?' + p);
        complete.push(...response.rows);
        if (complete.length >= response.total) break;
        page++;
      }
      if (live) {
        setCalendarRows(complete);
        setCalendarError('');
      }
    })().catch((e) => live && setCalendarError(e.message));
    return () => {
      live = false;
    };
  }, [params.toString(), rows]);
  rows = calendarRows;
  const navigate = (offset: number) => {
    const m = month.plus({ months: offset });
    update({ from: m.toISODate(), to: m.endOf('month').toISODate(), page: '', pageSize: '100' });
  };
  return (
    <div className="calendar-wrap">
      {calendarError && <p className="error">{calendarError}</p>}
      <div className="calendar-head">
        <h2>{month.setLocale('ru').toFormat('LLLL yyyy')}</h2>
        <div>
          <Button variant="ghost" aria-label="Предыдущий месяц" onClick={() => navigate(-1)}>
            <ChevronLeft size={18} />
          </Button>
          <Button variant="ghost" aria-label="Следующий месяц" onClick={() => navigate(1)}>
            <ChevronRight size={18} />
          </Button>
        </div>
      </div>
      <div className="calendar-grid">
        {['ПН', 'ВТ', 'СР', 'ЧТ', 'ПТ', 'СБ', 'ВС'].map((d) => (
          <div className="weekday" key={d}>
            {d}
          </div>
        ))}
        {Array.from({ length: 42 }, (_, i) => {
          const day = first.plus({ days: i });
          const daily = rows.filter(
            (r: any) =>
              Date.parse(r.data.start) < day.plus({ days: 1 }).startOf('day').toMillis() &&
              Date.parse(r.data.end) > day.startOf('day').toMillis(),
          );
          return (
            <div
              key={i}
              className={
                'calendar-day ' +
                (day.month !== month.month ? 'outside ' : '') +
                (day.toISODate() === selected ? 'selected' : '')
              }
            >
              <button
                className={
                  'day-number ' + (day.hasSame(DateTime.now().setZone(zone), 'day') ? 'today' : '')
                }
                onClick={() => setSelected(day.toISODate()!)}
              >
                {day.day}
              </button>
              {daily.slice(0, 3).map((r: any) => (
                <button className="calendar-event" key={r.id} onClick={() => onOpen(r)}>
                  <i />
                  {DateTime.fromISO(r.data.start).setZone(zone).toFormat('HH:mm')} {r.data.name}
                </button>
              ))}
              {daily.length > 3 && <span className="muted">Ещё {daily.length - 3}</span>}
            </div>
          );
        })}
      </div>
      {selected && (
        <div className="day-agenda">
          <h3>{DateTime.fromISO(selected).toFormat('dd.MM.yyyy')}</h3>
          {rows
            .filter(
              (r: any) =>
                Date.parse(r.data.start) <
                  DateTime.fromISO(selected, { zone }).plus({ days: 1 }).toMillis() &&
                Date.parse(r.data.end) > DateTime.fromISO(selected, { zone }).toMillis(),
            )
            .map((r: any) => (
              <Button key={r.id} variant="outline" onClick={() => onOpen(r)}>
                {r.data.name} · {DateTime.fromISO(r.data.start).setZone(zone).toFormat('HH:mm')}
              </Button>
            ))}
        </div>
      )}
    </div>
  );
}
function Receipt({ row, lookup, zone, onClose, changed }: any) {
  const [lines, setLines] = useState(row.data.lines),
    [error, setError] = useState('');
  return (
    <Dialog.Root open onOpenChange={(v) => !v && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="overlay" />
        <Dialog.Content className="dialog">
          <header className="dialog-head">
            <Dialog.Title>{row.data.name}</Dialog.Title>
            <Dialog.Close asChild>
              <Button variant="ghost" aria-label="Закрыть">
                <X size={20} />
              </Button>
            </Dialog.Close>
          </header>
          <Dialog.Description>
            {DateTime.fromISO(row.data.at).setZone(zone).toFormat('dd.MM.yyyy HH:mm')} ·{' '}
            {row.data.type === 2 ? 'Возврат' : 'Продажа'}
          </Dialog.Description>
          <p className="muted">ID: {row.id}</p>
          {row.data.review && (
            <div className="alert warning">
              Особый тип чека. Он исключён из обычных расчётов и требует проверки в Aqsi.
            </div>
          )}
          {lines.map((l: any, i: number) => (
            <div className="receipt-line" key={l.positionId}>
              <div>
                <strong>{l.name}</strong>
                <span>
                  {num(l.quantity)} × {rub(l.price)}
                </span>
                <strong>{rub(l.total)}</strong>
              </div>
              <label className="field">
                Связанный товар
                <select
                  value={l.productId || ''}
                  onChange={async (e) => {
                    try {
                      await send(`/receipts/${row.id}/map`, {
                        positionId: l.positionId,
                        productId: e.target.value,
                      });
                      setLines(
                        lines.map((x: any, j: number) =>
                          j === i ? { ...x, productId: e.target.value } : x,
                        ),
                      );
                      changed();
                    } catch (e: any) {
                      setError(e.message);
                    }
                  }}
                >
                  <option value="">Не сопоставлено</option>
                  {lookup
                    .filter((r: any) => r.kind === 'products')
                    .map((r: any) => (
                      <option key={r.id} value={r.id}>
                        {r.data.name}
                      </option>
                    ))}
                </select>
              </label>
            </div>
          ))}
          <div className="receipt-total">
            <span>Итого после скидок</span>
            <strong>{rub(row.data.total)}</strong>
          </div>
          {error && <div className="alert error">{error}</div>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
function PasswordForm() {
  const [currentPassword, setCurrent] = useState('');
  const [newPassword, setNew] = useState('');
  const [repeat, setRepeat] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="panel settings-card"
      onSubmit={async (e) => {
        e.preventDefault();
        setError('');
        setMessage('');
        if (newPassword !== repeat) {
          setError('Пароли не совпадают');
          return;
        }
        setBusy(true);
        try {
          await send('/account/password', { currentPassword, newPassword });
          setCurrent('');
          setNew('');
          setRepeat('');
          setMessage('Пароль изменён. На остальных устройствах нужно войти заново.');
        } catch (e: any) {
          setError(e.message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2>Пароль аккаунта</h2>
      <label className="field">
        Текущий пароль
        <input
          type="password"
          autoComplete="current-password"
          required
          maxLength={128}
          value={currentPassword}
          onChange={(e) => setCurrent(e.target.value)}
        />
      </label>
      <label className="field">
        Новый пароль
        <input
          type="password"
          autoComplete="new-password"
          required
          minLength={10}
          maxLength={128}
          value={newPassword}
          onChange={(e) => setNew(e.target.value)}
        />
      </label>
      <label className="field">
        Повторите новый пароль
        <input
          type="password"
          autoComplete="new-password"
          required
          minLength={10}
          maxLength={128}
          value={repeat}
          onChange={(e) => setRepeat(e.target.value)}
        />
      </label>
      <p className="muted">Не менее 10 символов.</p>
      {error && (
        <p role="alert" className="alert error">
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="alert success">
          {message}
        </p>
      )}
      <Button disabled={busy}>{busy ? 'Сохраняем…' : 'Изменить пароль'}</Button>
    </form>
  );
}
function SettingsPage({ me, changed }: any) {
  const [name, setName] = useState(me.cafe.name),
    [zone, setZone] = useState(me.cafe.timezone),
    [email, setEmail] = useState(''),
    [error, setError] = useState(''),
    [message, setMessage] = useState(''),
    [maintenance, setMaintenance] = useState<any>(null),
    [users, setUsers] = useState<any[]>([]),
    [q, setQ] = useState(new URLSearchParams(location.search).get('teamQ') || ''),
    [teamFrom, setTeamFrom] = useState(new URLSearchParams(location.search).get('teamFrom') || ''),
    [teamTo, setTeamTo] = useState(new URLSearchParams(location.search).get('teamTo') || ''),
    [from, setFrom] = useState(''),
    [to, setTo] = useState(''),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    api('/maintenance')
      .then(setMaintenance)
      .catch(() => {});
  }, []);
  useEffect(() => {
    const url = new URL(location.href);
    for (const [k, v] of Object.entries({ teamQ: q, teamFrom, teamTo }))
      v ? url.searchParams.set(k, v) : url.searchParams.delete(k);
    history.replaceState(null, '', url);
    api('/users?' + new URLSearchParams({ q, from: teamFrom, to: teamTo }))
      .then((r) => setUsers(r.rows))
      .catch((e) => setError(e.message));
  }, [q, teamFrom, teamTo]);
  async function action(path: string, data: any, method = 'POST') {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await send(path, data, method);
      changed();
      setMessage('Готово');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div className="page-heading">
        <div>
          <span className="eyebrow">ВАШЕ РАБОЧЕЕ ПРОСТРАНСТВО</span>
          <h1>Настройки</h1>
          <p>Кафе, команда и связь с кассой.</p>
        </div>
      </div>
      {error && (
        <div role="alert" className="alert error">
          {error}
        </div>
      )}
      {message && <div className="alert success">{message}</div>}
      <div className="settings-grid">
        <PasswordForm />
        <form
          className="panel settings-card"
          onSubmit={(e) => {
            e.preventDefault();
            action('/cafe', { name, timezone: zone }, 'PATCH');
          }}
        >
          <h2>Кофейня</h2>
          <label className="field">
            Название
            <input required value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="field">
            Часовой пояс
            <input required value={zone} onChange={(e) => setZone(e.target.value)} />
          </label>
          <Button disabled={busy}>Сохранить</Button>
        </form>
        <section className="panel settings-card">
          <h2>Интеграция Aqsi</h2>
          <p className="muted">
            {me.sync.connected
              ? 'Касса подключена. Товары и чеки загружаются автоматически каждую минуту.'
              : 'Подключение для этого кафе пока не настроено.'}
          </p>
          <div className="history-line">
            <span>Статус</span>
            <strong>{me.sync.connected ? 'Подключено' : 'Не подключено'}</strong>
          </div>
          {me.sync.devices.map((serial: string) => (
            <div className="history-line" key={serial}>
              <span>Касса</span>
              <strong>{serial}</strong>
            </div>
          ))}
          <div className="history-line">
            <span>Последнее обновление</span>
            <strong>
              {me.sync.lastSync
                ? DateTime.fromISO(me.sync.lastSync).setZone(zone).toFormat('dd.MM.yyyy HH:mm')
                : 'Ещё не завершено'}
            </strong>
          </div>
          <p className="muted">Ключ уже сохранён на сервере. Вводить его здесь не нужно.</p>
          <Button disabled={busy || !me.sync.connected} onClick={() => action('/sync', {})}>
            {busy ? 'Обновляем…' : 'Обновить товары и чеки'}
          </Button>
          {me.sync.error && <p className="error">{me.sync.error}</p>}
        </section>
        <section className="panel settings-card">
          <h2>Команда кафе</h2>
          <label className="field">
            Поиск по почте
            <input value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
          <div className="form-grid">
            <label className="field">
              Дата создания с
              <input type="date" value={teamFrom} onChange={(e) => setTeamFrom(e.target.value)} />
            </label>
            <label className="field">
              По
              <input type="date" value={teamTo} onChange={(e) => setTeamTo(e.target.value)} />
            </label>
          </div>
          <Button
            variant="ghost"
            onClick={() => {
              setQ('');
              setTeamFrom('');
              setTeamTo('');
            }}
          >
            Сбросить фильтры
          </Button>
          {users.map((u) => (
            <div className="history-line" key={u.id}>
              <span>{u.email}</span>
              <span className="badge posted">Полный доступ</span>
            </div>
          ))}
          {me.emailEnabled ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                action('/invite', { email });
              }}
            >
              <label className="field">
                Пригласить сотрудника
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </label>
              <Button disabled={busy} variant="outline">
                Отправить приглашение
              </Button>
            </form>
          ) : (
            <p className="muted">Приглашения по почте пока отключены.</p>
          )}
        </section>
        <form
          className="panel settings-card"
          onSubmit={(e) => {
            e.preventDefault();
            action('/sync', {
              from: DateTime.fromISO(from, { zone }).startOf('day').toUTC().toISO(),
              to: DateTime.fromISO(to, { zone }).plus({ days: 1 }).startOf('day').toUTC().toISO(),
            });
          }}
        >
          <h2>Сверка старых чеков</h2>
          {maintenance && (
            <div className={'alert ' + (maintenance.backupStale ? 'warning' : 'success')}>
              Резервная копия:{' '}
              {maintenance.latestBackup
                ? DateTime.fromISO(maintenance.latestBackup)
                    .setZone(zone)
                    .toFormat('dd.MM.yyyy HH:mm')
                : 'ещё не создана'}
              <br />
              Свободно на диске:{' '}
              {maintenance.freeBytes === null
                ? 'неизвестно'
                : (maintenance.freeBytes / 1024 ** 3).toFixed(1) + ' ГБ'}
            </div>
          )}
          <p className="muted">
            Последние семь дней проверяются автоматически каждую минуту. Здесь можно загрузить
            другой период.
          </p>
          <label className="field">
            С<input type="date" required value={from} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label className="field">
            По
            <input type="date" required value={to} onChange={(e) => setTo(e.target.value)} />
          </label>
          <Button variant="outline" disabled={busy}>
            Загрузить период
          </Button>
        </form>
      </div>
    </>
  );
}
