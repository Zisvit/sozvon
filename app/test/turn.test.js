import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { makeTurnCredentials, STUN_URLS, buildIceServers } from '../lib/turn.js';

test('makeTurnCredentials HMAC-SHA1 REST API format', () => {
  const now = 1_700_000_000_000;
  const secret = 't'.repeat(32);
  const c = makeTurnCredentials(secret, 'peer-1', { ttlSec: 3600, now });
  assert.equal(c.username, `${Math.floor(now / 1000) + 3600}:peer-1`);
  const expected = crypto.createHmac('sha1', secret).update(c.username).digest('base64');
  assert.equal(c.password, expected);
  assert.equal(c.ttlSec, 3600);
});

test('buildIceServers with and without TURN', () => {
  const config = { turnUrl: 'turns:serv.tailff5581.ts.net:10000?transport=tcp', turnSecret: 't'.repeat(32) };
  const list = buildIceServers(config, 'host', { now: 1_700_000_000_000 });
  assert.equal(list.length, 2);
  assert.deepEqual(list[0].urls, [...STUN_URLS]);
  assert.deepEqual(list[1].urls, [config.turnUrl]);
  assert.ok(list[1].username.endsWith(':host'));
  assert.ok(list[1].credential);
  assert.deepEqual(buildIceServers({ turnUrl: '', turnSecret: '' }, 'host'), [{ urls: [...STUN_URLS] }]);
});
