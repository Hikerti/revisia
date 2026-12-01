import 'dotenv/config';
import { openDb, backup } from '../server/db.js';
import { dirname, join } from 'node:path';
const path = process.env.DATABASE_PATH || './data/gr-coffee.sqlite';
const db = openDb(path);
console.log(await backup(db, join(dirname(path), 'backups')));
db.close();
