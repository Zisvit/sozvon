import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomError, RoomManager, normalizeGuestName } from '../lib/rooms.js';
import { loadConfig } from '../lib/config.js';

const BASE_ENV = {
  HOST_PASSWORD: 'very-secret-password',
  SESSION_SECRET: 's'.repeat(32),
  TURN_SECRET: 't'.repeat(32),
  TURN_HOST: 'serv.tailff5581.ts.net:10000',
};

function makeClient(hostAuthenticated = false) {
  return {
    hostAuthenticated,
    messages: [],
    closed: null,
    send(msg) { this.messages.push(msg); },
    close(code, reason) { this.closed = { code, reason }; },
    last(type) { return [...this.messages].reverse().find((m) => m.type === type); },
  };
}

function makeRooms(overrides = {}) {
  return new RoomManager({ config: loadConfig({ ...BASE_ENV, ...overrides }) });
}

test('normalizeGuestName', () => {
  assert.deepEqual(normalizeGuestName('  Иван   Петров  '), { ok: true, value: 'Иван Петров' });
  assert.equal(normalizeGuestName('').ok, false);
  assert.equal(normalizeGuestName(null).ok, false);
  assert.equal(normalizeGuestName('a'.repeat(33)).ok, false);
  assert.equal(normalizeGuestName('bad\x07name').ok, false);
});

test('createRoom and summary', () => {
  const rooms = makeRooms();
  const room = rooms.createRoom();
  assert.match(room.token, /^[A-Za-z0-9_-]{43}$/);
  const s = rooms.getRoomSummary(room.id);
  assert.equal(s.active, true);
  assert.equal(s.maxParticipants, 4);
  assert.equal(s.approvedGuests, 0);
  assert.equal(s.totalParticipants, 1);
  assert.equal(s.hostOnline, false);
  assert.equal(s.url, `https://serv.tailff5581.ts.net:8443/call/j/${room.token}`);
  assert.equal(s.path, `/call/j/${room.token}`);
  const room2 = rooms.createRoom();
  assert.notEqual(room2.id, room.id);
  const list = rooms.listRooms();
  assert.equal(list.length, 2);
  // cap 20
  for (let i = list.length; i < 20; i++) rooms.createRoom();
  assert.throws(() => rooms.createRoom(), (e) => e instanceof RoomError && e.code === 'ROOM_LIMIT');
});

test('hostAttach requires authentication and sends NO_ROOM when empty', () => {
  const rooms = makeRooms();
  assert.throws(() => rooms.hostAttach(makeClient(false)), (e) => e.code === 'UNAUTHORIZED');
  const host = makeClient(true);
  rooms.hostAttach(host);
  assert.equal(host.last('error').code, 'NO_ROOM');
  rooms.createRoom();
  rooms.hostAttach(host);
  assert.equal(host.last('room.state').participants.length, 1);
  assert.equal(host.last('room.state').participants[0].isHost, true);
  assert.equal(host.last('room.state').iceServers.length, 2);
});

test('admin observer cannot act on owner-owned room', () => {
  const rooms = makeRooms();
  const room = rooms.createRoom(undefined, { ownerId: 'owner-1' });
  const owner = makeClient(false); owner.ownerId = 'owner-1';
  rooms.hostAttach(owner, room.id);
  const guest = makeClient();
  rooms.guestJoin(guest, { token: room.token, name: 'Гость' });
  const requestId = owner.last('join.request').requestId;
  rooms.hostDecide(owner, { requestId, accept: true });
  const guestId = guest.last('join.accepted').selfId;

  const admin = makeClient(true);
  rooms.hostAttach(admin, room.id); // admin views чужую комнату
  assert.equal(admin.last('host.mode').mode, 'observer');
  assert.throws(() => rooms.hostKick(admin, { peerId: guestId }), (e) => e.code === 'FORBIDDEN');
  assert.throws(() => rooms.hostEnd(admin), (e) => e.code === 'FORBIDDEN');
  // owner still primary
  rooms.hostKick(owner, { peerId: guestId });
  assert.equal(rooms.getRoomById(room.id).participants.size, 0);
});

test('demoted host observer cannot perform host actions', () => {
  const rooms = makeRooms();
  const room = rooms.createRoom();
  const host1 = makeClient(true);
  rooms.hostAttach(host1);
  const guest = makeClient();
  rooms.guestJoin(guest, { token: room.token, name: 'Гость' });
  const requestId = host1.last('join.request').requestId;
  rooms.hostDecide(host1, { requestId, accept: true });
  const guestId = guest.last('join.accepted').selfId;

  const host2 = makeClient(true);
  rooms.hostAttach(host2, room.id); // demotes host1 to observer
  assert.equal(host1.last('host.mode').mode, 'observer');
  assert.equal(host2.last('host.mode').mode, 'primary');

  // observer cannot kick/end/decide
  assert.throws(() => rooms.hostKick(host1, { peerId: guestId }), (e) => e.code === 'FORBIDDEN');
  assert.throws(() => rooms.hostEnd(host1), (e) => e.code === 'FORBIDDEN');

  // primary still can
  rooms.hostKick(host2, { peerId: guestId });
  assert.equal(rooms.getRoomById(room.id).participants.size, 0);
});

test('guest join -> host approve -> signal -> kick', () => {
  const rooms = makeRooms();
  const room = rooms.createRoom();
  const host = makeClient(true);
  rooms.hostAttach(host);
  const guest = makeClient();
  rooms.guestJoin(guest, { token: room.token, name: 'Аня' });
  assert.equal(guest.last('join.pending').requestId, host.last('join.request').requestId);
  const requestId = host.last('join.request').requestId;
  assert.equal(host.last('room.state').pending.length, 1);

  // pending cannot signal
  assert.throws(() => rooms.signal(guest, { to: 'host', data: { type: 'offer', sdp: 'v=0\r\n' } }), (e) => e.code === 'FORBIDDEN');

  rooms.hostDecide(host, { requestId, accept: true });
  const accepted = guest.last('join.accepted');
  assert.equal(accepted.selfId, host.last('join.request').guestId);
  assert.match(accepted.resumeToken, /^[A-Za-z0-9_-]{32}$/);
  assert.equal(accepted.participants.length, 1);
  assert.equal(rooms.getRoomSummary().approvedGuests, 1);

  rooms.signal(guest, { to: 'host', data: { type: 'offer', sdp: 'v=0\r\n' } });
  assert.equal(host.last('signal').from, accepted.selfId);
  assert.equal(host.last('signal').data.sdp, 'v=0\r\n');

  rooms.hostKick(host, { peerId: accepted.selfId });
  assert.equal(guest.last('kicked').reason, 'kicked');
  assert.equal(guest.closed.code, 4003);
  assert.equal(rooms.getRoomSummary().approvedGuests, 0);
});

test('guest decline and pending timeout', () => {
  const rooms = makeRooms({ PENDING_TIMEOUT_MS: 500 });
  const room = rooms.createRoom();
  const host = makeClient(true);
  rooms.hostAttach(host);
  const g1 = makeClient();
  rooms.guestJoin(g1, { token: room.token, name: 'A' });
  rooms.hostDecide(host, { requestId: g1.last('join.pending').requestId, accept: false });
  assert.equal(g1.last('join.declined').reason, 'declined_by_host');
  assert.equal(g1.closed.code, 4003);

  const g2 = makeClient();
  rooms.guestJoin(g2, { token: room.token, name: 'B' });
  const r2 = g2.last('join.pending').requestId;
  rooms.handlePendingTimeout(rooms.activeRoom, r2);
  assert.equal(g2.last('join.declined').reason, 'timeout');
  assert.equal(g2.closed.code, 4003);
});

test('guestResume and host grace timeout', async () => {
  const rooms = makeRooms({ GUEST_RESUME_MS: 500, HOST_GRACE_MS: 500 });
  const room = rooms.createRoom();
  const host = makeClient(true);
  rooms.hostAttach(host);
  const guest = makeClient();
  const avatar = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2w==';
  rooms.guestJoin(guest, { token: room.token, name: 'Боря', avatar });
  const joinedPeer = host.last('join.request');
  assert.equal(joinedPeer.avatar, undefined); // avatar не светится в join.request
  rooms.hostDecide(host, { requestId: guest.last('join.pending').requestId, accept: true });
  const accepted = guest.last('join.accepted');
  const resumeToken = accepted.resumeToken;
  const peerJoined = host.last('peer.joined').peer;
  assert.equal(peerJoined.avatar, avatar);
  rooms.disconnect(guest);
  const again = makeClient();
  rooms.guestResume(again, { resumeToken });
  const resumed = again.last('join.accepted');
  assert.equal(resumed.resumed, true);
  assert.notEqual(resumed.resumeToken, resumeToken);
  const rejoined = host.messages.filter((m) => m.type === 'peer.joined').at(-1).peer;
  assert.equal(rejoined.avatar, avatar);

  rooms.disconnect(host);
  assert.equal(guest.last('room.closed') || again.last('room.closed') || host.last('room.closed'), undefined);
  await new Promise((r) => setTimeout(r, 550));
  // Комната не должна пропадать сама: только явное завершение удаляет/закрывает её.
  assert.ok(rooms.getRoomById(room.id));
  assert.equal(rooms.getRoomById(room.id).host.online, false);
  assert.equal(again.last('room.closed'), undefined);
});

test('createRoom accepts manual maxParticipants 2..50', () => {
  const rooms = makeRooms();
  const room = rooms.createRoom(2);
  assert.equal(room.maxParticipants, 2);
  assert.equal(rooms.getRoomSummary(room.id).maxParticipants, 2);
  rooms.closeRoom(room, 'ended');
  const room6 = rooms.createRoom(6);
  assert.equal(room6.maxParticipants, 6);
  rooms.closeRoom(room6, 'ended');
  const room50 = rooms.createRoom(50);
  assert.equal(room50.maxParticipants, 50);
  rooms.closeRoom(room50, 'ended');
  const roomDef = rooms.createRoom();
  assert.equal(roomDef.maxParticipants, 4);
});

test('createRoom rejects invalid maxParticipants', () => {
  const rooms = makeRooms();
  for (const bad of [1, 51, 0, 3.5, 'abc', NaN]) {
    assert.throws(() => rooms.createRoom(bad), (e) => e instanceof RoomError && e.code === 'BAD_LIMIT');
  }
});

test('maxParticipants limit and invalid link', () => {
  const rooms = makeRooms({ MAX_PARTICIPANTS: 2 });
  const room = rooms.createRoom();
  const host = makeClient(true);
  rooms.hostAttach(host);
  const bad = makeClient();
  rooms.guestJoin(bad, { token: 'x'.repeat(32), name: 'X' });
  assert.equal(bad.last('join.declined').reason, 'invalid_link');
  assert.equal(bad.closed.code, 4003);
  const g = makeClient();
  rooms.guestJoin(g, { token: room.token, name: 'C' });
  rooms.hostDecide(host, { requestId: g.last('join.pending').requestId, accept: true });
  const g2 = makeClient();
  rooms.guestJoin(g2, { token: room.token, name: 'D' });
  assert.equal(g2.last('join.declined').reason, 'full');
  assert.equal(g2.closed.code, 4003);
});

test('profileUpdate rejects too-long guest name and accepts valid', () => {
  const rooms = makeRooms();
  const room = rooms.createRoom();
  const host = makeClient(true);
  rooms.hostAttach(host);
  const guest = makeClient();
  rooms.guestJoin(guest, { token: room.token, name: 'Боря' });
  rooms.hostDecide(host, { requestId: guest.last('join.pending').requestId, accept: true });
  rooms.profileUpdate(guest, { name: '  Очень   длинное имя которое должно быть обрезано по лимиту  ' });
  let updated = host.messages.filter((m) => m.type === 'peer.updated').at(-1).peer;
  assert.equal(updated.name, 'Боря');
  rooms.profileUpdate(guest, { name: '  Новый   Ник  ' });
  updated = host.messages.filter((m) => m.type === 'peer.updated').at(-1).peer;
  assert.equal(updated.name, 'Новый Ник');
});

test('sweep does not delete active rooms', () => {
  const rooms = makeRooms();
  const room = rooms.createRoom(4, { ownerId: 'u1', persistent: false });
  assert.ok(rooms.rooms.get(room.id));
  rooms.sweep(Date.now() + 365 * 24 * 60 * 60 * 1000);
  assert.ok(rooms.rooms.get(room.id), 'room must survive sweep');
  assert.equal(rooms.listRooms().length, 1);
});

test('hostEnd ends session for everyone but keeps room', () => {
  const rooms = makeRooms();
  const room = rooms.createRoom();
  const host = makeClient(true);
  rooms.hostAttach(host);
  const guest = makeClient();
  rooms.guestJoin(guest, { token: room.token, name: 'E' });
  rooms.hostDecide(host, { requestId: guest.last('join.pending').requestId, accept: true });
  rooms.hostEnd(host);
  assert.ok(rooms.activeRoom);
  assert.equal(rooms.activeRoom.id, room.id);
  assert.equal(rooms.activeRoom.participants.size, 0);
  assert.equal(host.last('room.closed').reason, 'host_ended');
  assert.equal(guest.last('room.closed').reason, 'host_ended');
  assert.equal(guest.closed.code, 4003);
});

test('setRoomOpen toggles open flag for existing room only', () => {
  const rooms = makeRooms();
  const room = rooms.createRoom();
  assert.equal(rooms.getRoomSummary(room.id).open, false);
  const updated = rooms.setRoomOpen(room.id, true);
  assert.equal(updated.open, true);
  assert.equal(rooms.getRoomSummary(room.id).open, true);
  assert.equal(rooms.listOpenRooms().length, 1);
  rooms.setRoomOpen(room.id, false);
  assert.equal(rooms.listOpenRooms().length, 0);
  assert.equal(rooms.setRoomOpen('room_missing', true), null);
});

test('open room guest joins by roomId without host approval', () => {
  const rooms = makeRooms();
  const room = rooms.createRoom(4, { open: true });
  const host = makeClient(true);
  rooms.hostAttach(host, room.id);
  const guest = makeClient();
  rooms.guestJoin(guest, { roomId: room.id, name: 'Открытый гость' });
  const accepted = guest.last('join.accepted');
  assert.ok(accepted, 'guest must be accepted immediately');
  assert.equal(accepted.participants.length, 1);
  assert.equal(guest.last('join.pending'), undefined);
  assert.equal(host.last('join.request'), undefined, 'host must not get approval request for open room');
  assert.equal(rooms.getRoomSummary(room.id).approvedGuests, 1);
});

test('closed room guest join by roomId is declined as invalid_link', () => {
  const rooms = makeRooms();
  const room = rooms.createRoom(4, { open: false });
  const guest = makeClient();
  rooms.guestJoin(guest, { roomId: room.id, name: 'Закрытый гость' });
  assert.equal(guest.last('join.declined').reason, 'invalid_link');
  assert.equal(guest.last('join.accepted'), undefined);
});
