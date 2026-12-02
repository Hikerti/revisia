import express from 'express';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { DateTime } from 'luxon';
import { randomBytes, randomUUID } from 'node:crypto';
import { resolve, dirname, join } from 'node:path';
import { readdirSync, statSync, statfsSync, existsSync } from 'node:fs';
import { all, get, save, audit, type DB } from './db.js';
import { kinds, schemas, fail, timezone, ingredientUnit } from './model.js';
import { ledger, rebuild, report, productCost, period } from './accounting.js';
import { digest, passwordHash, verifyPassword, token, tokenRow, consume, mail } from './auth.js';
import { config, syncService } from './aqsi.js';
import { convertIngredientUnit } from './ingredients.js';
const credentials = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email()),
  password: z.string().min(10, 'Минимум 10 символов').max(128),
});
export function createApp(
  db: DB,
  options: { sync?: (cafe: string, from?: string, to?: string) => Promise<any> } = {},
) {
  const app = express();
  const emailEnabled = process.env.MAIL_DISABLED !== 'true';
  if (process.env.TRUST_PROXY === '1') app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(
    helmet({ contentSecurityPolicy: process.env.NODE_ENV === 'production' ? undefined : false }),
  );
  app.use(express.json({ limit: '1mb' }));
  const service = syncService(db);
  const sync = options.sync || service.sync.bind(service);
  app.use('/api', (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    const origin = req.headers.origin;
    if (
      !['GET', 'HEAD', 'OPTIONS'].includes(req.method) &&
      origin &&
      origin !== new URL(process.env.APP_URL || 'http://localhost:5173').origin
    )
      return res.status(403).json({ error: 'Недопустимый источник запроса' });
    next();
  });
  app.get('/health', (_req, res) => {
    try {
      if (app.locals.draining) return res.status(503).json({ ok: false });
      db.prepare('SELECT 1').get();
      res.json({ ok: true });
    } catch {
      res.status(503).json({ ok: false });
    }
  });
  app.use(
    '/api/v1/auth',
    rateLimit({
      windowMs: 15 * 60000,
      limit: 30,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      message: { error: 'Слишком много запросов. Попробуйте позже.' },
    }),
  );
  const canSetUp = () => !emailEnabled && !db.prepare('SELECT 1 FROM users LIMIT 1').get();
  app.get('/api/v1/capabilities', (_req, res) => {
    const setupEnabled =
      canSetUp() &&
      !!db
        .prepare(
          "SELECT 1 FROM tokens WHERE type='setup' AND cafe_id IS NOT NULL AND expires>? LIMIT 1",
        )
        .get(new Date().toISOString());
    res.json({ emailEnabled, setupEnabled });
  });
  app.use('/api/v1', (req, res, next) => {
    if (
      !emailEnabled &&
      [
        '/auth/register',
        '/auth/verify',
        '/auth/request-verify',
        '/auth/request-reset',
        '/auth/reset',
        '/auth/accept-invite',
        '/invite',
      ].includes(req.path)
    )
      return res
        .status(403)
        .json({ error: 'Регистрация, приглашения и восстановление по почте пока отключены.' });
    next();
  });
  const session = (user: any, res: any) => {
    const raw = randomBytes(32).toString('hex');
    db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(
      digest(raw),
      user.id,
      new Date(Date.now() + 7 * 86400000).toISOString(),
    );
    res.cookie('gr_session', raw, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 7 * 86400000,
      path: '/',
    });
  };
  app.post('/api/v1/auth/setup', async (req, res) => {
    const p = credentials
      .extend({
        token: z
          .string()
          .trim()
          .regex(/^[a-f0-9]{64}$/, 'Введите код установки'),
      })
      .refine((value) => value.email !== 'demo@gr.local', {
        path: ['email'],
        message: 'Укажите свой адрес почты',
      })
      .parse(req.body);
    const setupCafe = () => {
      const cafe = canSetUp() && tokenRow(db, p.token, 'setup')?.cafe_id;
      if (!cafe) fail('Код установки недействителен или уже использован', 403);
      return cafe;
    };
    setupCafe();
    const hash = await passwordHash(p.password);
    const id = randomUUID();
    db.transaction(() => {
      const cafe = setupCafe();
      db.prepare('INSERT INTO users(id,cafe_id,email,password,verified) VALUES(?,?,?,?,1)').run(
        id,
        cafe,
        p.email,
        hash,
      );
      db.prepare("DELETE FROM tokens WHERE type='setup'").run();
      audit(db, cafe, id, 'owner-setup', null);
    }).immediate();
    session({ id }, res);
    res.status(201).json({ ok: true });
  });
  app.post('/api/v1/auth/register', async (req, res) => {
    const p = credentials.extend({ cafeName: z.string().trim().min(1).max(120) }).parse(req.body);
    if (db.prepare('SELECT id FROM users WHERE email=?').get(p.email))
      fail('Адрес уже зарегистрирован. Войдите или восстановите доступ.', 409);
    const cafe = randomUUID(),
      user = randomUUID(),
      hash = await passwordHash(p.password);
    db.transaction(() => {
      db.prepare('INSERT INTO cafes(id,name,created_at) VALUES(?,?,?)').run(
        cafe,
        p.cafeName,
        new Date().toISOString(),
      );
      db.prepare('INSERT INTO users(id,cafe_id,email,password,verified) VALUES(?,?,?,?,0)').run(
        user,
        cafe,
        p.email,
        hash,
      );
    })();
    await mail(p.email, 'verify', token(db, 'verify', p.email, cafe));
    res.status(201).json({
      message: 'Письмо подтверждения отправлено. Перейдите по ссылке из письма.',
    });
  });
  app.post('/api/v1/auth/login', async (req, res) => {
    const p = credentials.parse(req.body);
    const u = db.prepare('SELECT * FROM users WHERE email=?').get(p.email) as any;
    if (!u || !(await verifyPassword(p.password, u.password)))
      fail('Неверная почта или пароль', 401);
    if (!u.verified) fail('Сначала подтвердите почту', 403);
    session(u, res);
    res.json({ ok: true });
  });
  app.post('/api/v1/auth/verify', (req, res) => {
    const p = z.object({ token: z.string() }).parse(req.body);
    const t = tokenRow(db, p.token, 'verify');
    if (!t) fail('Ссылка недействительна или устарела');
    db.transaction(() => {
      db.prepare('UPDATE users SET verified=1 WHERE email=?').run(t.email);
      consume(db, p.token);
    })();
    res.json({ ok: true });
  });
  for (const type of ['reset', 'verify'])
    app.post(`/api/v1/auth/request-${type}`, async (req, res) => {
      const p = z
        .object({ email: z.string().trim().toLowerCase().pipe(z.email()) })
        .parse(req.body);
      const u = db.prepare('SELECT * FROM users WHERE email=?').get(p.email) as any;
      if (u && (type === 'reset' || !u.verified))
        await mail(u.email, type, token(db, type, u.email, u.cafe_id));
      res.json({ message: 'Если адрес зарегистрирован, письмо отправлено.' });
    });
  app.post('/api/v1/auth/reset', async (req, res) => {
    const p = z
      .object({ token: z.string(), password: z.string().min(10).max(128) })
      .parse(req.body);
    const hash = await passwordHash(p.password);
    db.transaction(() => {
      const t = tokenRow(db, p.token, 'reset');
      if (!t) fail('Ссылка недействительна или устарела');
      const u = db.prepare('SELECT id FROM users WHERE email=?').get(t.email) as any;
      db.prepare('UPDATE users SET password=? WHERE id=?').run(hash, u.id);
      db.prepare('DELETE FROM sessions WHERE user_id=?').run(u.id);
      db.prepare('DELETE FROM tokens WHERE email=? AND type=?').run(t.email, 'reset');
      audit(db, t.cafe_id, u.id, 'password-change', null);
    })();
    res.json({ ok: true });
  });
  app.post('/api/v1/auth/accept-invite', async (req, res) => {
    const p = z
      .object({ token: z.string(), password: z.string().min(10).max(128) })
      .parse(req.body);
    const hash = await passwordHash(p.password);
    db.transaction(() => {
      const t = tokenRow(db, p.token, 'invite');
      if (!t) fail('Приглашение недействительно');
      if (db.prepare('SELECT id FROM users WHERE email=?').get(t.email))
        fail('Этот аккаунт уже состоит в кафе', 409);
      db.prepare('INSERT INTO users(id,cafe_id,email,password,verified) VALUES(?,?,?,?,1)').run(
        randomUUID(),
        t.cafe_id,
        t.email,
        hash,
      );
      consume(db, p.token);
    })();
    res.json({ ok: true });
  });
  app.use('/api/v1', (req: any, res, next) => {
    const raw = req.headers.cookie
      ?.split(';')
      .map((v: string) => v.trim())
      .find((v: string) => v.startsWith('gr_session='))
      ?.slice(11);
    const user =
      raw &&
      db
        .prepare(
          'SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>?',
        )
        .get(digest(raw), new Date().toISOString());
    if (!user) return res.status(401).json({ error: 'Войдите в приложение' });
    req.user = user;
    next();
  });
  app.post(
    '/api/v1/account/password',
    rateLimit({
      windowMs: 15 * 60000,
      limit: 10,
      message: { error: 'Слишком много попыток. Попробуйте позже.' },
    }),
    async (req: any, res) => {
      const p = z
        .object({
          currentPassword: z.string().min(1).max(128),
          newPassword: z.string().min(10, 'Минимум 10 символов').max(128),
        })
        .parse(req.body);
      if (!(await verifyPassword(p.currentPassword, req.user.password)))
        fail('Неверный текущий пароль', 400);
      if (p.currentPassword === p.newPassword) fail('Новый пароль должен отличаться от текущего');
      const hash = await passwordHash(p.newPassword);
      db.transaction(() => {
        const current = db.prepare('SELECT password FROM users WHERE id=?').get(req.user.id) as any;
        if (current.password !== req.user.password) fail('Пароль уже изменён. Войдите снова.', 409);
        db.prepare('UPDATE users SET password=? WHERE id=?').run(hash, req.user.id);
        db.prepare('DELETE FROM sessions WHERE user_id=?').run(req.user.id);
        db.prepare('DELETE FROM tokens WHERE email=? AND type=?').run(req.user.email, 'reset');
        session(req.user, res);
        audit(db, req.user.cafe_id, req.user.id, 'password-change', null);
      })();
      res.json({ ok: true });
    },
  );
  app.post('/api/v1/auth/logout', (req: any, res) => {
    const raw = req.headers.cookie
      ?.split(';')
      .map((v: string) => v.trim())
      .find((v: string) => v.startsWith('gr_session='))
      ?.slice(11);
    if (raw) db.prepare('DELETE FROM sessions WHERE token=?').run(digest(raw));
    res.clearCookie('gr_session', { path: '/' });
    res.json({ ok: true });
  });
  app.get('/api/v1/me', (req: any, res) => {
    const cafe = db
      .prepare('SELECT id,name,timezone,created_at FROM cafes WHERE id=?')
      .get(req.user.cafe_id);
    const cfg = config(db, req.user.cafe_id);
    res.json({
      user: { id: req.user.id, email: req.user.email },
      cafe,
      sync: {
        connected: !!cfg.key && !!cfg.devices?.length,
        managed: !!cfg.managed,
        devices: cfg.devices || [],
        lastSync: cfg.lastSync,
        error: cfg.error,
        state: cfg.syncState,
      },
      emailEnabled,
      development: process.env.NODE_ENV !== 'production',
    });
  });
  app.patch('/api/v1/cafe', (req: any, res) => {
    const p = z
      .object({
        name: z.string().trim().min(1).max(120),
        timezone: z.string().refine(timezone, 'Некорректный часовой пояс'),
      })
      .parse(req.body);
    db.prepare('UPDATE cafes SET name=?,timezone=? WHERE id=?').run(
      p.name,
      p.timezone,
      req.user.cafe_id,
    );
    res.json({ ok: true });
  });
  app.get('/api/v1/users', (req: any, res) => {
    let rows = db
      .prepare('SELECT id,email,created_at FROM users WHERE cafe_id=?')
      .all(req.user.cafe_id) as any[];
    const q = String(req.query.q || '').toLocaleLowerCase('ru');
    rows = rows.filter((r) => r.email.includes(q));
    const cafe = db.prepare('SELECT timezone FROM cafes WHERE id=?').get(req.user.cafe_id) as any;
    if (req.query.from || req.query.to) {
      const p = period(
        { from: req.query.from || '1970-01-01', to: req.query.to || '2100-01-01' },
        cafe.timezone,
      );
      rows = rows.filter(
        (r) =>
          Date.parse(r.created_at) >= Date.parse(p.from) &&
          Date.parse(r.created_at) < Date.parse(p.to),
      );
    }
    res.json({ rows, total: rows.length });
  });
  app.post('/api/v1/invite', rateLimit({ windowMs: 3600000, limit: 10 }), async (req: any, res) => {
    const p = z.object({ email: z.string().trim().toLowerCase().pipe(z.email()) }).parse(req.body);
    if (db.prepare('SELECT id FROM users WHERE email=?').get(p.email))
      fail('Пользователь уже зарегистрирован', 409);
    await mail(p.email, 'invite', token(db, 'invite', p.email, req.user.cafe_id));
    res.json({ ok: true });
  });
  app.post('/api/v1/connection', (_req, res) => {
    res
      .status(409)
      .json({ error: 'Подключение Aqsi настроено на сервере. Ручная замена ключа отключена.' });
  });
  app.post('/api/v1/sync', async (req: any, res) => {
    const p = z
      .object({
        from: z.iso.datetime({ offset: true }).optional(),
        to: z.iso.datetime({ offset: true }).optional(),
      })
      .parse(req.body || {});
    if (p.from && p.to && Date.parse(p.from) >= Date.parse(p.to)) fail('Некорректный период');
    res.json(await sync(req.user.cafe_id, p.from, p.to));
  });
  app.get('/api/v1/report', (req: any, res) => {
    const cafe = db.prepare('SELECT timezone FROM cafes WHERE id=?').get(req.user.cafe_id) as any;
    const p = period(req.query, cafe.timezone);
    res.json(report(all(db, req.user.cafe_id), p.from, p.to, cafe.timezone));
  });
  app.get('/api/v1/maintenance', (req: any, res) => {
    const folder = dirname(process.env.DATABASE_PATH || './data/gr-coffee.sqlite'),
      backups = join(folder, 'backups');
    let latestBackup: string | null = null;
    let freeBytes: number | null = null;
    try {
      const files = existsSync(backups)
        ? readdirSync(backups)
            .filter((f) => f.endsWith('.sqlite'))
            .sort()
        : [];
      latestBackup = files.length
        ? statSync(join(backups, files.at(-1)!)).mtime.toISOString()
        : null;
      const fs = statfsSync(folder);
      freeBytes = fs.bavail * fs.bsize;
    } catch {}
    res.json({
      latestBackup,
      freeBytes,
      backupStale: !latestBackup || Date.now() - Date.parse(latestBackup) > 26 * 3600000,
    });
  });
  app.get('/api/v1/lookup', (req: any, res) =>
    res.json({
      rows: all(db, req.user.cafe_id).filter((r) =>
        ['ingredients', 'products', 'employees'].includes(r.kind),
      ),
    }),
  );
  app.get('/api/v1/inventory-preview', (req: any, res) => {
    const p = z
      .object({ at: z.iso.datetime({ offset: true }), exclude: z.string().optional() })
      .parse(req.query);
    const rows = all(db, req.user.cafe_id).filter(
      (r) => r.id !== p.exclude && (!r.data.at || Date.parse(r.data.at) <= Date.parse(p.at)),
    );
    const l = ledger(rows);
    res.json({ balances: l.balances });
  });
  app.get('/api/v1/movements', (req: any, res) => {
    const rows = ledger(all(db, req.user.cafe_id)).movements;
    res.json({ rows });
  });
  app.get('/api/v1/records/:kind', (req: any, res) => {
    const kind = req.params.kind;
    if (!kinds.includes(kind)) fail('Раздел не найден', 404);
    const cafe = db.prepare('SELECT timezone FROM cafes WHERE id=?').get(req.user.cafe_id) as any;
    let rows = all(db, req.user.cafe_id, kind);
    const totalAll = rows.length;
    const q = String(req.query.q || '')
      .trim()
      .toLocaleLowerCase('ru');
    rows = rows.filter((r) =>
      [
        r.data.name,
        r.data.phone,
        r.data.note,
        ...(r.data.lines || []).map((l: any) => l.name || ''),
      ]
        .join(' ')
        .toLocaleLowerCase('ru')
        .includes(q),
    );
    const field = ['createdAt', 'updatedAt'].includes(req.query.dateField)
      ? req.query.dateField
      : ['products', 'ingredients', 'employees', 'expenses'].includes(kind)
        ? 'updatedAt'
        : 'operation';
    const p =
      req.query.from || req.query.to
        ? period(
            { from: req.query.from || '1970-01-01', to: req.query.to || '2100-01-01' },
            cafe.timezone,
          )
        : null;
    if (p)
      rows = rows.filter((r) => {
        const at =
          field === 'operation'
            ? r.data.at || r.data.actualStart || r.data.start || r.createdAt
            : (r as any)[field];
        const end =
          kind === 'shifts' && field === 'operation' ? r.data.actualEnd || r.data.end : at;
        return (
          (kind === 'shifts' && field === 'operation'
            ? Date.parse(end) > Date.parse(p.from)
            : Date.parse(end) >= Date.parse(p.from)) && Date.parse(at) < Date.parse(p.to)
        );
      });
    if (kind === 'ingredients') {
      if (req.query.status !== 'all')
        rows = rows.filter((r) => Boolean(r.data.archived) === (req.query.status === 'archived'));
    } else if (req.query.status)
      rows = rows.filter(
        (r) =>
          r.data.status === req.query.status ||
          (req.query.status === 'review' &&
            (r.data.review || r.data.lines?.some((l: any) => !l.productId))),
      );
    if (req.query.employeeId) rows = rows.filter((r) => r.data.employeeId === req.query.employeeId);
    if (req.query.ingredientId)
      rows = rows.filter((r) =>
        r.data.lines?.some((l: any) => l.ingredientId === req.query.ingredientId),
      );
    if (req.query.productId)
      rows = rows.filter((r) =>
        r.data.lines?.some((l: any) => l.productId === req.query.productId),
      );
    rows.sort(
      (a, b) =>
        Date.parse(b.data.at || b.data.start || b.updatedAt) -
        Date.parse(a.data.at || a.data.start || a.updatedAt),
    );
    const total = rows.length;
    const pagination = z
      .object({
        page: z.coerce.number().int().min(1).max(100000).default(1),
        pageSize: z.coerce.number().int().min(1).max(100).default(20),
      })
      .parse(req.query);
    const page = pagination.page,
      size = pagination.pageSize;
    rows = rows.slice((page - 1) * size, page * size);
    const context = all(db, req.user.cafe_id);
    const month = period({}, cafe.timezone);
    const summary = report(context, month.from, month.to, cafe.timezone);
    const l = ledger(context);
    res.json({
      rows: rows.map((r) => ({
        ...r,
        ...(kind === 'products'
          ? { cost: productCost(r, context, new Date().toISOString(), summary.overheadPerUnit) }
          : {}),
        ...(kind === 'ingredients' ? { balance: (l.balances[r.id] || 0) / 1000 } : {}),
        ...(kind === 'inventories'
          ? { movements: l.movements.filter((m) => m.sourceId === r.id) }
          : {}),
      })),
      total,
      totalAll,
      page,
      pageSize: size,
    });
  });
  app.get('/api/v1/records/:kind/:id', (req: any, res) => {
    const r = get(db, req.user.cafe_id, req.params.id);
    if (!r || r.kind !== req.params.kind) fail('Запись не найдена', 404);
    res.json(r);
  });
  function validate(cafe: string, kind: string, data: any, old?: any) {
    for (const line of data.lines || []) {
      if (!line.ingredientId) continue;
      const ing = get(db, cafe, line.ingredientId);
      if (ing?.kind !== 'ingredients') fail('Ингредиент не найден', 404);
      if (ing.data.unit === 'шт' && line.quantity !== null && !Number.isInteger(line.quantity))
        fail('Штучные позиции должны быть целыми');
    }
    for (const recipe of data.recipes || [])
      for (const line of recipe.lines) {
        const ing = get(db, cafe, line.ingredientId);
        if (ing?.kind !== 'ingredients') fail('Ингредиент не найден', 404);
        if (ing.data.unit === 'шт' && !Number.isInteger(line.quantity))
          fail('Штучные позиции должны быть целыми');
      }
    if (
      data.lines &&
      new Set(data.lines.map((x: any) => x.ingredientId)).size !== data.lines.length
    )
      fail('Позиции не должны повторяться');
    for (const field of ['prices', 'rates', 'amounts', 'recipes'])
      if (old?.data[field]) {
        for (const v of old.data[field])
          if (!data[field]?.some((x: any) => JSON.stringify(x) === JSON.stringify(v)))
            fail('Прошлые версии неизменяемы. Добавьте новую версию.');
        const latestOld = Math.max(...old.data[field].map((x: any) => Date.parse(x.from)));
        for (const v of data[field])
          if (
            !old.data[field].some((x: any) => x.from === v.from) &&
            Date.parse(v.from) <= latestOld
          )
            fail('Новая версия должна быть позже предыдущей');
      }
    if (kind === 'shifts') {
      if (data.status === 'confirmed' && Date.parse(data.actualEnd) > Date.now())
        fail('Нельзя подтвердить ещё не отработанные часы');
      if (get(db, cafe, data.employeeId)?.kind !== 'employees') fail('Сотрудник не найден', 404);
      const a = Date.parse(data.actualStart || data.start),
        b = Date.parse(data.actualEnd || data.end);
      if (
        data.status !== 'cancelled' &&
        all(db, cafe, 'shifts').some(
          (s) =>
            s.id !== old?.id &&
            s.data.status !== 'cancelled' &&
            s.data.employeeId === data.employeeId &&
            Date.parse(s.data.actualStart || s.data.start) < b &&
            Date.parse(s.data.actualEnd || s.data.end) > a,
        )
      )
        fail('Смена пересекается с другой сменой сотрудника', 409);
    }
    if (kind === 'returns') {
      const r = get(db, cafe, data.receiptId);
      if (r?.kind !== 'receipts' || r.data.type !== 2 || r.data.review)
        fail('Выберите обычный чек возврата', 400);
      const allowed: Record<string, number> = {};
      for (const item of r.data.lines) {
        const p = get(db, cafe, item.productId);
        const recipe = p?.data.recipes
          ?.filter((v: any) => Date.parse(v.from) <= Date.parse(r.data.at))
          .sort((a: any, b: any) => Date.parse(b.from) - Date.parse(a.from))[0];
        if (recipe?.lines.length === 1) {
          const line = recipe.lines[0],
            ing = get(db, cafe, line.ingredientId);
          if (ing?.data.unit === 'шт' && line.quantity === 1)
            allowed[line.ingredientId] = (allowed[line.ingredientId] || 0) + item.quantity;
        }
      }
      for (const other of all(db, cafe, 'returns').filter(
        (x) =>
          x.id !== old?.id && x.data.receiptId === data.receiptId && x.data.status === 'posted',
      ))
        for (const line of other.data.lines)
          allowed[line.ingredientId] = (allowed[line.ingredientId] || 0) - line.quantity;
      for (const line of data.lines)
        if (line.quantity > (allowed[line.ingredientId] || 0))
          fail(
            'Вернуть можно только штучный товар из этого чека, не больше возвращённого количества',
          );
    }
    if (kind === 'inventories') {
      if (Date.parse(data.at) > Date.now()) fail('Нельзя пересчитать будущие остатки');
      if (data.status === 'posted' && data.lines.some((x: any) => x.quantity === null))
        fail('Посчитайте все позиции');
      if (data.status === 'posted') {
        const active = all(db, cafe, 'ingredients').filter((r) => !r.data.archived);
        if (active.some((r) => !data.lines.some((l: any) => l.ingredientId === r.id)))
          fail('В пересчёте должны быть все действующие ингредиенты');
        const inv = all(db, cafe, 'inventories').filter(
          (r) => r.id !== old?.id && r.data.status === 'posted',
        );
        if (data.initial && inv.length) fail('Начальная инвентаризация уже существует');
        if (!data.initial && !inv.some((r) => r.data.initial))
          fail('Сначала проведите начальную инвентаризацию');
        if (inv.some((r) => Date.parse(r.data.at) >= Date.parse(data.at)))
          fail('Новый пересчёт должен быть позже предыдущего');
      }
    }
  }
  async function mutate(req: any, res: any) {
    const cafe = req.user.cafe_id,
      kind = req.params.kind;
    if (!schemas[kind]) fail('Этот раздел нельзя изменять напрямую', 400);
    const requestKey = req.get('Idempotency-Key');
    if (requestKey && !/^[a-zA-Z0-9-]{16,80}$/.test(requestKey)) fail('Некорректный ключ запроса');
    if (!req.params.id && requestKey) {
      const prior = db
        .prepare('SELECT record_id FROM mutations WHERE cafe_id=? AND key=?')
        .get(cafe, requestKey) as any;
      if (prior) {
        const record = get(db, cafe, prior.record_id);
        if (record?.kind !== kind) fail('Ключ запроса уже использован', 409);
        return res.json(record);
      }
    }
    const old = req.params.id ? get(db, cafe, req.params.id) : undefined;
    if (req.params.id && (!old || old.kind !== kind)) fail('Запись не найдена', 404);
    const data: any = schemas[kind].parse(req.body);
    const expectedUnits = new Map(
      Object.entries(z.record(z.string(), ingredientUnit).parse(req.body._ingredientUnits ?? {})),
    );
    const checkUnits = () => {
      for (const [id, unit] of expectedUnits)
        if (get(db, cafe, id)?.data.unit !== unit)
          fail(
            'Единица ингредиента изменилась. Откройте запись заново и проверьте количество.',
            409,
          );
    };
    checkUnits();
    if (old && ['posted', 'cancelled'].includes(old.data.status))
      fail('Проведённый документ изменяется через отмену', 409);
    validate(cafe, kind, data, old);
    if (kind === 'inventories' && data.status === 'posted') {
      for (const line of data.lines)
        expectedUnits.set(line.ingredientId, get(db, cafe, line.ingredientId)!.data.unit);
      const before = ledger(all(db, cafe));
      await sync(
        cafe,
        before.start || DateTime.fromISO(data.at).minus({ days: 7 }).toISO()!,
        data.at,
      );
      const cfg = config(db, cafe);
      if (!cfg.syncedThrough || Date.parse(cfg.syncedThrough) < Date.parse(data.at))
        fail('Синхронизация не покрывает момент пересчёта', 409);
      const snapshot = all(db, cafe).filter(
        (r) => !r.data.at || Date.parse(r.data.at) <= Date.parse(data.at),
      );
      const l = ledger(snapshot);
      const review = snapshot.some(
        (r) =>
          r.kind === 'receipts' &&
          r.data.review &&
          (!l.start || Date.parse(r.data.at) >= Date.parse(l.start)),
      );
      if ((l.incomplete.length || review) && !data.initial)
        fail('Есть продажи без рецептов или цен. Исправьте их перед пересчётом', 409);
    }
    const result = db.transaction(() => {
      if (!old && requestKey) {
        const prior = db
          .prepare('SELECT record_id FROM mutations WHERE cafe_id=? AND key=?')
          .get(cafe, requestKey) as any;
        if (prior) return get(db, cafe, prior.record_id)!;
      }
      const current = old && get(db, cafe, old.id);
      if (old && current?.updatedAt !== req.body._updatedAt && req.body._updatedAt !== undefined)
        fail('Запись изменена другим пользователем. Обновите страницу.', 409);
      checkUnits();
      if (current && ['posted', 'cancelled'].includes(current.data.status))
        fail('Документ уже проведён', 409);
      validate(cafe, kind, data, current);
      const updated =
        kind === 'ingredients' && current && current.data.unit !== data.unit
          ? convertIngredientUnit(db, cafe, current, data)
          : data;
      const r = save(
        db,
        cafe,
        kind,
        { ...updated, authorId: old?.data.authorId || req.user.id },
        old?.id,
      );
      if (!old && requestKey)
        db.prepare('INSERT INTO mutations VALUES(?,?,?)').run(cafe, requestKey, r.id);
      rebuild(db, cafe);
      audit(db, cafe, req.user.id, old ? 'update' : 'create', r.id, {
        before: old?.data,
        after: r.data,
      });
      return r;
    })();
    res.status(old ? 200 : 201).json(result);
  }
  app.post('/api/v1/records/:kind', mutate);
  app.put('/api/v1/records/:kind/:id', mutate);
  app.post('/api/v1/records/:kind/:id/cancel', (req: any, res) => {
    const cafe = req.user.cafe_id;
    db.transaction(() => {
      const r = get(db, cafe, req.params.id);
      if (!r || r.kind !== req.params.kind) fail('Не найдено', 404);
      if (!['supplies', 'writeoffs', 'returns', 'inventories', 'shifts'].includes(r.kind))
        fail('Нельзя отменить эту запись');
      if (r.data.status === 'cancelled') return;
      if (
        r.kind === 'inventories' &&
        r.data.status === 'posted' &&
        all(db, cafe, 'inventories').some(
          (x) => x.data.status === 'posted' && Date.parse(x.data.at) > Date.parse(r.data.at),
        )
      )
        fail('Сначала отмените более поздние пересчёты');
      save(db, cafe, r.kind, { ...r.data, status: 'cancelled' }, r.id);
      rebuild(db, cafe);
      audit(db, cafe, req.user.id, 'cancel', r.id);
    })();
    res.json({ ok: true });
  });
  app.post('/api/v1/receipts/:id/map', (req: any, res) => {
    const p = z.object({ positionId: z.string(), productId: z.string() }).parse(req.body);
    const cafe = req.user.cafe_id;
    db.transaction(() => {
      const receipt = get(db, cafe, req.params.id),
        product = get(db, cafe, p.productId);
      if (receipt?.kind !== 'receipts' || product?.kind !== 'products')
        fail('Запись не найдена', 404);
      if (!receipt.data.lines.some((l: any) => l.positionId === p.positionId))
        fail('Позиция не найдена', 404);
      receipt.data.lines = receipt.data.lines.map((l: any) =>
        l.positionId === p.positionId ? { ...l, productId: p.productId } : l,
      );
      save(db, cafe, 'receipts', receipt.data, receipt.id);
      rebuild(db, cafe);
      audit(db, cafe, req.user.id, 'map', receipt.id, p);
    })();
    res.json({ ok: true });
  });
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Метод не найден' }));
  app.use(express.static(resolve('dist')));
  app.get('/{*path}', (_req, res) =>
    res.setHeader('Cache-Control', 'no-cache').sendFile(resolve('dist/index.html')),
  );
  app.use((err: any, _req: any, res: any, _next: any) => {
    if (err instanceof z.ZodError)
      return res.status(400).json({
        error: 'Проверьте поля формы',
        fields: Object.fromEntries(err.issues.map((x) => [x.path.join('.'), x.message])),
      });
    if (err.code === 'SQLITE_CONSTRAINT_UNIQUE')
      return res.status(409).json({ error: 'Запись уже существует' });
    if (!err.status) console.error('Request failed:', err.name, err.code || 'internal');
    res
      .status(err.status || 500)
      .json({ error: err.status ? err.message : 'Ошибка сервера. Попробуйте позже.' });
  });
  return { app, service };
}
