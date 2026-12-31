import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { buildIceServers } from './turn.js';
import { createLiveKitToken } from './livekit.js';

export class RoomError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const MAX_PENDING = 50;

const randomId = (prefix) => `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
const hashHex = (value) => crypto.createHash('sha256').update(String(value), 'utf8').digest('hex');

export function normalizeGuestName(raw) {
  if (typeof raw !== 'string') return { ok: false };
  const value = raw.trim().replace(/\s+/g, ' ');
  if (!value) return { ok: false };
  if (/[\u0000-\u001f\u007f]/.test(value)) return { ok: false };
  if ([...value].length > 32) return { ok: false };
  return { ok: true, value };
}

export class RoomManager {
  constructor({ config, logger = null }) {
    this.config = config;
    this.logger = logger;
    this.rooms = new Map();
    this.meta = new WeakMap();
    this.joinAttempts = new Map(); // ip -> timestamps
    this.stateFile = config.stateFile ? path.resolve(config.stateFile) : null;
    this._saveTimer = null;
    this._everHadRooms = false;
    this._loadState();
    if (this.rooms.size > 0) this._everHadRooms = true;
    this._sweepTimer = setInterval(() => this.sweep(), 60_000);
    this._sweepTimer.unref?.();
    // Периодический autosave: комнаты/состояние переживают техработы и рестарты.
    this._autosaveTimer = setInterval(() => this._saveState({ autosave: true }), 30_000);
    this._autosaveTimer.unref?.();
  }

  sweep(now = Date.now()) {
    for (const room of [...this.rooms.values()]) {
      // Комнаты не удаляем автоматически — только явным действием пользователя.
      // (persistent/обычные остаются видимыми в интерфейсе до "Завершить/Удалить".)
      void now;
    }
  }

  _readStateFile(file) {
    try {
      if (!file || !fs.existsSync(file)) return null;
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      const rooms = Array.isArray(raw?.rooms) ? raw.rooms : [];
      return rooms;
    } catch {
      return null;
    }
  }

  _loadState() {
    if (!this.stateFile) return;
    try {
      let rooms = this._readStateFile(this.stateFile);
      let source = 'state';
      const bak = this.stateFile + '.bak';
      // Если основной файл пуст/битый, но есть backup с комнатами — восстанавливаем.
      if ((!rooms || rooms.length === 0)) {
        const bakRooms = this._readStateFile(bak);
        if (Array.isArray(bakRooms) && bakRooms.length > 0) {
          rooms = bakRooms;
          source = 'backup';
          this.log(`state file empty/missing, restoring ${bakRooms.length} room(s) from backup`);
        }
      }
      if (!Array.isArray(rooms)) return;
      const now = Date.now();
      for (const r of rooms) {
        if (!r || !r.id || !r.token) continue;
        if (r.active === false) continue;
        // Не удаляем комнаты по возрасту — они должны оставаться до явного завершения.
        const room = {
          id: String(r.id),
          token: String(r.token),
          tokenHash: crypto.createHash('sha256').update(String(r.token), 'utf8').digest(),
          ownerId: typeof r.ownerId === 'string' ? r.ownerId : null,
          persistent: !!r.persistent,
          open: !!r.open,
          createdAt: typeof r.createdAt === 'number' ? r.createdAt : now,
          maxParticipants: Number.isInteger(r.maxParticipants) ? r.maxParticipants : this.config.maxParticipants,
          chatHistory: [],
          host: {
            client: null,
            viewers: new Set(),
            online: false,
            state: { muted: false, speaking: false, screen: false },
            graceTimer: null,
          },
          participants: new Map(),
          pending: new Map(),
          resumeEntries: new Map(),
        };
        const resumeEntries = Array.isArray(r.resumeEntries) ? r.resumeEntries : [];
        for (const e of resumeEntries) {
          if (!e || typeof e.key !== 'string' || !e.key) continue;
          if (typeof e.peerId !== 'string' || !e.peerId) continue;
          if (typeof e.name !== 'string' || !e.name) continue;
          const expiresAt = typeof e.expiresAt === 'number' ? e.expiresAt : (typeof e.createdAt === 'number' ? e.createdAt + this.config.guestResumeMs : 0);
          const left = expiresAt - now;
          if (left <= 0) continue;
          const entry = {
            peerId: e.peerId,
            name: e.name,
            avatar: typeof e.avatar === 'string' ? e.avatar : '',
            state: e.state && typeof e.state === 'object' ? e.state : { muted: false, speaking: false, screen: false },
            createdAt: typeof e.createdAt === 'number' ? e.createdAt : now,
            timer: null,
          };
          entry.timer = setTimeout(() => { room.resumeEntries.delete(e.key); this._saveState(); }, left);
          entry.timer.unref?.();
          room.resumeEntries.set(e.key, entry);
        }
        this.rooms.set(room.id, room);
      }
      if (this.rooms.size) {
        this.log(`restored ${this.rooms.size} room(s) from ${source}`);
        if (source === 'backup') {
          // Стабилизируем восстановление в основной файл.
          this._saveState();
        }
      }
    } catch (err) {
      this.log(`state load failed: ${err?.message || err}`);
    }
  }

  _scheduleSave() {
    if (!this.stateFile) return;
    if (this._saveTimer) return;
    this._saveTimer = setTimeout(() => {
      this._saveTimer = null;
      this._saveState();
    }, 50);
    this._saveTimer.unref?.();
  }

  _saveState({ autosave = false } = {}) {
    if (!this.stateFile) return;
    try {
      // Не даём autosave случайно затереть комнаты пустой памятью после неудачной загрузки.
      if (autosave && this.rooms.size === 0 && !this._everHadRooms) {
        const bak = this.stateFile + '.bak';
        const bakRooms = this._readStateFile(bak);
        if (Array.isArray(bakRooms) && bakRooms.length > 0) {
          this.log('skip autosave: memory empty but backup has rooms');
          return;
        }
      }
      fs.mkdirSync(path.dirname(this.stateFile), { recursive: true, mode: 0o700 });
      try { fs.chmodSync(path.dirname(this.stateFile), 0o700); } catch {}
      const data = {
        version: 1,
        savedAt: Date.now(),
        rooms: [...this.rooms.values()].map((r) => {
          const resumeEntries = [...r.resumeEntries.entries()].map(([k, e]) => ({
            key: k,
            peerId: e.peerId,
            name: e.name,
            avatar: typeof e.avatar === 'string' ? e.avatar : '',
            state: e.state || { muted: false, speaking: false, screen: false },
            createdAt: e.createdAt,
            expiresAt: e.createdAt + this.config.guestResumeMs,
          })).filter((e) => e.expiresAt > Date.now());
          // Активные участники (WS) при рестарте теряют соединение — сохраняем как resume,
          // чтобы гость мог переподключиться без повторного одобрения.
          for (const p of r.participants.values()) {
            if (!p?.resumeTokenHash || !p?.id) continue;
            if (resumeEntries.some((e) => e.key === p.resumeTokenHash)) continue;
            resumeEntries.push({
              key: p.resumeTokenHash,
              peerId: p.id,
              name: p.name || 'Гость',
              avatar: typeof p.avatar === 'string' ? p.avatar : '',
              state: p.state || { muted: false, speaking: false, screen: false },
              createdAt: Date.now(),
              expiresAt: Date.now() + this.config.guestResumeMs,
            });
          }
          return {
            id: r.id,
            token: r.token,
            ownerId: r.ownerId || null,
            persistent: !!r.persistent,
            open: !!r.open,
            createdAt: r.createdAt,
            active: true,
            maxParticipants: r.maxParticipants,
            resumeEntries,
          };
        }),
      };
      const payload = JSON.stringify(data);
      const tmp = this.stateFile + '.tmp';
      const bak = this.stateFile + '.bak';
      // Бэкап перед перезаписью: защищает комнаты от случайной потери при техработах/рестарте.
      try {
        if (fs.existsSync(this.stateFile)) fs.copyFileSync(this.stateFile, bak);
      } catch {}
      fs.writeFileSync(tmp, payload, { mode: 0o600 });
      fs.renameSync(tmp, this.stateFile);
      try { fs.chmodSync(this.stateFile, 0o600); } catch {}
      try { fs.chmodSync(bak, 0o600); } catch {}
    } catch (err) {
      this.log(`state save failed: ${err?.message || err}`);
    }
  }

  _pruneJoinAttempts(ip, now = Date.now()) {
    const windowMs = 5 * 60 * 1000;
    const list = (this.joinAttempts.get(ip) || []).filter((t) => now - t < windowMs);
    if (list.length) this.joinAttempts.set(ip, list); else this.joinAttempts.delete(ip);
    return list;
  }

  consumeJoinAttempt(ip, now = Date.now()) {
    const key = String(ip || 'unknown');
    const list = this._pruneJoinAttempts(key, now);
    const burstWindowMs = 10 * 1000;
    const burst = list.filter((t) => now - t < burstWindowMs).length;
    // Allow small groups behind one NAT while still rate-limiting abuse.
    if (burst >= 10 || list.length >= 60) {
      return { allowed: false };
    }
    list.push(now);
    this.joinAttempts.set(key, list);
    return { allowed: true };
  }

  get activeRoom() {
    for (const r of this.rooms.values()) return r;
    return null;
  }
  set activeRoom(v) {
    if (v === null) { this.rooms.clear(); return; }
    if (v && v.id) this.rooms.set(v.id, v);
  }

  log(message) {
    if (this.logger && typeof this.logger.info === 'function') this.logger.info(message);
  }

  getRoomByOwner(ownerId) {
    if (typeof ownerId !== 'string' || !ownerId) return null;
    for (const room of this.rooms.values()) {
      if (room.ownerId === ownerId) return room;
    }
    return null;
  }

  countRoomsByOwner(ownerId) {
    if (typeof ownerId !== 'string' || !ownerId) return 0;
    let n = 0;
    for (const room of this.rooms.values()) if (room.ownerId === ownerId) n += 1;
    return n;
  }

  listRoomsByOwner(ownerId) {
    if (typeof ownerId !== 'string' || !ownerId) return [];
    const out = [];
    for (const room of this.rooms.values()) if (room.ownerId === ownerId) out.push(this.roomSummary(room));
    return out.sort((a,b)=>(b.createdAt||0)-(a.createdAt||0));
  }

  createRoom(maxParticipants, { ownerId = null, persistent = false, open = false } = {}) {
    if (this.rooms.size >= 20) {
      throw new RoomError('ROOM_LIMIT', 'Слишком много активных комнат (макс. 20)');
    }
    if (ownerId) {
      const count = this.countRoomsByOwner(ownerId);
      if (count >= 5) {
        throw new RoomError('OWNER_ROOM_LIMIT', `Можно создать не больше 5 комнат (у вас уже ${count})`);
      }
    }
    let max = this.config.maxParticipants;
    if (maxParticipants !== undefined && maxParticipants !== null && maxParticipants !== '') {
      const n = Number(maxParticipants);
      if (!Number.isInteger(n) || n < 2 || n > 50) {
        throw new RoomError('BAD_LIMIT', 'Лимит участников должен быть целым числом от 2 до 50');
      }
      max = n;
    }
    const token = crypto.randomBytes(32).toString('base64url');
    const room = {
      id: randomId('room'),
      ownerId: ownerId || null,
      persistent: !!persistent,
      open: !!open,
      token,
      tokenHash: crypto.createHash('sha256').update(token, 'utf8').digest(),
      createdAt: Date.now(),
      maxParticipants: max,
      chatHistory: [],
      host: {
        client: null,
        viewers: new Set(),
        online: false,
        state: { muted: false, speaking: false, screen: false },
        graceTimer: null,
      },
      participants: new Map(),
      pending: new Map(),
      resumeEntries: new Map(),
    };
    this.rooms.set(room.id, room);
    this._everHadRooms = true;
    this.log(`room created ${room.id} max=${max} owner=${ownerId ? 'yes' : 'admin'} persistent=${room.persistent ? 'yes' : 'no'} open=${room.open ? 'yes' : 'no'}`);
    this._saveState();
    return room;
  }

  getRoomSummary(roomId = null) {
    const room = roomId ? this.rooms.get(roomId) : this.activeRoom;
    if (!room) {
      return { active: false, maxParticipants: this.config.maxParticipants };
    }
    return this.roomSummary(room);
  }

  setRoomOpen(roomId, open) {
    const room = this.getRoomById(roomId);
    if (!room) return null;
    room.open = !!open;
    this._saveState();
    return this.roomSummary(room);
  }

  listOpenRooms() {
    return [...this.rooms.values()].filter((r) => r.open).map((r) => this.publicRoomSummary(r));
  }

  _hostSockets(room) {
    const out = [];
    if (room?.host?.client) out.push(room.host.client);
    const viewers = room?.host?.viewers;
    if (viewers && typeof viewers.forEach === 'function') {
      for (const c of viewers) { if (c && c !== room.host.client) out.push(c); }
    }
    return out;
  }

  _isHostSocket(room, client) {
    if (!room || !client) return false;
    if (room.host.client === client) return true;
    return !!(room.host.viewers && room.host.viewers.has(client));
  }

  _sendToHostSockets(room, msg) {
    for (const c of this._hostSockets(room)) {
      try { c.send(msg); } catch { /* ignore */ }
    }
  }

  roomSummary(room) {
    const participants = [
      { id: 'host', name: 'Zisvit', role: 'host', online: !!room.host.online },
      ...[...room.participants.values()].map((p) => ({ id: p.id, name: p.name, role: 'guest', online: !!p.client })),
    ];
    const totalParticipants = 1 + room.participants.size;
    return {
      active: true,
      roomId: room.id,
      url: `${this.config.publicUrl}${this.config.basePath}/j/${room.token}`,
      path: `${this.config.basePath}/j/${room.token}`,
      createdAt: room.createdAt,
      approvedGuests: room.participants.size,
      totalParticipants,
      participantCount: totalParticipants,
      pending: room.pending.size,
      maxParticipants: room.maxParticipants,
      hostOnline: room.host.online,
      persistent: !!room.persistent,
      open: !!room.open,
      ownerId: room.ownerId ? String(room.ownerId).slice(0, 8) : null,
      participants,
    };
  }

  publicRoomSummary(room) {
    const totalParticipants = 1 + room.participants.size;
    return {
      active: true,
      roomId: room.id,
      createdAt: room.createdAt,
      approvedGuests: room.participants.size,
      totalParticipants,
      participantCount: totalParticipants,
      maxParticipants: room.maxParticipants,
      hostOnline: !!room.host.online,
      persistent: !!room.persistent,
      open: !!room.open,
    };
  }

  listRooms() {
    return [...this.rooms.values()].map((r) => this.roomSummary(r));
  }

  getRoomById(roomId) {
    if (typeof roomId !== 'string' || !roomId) return null;
    return this.rooms.get(roomId) || null;
  }

  getRoomByToken(token) {
    if (typeof token !== 'string' || !token) return null;
    for (const room of this.rooms.values()) {
      if (this.tokenValid(room, token)) return room;
    }
    return null;
  }

  roomForClient(client) {
    const m = this.meta.get(client);
    if (!m || typeof m.roomId !== 'string') return null;
    return this.rooms.get(m.roomId) || null;
  }

  hostPeer(room) {
    return {
      id: 'host',
      name: 'Хост',
      isHost: true,
      muted: room.host.state.muted,
      speaking: room.host.state.speaking,
      screen: !!room.host.state.screen,
      avatar: typeof room.host.avatar === 'string' ? room.host.avatar : '',
    };
  }

  guestPublic(participant) {
    return {
      id: participant.id,
      name: participant.name,
      isHost: false,
      muted: participant.state.muted,
      speaking: participant.state.speaking,
      screen: !!participant.state.screen,
      avatar: typeof participant.avatar === 'string' ? participant.avatar : '',
    };
  }

  participantsFor(room, excludeId) {
    const list = [];
    if (excludeId !== 'host') list.push(this.hostPeer(room));
    for (const p of room.participants.values()) {
      if (p.id !== excludeId) list.push(this.guestPublic(p));
    }
    return list;
  }

  livekitPayload(room, identity, name) {
    if (!this.config.livekitEnabled) return null;
    return {
      enabled: true,
      url: this.config.livekitPublicUrl,
      token: createLiveKitToken({
        apiKey: this.config.livekitApiKey,
        apiSecret: this.config.livekitApiSecret,
        roomName: room.id,
        identity,
        name,
      }),
      roomName: room.id,
    };
  }

  hostRoomState(room) {
    return {
      type: 'room.state',
      roomId: room.id,
      participants: [this.hostPeer(room), ...[...room.participants.values()].map((p) => this.guestPublic(p))],
      pending: [...room.pending.values()].map((r) => ({ requestId: r.requestId, guestId: r.guestId, name: r.name })),
      maxParticipants: room.maxParticipants,
      iceServers: buildIceServers(this.config, 'host'),
      livekit: this.livekitPayload(room, 'host', 'Zisvit'),
    };
  }

  sendHostState(room) {
    if (!room.host.online && this._hostSockets(room).length === 0) return;
    const msg = this.hostRoomState(room);
    this._sendToHostSockets(room, msg);
  }

  hostOnline(room) {
    return room.host.online && room.host.client;
  }

  broadcastGuests(room, msg) {
    for (const p of room.participants.values()) {
      if (p.client) p.client.send(msg);
    }
  }

  broadcastOthers(room, excludeId, msg) {
    if (excludeId !== 'host') {
      this._sendToHostSockets(room, msg);
    }
    for (const p of room.participants.values()) {
      if (p.id === excludeId) continue;
      if (p.client) p.client.send(msg);
    }
  }

  assertHost(client) {
    const m = this.meta.get(client);
    const room = m?.roomId ? this.rooms.get(m.roomId) : null;
    if (!room || !m || m.role !== 'host' || m.observer || !this._isHostSocket(room, client)) {
      throw new RoomError('FORBIDDEN', 'Недостаточно прав');
    }
    return room;
  }

  hostAttach(client, roomId = null) {
    const isAdmin = !!client.hostAuthenticated;
    const ownerId = typeof client.ownerId === 'string' && client.ownerId ? client.ownerId : null;
    if (!isAdmin && !ownerId) {
      throw new RoomError('UNAUTHORIZED', 'Требуется вход хоста');
    }
    let room = null;
    if (typeof roomId === 'string' && roomId) room = this.rooms.get(roomId) || null;
    else if (isAdmin) room = this.activeRoom;
    else room = this.getRoomByOwner(ownerId);

    if (!room) {
      client.send({ type: 'error', code: 'NO_ROOM', message: 'Нет активной комнаты' });
      return;
    }
    const isOwner = !!((ownerId && room.ownerId && ownerId === room.ownerId) || (isAdmin && !room.ownerId));
    if (!isAdmin && !isOwner) {
      throw new RoomError('UNAUTHORIZED', 'Требуется вход хоста');
    }
    if (!room.host.viewers) room.host.viewers = new Set();
    // Remove this client from viewers if it was there (reconnect)
    room.host.viewers.delete(client);

    const prev = room.host.client;
    let replaced = false;
    const adminViewingOther = isAdmin && !isOwner && !!prev && prev !== client;
    if (adminViewingOther) {
      // Админ просматривает чужую комнату: не отбираем медиа у владельца, подключаем как наблюдателя.
      room.host.viewers.add(client);
      this.meta.set(client, { role: 'host', roomId: room.id, observer: true, ownerId: ownerId || null, admin: !!isAdmin });
      client.send(this.hostRoomState(room));
      client.send({ type: 'chat.history', items: room.chatHistory.slice(-50) });
      client.send({ type: 'host.mode', mode: 'observer', message: 'Режим просмотра: вы наблюдаете комнату. Медиа-хост остаётся у владельца.' });
      return;
    }

    if (prev && prev !== client) {
      // Demote previous primary to observer instead of kicking it.
      // This keeps the other device/tab alive (no "пульт открыт в другой вкладке" dead-end)
      // while the new tab becomes the active media host.
      room.host.viewers.add(prev);
      const prevMeta = this.meta.get(prev);
      this.meta.set(prev, { role: 'host', roomId: room.id, observer: true, ownerId: prevMeta?.ownerId || null, admin: !!prevMeta?.admin });
      try {
        prev.send({ type: 'host.mode', mode: 'observer', message: 'Пульт открыт на другом устройстве. Этот экран переведён в режим просмотра.' });
      } catch { /* ignore */ }
      replaced = true;
    }
    const wasOffline = !room.host.online;
    clearTimeout(room.host.graceTimer);
    room.host.graceTimer = null;
    room.host.client = client;
    room.host.online = true;
    this.meta.set(client, { role: 'host', roomId: room.id, observer: false, ownerId: ownerId || null, admin: !!isAdmin });
    client.send(this.hostRoomState(room));
    client.send({ type: 'chat.history', items: room.chatHistory.slice(-50) });
    client.send({ type: 'host.mode', mode: 'primary' });
    if (wasOffline || replaced) {
      this.broadcastGuests(room, { type: 'host.online' });
      const hostPeer = this.hostPeer(room);
      for (const p of room.participants.values()) {
        if (p.client) p.client.send({ type: 'peer.joined', peer: hostPeer });
      }
    }
  }

  tokenValid(room, token) {
    if (typeof token !== 'string' || !token) return false;
    const a = crypto.createHash('sha256').update(token, 'utf8').digest();
    const b = room.tokenHash;
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  decline(client, reason) {
    client.send({ type: 'join.declined', reason });
    client.close(4003, 'declined');
  }

  guestJoin(client, msg) {
    const name = normalizeGuestName(msg?.name);
    if (!name.ok) {
      client.send({ type: 'error', code: 'INVALID_NAME', message: 'Имя должно быть от 1 до 32 символов' });
      return;
    }
    const joinGate = this.consumeJoinAttempt(client.ip);
    if (!joinGate.allowed) {
      client.send({ type: 'error', code: 'RATE_LIMITED', message: 'Слишком много попыток входа. Попробуйте позже.' });
      return;
    }
    const existing = this.meta.get(client);
    if (existing && existing.role === 'guest') {
      client.send({ type: 'error', code: 'ALREADY_JOINED', message: 'Вы уже в комнате' });
      return;
    }
    if (existing && existing.role === 'pending') {
      client.send({ type: 'error', code: 'ALREADY_PENDING', message: 'Заявка уже отправлена' });
      return;
    }
    if (existing && existing.role === 'host') {
      client.send({ type: 'error', code: 'ALREADY_HOST', message: 'Хост уже подключён' });
      return;
    }
    const token = typeof msg?.token === 'string' ? msg.token : '';
    const requestedRoomId = typeof msg?.roomId === 'string' ? msg.roomId : '';
    // Token join (private link) OR open-room join by roomId.
    let room = token ? this.getRoomByToken(token) : null;
    if (!room && requestedRoomId) {
      const candidate = this.getRoomById(requestedRoomId);
      if (candidate && candidate.open) room = candidate;
    }
    if (!room) {
      this.decline(client, 'invalid_link');
      return;
    }
    if (room.participants.size >= room.maxParticipants - 1) {
      this.decline(client, 'full');
      return;
    }
    const requestId = randomId('r_');
    const guestId = randomId('p_');
    const avatar = typeof msg?.avatar === 'string' && msg.avatar.startsWith('data:image/') && msg.avatar.length <= 120000 ? msg.avatar : '';
    const req = {
      requestId,
      guestId,
      name: name.value,
      avatar,
      client,
      createdAt: Date.now(),
      timer: null,
    };
    // Open room: admit immediately (no host approval needed).
    if (room.open) {
      this.acceptGuest(room, req);
      return;
    }
    if (room.pending.size >= MAX_PENDING) {
      this.decline(client, 'busy');
      return;
    }
    req.timer = setTimeout(() => this.handlePendingTimeout(room, requestId), this.config.pendingTimeoutMs);
    req.timer.unref?.();
    room.pending.set(requestId, req);
    this.meta.set(client, { role: 'pending', roomId: room.id, requestId });
    client.send({ type: 'join.pending', requestId });
    if (this.hostOnline(room) || this._hostSockets(room).length > 0) {
      this._sendToHostSockets(room, { type: 'join.request', requestId, guestId, name: req.name });
      this.sendHostState(room);
    }
  }

  handlePendingTimeout(room, requestId) {
    if (!this.rooms.has(room.id)) return;
    const req = room.pending.get(requestId);
    if (!req) return;
    clearTimeout(req.timer);
    room.pending.delete(requestId);
    this.meta.set(req.client, { role: 'idle' });
    try {
      req.client.send({ type: 'join.declined', reason: 'timeout' });
      req.client.close(4003, 'timeout');
    } catch {
      // ignore
    }
    this.sendHostState(room);
  }

  removePending(room, requestId) {
    const req = room.pending.get(requestId);
    if (!req) return;
    clearTimeout(req.timer);
    room.pending.delete(requestId);
    const m = this.meta.get(req.client);
    if (m && m.role === 'pending' && m.requestId === requestId) this.meta.delete(req.client);
    this.sendHostState(room);
  }

  guestCancel(client) {
    const m = this.meta.get(client);
    const room = this.roomForClient(client);
    if (!m || !room) return;
    if (m.role !== 'pending') return;
    this.removePending(room, m.requestId);
  }

  hostDecide(client, msg) {
    const room = this.assertHost(client);
    const req = room.pending.get(msg.requestId);
    if (!req) {
      client.send({ type: 'error', code: 'REQUEST_NOT_FOUND', message: 'Заявка не найдена' });
      return;
    }
    clearTimeout(req.timer);
    room.pending.delete(req.requestId);
    if (!msg.accept) {
      this.meta.set(req.client, { role: 'idle' });
      try {
        req.client.send({ type: 'join.declined', reason: 'declined_by_host' });
        req.client.close(4003, 'declined');
      } catch {
        // ignore
      }
      this.sendHostState(room);
      return;
    }
    if (room.participants.size >= room.maxParticipants - 1) {
      this.meta.set(req.client, { role: 'idle' });
      try {
        req.client.send({ type: 'join.declined', reason: 'full' });
        req.client.close(4003, 'full');
      } catch {
        // ignore
      }
      this.sendHostState(room);
      return;
    }
    this.acceptGuest(room, req);
  }

  acceptGuest(room, req) {
    const resumeToken = crypto.randomBytes(24).toString('base64url');
    const participant = {
      id: req.guestId,
      name: req.name,
      avatar: typeof req.avatar === 'string' ? req.avatar : '',
      client: req.client,
      state: { muted: false, speaking: false, screen: false },
      resumeTokenHash: hashHex(resumeToken),
    };
    room.participants.set(participant.id, participant);
    this.meta.set(req.client, { role: 'guest', roomId: room.id, peerId: participant.id });
    const others = this.participantsFor(room, participant.id);
    req.client.send({
      type: 'join.accepted',
      selfId: participant.id,
      resumeToken,
      participants: others,
      iceServers: buildIceServers(this.config, participant.id),
      livekit: this.livekitPayload(room, participant.id, participant.name),
      history: room.chatHistory.slice(-50),
    });
    this.broadcastOthers(room, participant.id, {
      type: 'peer.joined',
      peer: this.guestPublic(participant),
    });
    this.sendHostState(room);
    this._saveState();
    this.log(`guest joined ${participant.id}`);
  }

  resumeFailed(client) {
    client.send({ type: 'error', code: 'RESUME_EXPIRED', message: 'Сессия истекла, требуется повторное подтверждение' });
  }

  guestResume(client, msg) {
    const token = typeof msg?.resumeToken === 'string' ? msg.resumeToken : '';
    if (!token) {
      this.resumeFailed(client);
      return;
    }
    const gate = this.consumeJoinAttempt(client.ip);
    if (!gate.allowed) {
      client.send({ type: 'error', code: 'RATE_LIMITED', message: 'Слишком много попыток. Попробуйте позже.' });
      return;
    }
    const key = hashHex(token);
    let room = null;
    let entry = null;
    for (const r of this.rooms.values()) {
      const e = r.resumeEntries.get(key);
      if (e) { room = r; entry = e; break; }
    }
    // Race: old WS close not processed yet, participant still active with same resume hash.
    if (!room || !entry) {
      for (const r of this.rooms.values()) {
        for (const p of r.participants.values()) {
          if (p.resumeTokenHash === key) { room = r; entry = { peerId: p.id, name: p.name, avatar: typeof p.avatar === 'string' ? p.avatar : '', state: p.state || { muted:false,speaking:false,screen:false }, active:true }; break; }
        }
        if (entry) break;
      }
    }
    if (!room || !entry) {
      this.resumeFailed(client);
      return;
    }
    if (!entry.active && room.participants.size >= room.maxParticipants - 1) {
      this.resumeFailed(client);
      return;
    }
    if (!entry.active) {
      clearTimeout(entry.timer);
      room.resumeEntries.delete(key);
    } else {
      // replace active stale client
      const oldP = room.participants.get(entry.peerId);
      if (oldP && oldP.client && oldP.client !== client) {
        const oldClient = oldP.client;
        this.meta.set(oldClient, { role: 'idle' });
        try { oldClient.close(4005, 'resumed'); } catch {}
      }
    }
    const resumeToken = crypto.randomBytes(24).toString('base64url');
    const participant = {
      id: entry.peerId,
      name: entry.name,
      avatar: typeof entry.avatar === 'string' ? entry.avatar : '',
      client,
      state: entry.state || { muted: false, speaking: false, screen: false },
      resumeTokenHash: hashHex(resumeToken),
    };
    room.participants.set(participant.id, participant);
    this.meta.set(client, { role: 'guest', roomId: room.id, peerId: participant.id });
    client.send({
      type: 'join.accepted',
      selfId: participant.id,
      resumeToken,
      participants: this.participantsFor(room, participant.id),
      iceServers: buildIceServers(this.config, participant.id),
      livekit: this.livekitPayload(room, participant.id, participant.name),
      resumed: true,
      history: room.chatHistory.slice(-50),
    });
    this.broadcastOthers(room, participant.id, {
      type: 'peer.joined',
      peer: this.guestPublic(participant),
    });
    this.sendHostState(room);
    this._saveState();
    this.log(`guest resumed ${participant.id}`);
  }

  hostKick(client, msg) {
    const room = this.assertHost(client);
    const p = room.participants.get(msg.peerId);
    if (!p) {
      client.send({ type: 'error', code: 'PEER_NOT_FOUND', message: 'Участник не найден' });
      return;
    }
    room.participants.delete(p.id);
    for (const [k, e] of room.resumeEntries.entries()) {
      if (k === p.resumeTokenHash || e?.peerId === p.id) {
        clearTimeout(e?.timer);
        room.resumeEntries.delete(k);
      }
    }
    const guestClient = p.client;
    this.meta.set(guestClient, { role: 'idle' });
    try {
      guestClient.send({ type: 'kicked', reason: 'kicked' });
      guestClient.close(4003, 'kicked');
    } catch {
      // ignore
    }
    this.broadcastOthers(room, p.id, { type: 'peer.left', peerId: p.id, reason: 'kicked' });
    this.sendHostState(room);
    this._saveState();
    this.log(`guest kicked ${p.id}`);
  }

  hostEnd(client) {
    const room = this.assertHost(client);
    this.log(`host.end requested ${room.id}`);
    // Не удаляем комнату по нажатию "Завершить звонок" — только завершаем сессию.
    // Полное удаление — явным действием "Удалить комнату".
    this.endRoomSession(room, 'host_ended');
  }

  endRoomSession(room, reason) {
    if (!room || !this.rooms.has(room.id)) return;
    clearTimeout(room.host.graceTimer);
    room.host.graceTimer = null;
    for (const req of room.pending.values()) {
      clearTimeout(req.timer);
      this.meta.set(req.client, { role: 'idle' });
      try {
        req.client.send({ type: 'join.declined', reason: 'room_closed' });
        req.client.close(4003, 'closed');
      } catch {}
    }
    room.pending.clear();
    for (const entry of room.resumeEntries.values()) clearTimeout(entry.timer);
    room.resumeEntries.clear();
    for (const p of room.participants.values()) {
      this.meta.set(p.client, { role: 'idle' });
      try {
        p.client.send({ type: 'room.closed', reason });
        p.client.close(4003, 'closed');
      } catch {}
    }
    room.participants.clear();
    clearTimeout(room.host.graceTimer);
    room.host.graceTimer = null;
    const hostSockets = this._hostSockets(room);
    room.host.client = null;
    room.host.viewers = new Set();
    room.host.online = false;
    for (const hc of hostSockets) {
      this.meta.set(hc, { role: 'idle' });
      try { hc.send({ type: 'room.closed', reason }); hc.close(4003, 'closed'); } catch {}
    }
    room.host.state = { muted: false, speaking: false, screen: false };
    room.chatHistory = [];
    this.log(`room session ended ${room.id} reason=${reason} persistent=yes`);
    this._saveState();
  }

  closeRoom(room, reason) {
    if (!room || !this.rooms.has(room.id)) return;
    this.log(`room closed ${room.id} reason=${reason} persistent=${room.persistent ? 'yes' : 'no'}`);
    this.rooms.delete(room.id);
    clearTimeout(room.host.graceTimer);
    for (const req of room.pending.values()) {
      clearTimeout(req.timer);
      this.meta.set(req.client, { role: 'idle' });
      try {
        req.client.send({ type: 'join.declined', reason: 'room_closed' });
        req.client.close(4003, 'closed');
      } catch {
        // ignore
      }
    }
    room.pending.clear();
    for (const entry of room.resumeEntries.values()) clearTimeout(entry.timer);
    room.resumeEntries.clear();
    for (const p of room.participants.values()) {
      this.meta.set(p.client, { role: 'idle' });
      try {
        p.client.send({ type: 'room.closed', reason });
        p.client.close(4003, 'closed');
      } catch {
        // ignore
      }
    }
    room.participants.clear();
    const hostSockets = this._hostSockets(room);
    room.host.client = null;
    room.host.viewers = new Set();
    room.host.online = false;
    for (const hc of hostSockets) {
      this.meta.set(hc, { role: 'idle' });
      try { hc.send({ type: 'room.closed', reason }); hc.close(4003, 'closed'); } catch {}
    }
    this.log(`room closed ${room.id} reason=${reason}`);
    this._saveState();
  }

  signal(client, msg) {
    const m = this.meta.get(client);
    const room = this.roomForClient(client);
    if (!room || !m) {
      throw new RoomError('FORBIDDEN', 'Недостаточно прав');
    }
    let from;
    if (m.role === 'host') {
      if (room.host.client !== client) throw new RoomError('FORBIDDEN', 'Недостаточно прав');
      from = 'host';
    } else if (m.role === 'guest') {
      const p = room.participants.get(m.peerId);
      if (!p || p.client !== client) throw new RoomError('FORBIDDEN', 'Недостаточно прав');
      from = p.id;
    } else {
      throw new RoomError('FORBIDDEN', 'Сигналинг доступен только участникам комнаты');
    }
    const to = msg.to;
    if (to === from) return;
    let target = null;
    if (to === 'host') target = room.host.client;
    else target = room.participants.get(to)?.client || null;
    if (!target) {
      this.log(`signal dropped from=${from} to=${to} type=${msg.data?.type || 'unknown'}`);
      return;
    }
    target.send({ type: 'signal', from, data: msg.data });
  }

  stateUpdate(client, msg) {
    const m = this.meta.get(client);
    const room = this.roomForClient(client);
    if (!room || !m) {
      throw new RoomError('FORBIDDEN', 'Недостаточно прав');
    }
    const state = { muted: !!msg.muted, speaking: !!msg.speaking, screen: !!msg.screen };
    let from;
    if (m.role === 'host') {
      if (room.host.client !== client) throw new RoomError('FORBIDDEN', 'Недостаточно прав');
      room.host.state = state;
      from = 'host';
    } else if (m.role === 'guest') {
      const p = room.participants.get(m.peerId);
      if (!p || p.client !== client) throw new RoomError('FORBIDDEN', 'Недостаточно прав');
      p.state = state;
      from = p.id;
    } else {
      throw new RoomError('FORBIDDEN', 'Недостаточно прав');
    }
    this.broadcastOthers(room, from, { type: 'peer.state', peerId: from, ...state });
  }

  profileUpdate(client, msg) {
    const m = this.meta.get(client);
    const room = this.roomForClient(client);
    if (!room || !m) throw new RoomError('FORBIDDEN', 'Недостаточно прав');
    const avatar = typeof msg.avatar === 'string' ? msg.avatar : undefined;
    const name = typeof msg.name === 'string' ? msg.name : undefined;
    if (m.role === 'host') {
      if (!this._isHostSocket(room, client)) throw new RoomError('FORBIDDEN', 'Недостаточно прав');
      if (avatar !== undefined) room.host.avatar = avatar;
      if (name) room.host.name = name.trim().slice(0, 40) || 'Хост';
      this.broadcastRoom(room, { type: 'peer.updated', peer: this.hostPeer(room) });
      this.sendHostState(room);
      return;
    }
    if (m.role === 'guest') {
      const p = room.participants.get(m.peerId);
      if (!p || p.client !== client) throw new RoomError('FORBIDDEN', 'Недостаточно прав');
      if (avatar !== undefined) p.avatar = avatar;
      if (typeof name === 'string') {
        const nn = normalizeGuestName(name);
        if (nn.ok) p.name = nn.value;
      }
      this.broadcastRoom(room, { type: 'peer.updated', peer: this.guestPublic(p) });
      this.sendHostState(room);
      return;
    }
    throw new RoomError('FORBIDDEN', 'Недостаточно прав');
  }

  _chatSender(client) {
    const room = this.roomForClient(client);
    const m = this.meta.get(client);
    if (!room || !m) throw new RoomError('FORBIDDEN', 'Недостаточно прав');
    let fromId;
    let fromName;
    if (m.role === 'host') {
      if (!this._isHostSocket(room, client)) throw new RoomError('FORBIDDEN', 'Недостаточно прав');
      fromId = 'host';
      fromName = 'Zisvit';
    } else if (m.role === 'guest') {
      const p = room.participants.get(m.peerId);
      if (!p || p.client !== client) throw new RoomError('FORBIDDEN', 'Недостаточно прав');
      fromId = p.id;
      fromName = p.name || 'Гость';
    } else {
      throw new RoomError('FORBIDDEN', 'Недостаточно прав');
    }
    return { room, fromId, fromName };
  }

  chat(client, msg) {
    const { room, fromId, fromName } = this._chatSender(client);
    const text = String(msg.text || '').trim().slice(0, 1000);
    if (!text) throw new RoomError('INVALID_MESSAGE', 'Пустое сообщение');
    const out = { type: 'chat.message', id: randomId('m'), from: fromId, name: fromName, text, at: Date.now() };
    room.chatHistory.push({ id: out.id, from: fromId, name: fromName, text, at: out.at });
    if (room.chatHistory.length > 50) room.chatHistory.splice(0, room.chatHistory.length - 50);
    this.broadcastRoom(room, out);
  }

  chatEdit(client, msg) {
    const { room, fromId } = this._chatSender(client);
    const id = String(msg.id || '');
    const text = String(msg.text || '').trim().slice(0, 1000);
    if (!id) throw new RoomError('INVALID_MESSAGE', 'Некорректный id');
    if (!text) throw new RoomError('INVALID_MESSAGE', 'Пустое сообщение');
    const item = room.chatHistory.find((m) => m && m.id === id);
    if (!item) throw new RoomError('NOT_FOUND', 'Сообщение не найдено');
    if (item.from !== fromId) throw new RoomError('FORBIDDEN', 'Можно редактировать только свои сообщения');
    item.text = text;
    item.editedAt = Date.now();
    this.broadcastRoom(room, { type: 'chat.updated', id, text, editedAt: item.editedAt });
  }

  chatDelete(client, msg) {
    const { room, fromId } = this._chatSender(client);
    const id = String(msg.id || '');
    if (!id) throw new RoomError('INVALID_MESSAGE', 'Некорректный id');
    const idx = room.chatHistory.findIndex((m) => m && m.id === id);
    if (idx < 0) throw new RoomError('NOT_FOUND', 'Сообщение не найдено');
    if (room.chatHistory[idx].from !== fromId) throw new RoomError('FORBIDDEN', 'Можно удалять только свои сообщения');
    room.chatHistory.splice(idx, 1);
    this.broadcastRoom(room, { type: 'chat.deleted', id });
  }

  file(client, msg) {
    const room = this.roomForClient(client);
    const m = this.meta.get(client);
    if (!room || !m) throw new RoomError('FORBIDDEN', 'Недостаточно прав');
    let fromId;
    let fromName;
    if (m.role === 'host') {
      if (!this._isHostSocket(room, client)) throw new RoomError('FORBIDDEN', 'Недостаточно прав');
      fromId = 'host';
      fromName = 'Zisvit';
    } else if (m.role === 'guest') {
      const p = room.participants.get(m.peerId);
      if (!p || p.client !== client) throw new RoomError('FORBIDDEN', 'Недостаточно прав');
      fromId = p.id;
      fromName = p.name || 'Гость';
    } else {
      throw new RoomError('FORBIDDEN', 'Недостаточно прав');
    }
    const now = Date.now();
    const tx = m.fileTx;
    const expired = tx && now - tx.startedAt > 600000;
    if (expired) m.fileTx = null;
    const active = m.fileTx || null;

    if (msg.type === 'file.start') {
      if (active) throw new RoomError('RATE_LIMITED', 'Дождитесь окончания текущей передачи');
      const maxFile = 25 * 1024 * 1024;
      if (!Number.isInteger(msg.size) || msg.size < 0 || msg.size > maxFile) throw new RoomError('TOO_LARGE', 'Файл слишком большой (макс. 25 МБ)');
      if (!Number.isInteger(msg.chunks) || msg.chunks < 1 || msg.chunks > 800) throw new RoomError('INVALID_MESSAGE', 'Некорректные параметры файла');
      m.fileTx = { id: msg.id, size: msg.size, chunks: msg.chunks, next: 0, bytes: 0, startedAt: now };
      const out = {
        type: 'file.start', from: fromId, fromName, at: now,
        id: msg.id, name: msg.name, encName: msg.encName || null,
        size: msg.size, mime: msg.mime, chunks: msg.chunks, sha: msg.sha || null,
      };
      this.broadcastRoom(room, out);
      return;
    }
    if (!active || active.id !== msg.id) throw new RoomError('INVALID_MESSAGE', 'Передача файла не найдена');
    if (msg.type === 'file.chunk') {
      if (msg.i !== active.next) throw new RoomError('INVALID_MESSAGE', 'Нарушен порядок частей файла');
      // Bound incoming payload to ~2x declared size: base64 (1.33x) plus
      // AES-GCM E2E ciphertext of base64 (~1.78x total).
      if (active.bytes + msg.data.length > active.size * 2 + 131072) throw new RoomError('TOO_LARGE', 'Файл превышает объявленный размер');
      active.next += 1;
      active.bytes += msg.data.length;
      this.broadcastRoom(room, { type: 'file.chunk', from: fromId, id: msg.id, i: msg.i, data: msg.data });
      return;
    }
    if (msg.type === 'file.end') {
      if (active.next !== active.chunks) throw new RoomError('INVALID_MESSAGE', 'Файл передан не полностью');
      m.fileTx = null;
      this.broadcastRoom(room, { type: 'file.end', from: fromId, id: msg.id });
      return;
    }
    if (msg.type === 'file.cancel') {
      m.fileTx = null;
      this.broadcastRoom(room, { type: 'file.cancel', from: fromId, id: msg.id });
    }
  }

  typing(client, msg) {
    const room = this.roomForClient(client);
    const m = this.meta.get(client);
    if (!room || !m) throw new RoomError('FORBIDDEN', 'Недостаточно прав');
    let fromId;
    let fromName;
    if (m.role === 'host' && this._isHostSocket(room, client)) {
      fromId = 'host'; fromName = 'Zisvit';
    } else if (m.role === 'guest') {
      const p = room.participants.get(m.peerId);
      if (!p || p.client !== client) throw new RoomError('FORBIDDEN', 'Недостаточно прав');
      fromId = p.id; fromName = p.name || 'Гость';
    } else {
      throw new RoomError('FORBIDDEN', 'Недостаточно прав');
    }
    this.broadcastOthers(room, fromId, { type: 'peer.typing', from: fromId, name: fromName, typing: !!msg.typing });
  }

  broadcastRoom(room, out) {
    this._sendToHostSockets(room, out);
    for (const p of room.participants.values()) {
      if (p.client) p.client.send(out);
    }
  }

  disconnect(client) {
    const m = this.meta.get(client);
    this.meta.delete(client);
    if (!m) return;
    const room = m.roomId ? this.rooms.get(m.roomId) : null;
    if (!room) return;
    if (m.role === 'host') {
      if (!room.host.viewers) room.host.viewers = new Set();
      if (room.host.client === client) {
        room.host.client = null;
        room.host.online = false;
        this.broadcastGuests(room, { type: 'host.offline' });
        clearTimeout(room.host.graceTimer);
        room.host.graceTimer = setTimeout(() => {
          if (this.rooms.has(room.id) && !room.host.online) {
            // Не удаляем комнату без явного действия пользователя: она должна
            // оставаться в интерфейсе, пока не нажмут "Завершить/Удалить".
            room.host.online = false;
            this._scheduleSave();
          }
        }, this.config.hostGraceMs);
        room.host.graceTimer.unref?.();
      } else if (room.host.viewers.has(client)) {
        room.host.viewers.delete(client);
      } else {
        // stale socket
        return;
      }
      return;
    }
    if (m.role === 'pending') {
      this.removePending(room, m.requestId);
      return;
    }
    if (m.role === 'guest') {
      const p = room.participants.get(m.peerId);
      if (!p || p.client !== client) return;
      room.participants.delete(p.id);
      this.broadcastOthers(room, p.id, { type: 'peer.left', peerId: p.id, reason: 'disconnected' });
      this.sendHostState(room);
      const entry = { peerId: p.id, name: p.name, avatar: typeof p.avatar === 'string' ? p.avatar : '', state: p.state, createdAt: Date.now(), timer: null };
      entry.timer = setTimeout(() => {
        room.resumeEntries.delete(p.resumeTokenHash);
        this._saveState();
      }, this.config.guestResumeMs);
      entry.timer.unref?.();
      room.resumeEntries.set(p.resumeTokenHash, entry);
      this._saveState();
    }
  }
}
