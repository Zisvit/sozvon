import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeBasePath, stripBasePath, buildTurnUrl, loadConfig } from '../lib/config.js';

const ENV = {
  HOST_PASSWORD: 'very-secret-password',
  SESSION_SECRET: 's'.repeat(32),
  TURN_SECRET: 't'.repeat(32),
};

test('normalizeBasePath', () => {
  assert.equal(normalizeBasePath(''), '');
  assert.equal(normalizeBasePath('/'), '');
  assert.equal(normalizeBasePath('call///'), '/call');
  assert.equal(normalizeBasePath('/call/sub/'), '/call/sub');
});

test('stripBasePath', () => {
  assert.equal(stripBasePath('/call', '/call'), '/');
  assert.equal(stripBasePath('/call/host', '/call'), '/host');
  assert.equal(stripBasePath('/call/ws', '/call'), '/ws');
  assert.equal(stripBasePath('/other', '/call'), '/other');
  assert.equal(stripBasePath('/', ''), '/');
});

test('buildTurnUrl', () => {
  assert.equal(buildTurnUrl(''), '');
  assert.equal(buildTurnUrl('serv.tailff5581.ts.net:10000'), 'turns:serv.tailff5581.ts.net:10000?transport=tcp');
  assert.equal(buildTurnUrl('serv.tailff5581.ts.net'), 'turns:serv.tailff5581.ts.net:10000?transport=tcp');
  assert.equal(buildTurnUrl('turns:example.com:443?transport=tcp'), 'turns:example.com:443?transport=tcp');
});

test('loadConfig defaults match spec', () => {
  const c = loadConfig(ENV);
  assert.equal(c.publicUrl, 'https://serv.tailff5581.ts.net:8443');
  assert.equal(c.turnHost, 'serv.tailff5581.ts.net:10000');
  assert.equal(c.turnUrl, 'turns:serv.tailff5581.ts.net:10000?transport=tcp');
  assert.equal(c.basePath, '/call');
  assert.equal(c.maxParticipants, 4);
  assert.equal(c.port, 18090);
  assert.equal(c.host, '127.0.0.1');
  assert.equal(c.cookieSecure, true);
  assert.equal(c.sessionTtlMs, 7 * 24 * 60 * 60 * 1000);
  assert.equal(c.turnTtlSec, 3600);
  assert.equal(loadConfig({ ...ENV, COOKIE_SECURE: 'false' }).cookieSecure, false);
});

test('loadConfig validation', () => {
  assert.throws(() => loadConfig({ ...ENV, HOST_PASSWORD: 'short' }), /HOST_PASSWORD/);
  assert.throws(() => loadConfig({ ...ENV, SESSION_SECRET: 'short' }), /SESSION_SECRET/);
  assert.throws(() => loadConfig({ ...ENV, TURN_SECRET: 'short' }), /TURN_SECRET/);
  assert.throws(() => loadConfig({ ...ENV, MAX_PARTICIPANTS: '51' }), /MAX_PARTICIPANTS/);
  assert.throws(() => loadConfig({ ...ENV, PORT: 'abc' }), /PORT/);
  const noTurn = loadConfig({ HOST_PASSWORD: ENV.HOST_PASSWORD, SESSION_SECRET: ENV.SESSION_SECRET, TURN_HOST: '' });
  assert.equal(noTurn.turnUrl, '');
  assert.equal(noTurn.turnSecret, '');
});
