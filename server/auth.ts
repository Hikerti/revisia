import {
  randomBytes,
  randomUUID,
  createHash,
  scrypt as scryptCallback,
  timingSafeEqual,
  createCipheriv,
  createDecipheriv,
} from 'node:crypto';
import { promisify } from 'node:util';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import nodemailer from 'nodemailer';
import type { DB } from './db.js';
const scrypt = promisify(scryptCallback);
export const digest = (s: string) => createHash('sha256').update(s).digest('hex');
export async function passwordHash(password: string) {
  const salt = randomBytes(16).toString('hex');
  const hash = (await scrypt(password, salt, 64)) as Buffer;
  return salt + ':' + hash.toString('hex');
}
export async function verifyPassword(password: string, stored: string) {
  const [salt, hex] = stored.split(':');
  const computed = (await scrypt(password, salt, 64)) as Buffer;
  return timingSafeEqual(computed, Buffer.from(hex, 'hex'));
}
export function token(db: DB, type: string, email: string, cafe: string) {
  const raw = randomBytes(32).toString('hex');
  db.prepare('INSERT INTO tokens VALUES(?,?,?,?,?)').run(
    digest(raw),
    type,
    email,
    cafe,
    new Date(Date.now() + (type === 'invite' ? 7 * 86400000 : 3600000)).toISOString(),
  );
  return raw;
}
export function tokenRow(db: DB, raw: string, type: string): any {
  return db
    .prepare('SELECT * FROM tokens WHERE hash=? AND type=? AND expires>?')
    .get(digest(raw), type, new Date().toISOString());
}
export function consume(db: DB, raw: string) {
  db.prepare('DELETE FROM tokens WHERE hash=?').run(digest(raw));
}
export async function mail(email: string, type: string, raw: string) {
  if (process.env.MAIL_DISABLED === 'true') throw new Error('Отправка почты отключена');
  const url = new URL(process.env.APP_URL || 'http://localhost:5173');
  url.searchParams.set('action', type);
  url.searchParams.set('token', raw);
  const subjects: Record<string, string> = {
    verify: 'Подтвердите почту',
    reset: 'Восстановление доступа',
    invite: 'Приглашение в кафе',
  };
  const message = {
    from: process.env.SMTP_FROM || 'GR кофе <noreply@example.test>',
    to: email,
    subject: `GR кофе: ${subjects[type]}`,
    text: `${subjects[type]}: ${url.toString()}\nЕсли вы не запрашивали это письмо, проигнорируйте его.`,
  };
  if (process.env.SMTP_HOST) {
    await nodemailer
      .createTransport({
        host: process.env.SMTP_HOST,
        port: Number(process.env.SMTP_PORT || 587),
        secure: process.env.SMTP_PORT === '465',
        auth: process.env.SMTP_USER
          ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
          : undefined,
      })
      .sendMail(message);
  } else {
    if (process.env.NODE_ENV === 'production') throw new Error('SMTP не настроен');
    const folder = join(dirname(process.env.DATABASE_PATH || './data/gr.sqlite'), 'mail');
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    writeFileSync(
      join(folder, `${Date.now()}-${randomUUID()}.json`),
      JSON.stringify(message, null, 2),
      { mode: 0o600 },
    );
  }
}
export function encryptionKey() {
  const value = process.env.ENCRYPTION_KEY;
  if (!value)
    throw Object.assign(new Error('На сервере не настроен ENCRYPTION_KEY'), { status: 503 });
  const key = Buffer.from(value, 'base64');
  if (key.length !== 32) throw new Error('ENCRYPTION_KEY должен содержать 32 байта в base64');
  return key;
}
export function encrypt(value: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
  return [
    iv.toString('base64'),
    Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]).toString('base64'),
    cipher.getAuthTag().toString('base64'),
  ].join('.');
}
export function decrypt(value: string) {
  const [iv, body, tag] = value.split('.').map((v) => Buffer.from(v, 'base64'));
  const cipher = createDecipheriv('aes-256-gcm', encryptionKey(), iv);
  cipher.setAuthTag(tag);
  return Buffer.concat([cipher.update(body), cipher.final()]).toString('utf8');
}
