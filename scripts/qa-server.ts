import { openDb } from '../server/db.js';
import { createApp } from '../server/app.js';
import { setConfig } from '../server/aqsi.js';
if (!process.env.QA_DATABASE) throw new Error('QA_DATABASE is required');
const db = openDb(process.env.QA_DATABASE);
const { app } = createApp(db, {
  sync: async (cafe, _from, to) => {
    setConfig(db, cafe, { syncedThrough: to || new Date().toISOString() });
    return { count: 0 };
  },
});
const server = app.listen(3101, '127.0.0.1', () => console.log('QA_READY'));
process.on('SIGTERM', () =>
  server.close(() => {
    db.close();
    process.exit(0);
  }),
);
