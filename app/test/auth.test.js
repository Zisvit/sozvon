import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyPassword, signSession, verifySession, parseCookies, LoginRateLimiter } from '../lib/auth.js';

test('verifyPassword constant-time equality', () => {
  assert.equal(verifyPassword('correct horse battery', 'correct horse battery'), true);
  assert.equal(verifyPassword('wrong', 'correct horse battery'), false);
  assert.equal(verifyPassword('correct horse batterx', 'correct horse battery'), false);
  assert.equal(verifyPassword('', ''), false);
});

test('signSession and verifySession', () => {
  const secret = 's'.repeat(32);
  const now = 1_700_000_000_000;
  const token = signSession(secret, { ttlMs: 60_000, now });
  assert.equal(verifySession(token, secret, now + 1000), true);
  assert.equal(verifySession(token, secret, now + 60_001), false);
  assert.equal(verifySession(token, 'x'.repeat(32), now + 1000), false);
  assert.equal(verifySession('garbage', secret, now), false);
  assert.equal(verifySession('', secret, now), false);
  const parts = token.split('.');
  const payload = JSON.parse(Buffer.from(parts[0], 'base64url').toString());
  assert.equal(payload.sub, 'host');
  assert.equal(payload.exp - payload.iat, 60);
  const forged = Buffer.from(JSON.stringify({ ...payload, sub: 'guest' })).toString('base64url') + '.' + parts[1];
  assert.equal(verifySession(forged, secret, now + 1000), false);
});

test('parseCookies', () => {
  assert.deepEqual(parseCookies('a=1; vc_host=x.y; b=hello%20world'), { a: '1', vc_host: 'x.y', b: 'hello world' });
  assert.deepEqual(parseCookies(undefined), {});
  assert.deepEqual(parseCookies('invalid; =bad; good=ok'), { good: 'ok' });
});

test('LoginRateLimiter', () => {
  const limiter = new LoginRateLimiter({ max: 2, windowMs: 10_000, now: () => 0 });
  assert.equal(limiter.consume('1.2.3.4').allowed, true);
  assert.equal(limiter.consume('1.2.3.4').allowed, true);
  const blocked = limiter.consume('1.2.3.4');
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSec > 0);
  assert.equal(limiter.consume('5.6.7.8').allowed, true);
  limiter.reset('1.2.3.4');
  assert.equal(limiter.consume('1.2.3.4').allowed, true);
});
