import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '../..');

test('no real secrets in tracked files or git history', () => {
  const envPath = path.join(root, '.env');
  const secrets = {};
  if (fs.existsSync(envPath)) {
    for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*(HOST_PASSWORD|SESSION_SECRET|TURN_SECRET)\s*=\s*(.+?)\s*$/);
      if (m && m[2].length >= 12) secrets[m[1]] = m[2];
    }
  }
  const objects = execFileSync('git', ['rev-list', '--all', '--objects'], { cwd: root, encoding: 'utf8' }).split(/\r?\n/);
  const badPattern = /(ghp_[A-Za-z0-9]{36}|sk-[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----|tskey-auth-[A-Za-z0-9_-]+)/;
  const findings = [];
  for (const row of objects) {
    const parts = row.split(' ');
    if (parts.length < 2) continue;
    const sha = parts[0];
    let text;
    try { text = execFileSync('git', ['cat-file', '-p', sha], { cwd: root, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }); }
    catch { continue; }
    for (const [name, value] of Object.entries(secrets)) {
      if (text.includes(value)) findings.push(`${sha} contains ${name}`);
    }
    if (badPattern.test(text)) findings.push(`${sha} matches secret pattern`);
  }
  assert.deepEqual(findings, []);
});

test('.env is ignored by git', () => {
  const out = execFileSync('git', ['check-ignore', '.env'], { cwd: root, encoding: 'utf8' });
  assert.match(out, /\.env/);
});
