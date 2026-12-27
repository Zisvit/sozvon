import { RoomError } from './rooms.js';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isStr = (v, min = 0, max = Infinity) => typeof v === 'string' && v.length >= min && v.length <= max;

function sanitizeSignalData(data) {
  if (!isObj(data)) return null;
  if (data.type === 'offer' || data.type === 'answer') {
    if (!isStr(data.sdp, 10, 14000)) return null;
    return { type: data.type, sdp: data.sdp };
  }
  if (data.type === 'candidate') {
    const c = data.candidate;
    if (c === null) return { type: 'candidate', candidate: null };
    if (!isObj(c) || !isStr(c.candidate, 0, 2000)) return null;
    if (c.sdpMLineIndex != null && !Number.isInteger(c.sdpMLineIndex)) return null;
    return {
      type: 'candidate',
      candidate: {
        candidate: c.candidate,
        sdpMid: typeof c.sdpMid === 'string' ? c.sdpMid.slice(0, 64) : null,
        sdpMLineIndex: Number.isInteger(c.sdpMLineIndex) ? c.sdpMLineIndex : null,
        usernameFragment: typeof c.usernameFragment === 'string' ? c.usernameFragment.slice(0, 128) : null,
      },
    };
  }
  return null;
}

export function validateMessage(raw) {
  if (!isObj(raw) || typeof raw.type !== 'string') return { ok: false, error: 'Некорректное сообщение' };
  switch (raw.type) {
    case 'host.attach':
      if (raw.roomId != null && !isStr(raw.roomId, 1, 64)) return { ok: false, error: 'Некорректный идентификатор комнаты' };
      return { ok: true, msg: { type: raw.type, roomId: isStr(raw.roomId, 1, 64) ? raw.roomId : null } };
    case 'host.end':
      if (raw.roomId != null && !isStr(raw.roomId, 1, 64)) return { ok: false, error: 'Некорректный идентификатор комнаты' };
      return { ok: true, msg: { type: raw.type, roomId: isStr(raw.roomId, 1, 64) ? raw.roomId : null } };
    case 'guest.cancel':
    case 'ping':
      return { ok: true, msg: { type: raw.type } };
    case 'chat.typing':
      if (typeof raw.typing !== 'boolean') return { ok: false, error: 'Некорректный статус набора' };
      return { ok: true, msg: { type: 'chat.typing', typing: raw.typing } };
    case 'chat.send':
      if (!isStr(raw.text, 1, 1000)) return { ok: false, error: 'Сообщение должно быть от 1 до 1000 символов' };
      return { ok: true, msg: { type: raw.type, text: raw.text.trim() } };
    case 'chat.edit':
      if (!isStr(raw.id, 1, 64)) return { ok: false, error: 'Некорректный id сообщения' };
      if (!isStr(raw.text, 1, 1000)) return { ok: false, error: 'Сообщение должно быть от 1 до 1000 символов' };
      return { ok: true, msg: { type: raw.type, id: raw.id, text: raw.text.trim() } };
    case 'chat.delete':
      if (!isStr(raw.id, 1, 64)) return { ok: false, error: 'Некорректный id сообщения' };
      return { ok: true, msg: { type: raw.type, id: raw.id } };
    case 'file.start': {
      if (!isStr(raw.id, 8, 40) || !/^[A-Za-z0-9_-]+$/.test(raw.id)) return { ok: false, error: 'Некорректный идентификатор файла' };
      if (!isStr(raw.name, 1, 120) || /[\\/\x00-\x1f\x7f]/.test(raw.name)) return { ok: false, error: 'Некорректное имя файла' };
      if (raw.encName != null && !isStr(raw.encName, 20, 600)) return { ok: false, error: 'Некорректное зашифрованное имя' };
      if (!Number.isSafeInteger(raw.size) || raw.size < 1 || raw.size > 1024 * 1024 * 1024) return { ok: false, error: 'Некорректный размер файла' };
      if (!Number.isInteger(raw.chunks) || raw.chunks < 1 || raw.chunks > 65536) return { ok: false, error: 'Слишком много частей файла' };
      if (raw.mime != null && !isStr(raw.mime, 0, 100)) return { ok: false, error: 'Некорректный тип файла' };
      if (raw.mime && !/^[A-Za-z0-9.+/-]*$/.test(raw.mime)) return { ok: false, error: 'Некорректный тип файла' };
      if (raw.sha != null && !isStr(raw.sha, 40, 50)) return { ok: false, error: 'Некорректная контрольная сумма' };
      return { ok: true, msg: { type: raw.type, id: raw.id, name: raw.name, encName: raw.encName || null, size: raw.size, mime: raw.mime || 'application/octet-stream', chunks: raw.chunks, sha: raw.sha || null } };
    }
    case 'file.chunk':
      if (!isStr(raw.id, 8, 40) || !/^[A-Za-z0-9_-]+$/.test(raw.id)) return { ok: false, error: 'Некорректный идентификатор файла' };
      if (!Number.isInteger(raw.i) || raw.i < 0 || raw.i >= 65536) return { ok: false, error: 'Некорректный номер части' };
      if (!isStr(raw.data, 1, 65536)) return { ok: false, error: 'Некорректные данные части' };
      return { ok: true, msg: { type: raw.type, id: raw.id, i: raw.i, data: raw.data } };
    case 'file.end':
    case 'file.cancel':
      if (!isStr(raw.id, 8, 40) || !/^[A-Za-z0-9_-]+$/.test(raw.id)) return { ok: false, error: 'Некорректный идентификатор файла' };
      return { ok: true, msg: { type: raw.type, id: raw.id } };
    case 'profile.update': {
      const hasAvatar = typeof raw.avatar === 'string';
      const hasName = typeof raw.name === 'string';
      const avatar = hasAvatar ? raw.avatar : '';
      const name = hasName ? raw.name : '';
      if (avatar && (!avatar.startsWith('data:image/') || avatar.length > 70000)) {
        return { ok: false, error: 'Некорректный аватар (слишком большой)' };
      }
      if (name && !isStr(name, 1, 200)) return { ok: false, error: 'Некорректное имя' };
      if (!hasAvatar && !hasName) return { ok: false, error: 'Пустой профиль' };
      if (hasAvatar && avatar !== '' && !avatar.startsWith('data:image/')) {
        return { ok: false, error: 'Некорректный аватар' };
      }
      const msg = { type: raw.type };
      if (hasAvatar) msg.avatar = avatar;
      if (hasName) msg.name = name.trim().slice(0, 40);
      return { ok: true, msg };
    }
    case 'guest.join':
      if (!isStr(raw.name, 1, 200)) {
        return { ok: false, error: 'Некорректные данные входа' };
      }
      if (raw.token != null && typeof raw.token !== 'string') {
        return { ok: false, error: 'Некорректные данные входа' };
      }
      if (raw.roomId != null && typeof raw.roomId !== 'string') {
        return { ok: false, error: 'Некорректные данные входа' };
      }
      const token = typeof raw.token === 'string' ? raw.token : '';
      if (token.length > 0 && (token.length < 16 || token.length > 200)) {
        return { ok: false, error: 'Некорректные данные входа' };
      }
      const roomId = typeof raw.roomId === 'string' ? raw.roomId : '';
      if (roomId.length > 0 && (roomId.length < 6 || roomId.length > 80)) {
        return { ok: false, error: 'Некорректные данные входа' };
      }
      const avatar = typeof raw.avatar === 'string' && raw.avatar.startsWith('data:image/') && raw.avatar.length <= 70000 ? raw.avatar : '';
      return { ok: true, msg: { type: raw.type, token, roomId, name: raw.name, avatar } };
    case 'guest.resume':
      if (!isStr(raw.resumeToken, 16, 200)) return { ok: false, error: 'Некорректный токен возобновления' };
      return { ok: true, msg: { type: raw.type, resumeToken: raw.resumeToken } };
    case 'host.decide':
      if (!isStr(raw.requestId, 1, 64) || typeof raw.accept !== 'boolean') {
        return { ok: false, error: 'Некорректное решение по заявке' };
      }
      return { ok: true, msg: { type: raw.type, requestId: raw.requestId, accept: raw.accept } };
    case 'host.kick':
      if (!isStr(raw.peerId, 1, 64)) return { ok: false, error: 'Некорректный идентификатор участника' };
      return { ok: true, msg: { type: raw.type, peerId: raw.peerId } };
    case 'state.update': {
      if (typeof raw.muted !== 'boolean' || typeof raw.speaking !== 'boolean') {
        return { ok: false, error: 'Некорректное состояние' };
      }
      const msg = { type: raw.type, muted: raw.muted, speaking: raw.speaking };
      if (typeof raw.screen === 'boolean') msg.screen = raw.screen;
      return { ok: true, msg };
    }
    case 'signal': {
      if (!isStr(raw.to, 1, 64)) return { ok: false, error: 'Некорректный получатель сигнала' };
      const data = sanitizeSignalData(raw.data);
      if (!data) return { ok: false, error: 'Некорректный сигнал' };
      return { ok: true, msg: { type: raw.type, to: raw.to, data } };
    }
    default:
      return { ok: false, error: 'Неизвестный тип сообщения', unknownType: true };
  }
}

export class Gateway {
  constructor({ rooms, config, logger = null }) {
    this.rooms = rooms;
    this.config = config;
    this.logger = logger;
    this.maxMessagesPerWindow = 600;
    this.windowMs = 10000;
    this.maxMessageBytes = 96 * 1024;
  }

  attach(ws, { hostAuthenticated = false, ownerId = null, ip = 'unknown' } = {}) {
    const client = {
      hostAuthenticated,
      ownerId: typeof ownerId === 'string' && ownerId ? ownerId : null,
      ip: String(ip || 'unknown'),
      send: (msg) => {
        if (ws.readyState !== 1) return;
        try {
          ws.send(JSON.stringify(msg));
        } catch {
          // ignore send errors on closing sockets
        }
      },
      close: (code = 1000, reason = '') => {
        try {
          ws.close(code, reason);
        } catch {
          // ignore
        }
      },
    };

    let windowStart = Date.now();
    let count = 0;
    let rateWarned = false;

    ws.on('message', (data, isBinary) => {
      const now = Date.now();
      if (now - windowStart >= this.windowMs) {
        windowStart = now;
        count = 0;
        rateWarned = false;
      }
      count += 1;
      if (count > this.maxMessagesPerWindow) {
        if (!rateWarned) {
          rateWarned = true;
          client.send({ type: 'error', code: 'RATE_LIMITED', message: 'Слишком много сообщений' });
        }
        return;
      }
      if (isBinary) {
        client.send({ type: 'error', code: 'INVALID_MESSAGE', message: 'Ожидается JSON' });
        return;
      }
      const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
      if (buf.length > this.maxMessageBytes) {
        client.send({ type: 'error', code: 'TOO_LARGE', message: 'Сообщение слишком большое' });
        return;
      }
      let parsed;
      try {
        parsed = JSON.parse(buf.toString('utf8'));
      } catch {
        client.send({ type: 'error', code: 'INVALID_JSON', message: 'Некорректный JSON' });
        return;
      }
      const result = validateMessage(parsed);
      if (!result.ok) {
        client.send({ type: 'error', code: result.unknownType ? 'UNKNOWN_TYPE' : 'INVALID_MESSAGE', message: result.error });
        return;
      }
      try {
        this.dispatch(client, result.msg);
      } catch (err) {
        if (err instanceof RoomError) {
          client.send({ type: 'error', code: err.code, message: err.message });
        } else {
          if (this.logger && typeof this.logger.error === 'function') this.logger.error(`ws handler error: ${err.message}`);
          client.send({ type: 'error', code: 'INTERNAL', message: 'Внутренняя ошибка' });
        }
      }
    });

    ws.on('close', () => this.rooms.disconnect(client));
    ws.on('error', () => {
      // close event follows; avoid unhandled error crashes
    });

    return client;
  }

  dispatch(client, msg) {
    if (msg.type === 'signal' && this.logger && typeof this.logger.info === 'function') {
      const d = msg.data || {};
      const cand = d.candidate && typeof d.candidate.candidate === 'string' ? d.candidate.candidate : '';
      const kind = d.type === 'candidate'
        ? (cand.includes(' typ relay ') ? 'candidate.relay' : cand.includes(' typ srflx ') ? 'candidate.srflx' : cand.includes(' typ host ') ? 'candidate.host' : cand ? 'candidate' : 'candidate.end')
        : d.type;
      // Minimal diagnostic log (no SDP/ICE payloads, no user names).
      this.logger.info(`signal ${kind} to=${msg.to === 'host' ? 'host' : 'peer'}`);
    }
    switch (msg.type) {
      case 'host.attach':
        this.rooms.hostAttach(client, msg.roomId || null);
        break;
      case 'guest.join':
        this.rooms.guestJoin(client, msg);
        break;
      case 'guest.resume':
        this.rooms.guestResume(client, msg);
        break;
      case 'guest.cancel':
        this.rooms.guestCancel(client);
        break;
      case 'host.decide':
        this.rooms.hostDecide(client, msg);
        break;
      case 'host.kick':
        this.rooms.hostKick(client, msg);
        break;
      case 'host.end':
        this.rooms.hostEnd(client, msg.roomId || null);
        break;
      case 'signal':
        this.rooms.signal(client, msg);
        break;
      case 'state.update':
        this.rooms.stateUpdate(client, msg);
        break;
      case 'profile.update':
        this.rooms.profileUpdate(client, msg);
        break;
      case 'chat.send':
        this.rooms.chat(client, msg);
        break;
      case 'chat.edit':
        this.rooms.chatEdit(client, msg);
        break;
      case 'chat.delete':
        this.rooms.chatDelete(client, msg);
        break;
      case 'file.start':
      case 'file.chunk':
      case 'file.end':
      case 'file.cancel':
        this.rooms.file(client, msg);
        break;
      case 'chat.typing':
        this.rooms.typing(client, msg);
        break;
      case 'ping':
        client.send({ type: 'pong' });
        break;
      default:
        client.send({ type: 'error', code: 'UNKNOWN_TYPE', message: 'Неизвестный тип сообщения' });
    }
  }
}
