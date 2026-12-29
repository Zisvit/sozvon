// @ts-check
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

export function readVersion(projectRoot) {
  let version = '0.0.0';
  let commit = null;
  try {
    commit = fs.readFileSync(path.join(projectRoot, 'COMMIT'), 'utf8').trim() || null;
  } catch { /* ignore */ }
  if (!commit) {
    commit = process.env.APP_COMMIT || process.env.SOURCE_COMMIT || process.env.GIT_COMMIT || null;
  }
  try {
    const raw = fs.readFileSync(path.join(projectRoot, 'VERSION'), 'utf8').trim();
    if (raw) version = raw;
  } catch { /* ignore */ }
  if (!commit) {
    try {
      commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: projectRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null;
    } catch { /* ignore */ }
  }
  return { version, commit };
}
