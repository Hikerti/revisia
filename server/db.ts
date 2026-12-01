import Database from 'better-sqlite3';
import { mkdirSync, existsSync, readdirSync, unlinkSync, chmodSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Kind, Row } from './model.js';
export function openDb(path = process.env.DATABASE_PATH || './data/gr-coffee.sqlite') {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const db = new Database(path);
  if (path !== ':memory:') chmodSync(path, 0o600);
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations(version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS cafes(id TEXT PRIMARY KEY,name TEXT NOT NULL,timezone TEXT NOT NULL DEFAULT 'Asia/Yekaterinburg',config TEXT NOT NULL DEFAULT '{}',created_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,cafe_id TEXT NOT NULL REFERENCES cafes(id),email TEXT NOT NULL UNIQUE,password TEXT NOT NULL,verified INTEGER NOT NULL DEFAULT 0);
 CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),expires TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS tokens(hash TEXT PRIMARY KEY,type TEXT NOT NULL,email TEXT NOT NULL,cafe_id TEXT REFERENCES cafes(id),expires TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS records(id TEXT PRIMARY KEY,cafe_id TEXT NOT NULL REFERENCES cafes(id),kind TEXT NOT NULL,data TEXT NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS records_cafe_kind ON records(cafe_id,kind);
 CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY,cafe_id TEXT NOT NULL REFERENCES cafes(id),user_id TEXT,action TEXT NOT NULL,record_id TEXT,at TEXT NOT NULL,detail TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS movements(id TEXT PRIMARY KEY,cafe_id TEXT NOT NULL REFERENCES cafes(id),ingredient_id TEXT NOT NULL,source_id TEXT NOT NULL,at TEXT NOT NULL,quantity INTEGER NOT NULL,cost INTEGER,category TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS movements_cafe_date ON movements(cafe_id,at);
 INSERT OR IGNORE INTO schema_migrations VALUES(1,datetime('now'));`);
  if (!(db.pragma('table_info(users)') as any[]).some((c) => c.name === 'created_at')) {
    db.exec("ALTER TABLE users ADD COLUMN created_at TEXT NOT NULL DEFAULT ''");
    db.prepare("UPDATE users SET created_at=? WHERE created_at=''").run(new Date().toISOString());
  }
  db.prepare('INSERT OR IGNORE INTO schema_migrations VALUES(2,?)').run(new Date().toISOString());
  db.exec(
    "CREATE TRIGGER IF NOT EXISTS user_created AFTER INSERT ON users WHEN NEW.created_at='' BEGIN UPDATE users SET created_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=NEW.id; END;",
  );
  db.exec(
    'CREATE TABLE IF NOT EXISTS mutations(cafe_id TEXT NOT NULL REFERENCES cafes(id), key TEXT NOT NULL, record_id TEXT NOT NULL REFERENCES records(id), PRIMARY KEY(cafe_id,key));',
  );
  return db;
}
export type DB = ReturnType<typeof openDb>;
export function all(db: DB, cafe: string, kind?: string): Row[] {
  return (
    kind
      ? db.prepare('SELECT * FROM records WHERE cafe_id=? AND kind=?').all(cafe, kind)
      : db.prepare('SELECT * FROM records WHERE cafe_id=?').all(cafe)
  ).map(decode);
}
function decode(r: any): Row {
  return {
    id: r.id,
    cafeId: r.cafe_id,
    kind: r.kind,
    data: JSON.parse(r.data),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}
export function get(db: DB, cafe: string, id: string): Row | undefined {
  const r = db.prepare('SELECT * FROM records WHERE cafe_id=? AND id=?').get(cafe, id);
  return r ? decode(r) : undefined;
}
export function save(db: DB, cafe: string, kind: Kind, data: any, id: string = randomUUID()): Row {
  const old = get(db, cafe, id);
  const now = new Date(Math.max(Date.now(), old ? Date.parse(old.updatedAt) + 1 : 0)).toISOString();
  // A repeated import must not invalidate an editor when the data did not change.
  if (old && JSON.stringify(old.data) === JSON.stringify(data)) return old;
  if (db.prepare('SELECT id FROM records WHERE id=? AND cafe_id<>?').get(id, cafe))
    throw new Error('ID collision');
  db.prepare(
    'INSERT INTO records VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data,updated_at=excluded.updated_at',
  ).run(id, cafe, kind, JSON.stringify(data), old?.createdAt || now, now);
  return get(db, cafe, id)!;
}
export function audit(
  db: DB,
  cafe: string,
  user: string | null,
  action: string,
  id: string | null,
  detail: any = {},
) {
  db.prepare(
    'INSERT INTO audit(cafe_id,user_id,action,record_id,at,detail) VALUES(?,?,?,?,?,?)',
  ).run(cafe, user, action, id, new Date().toISOString(), JSON.stringify(detail));
}
export async function backup(db: DB, folder: string) {
  mkdirSync(folder, { recursive: true });
  const file = join(folder, `backup-${new Date().toISOString().replace(/[:.]/g, '-')}.sqlite`);
  await db.backup(file);
  chmodSync(file, 0o600);
  const files = readdirSync(folder)
    .filter((x) => /^backup-.*\.sqlite$/.test(x))
    .sort();
  for (const old of files.slice(0, -7)) unlinkSync(join(folder, old));
  return file;
}
export type { Row } from './model.js';
