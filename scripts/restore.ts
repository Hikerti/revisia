import 'dotenv/config';
import Database from 'better-sqlite3';
import { copyFileSync, existsSync } from 'node:fs';
const source = process.argv[2],
  target = process.env.DATABASE_PATH || './data/gr-coffee.sqlite';
if (!source || !process.argv.includes('--server-stopped'))
  throw new Error('Остановите сервер, затем: npm run restore -- путь-к-копии --server-stopped');
const check = new Database(source, { readonly: true });
if (check.pragma('integrity_check', { simple: true }) !== 'ok')
  throw new Error('Повреждённая копия');
check.close();
if (existsSync(target)) copyFileSync(target, `${target}.before-restore`);
copyFileSync(source, target);
console.log('Копия восстановлена');
