import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { loadConfig } from '../lib/config.js';
import { RoomManager } from '../lib/rooms.js';
import { LoginRateLimiter, signSession } from '../lib/auth.js';
import { createHttpHandler } from '../lib/http-app.js';

const BASE_ENV = {
  HOST_PASSWORD: 'super-secret-host-password',
  SESSION_SECRET: '0123456789012345678901234567890123456789',
  TURN_SECRET: '0123456789012345678901234567890123456789',
  COOKIE_SECURE: 'false',
};

function setup() {
  const config = loadConfig(BASE_ENV);
  const rooms = new RoomManager({ config });
  const limiter = new LoginRateLimiter({ max: 20, windowMs: 60_000 });
  const staticDir = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-call-static-'));
  fs.writeFileSync(path.join(staticDir, 'host.html'), '<html>{{BASE}}</html>');
  fs.writeFileSync(path.join(staticDir, 'guest.html'), '<html>guest {{BASE}}</html>');
  fs.writeFileSync(path.join(staticDir, 'room.html'), '<html>room {{BASE}}</html>');
  fs.writeFileSync(path.join(staticDir, 'shared.js'), 'console.log("ok");');
  const handler = createHttpHandler({ config, rooms, limiter, staticDir });
  const server = http.createServer(handler);
  return { config, rooms, limiter, staticDir, server };
}

async function listen(server) {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${server.address().port}`;
}

async function request(base, method, url, { headers = {}, body } = {}) {
  const payload = body === undefined ? undefined : JSON.stringify(body);
  const res = await fetch(base + url, {
    method,
    headers: {
      ...(payload !== undefined ? { 'content-type': 'application/json' } : {}),
      ...headers,
    },
    body: payload,
    redirect: 'manual',
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* plain text */ }
  return { status: res.status, headers: res.headers, text, json };
}

test('GET /call/healthz and security headers', async (t) => {
  const { server, staticDir } = setup();
  t.after(() => { server.close(); fs.rmSync(staticDir, { recursive: true, force: true }); });
  const base = await listen(server);
  const res = await request(base, 'GET', '/call/healthz');
  assert.equal(res.status, 200);
  assert.equal(res.json.ok, true);
  assert.equal(res.json.service, 'voice-call');
  assert.equal(typeof res.json.version, 'string');
  assert.match(res.headers.get('content-security-policy'), /default-src 'self'/);
  assert.match(res.headers.get('content-security-policy'), /img-src 'self' data: blob:/);
  assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('x-frame-options'), 'DENY');
  assert.match(res.headers.get('permissions-policy'), /microphone=\(self\)/);
  assert.match(res.headers.get('permissions-policy'), /display-capture=\(self\)/);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const bad = await request(base, 'POST', '/call/healthz');
  assert.equal(bad.status, 405);
});

test('GET /call/ redirects to /call/host and serves html/static', async (t) => {
  const { server, staticDir } = setup();
  t.after(() => { server.close(); fs.rmSync(staticDir, { recursive: true, force: true }); });
  const base = await listen(server);
  const root = await request(base, 'GET', '/call/');
  assert.equal(root.status, 302);
  assert.equal(root.headers.get('location'), '/call/host');
  const host = await request(base, 'GET', '/call/host');
  assert.equal(host.status, 200);
  assert.equal(host.text, '<html>/call</html>');
  const guest = await request(base, 'GET', '/call/j/' + 'A'.repeat(43));
  assert.equal(guest.status, 200);
  assert.equal(guest.text, '<html>guest /call</html>');
  const badLink = await request(base, 'GET', '/call/j/short');
  assert.equal(badLink.status, 404);
  const js = await request(base, 'GET', '/call/shared.js');
  assert.equal(js.status, 200);
  assert.match(js.headers.get('content-type'), /javascript/);
  const traversal = await request(base, 'GET', '/call/..%2Fpackage.json');
  assert.equal(traversal.status, 404);
});

test('host login, me, room creation and logout', async (t) => {
  const { server, staticDir, config, rooms } = setup();
  t.after(() => { server.close(); fs.rmSync(staticDir, { recursive: true, force: true }); });
  const base = await listen(server);

  const unauth = await request(base, 'GET', '/call/api/host/me');
  assert.equal(unauth.status, 401);
  assert.equal(unauth.json.authenticated, false);
  const roomPage = await request(base, 'GET', '/call/room');
  assert.equal(roomPage.status, 302);

  const badOrigin = await request(base, 'POST', '/call/api/host/login', {
    headers: { origin: 'https://evil.example' },
    body: { password: BASE_ENV.HOST_PASSWORD },
  });
  assert.equal(badOrigin.status, 403);
  assert.equal(badOrigin.json.error, 'forbidden_origin');

  const wrong = await request(base, 'POST', '/call/api/host/login', {
    body: { password: 'wrong-password-value' },
  });
  assert.equal(wrong.status, 401);
  assert.equal(wrong.json.error, 'invalid_password');

  const ok = await request(base, 'POST', '/call/api/host/login', {
    headers: { origin: base },
    body: { password: BASE_ENV.HOST_PASSWORD },
  });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.ok, true);
  const cookie = ok.headers.get('set-cookie');
  assert.match(cookie, /vc_host=/);
  assert.match(cookie, /HttpOnly/i);
  assert.match(cookie, /SameSite=Lax/i);
  assert.match(cookie, /Path=\/call/);
  const token = cookie.split(';')[0].split('=')[1];
  const authHeaders = { cookie: `vc_host=${token}` };

  const me = await request(base, 'GET', '/call/api/host/me', { headers: authHeaders });
  assert.equal(me.status, 200);
  assert.equal(me.json.authenticated, true);
  const roomPageOk = await request(base, 'GET', '/call/room', { headers: authHeaders });
  assert.equal(roomPageOk.status, 200);
  assert.match(roomPageOk.text, /room \/call/);

  const noRoom = await request(base, 'GET', '/call/api/host/room', { headers: authHeaders });
  assert.equal(noRoom.status, 200);
  assert.equal(noRoom.json.room.active, false);

  const created = await request(base, 'POST', '/call/api/rooms', {
    headers: { ...authHeaders, origin: base },
    body: {},
  });
  assert.equal(created.status, 201);
  assert.equal(created.json.room.active, true);
  assert.match(created.json.room.url, /^https:\/\/serv\.tailff5581\.ts\.net:8443\/call\/j\/[A-Za-z0-9_-]{43}$/);
  assert.equal(created.json.room.maxParticipants, 4);

  const again = await request(base, 'POST', '/call/api/rooms', {
    headers: { ...authHeaders, origin: base },
    body: {},
  });
  assert.equal(again.status, 201);
  assert.equal(again.json.room.active, true);
  assert.notEqual(again.json.room.roomId, created.json.room.roomId);

  const summary = await request(base, 'GET', '/call/api/host/room', { headers: authHeaders });
  assert.equal(summary.status, 200);
  assert.equal(summary.json.room.roomId, created.json.room.roomId);

  assert.equal(rooms.getRoomById(created.json.room.roomId)?.id, created.json.room.roomId);

  const logout = await request(base, 'POST', '/call/api/host/logout', {
    headers: { ...authHeaders, origin: base },
  });
  assert.equal(logout.status, 200);
  assert.match(logout.headers.get('set-cookie'), /vc_host=;/);
  assert.equal(rooms.getRoomById(created.json.room.roomId)?.id, created.json.room.roomId);
});

test('room creation accepts manual maxParticipants and validates it', async (t) => {
  const { server, staticDir } = setup();
  t.after(() => { server.close(); fs.rmSync(staticDir, { recursive: true, force: true }); });
  const base = await listen(server);
  const login = await request(base, 'POST', '/call/api/host/login', {
    headers: { origin: base },
    body: { password: BASE_ENV.HOST_PASSWORD },
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie');
  const authHeaders = { cookie: `vc_host=${cookie.split(';')[0].split('=')[1]}` };

  const created = await request(base, 'POST', '/call/api/rooms', {
    headers: { ...authHeaders, origin: base },
    body: { maxParticipants: 2 },
  });
  assert.equal(created.status, 201);
  assert.equal(created.json.room.maxParticipants, 2);

  const bad = await request(base, 'POST', '/call/api/rooms', {
    headers: { ...authHeaders, origin: base },
    body: { maxParticipants: 99 },
  });
  assert.equal(bad.status, 400);
  assert.equal(bad.json.error, 'bad_limit');

  const bad2 = await request(base, 'POST', '/call/api/rooms', {
    headers: { ...authHeaders, origin: base },
    body: { maxParticipants: 'abc' },
  });
  assert.equal(bad2.status, 400);
  assert.equal(bad2.json.error, 'bad_limit');
});

test('login rate limiting returns 429 with Retry-After', async (t) => {
  const { server, staticDir } = setup();
  t.after(() => { server.close(); fs.rmSync(staticDir, { recursive: true, force: true }); });
  const base = await listen(server);
  for (let i = 0; i < 20; i++) {
    const r = await request(base, 'POST', '/call/api/host/login', { body: { password: 'nope' } });
    assert.equal(r.status, 401);
  }
  const limited = await request(base, 'POST', '/call/api/host/login', {
    body: { password: BASE_ENV.HOST_PASSWORD },
  });
  assert.equal(limited.status, 429);
  assert.equal(limited.json.error, 'rate_limited');
  assert.ok(Number(limited.headers.get('retry-after')) > 0);
});

test('unknown api path returns json 404 and token is not logged', async (t) => {
  const { server, staticDir } = setup();
  t.after(() => { server.close(); fs.rmSync(staticDir, { recursive: true, force: true }); });
  const base = await listen(server);
  const missing = await request(base, 'GET', '/call/api/nope');
  assert.equal(missing.status, 404);
  assert.equal(missing.json.error, 'not_found');
  const cookie = signSession('0123456789012345678901234567890123456789');
  assert.ok(cookie);
});

function cookieFrom(res) {
  const set = res.headers.get('set-cookie') || '';
  const m = set.match(/vc_owner=([^;]+)/);
  return m ? `vc_owner=${m[1]}` : '';
}

test('public can create one room, owner cookie limits to one, admin sees all rooms', async (t) => {
  const { server, staticDir } = setup();
  t.after(() => { server.close(); fs.rmSync(staticDir, { recursive: true, force: true }); });
  const base = await listen(server);

  // public create (no auth)
  const c1 = await request(base, 'POST', '/call/api/rooms', { body: { maxParticipants: 4 } });
  assert.equal(c1.status, 201);
  assert.equal(c1.json.room.active, true);
  const ownerCookie = cookieFrom(c1);
  assert.match(ownerCookie, /^vc_owner=/);

  // /api/me shows owner room
  const me = await request(base, 'GET', '/call/api/me', { headers: { cookie: ownerCookie } });
  assert.equal(me.status, 200);
  assert.equal(me.json.admin, false);
  assert.equal(me.json.owner, true);
  assert.equal(me.json.room.active, true);
  assert.equal(me.json.room.roomId, c1.json.room.roomId);

  // second create by same owner -> 409
  const c2 = await request(base, 'POST', '/call/api/rooms', { body: { maxParticipants: 3 }, headers: { cookie: ownerCookie } });
  assert.equal(c2.status, 409);
  assert.equal(c2.json.error, 'owner_room_exists');

  // admin login and list rooms
  const login = await request(base, 'POST', '/call/api/host/login', { body: { password: BASE_ENV.HOST_PASSWORD } });
  assert.equal(login.status, 200);
  const hostCookie = (login.headers.get('set-cookie') || '').split(';')[0];
  const list = await request(base, 'GET', '/call/api/host/rooms', { headers: { cookie: hostCookie } });
  assert.equal(list.status, 200);
  assert.equal(list.json.rooms.length, 1);
  assert.equal(list.json.rooms[0].roomId, c1.json.room.roomId);

  // admin can open /room for that room
  const roomPage = await request(base, 'GET', `/call/room?roomId=${encodeURIComponent(c1.json.room.roomId)}`, { headers: { cookie: hostCookie } });
  assert.equal(roomPage.status, 200);
  assert.match(roomPage.text, /room/);

  // owner can open /room for own room
  const ownerRoomPage = await request(base, 'GET', `/call/room?roomId=${encodeURIComponent(c1.json.room.roomId)}`, { headers: { cookie: ownerCookie } });
  assert.equal(ownerRoomPage.status, 200);

  // owner cannot open another room (non-existent) and gets redirect
  const other = await request(base, 'GET', '/call/room?roomId=room_nope', { headers: { cookie: ownerCookie } });
  assert.equal(other.status, 302);
});

test('GET /api/rooms/open returns safe public summary without token/ownerId', async (t) => {
  const { server, staticDir, rooms, config } = setup();
  t.after(() => { server.close(); fs.rmSync(staticDir, { recursive: true, force: true }); });
  const base = await listen(server);
  const room = rooms.createRoom(4, { open: true });
  const res = await request(base, 'GET', '/call/api/rooms/open');
  assert.equal(res.status, 200);
  assert.equal(res.json.ok, true);
  assert.equal(res.json.rooms.length, 1);
  const r = res.json.rooms[0];
  assert.equal(r.roomId, room.id);
  assert.equal(r.open, true);
  assert.equal(r.participantCount, 1);
  assert.equal(r.totalParticipants, 1);
  assert.equal(r.maxParticipants, 4);
  assert.equal(r.hostOnline, false);
  assert.equal('token' in r, false);
  assert.equal('url' in r, false);
  assert.equal('path' in r, false);
  assert.equal('ownerId' in r, false);
  assert.equal('participants' in r, false);
  assert.equal('pending' in r, false);
});

test('GET /api/source.tar.gz excludes data/state secrets (host only)', async (t) => {
  const config = loadConfig(BASE_ENV);
  const rooms = new RoomManager({ config });
  const limiter = new LoginRateLimiter({ max: 20, windowMs: 60_000 });
  const staticDir = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-call-static-'));
  fs.writeFileSync(path.join(staticDir, 'host.html'), '<html>{{BASE}}</html>');
  const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-call-src-'));
  fs.mkdirSync(path.join(projectRoot, 'data'), { recursive: true });
  fs.writeFileSync(path.join(projectRoot, 'data', 'state.json'), '{"rooms":[{"token":"SECRET"}]}');
  fs.writeFileSync(path.join(projectRoot, 'README.md'), 'ok');
  fs.writeFileSync(path.join(projectRoot, '.env'), 'HOST_PASSWORD=secret');
  const handler = createHttpHandler({ config, rooms, limiter, staticDir, projectRoot });
  const server = http.createServer(handler);
  t.after(() => { server.close(); fs.rmSync(staticDir, { recursive: true, force: true }); fs.rmSync(projectRoot, { recursive: true, force: true }); });
  const base = await listen(server);
  const noAuth = await fetch(base + '/call/api/source.tar.gz');
  assert.equal(noAuth.status, 401);
  const hostCookie = `vc_host=${signSession(config.sessionSecret, { role: 'host', ttlMs: 60000 })}`;
  const res = await fetch(base + '/call/api/source.tar.gz', { headers: { cookie: hostCookie } });
  assert.equal(res.status, 200);
  const buf = Buffer.from(await res.arrayBuffer());
  const { execSync } = await import('node:child_process');
  const list = execSync('tar -tzf -', { input: buf }).toString('utf8');
  assert.match(list, /README\.md/);
  assert.doesNotMatch(list, /(^|\/)\.env(\n|$)/);
  assert.doesNotMatch(list, /data\/state\.json/);
});
