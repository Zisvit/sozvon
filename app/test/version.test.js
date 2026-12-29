import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readVersion } from '../lib/version.js';

test('readVersion prefers COMMIT file over APP_COMMIT env', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-call-version-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, 'VERSION'), '9.9.9\n');
  fs.writeFileSync(path.join(root, 'COMMIT'), 'abc1234\n');
  const prev = process.env.APP_COMMIT;
  process.env.APP_COMMIT = 'stale999';
  t.after(() => {
    if (prev === undefined) delete process.env.APP_COMMIT;
    else process.env.APP_COMMIT = prev;
  });
  const res = readVersion(root);
  assert.equal(res.version, '9.9.9');
  assert.equal(res.commit, 'abc1234');
});

test('readVersion falls back to env when COMMIT file missing or empty', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-call-version-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, 'VERSION'), '1.2.3');
  const prev = process.env.APP_COMMIT;
  process.env.APP_COMMIT = 'envcommit';
  t.after(() => {
    if (prev === undefined) delete process.env.APP_COMMIT;
    else process.env.APP_COMMIT = prev;
  });
  assert.equal(readVersion(root).commit, 'envcommit');
  fs.writeFileSync(path.join(root, 'COMMIT'), '  \n');
  assert.equal(readVersion(root).commit, 'envcommit');
});
