import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const pub = path.resolve('app/public');

function walk(dir) {
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

test('innerHTML is only used for static constants in shared.js', () => {
  const files = walk(pub).filter((f) => f.endsWith('.js'));
  const offenders = [];
  for (const file of files) {
    const rel = path.relative(pub, file).replaceAll('\\\\', '/');
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
    lines.forEach((line, i) => {
      if (!line.includes('innerHTML')) return;
      // Only shared.js is allowed, and only for ICON/static scene markup.
      const allowed = rel === 'shared.js';
      if (!allowed) offenders.push(`${rel}:${i + 1}: ${line.trim()}`);
    });
  }
  assert.deepEqual(offenders, [], 'innerHTML outside shared.js is forbidden; use DOM APIs or add to allowlist with review');
});

test('no inline event handlers in HTML templates', () => {
  const files = walk(pub).filter((f) => f.endsWith('.html'));
  const offenders = [];
  for (const file of files) {
    const rel = path.relative(pub, file).replaceAll('\\\\', '/');
    const text = fs.readFileSync(file, 'utf8');
    const m = text.match(/\son[a-z]+\s*=\s*"/gi) || [];
    for (const hit of m) offenders.push(`${rel}: ${hit.trim()}`);
  }
  assert.deepEqual(offenders, []);
});
