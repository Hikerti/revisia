import type { DB } from './db.js';
import { encryptionKey } from './auth.js';
export async function validateProduction(db: DB, env: NodeJS.ProcessEnv = process.env) {
  if (env.NODE_ENV !== 'production') return;
  if (!env.APP_URL || new URL(env.APP_URL).protocol !== 'https:')
    throw new Error('Production requires an HTTPS APP_URL');
  if (env.MAIL_DISABLED !== 'true' && (!env.SMTP_HOST || !env.SMTP_FROM))
    throw new Error('Production requires SMTP_HOST and SMTP_FROM');
  encryptionKey();
  const demoWithoutPasswordChange = db
    .prepare(`SELECT 1 FROM users u WHERE u.email = ? AND NOT EXISTS (
      SELECT 1 FROM audit a WHERE a.user_id = u.id AND a.cafe_id = u.cafe_id
        AND a.action = 'password-change'
    )`)
    .get('demo@gr.local');
  if (demoWithoutPasswordChange)
    throw new Error('Change the initial account password in Settings before production deployment');
}
