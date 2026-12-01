import 'dotenv/config';
import { existsSync } from 'node:fs';
import { token } from '../server/auth.js';
import { openDb } from '../server/db.js';

const path = process.env.DATABASE_PATH || './data/gr-coffee.sqlite';
if (process.env.MAIL_DISABLED !== 'true' || !existsSync(path))
  throw new Error('Для установки нужна подготовленная база с отключённой почтой');

const db = openDb(path);
try {
  const code = db
    .transaction(() => {
      const cafes = db.prepare('SELECT id FROM cafes LIMIT 2').all() as { id: string }[];
      if (cafes.length !== 1 || db.prepare('SELECT 1 FROM users LIMIT 1').get())
        throw new Error('Код можно выпустить для базы с одним кафе без пользователей');
      db.prepare("DELETE FROM tokens WHERE type='setup'").run();
      return token(db, 'setup', '', cafes[0].id);
    })
    .immediate();
  process.stdout.write(`${code}\n`);
} finally {
  db.close();
}
