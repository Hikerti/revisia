import 'dotenv/config';
import Database from 'better-sqlite3';
import { openDb, backup } from './db.js';
import { createApp } from './app.js';
import { mkdirSync, existsSync, statfsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { validateProduction } from './runtime.js';
const path = process.env.DATABASE_PATH || './data/gr-coffee.sqlite';
mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
const backupFolder = join(dirname(path), 'backups');
if (existsSync(path)) {
  const previous = new Database(path);
  try {
    await backup(previous, backupFolder);
  } finally {
    previous.close();
  }
}
const db = openDb(path);
await validateProduction(db);
const { app, service } = createApp(db);
const host = process.env.HOST || (process.env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1');
const server = app.listen(Number(process.env.PORT || 3001), host, () =>
  console.log('GR кофе: server ready'),
);
let syncing = false,
  stopping = false;
let tickJob: Promise<void> = Promise.resolve();
const tick = () => {
  if (syncing || stopping) return;
  syncing = true;
  tickJob = service
    .tick()
    .catch(() => console.error('Sync scheduler failed; will retry'))
    .finally(() => {
      syncing = false;
    });
};
const timer = setInterval(tick, 60000);
tick();
let backupJob: Promise<unknown> = Promise.resolve();
const maintain = () => {
  backupJob = backupJob
    .then(() => backup(db, backupFolder))
    .catch(() => console.error('Backup failed'));
  try {
    const fs = statfsSync(dirname(path));
    if (fs.bavail * fs.bsize < 100 * 1024 * 1024) console.error('Storage below 100 MB');
    db.prepare('DELETE FROM sessions WHERE expires<?').run(new Date().toISOString());
    db.prepare('DELETE FROM tokens WHERE expires<?').run(new Date().toISOString());
  } catch {
    console.error('Maintenance failed; inspect storage');
  }
};
const daily = setInterval(maintain, 86400000);
for (const signal of ['SIGINT', 'SIGTERM'])
  process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    app.locals.draining = true;
    clearInterval(timer);
    clearInterval(daily);
    const timeout = setTimeout(() => process.exit(1), 30000);
    timeout.unref();
    void Promise.all([
      new Promise<void>((resolve) => server.close(() => resolve())),
      service.drain(),
      tickJob,
      backupJob,
    ])
      .then(() => {
        db.close();
        clearTimeout(timeout);
        process.exit(0);
      })
      .catch(() => process.exit(1));
  });
