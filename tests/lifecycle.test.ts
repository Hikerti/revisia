import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openDb, save, all } from '../server/db.js';

test('server starts, backs up before migration, shuts down cleanly and preserves data', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'gr-lifecycle-'));
  const path = join(dir, 'app.sqlite');
  const seed = openDb(path);
  seed
    .prepare('INSERT INTO cafes(id,name,created_at) VALUES(?,?,?)')
    .run('a', 'Кафе', new Date().toISOString());
  save(seed, 'a', 'ingredients', { name: 'Сохранённый кофе' });
  seed.close();
  const child = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
    env: { ...process.env, NODE_ENV: 'test', PORT: '0', HOST: '127.0.0.1', DATABASE_PATH: path },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  try {
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Server startup timed out')), 10000);
      child.stdout.on('data', (data) => {
        if (String(data).includes('server ready')) {
          clearTimeout(timeout);
          resolve();
        }
      });
      child.once('exit', (code) => {
        clearTimeout(timeout);
        reject(new Error('Server exited ' + code));
      });
    });
    const exited = once(child, 'exit');
    child.kill('SIGTERM');
    const [code] = await exited;
    assert.equal(code, 0);
    const db = openDb(path);
    assert.equal(all(db, 'a')[0].data.name, 'Сохранённый кофе');
    db.close();
    const copies = readdirSync(join(dir, 'backups'));
    assert.equal(copies.length, 1);
    const restored = openDb(join(dir, 'backups', copies[0]));
    assert.equal(all(restored, 'a')[0].data.name, 'Сохранённый кофе');
    assert.equal(restored.pragma('integrity_check', { simple: true }), 'ok');
    restored.close();
  } finally {
    if (child.exitCode === null) {
      const stopped = once(child, 'exit');
      child.kill('SIGKILL');
      await stopped;
    }
    rmSync(dir, { recursive: true, force: true });
  }
});
