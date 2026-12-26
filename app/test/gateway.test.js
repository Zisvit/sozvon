import test from 'node:test';
import assert from 'node:assert/strict';
import { validateMessage } from '../lib/gateway.js';

test('validateMessage valid types', () => {
  assert.deepEqual(validateMessage({ type: 'ping' }), { ok: true, msg: { type: 'ping' } });
  assert.equal(validateMessage({ type: 'host.attach' }).ok, true);
  assert.equal(validateMessage({ type: 'host.end' }).ok, true);
  assert.equal(validateMessage({ type: 'guest.cancel' }).ok, true);
  assert.equal(validateMessage({ type: 'guest.join', token: 'a'.repeat(43), name: 'Аня' }).ok, true);
  assert.equal(validateMessage({ type: 'guest.join', token: '', name: 'Аня' }).ok, true);
  assert.equal(validateMessage({ type: 'guest.join', name: 'Аня' }).ok, true);
  assert.equal(validateMessage({ type: 'guest.resume', resumeToken: 'b'.repeat(32) }).ok, true);
  assert.equal(validateMessage({ type: 'host.decide', requestId: 'r_' + '1'.repeat(16), accept: true }).ok, true);
  assert.equal(validateMessage({ type: 'host.kick', peerId: 'p_' + '1'.repeat(16) }).ok, true);
  assert.equal(validateMessage({ type: 'state.update', muted: true, speaking: false }).ok, true);
  assert.equal(validateMessage({ type: 'signal', to: 'host', data: { type: 'offer', sdp: 'v=0\r\n' + 'a'.repeat(20) } }).ok, true);
  assert.equal(validateMessage({ type: 'signal', to: 'host', data: { type: 'candidate', candidate: null } }).ok, true);
  assert.equal(validateMessage({
    type: 'signal', to: 'host',
    data: { type: 'candidate', candidate: { candidate: 'candidate:1 1 UDP 1 127.0.0.1 1234 typ host', sdpMid: '0', sdpMLineIndex: 0, usernameFragment: 'abc' } },
  }).ok, true);
});

test('validateMessage rejects bad input', () => {
  assert.equal(validateMessage(null).ok, false);
  assert.equal(validateMessage({}).ok, false);
  assert.equal(validateMessage({ type: 123 }).ok, false);
  const unknown = validateMessage({ type: 'evil.packet' });
  assert.equal(unknown.ok, false);
  assert.equal(unknown.unknownType, true);
  assert.equal(validateMessage({ type: 'guest.join', token: 'short', name: 'A' }).ok, false);
  assert.equal(validateMessage({ type: 'guest.join', token: 'a'.repeat(43), name: 'x'.repeat(201) }).ok, false);
  assert.equal(validateMessage({ type: 'host.decide', requestId: 'r1', accept: 'yes' }).ok, false);
  assert.equal(validateMessage({ type: 'state.update', muted: 'true', speaking: false }).ok, false);
  assert.equal(validateMessage({ type: 'signal', to: 'host', data: { type: 'offer', sdp: 'short' } }).ok, false);
  assert.equal(validateMessage({ type: 'signal', to: 'host', data: { type: 'candidate', candidate: { candidate: 'x'.repeat(3000) } } }).ok, false);
  assert.equal(validateMessage({ type: 'signal', to: 'host', data: { type: 'candidate', candidate: { candidate: 'x', sdpMLineIndex: 'zero' } } }).ok, false);
});

test('validateMessage file transfer', () => {
  const id = 'f_' + 'a'.repeat(18);
  assert.equal(validateMessage({ type: 'file.start', id, name: 'photo.png', size: 12345, mime: 'image/png', chunks: 1 }).ok, true);
  assert.equal(validateMessage({ type: 'file.start', id, name: '../evil.txt', size: 10, mime: 'text/plain', chunks: 1 }).ok, false);
  assert.equal(validateMessage({ type: 'file.start', id, name: 'big.bin', size: 9 * 1024 * 1024, mime: 'application/octet-stream', chunks: 400 }).ok, true);
  assert.equal(validateMessage({ type: 'file.start', id, name: 'huge.bin', size: 2 * 1024 * 1024 * 1024, mime: 'application/octet-stream', chunks: 1 }).ok, false);
  assert.equal(validateMessage({ type: 'file.start', id, name: 'a.txt', size: 10, mime: 'text/plain', chunks: 65537 }).ok, false);
  assert.equal(validateMessage({ type: 'file.chunk', id, i: 0, data: 'aGVsbG8=' }).ok, true);
  assert.equal(validateMessage({ type: 'file.chunk', id, i: -1, data: 'aGVsbG8=' }).ok, false);
  assert.equal(validateMessage({ type: 'file.chunk', id, i: 0, data: 'x'.repeat(70000) }).ok, false);
  assert.equal(validateMessage({ type: 'file.end', id }).ok, true);
  assert.equal(validateMessage({ type: 'file.cancel', id: 'bad id' }).ok, false);
});
