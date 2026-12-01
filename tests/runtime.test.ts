import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { audit, openDb } from '../server/db.js';
import { passwordHash } from '../server/auth.js';
import { validateProduction } from '../server/runtime.js';
test('production requires HTTPS, SMTP, encryption and replacement of the initial password', async () => {
  const db = openDb(':memory:');
  const previous = process.env.ENCRYPTION_KEY;
  try {
    await validateProduction(db, { NODE_ENV: 'development' });
    await assert.rejects(
      validateProduction(db, { NODE_ENV: 'production', APP_URL: 'http://localhost' }),
      /HTTPS/,
    );
    const env = {
      NODE_ENV: 'production',
      APP_URL: 'https://example.test',
      SMTP_HOST: 'smtp.example.test',
      SMTP_FROM: 'hello@example.test',
    };
    await assert.rejects(validateProduction(db, { ...env, SMTP_HOST: '' }), /SMTP/);
    delete process.env.ENCRYPTION_KEY;
    await assert.rejects(validateProduction(db, env), /ENCRYPTION_KEY/);
    process.env.ENCRYPTION_KEY = randomBytes(32).toString('base64');
    db.prepare('INSERT INTO cafes(id,name,created_at) VALUES(?,?,?)').run(
      'a',
      'Кафе',
      new Date().toISOString(),
    );
    db.prepare('INSERT INTO users(id,cafe_id,email,password,verified) VALUES(?,?,?,?,1)').run(
      'u',
      'a',
      'demo@gr.local',
      await passwordHash('InitialTestPassword!'),
    );
    await assert.rejects(validateProduction(db, env), /initial account password/);
    db.prepare('UPDATE users SET password=?').run(await passwordHash('ChangedSecret123!'));
    audit(db, 'a', 'u', 'password-change', null);
    await validateProduction(db, env);
    await validateProduction(db, { ...env, MAIL_DISABLED: 'true', SMTP_HOST: '', SMTP_FROM: '' });
  } finally {
    db.close();
    if (previous === undefined) delete process.env.ENCRYPTION_KEY;
    else process.env.ENCRYPTION_KEY = previous;
  }
});
