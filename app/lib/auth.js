// @ts-check
import crypto from 'node:crypto';

function sha256(value) {
  return crypto.createHash('sha256').update(String(value), 'utf8').digest();
}

export function verifyPassword(input, expected) {
  if (typeof input !== 'string' || typeof expected !== 'string') return false;
  if (!input || !expected) return false;
  // Compare fixed-size digests only (no plaintext length oracle).
  const a = sha256(input);
  const b = sha256(expected);
  return crypto.timingSafeEqual(a, b);
}

export function signSession(secret, { ttlMs = 12 * 60 * 60 * 1000, now = Date.now() } = {}) {
  const payload = Buffer.from(JSON.stringify({ sub: 'host', iat: Math.floor(now / 1000), exp: Math.floor((now + ttlMs) / 1000) })).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifySession(token, secret, now = Date.now()) {
  if (typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  if (!payload || !sig) return false;
  const expected = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) return false;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (data.sub !== 'host') return false;
    if (typeof data.exp !== 'number' || data.exp * 1000 <= now) return false;
    return true;
  } catch {
    return false;
  }
}

export function newOwnerId() {
  return crypto.randomBytes(16).toString('base64url');
}

export function signOwner(secret, ownerId, { ttlMs = 30 * 24 * 60 * 60 * 1000, now = Date.now() } = {}) {
  const payload = Buffer.from(JSON.stringify({
    sub: 'owner',
    oid: String(ownerId),
    iat: Math.floor(now / 1000),
    exp: Math.floor((now + ttlMs) / 1000),
  })).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyOwner(token, secret, now = Date.now()) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  if (!payload || !sig) return null;
  const expected = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (data.sub !== 'owner') return null;
    if (typeof data.oid !== 'string' || !data.oid) return null;
    if (typeof data.exp !== 'number' || data.exp * 1000 <= now) return null;
    return { ownerId: data.oid, exp: data.exp };
  } catch {
    return null;
  }
}

export function parseCookies(header) {
  const out = {};
  if (typeof header !== 'string') return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

export class LoginRateLimiter {
  constructor({ max = 20, windowMs = 5 * 60 * 1000, globalMax = 120, now = () => Date.now() } = {}) {
    this.max = max;
    this.windowMs = windowMs;
    this.globalMax = globalMax;
    this.now = now;
    this.attempts = new Map();
  }

  _prune(list, t) {
    return list.filter((ts) => t - ts < this.windowMs);
  }

  consume(key) {
    const t = this.now();
    const k = String(key || 'local');
    const list = this._prune(this.attempts.get(k) || [], t);
    const global = this._prune(this.attempts.get('__global__') || [], t);
    if (global.length >= this.globalMax) {
      this.attempts.set('__global__', global);
      return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((global[0] + this.windowMs - t) / 1000)) };
    }
    if (list.length >= this.max) {
      this.attempts.set(k, list);
      return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((list[0] + this.windowMs - t) / 1000)) };
    }
    list.push(t);
    global.push(t);
    this.attempts.set(k, list);
    this.attempts.set('__global__', global);
    return { allowed: true };
  }

  reset(key) {
    this.attempts.delete(String(key || 'local'));
  }
}
