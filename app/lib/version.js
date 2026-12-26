// @ts-check
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

export function readVersion(projectRoot) {
  let version = '0.0.0';
  let commit = null;
  try {
    const raw = fs.readFileSync(path.join(projectRoot, 'VERSION'), 'utf8').trim();
    if (raw) version = raw;
  } catch { /* ignore */ }
  try {
    commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: projectRoot, encoding: 'utf8' }).trim() || null;
  } catch { /* ignore */ }
  return { version, commit };
}
