import { clamp, loadNoisePref, saveNoisePref, wsUrl, getAvatar, getProfile } from './shared.js';
import { SfuMedia } from './sfu-media.js';

const DECLINE_TEXT = {
  invalid_link: 'Ссылка недействительна или устарела. Попросите у Zisvit новую ссылку.',
  full: 'В комнате уже максимальное число участников.',
  busy: 'Слишком много заявок одновременно. Попробуйте чуть позже.',
  declined_by_host: 'Zisvit отклонил вашу заявку.',
  timeout: 'Zisvit не ответил вовремя. Попробуйте ещё раз.',
  room_closed: 'Комната уже закрыта.',
};

const ENDED_TEXT = {
  kicked: 'Zisvit исключил вас из комнаты.',
  host_ended: 'Zisvit завершил звонок.',
  host_timeout: 'Zisvit отключился, комната закрыта.',
  closed: 'Комната закрыта.',
  replaced: 'Комната открыта в другой вкладке. Здесь соединение остановлено.',
  unauthorized: 'Сессия Zisvit истекла. Войдите снова.',
  no_room: 'Активная комната не найдена. Создайте новую.',
  network: 'Не удалось восстановить соединение с сервером.',
  resume_expired: 'Соединение прервалось, сессия истекла. Войдите в комнату снова.',
};

const GUEST_RECONNECT_WINDOW_MS = 120000; // 2 min: пережить сеть/деплой; полный reload дополнительно резюмится по токену

export class CallEngine {
  constructor({ role, token = '', guestName = '', roomId = '', onEvent = null, iceTransportPolicy = null } = {}) {
    this.role = role;
    this.token = token;
    this.guestName = guestName;
    this.roomId = roomId || null;
    this.listeners = new Set();
    if (typeof onEvent === 'function') this.listeners.add(onEvent);

    this.stopped = false;
    this.terminal = false;
    this.noReconnect = false;
    this.restartRequested = false;
    this.ws = null;
    this.wsOpen = false;
    this.connState = 'idle';
    this.reconnectTimer = null;
    this.reconnectAttempt = 0;
    this.disconnectedAt = 0;
    this.pingTimer = null;
    this.lastServerMessageAt = 0;
    this._pingSentAt = 0;
    this.wsRttMs = null;
    this._netBound = false;
    this._peerDiscTimers = new Map();
    this._noInboundSince = 0;
    this._lastInboundPackets = 0;
    this._watchdogLastKick = 0;

    this.phase = role === 'host' ? 'host' : 'idle';
    this.inCall = false;
    this.awaitingAttach = false;
    this.hostObserver = false;
    this.maxParticipants = 4;
    this.iceServers = [];
    // Auto-managed: start direct, fallback to TURN on failures.
    const forced = iceTransportPolicy === 'relay' ? 'relay' : 'all';
    this.iceTransportPolicyPref = forced; // 'all' = auto mode
    this.iceTransportPolicy = forced;
    this._relayFallback = false;
    this._iceFailCount = 0;
    this.pending = [];
    this.resumeToken = null;
    this.resuming = false;

    this.self = {
      id: role === 'host' ? 'host' : null,
      name: role === 'host' ? 'Zisvit' : guestName,
      isHost: role === 'host',
      muted: false,
      speaking: false,
    };

    this.peers = new Map();
    this.sfu = null;
    this.sfuMode = false;
    this.noiseSuppression = loadNoisePref();
    this.localStream = null;
    this.hasMic = false;
    this.micError = '';
    this.micRequest = null;
    this.micAutoTried = false;
    this.audioBlocked = false;

    this.audioCtx = null;
    this.analyser = null;
    this.speakBuf = null;
    this.speakTimer = null;
    this.audioContainer = null;
    this.audioContainerOwned = false;

    this.localScreenStream = null;
    this.screenVideoTrack = null;
    this.screenAudioTrack = null;
    this.screenSharing = false;
    this.screenAudioEnabled = false;
    this.screenRequest = null;
    this.screenError = '';
    this.screenPrefs = this._loadScreenPrefs();
    this.screenAudioWanted = !!this.screenPrefs.audio;

    this.boundUnlock = () => this.unlockAudio();
    this.boundPageHide = () => this.stop();
  }

  /* ------------------------------ public API ------------------------------ */

  startHost() {
    this.phase = 'host';
    this.connect();
    this.requestMicrophone();
    window.addEventListener('pagehide', this.boundPageHide);
    document.addEventListener('pointerdown', this.boundUnlock, { passive: true });
  }

  startGuest() {
    this.phase = 'pending';
    this.connect();
    window.addEventListener('pagehide', this.boundPageHide);
    document.addEventListener('pointerdown', this.boundUnlock, { passive: true });
  }

  cancelJoin() {
    if (this.role !== 'guest') return;
    this.noReconnect = true;
    this.terminal = true;
    if (this.phase === 'pending') this.send({ type: 'guest.cancel' });
    this.phase = 'idle';
    this.stop();
  }

  stop() {
    if (this.stopped) return;
    this.stopped = true;
    this.clearReconnect();
    this.stopPing();
    this.unbindNetworkHandlers();
    for (const t of this._peerDiscTimers.values()) { try { clearTimeout(t); } catch {} }
    this._peerDiscTimers.clear();
    if (this.ws) {
      const ws = this.ws;
      this.ws = null;
      this.wsOpen = false;
      try { ws.close(1000, 'bye'); } catch { /* ignore */ }
    }
    this.closeAllConnections({ removePeers: true });
    this.teardownLocalMedia();
    document.removeEventListener('pointerdown', this.boundUnlock);
    window.removeEventListener('pagehide', this.boundPageHide);
    if (this.audioContainer) {
      if (this.audioContainerOwned) this.audioContainer.remove();
      else this.audioContainer.replaceChildren();
      this.audioContainer = null;
      this.audioContainerOwned = false;
    }
  }

  /* host controls */
  decide(requestId, accept) {
    if (this.role !== 'host') return;
    this.pending = this.pending.filter((p) => p.requestId !== requestId);
    this.send({ type: 'host.decide', requestId, accept: !!accept });
    this.emitHostState();
  }

  kick(peerId) {
    if (this.role !== 'host' || !peerId) return;
    this.send({ type: 'host.kick', peerId });
  }

  endRoom() {
    if (this.role !== 'host') return;
    this.send({ type: 'host.end' });
  }

  setMuted(muted) {
    if (this.hostObserver) return;
    const next = !!muted;
    if (this.self.muted === next) return;
    this.self.muted = next;
    if (next) this.self.speaking = false;
    if (this.localStream) {
      for (const track of this.localStream.getAudioTracks()) track.enabled = !next;
    }
    if (this.sfuMode && this.sfu && this.hasMic) {
      this.sfu.setMicrophoneEnabled(!next).catch((e) => console.warn('[sfu] mute', e));
    }
    this.emitLocal();
    this.emitPeers();
    this.sendState();
  }

  toggleMute() {
    if (this.hostObserver) return;
    this.setMuted(!this.self.muted);
  }

  setIceTransportPolicyPref(v) {
    const pref = v === 'relay' ? 'relay' : 'all';
    this.iceTransportPolicyPref = pref;
    this._relayFallback = false;
    this._iceFailCount = 0;
    this.iceTransportPolicy = pref;
  }

  setNoiseSuppression(enabled) {
    const next = !!enabled;
    this.noiseSuppression = next;
    saveNoisePref(next);
    const track = this.localStream?.getAudioTracks?.()[0];
    if (track && typeof track.applyConstraints === 'function') {
      track.applyConstraints({
        noiseSuppression: next,
        echoCancellation: true,
        autoGainControl: true,
      }).catch(() => { /* browser may not support constraint */ });
    }
    this.emitLocal();
  }

  setPeerVolume(peerId, value) {
    const peer = this.peers.get(peerId);
    if (!peer) return;
    peer.volume = clamp(value, 0, 1);
    if (peer.audioEl) peer.audioEl.volume = peer.volume;
    try { localStorage.setItem(`sozvon.vol.${peerId}`, String(peer.volume)); } catch { /* ignore */ }
    this.emit('volume', { peerId, volume: peer.volume });
  }

  setPeerScreenVolume(peerId, value) {
    const peer = this.peers.get(peerId);
    if (!peer) return;
    peer.screenVolume = clamp(value, 0, 1);
    if (peer.screenAudioEl) peer.screenAudioEl.volume = peer.screenVolume;
    try { localStorage.setItem(`sozvon.screenVol.${peerId}`, String(peer.screenVolume)); } catch { /* ignore */ }
    this.emit('screen-volume', { peerId, volume: peer.screenVolume });
  }

  async requestMicrophone() {
    if (this.stopped) return false;
    if (this.hasMic) return true;
    if (this.micRequest) return this.micRequest;
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      this.micError = 'Браузер не поддерживает доступ к микрофону. Вы слушаете комнату в режиме наблюдателя.';
      this.emitLocal();
      return false;
    }
    this.micError = '';
    this.micRequest = (async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: this.noiseSuppression,
            autoGainControl: true,
          },
          video: false,
        });
        if (this.stopped && !this.inCall) {
          for (const t of stream.getTracks()) t.stop();
          return false;
        }
        const track = stream.getAudioTracks()[0];
        if (!track) {
          for (const t of stream.getTracks()) t.stop();
          this.micError = 'Микрофон недоступен. Вы слушаете комнату в режиме наблюдателя.';
          this.emitLocal();
          return false;
        }
        this.localStream = stream;
        this.hasMic = true;
        this.micError = '';
        track.enabled = !this.self.muted;
        track.onended = () => {
          if (this.localStream !== stream) return;
          this.hasMic = false;
          this.micError = 'Микрофон отключился. Включите его снова.';
          this.emitLocal();
        };
        this.setupSpeakingDetector(stream);
        if (this.sfuMode && this.sfu) {
          try { await this.sfu.setMicrophoneEnabled(!this.self.muted); } catch (e) { console.warn('[sfu] publish mic', e); }
        } else {
          for (const peer of this.peers.values()) {
            if (peer.pc) this._syncTracksToPeer(peer, peer.pc);
          }
        }
        this.emitLocal();
        return true;
      } catch (err) {
        this.micError = this.describeMicError(err);
        this.hasMic = false;
        this.emitLocal();
        return false;
      } finally {
        this.micRequest = null;
        this.emitLocal();
      }
    })();
    this.emitLocal();
    return this.micRequest;
  }

  async enableMicrophone() {
    const had = this.hasMic;
    const ok = await this.requestMicrophone();
    if (ok && !had && this.inCall && (this.role === 'host' || this.phase === 'inCall')) {
      if (this.sfuMode && this.sfu) {
        try { await this.sfu.setMicrophoneEnabled(!this.self.muted); } catch (e) { console.warn('[sfu] publish mic', e); }
      } else {
        this.restartSignaling();
      }
    }
    return ok;
  }

  unlockAudio() {
    if (this.audioCtx && this.audioCtx.state === 'suspended') {
      this.audioCtx.resume().catch(() => {});
    }
    for (const peer of this.peers.values()) {
      for (const el of [peer.audioEl, peer.screenAudioEl]) {
        if (!el || !el.srcObject || !el.paused) continue;
        try {
          const p = el.play();
          if (p && typeof p.then === 'function') {
            p.then(() => this.refreshAudioBlocked()).catch(() => this.refreshAudioBlocked());
          } else {
            this.refreshAudioBlocked();
          }
        } catch {
          this.refreshAudioBlocked();
        }
      }
    }
    this.refreshAudioBlocked();
  }

  hasBlockedAudio() {
    for (const peer of this.peers.values()) {
      for (const el of [peer.audioEl, peer.screenAudioEl]) {
        if (el && el.srcObject && el.paused) return true;
      }
    }
    return false;
  }

  refreshAudioBlocked() {
    const blocked = this.hasBlockedAudio();
    if (blocked !== this.audioBlocked) {
      this.audioBlocked = blocked;
      this.emit('audio', { blocked });
    } else if (blocked) {
      // keep UI in sync (banner may have been missed)
      this.emit('audio', { blocked: true });
    }
  }

  hasActiveAudio() {
    for (const peer of this.peers.values()) {
      if ((peer.audioEl && peer.audioEl.srcObject) || (peer.screenAudioEl && peer.screenAudioEl.srcObject)) return true;
    }
    return false;
  }

  getSelf() {
    return {
      id: this.self.id,
      name: this.self.name,
      isHost: this.self.isHost,
      muted: this.self.muted,
      speaking: this.self.speaking,
      hasMic: this.hasMic,
      noiseSuppression: this.noiseSuppression,
      micError: this.micError,
      requestingMic: !!this.micRequest,
      screenSharing: this.screenSharing,
      screenAudioEnabled: this.screenAudioEnabled,
      screenAudioWanted: !!this.screenAudioWanted,
      screenPrefs: { ...this.screenPrefs },
      hasLocalVideo: !!(this.localScreenStream && this.screenVideoTrack && this.screenVideoTrack.readyState === 'live'),
      screenError: this.screenError || '',
      requestingScreen: !!this.screenRequest,
    };
  }

  getPeers() {
    return this.listPeers();
  }

  /* ------------------------------ events ------------------------------ */

  on(fn) {
    if (typeof fn !== 'function') return () => {};
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(type, detail) {
    for (const fn of [...this.listeners]) {
      try { fn(type, detail); } catch (err) { console.error('engine event handler failed', err); }
    }
  }

  setConn(state, detail = {}) {
    if (this.connState === state && state !== 'reconnecting') return;
    this.connState = state;
    this.emit('connection', { state, attempt: this.reconnectAttempt, ...detail });
  }

  emitLocal() {
    this.emit('local', this.getSelf());
  }

  emitPeers() {
    this.emit('peers', { peers: this.listPeers() });
  }

  emitHostState() {
    this.emit('host-state', {
      pending: this.pending.map((p) => ({ ...p })),
      maxParticipants: this.maxParticipants,
      totalParticipants: 1 + [...this.peers.values()].filter((p) => !p.isHost).length,
      roomId: this.roomId,
    });
  }

  listPeers() {
    const arr = [...this.peers.values()];
    arr.sort((a, b) => {
      if (a.isHost !== b.isHost) return a.isHost ? -1 : 1;
      return a.name.localeCompare(b.name, 'ru') || a.id.localeCompare(b.id);
    });
    return arr.map((p) => ({
      id: p.id,
      name: p.name,
      isHost: !!p.isHost,
      muted: !!p.muted,
      speaking: !!p.speaking,
      screen: !!p.screen,
      volume: p.volume,
      conn: p.conn,
      online: p.online !== false,
      hasVideo: !!p.hasVideo,
      videoStream: p.videoStream || null,
    }));
  }

  /* ------------------------------ websocket ------------------------------ */

  _effectiveIcePolicy() {
    if (this.iceTransportPolicyPref === 'relay') return 'relay';
    return this._relayFallback ? 'relay' : 'all';
  }

  _maybeEnableRelayFallback(reason = '') {
    if (this.iceTransportPolicyPref === 'relay' || this._relayFallback) return false;
    this._relayFallback = true;
    this.iceTransportPolicy = 'relay';
    this._iceFailCount = 0;
    this.emit('status', { level: 'bad', text: 'Прямое соединение нестабильно — переключаюсь на TURN…' });
    // restart peers/connections to apply relay
    try { this.restartSignaling?.(); } catch {}
    return true;
  }

  bindNetworkHandlers() {
    if (this._netBound || typeof window === 'undefined') return;
    this._netBound = true;
    this._onOnline = () => { if (!this.stopped && !this.terminal) this.kickReconnect('online'); };
    this._onVisible = () => {
      if (document.visibilityState !== 'visible' || this.stopped || this.terminal) return;
      this.kickReconnect('visible');
    };
    window.addEventListener('online', this._onOnline);
    document.addEventListener('visibilitychange', this._onVisible);
  }

  unbindNetworkHandlers() {
    if (!this._netBound || typeof window === 'undefined') return;
    if (this._onOnline) window.removeEventListener('online', this._onOnline);
    if (this._onVisible) document.removeEventListener('visibilitychange', this._onVisible);
    this._netBound = false;
  }

  kickReconnect(reason) {
    if (this.stopped || this.terminal || this.noReconnect) return;
    const ws = this.ws;
    if (!ws || ws.readyState > 1) {
      this.clearReconnect();
      this.reconnectAttempt = 0;
      this.connect();
      return;
    }
    if (ws.readyState === 1) {
      if (this.connState !== 'online') {
        try { ws.close(4000, 'resume'); } catch {}
        return;
      }
      if (reason === 'visible' || reason === 'online') {
        for (const peer of this.peers.values()) this.maybeRestartPeer(peer, reason);
      }
    }
  }

  maybeRestartPeer(peer, reason) {
    if (!peer || this.sfuMode || this.stopped) return;
    const pc = peer.pc;
    if (!pc) {
      if (this.isInitiator(peer.id)) this.startOffer(peer);
      return;
    }
    const st = pc.connectionState;
    const ice = pc.iceConnectionState;
    if (st === 'failed' || ice === 'failed' || st === 'disconnected' || ice === 'disconnected') {
      if (this.isInitiator(peer.id)) this.scheduleRestart(peer, pc, 150);
      return;
    }
    if (reason === 'watchdog' && this.isInitiator(peer.id) && (st === 'connected' || st === 'connecting' || st === 'new')) {
      this.scheduleRestart(peer, pc, 100, true);
    }
  }

  connect() {
    this.bindNetworkHandlers();
    if (this.stopped || this.terminal) return;
    this.clearReconnect();
    let ws;
    try {
      ws = new WebSocket(wsUrl());
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;
    this.wsOpen = false;
    if (this.connState !== 'reconnecting') this.setConn('connecting');
    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.wsOpen = true;
      this.reconnectAttempt = 0;
      this.disconnectedAt = 0;
      this.lastServerMessageAt = Date.now();
      this.startPing();
      this.onSocketOpen();
    };
    ws.onmessage = (ev) => {
      if (this.ws !== ws) return;
      this.lastServerMessageAt = Date.now();
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (!msg || typeof msg.type !== 'string') return;
      if (this.connState !== 'online') this.setConn('online');
      this.handleMessage(msg);
    };
    ws.onclose = (ev) => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.wsOpen = false;
      this.stopPing();
      this.handleSocketClose(ev);
    };
    ws.onerror = () => { /* onclose follows */ };
  }

  _resumeStoreKey() {
    const key = this.token || this.roomId;
    return key ? `sozvon.resume.${key}` : '';
  }
  _loadResumeToken() {
    try { const k = this._resumeStoreKey(); return k ? (sessionStorage.getItem(k) || null) : null; } catch { return null; }
  }
  _saveResumeToken(token) {
    try { const k = this._resumeStoreKey(); if (k && token) sessionStorage.setItem(k, token); } catch {}
  }
  _clearResumeToken() {
    try { const k = this._resumeStoreKey(); if (k) sessionStorage.removeItem(k); } catch {}
  }

  _selfAvatar() {
    try { return (getAvatar() || '').trim(); } catch { return ''; }
  }
  _selfName() {
    try { return (getProfile().name || '').trim(); } catch { return ''; }
  }
  sendProfile() {
    const avatar = this._selfAvatar();
    const name = this._selfName();
    if (!avatar && !name) return;
    const msg = { type: 'profile.update' };
    if (avatar) msg.avatar = avatar;
    if (name) msg.name = name;
    if (!msg.avatar && !msg.name) return;
    this.send(msg);
  }

  onSocketOpen() {
    if (this.role === 'host') {
      this.awaitingAttach = true;
      const msg = { type: 'host.attach' };
      if (this.roomId) msg.roomId = this.roomId;
      this.send(msg);
      // Host attach carries no avatar; push profile right after.
      this.sendProfile();
      return;
    }
    if (this.phase === 'pending') {
      const rt = this.resumeToken || this._loadResumeToken();
      if (rt) {
        this.resumeToken = rt;
        this.resuming = true;
        this.send({ type: 'guest.resume', resumeToken: rt });
        this.sendProfile();
      } else {
        const avatar = this._selfAvatar();
        const msg = { type: 'guest.join', token: this.token, roomId: this.roomId || '', name: this.guestName };
        if (avatar) msg.avatar = avatar;
        this.send(msg);
      }
    } else if (this.phase === 'inCall') {
      const rt = this.resumeToken || this._loadResumeToken();
      if (rt) {
        this.resumeToken = rt;
        this.resuming = true;
        this.send({ type: 'guest.resume', resumeToken: rt });
        this.sendProfile();
      } else {
        // no resume token left — fallback to fresh join
        this.phase = 'pending';
        const avatar = this._selfAvatar();
        const msg = { type: 'guest.join', token: this.token, roomId: this.roomId || '', name: this.guestName };
        if (avatar) msg.avatar = avatar;
        this.send(msg);
      }
    }
  }

  handleSocketClose(ev) {
    const wasRestart = this.restartRequested;
    this.restartRequested = false;
    const code = ev?.code;
    if (this.stopped) {
      this.connState = 'closed';
      return;
    }
    if (this.noReconnect || this.terminal) {
      this.connState = 'closed';
      return;
    }
    if (this.role === 'host') {
      if (code === 4004) {
        this.finishWith('replaced');
        return;
      }
      if (code === 4003) {
        this.finishWith('closed');
        return;
      }
      this.closeAllConnections({ keepPeers: true });
      this.reconnectAttempt = wasRestart ? 0 : this.reconnectAttempt;
      this.setConn('reconnecting');
      this.scheduleReconnect(wasRestart ? 60 : undefined);
      return;
    }
    // guest
    if (code === 4003) {
      this.finishWith('closed');
      return;
    }
    if (this.phase === 'inCall') {
      this.resuming = true;
      if (!this.disconnectedAt) this.disconnectedAt = Date.now();
      this.closeAllConnections({ keepPeers: true });
      this.setConn('reconnecting');
      this.scheduleReconnect(wasRestart ? 60 : undefined);
      return;
    }
    if (this.phase === 'pending') {
      if (!this.disconnectedAt) this.disconnectedAt = Date.now();
      this.setConn('reconnecting');
      this.scheduleReconnect(wasRestart ? 60 : undefined);
      return;
    }
    this.connState = 'closed';
  }

  scheduleReconnect(delay) {
    if (this.stopped || this.terminal || this.noReconnect) return;
    if (this.reconnectTimer) return;
    const inCallGuest = this.role === 'guest' && this.phase === 'inCall';
    const pendingGuest = this.role === 'guest' && this.phase === 'pending';
    if ((inCallGuest || pendingGuest) && this.disconnectedAt && Date.now() - this.disconnectedAt > GUEST_RECONNECT_WINDOW_MS) {
      if (inCallGuest) {
        this.finishWith('resume_expired');
      } else {
        this.finishWith('network');
      }
      return;
    }
    const attempt = this.reconnectAttempt++;
    const backoff = [500, 1000, 2000, 3000, 5000, 8000, 12000][Math.min(attempt, 6)];
    const jitter = typeof delay === 'number' ? 0 : Math.floor(Math.random() * 350);
    const wait = typeof delay === 'number' ? Math.max(30, delay) : (backoff + jitter);
    this.emit('connection', { state: 'reconnecting', attempt: attempt + 1 });
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, wait);
  }

  clearReconnect() {
    if (this.reconnectTimer) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  startPing() {
    this.stopPing();
    this._pingSentAt = 0;
    this.pingTimer = window.setInterval(() => {
      if (!this.ws || this.ws.readyState !== 1) return;
      if (Date.now() - this.lastServerMessageAt > 70000) {
        try { this.ws.close(4000, 'ping-timeout'); } catch { /* ignore */ }
        return;
      }
      this._pingSentAt = Date.now();
      this.send({ type: 'ping' });
    }, 15000);
    // immediate first ping for fast RTT
    try { this._pingSentAt = Date.now(); this.send({ type: 'ping' }); } catch {}
  }

  stopPing() {
    if (this.pingTimer) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  send(msg) {
    if (!this.ws || this.ws.readyState !== 1) return false;
    try {
      this.ws.send(JSON.stringify(msg));
      return true;
    } catch {
      return false;
    }
  }

  sendSignal(to, data) {
    this.send({ type: 'signal', to, data });
  }

  sendState() {
    if (!this.inCall) return;
    if (this.hostObserver) return;
    this.send({ type: 'state.update', muted: !!this.self.muted, speaking: !!this.self.speaking, screen: !!this.screenSharing });
  }

  sendChat(text) {
    const clean = String(text || '').trim().slice(0, 1000);
    if (!clean) return false;
    return this.send({ type: 'chat.send', text: clean });
  }
  sendChatEdit(id, text) {
    const clean = String(text || '').trim().slice(0, 1000);
    if (!id || !clean) return false;
    return this.send({ type: 'chat.edit', id: String(id), text: clean });
  }
  sendChatDelete(id) {
    if (!id) return false;
    return this.send({ type: 'chat.delete', id: String(id) });
  }

  sendTyping(typing) {
    if (!this.inCall) return false;
    return this.send({ type: 'chat.typing', typing: !!typing });
  }

  sendFileStart(meta) {
    if (!this.inCall) return false;
    return this.send({ type: 'file.start', ...meta });
  }

  sendFileChunk(id, i, data) {
    if (!this.inCall) return false;
    return this.send({ type: 'file.chunk', id, i, data });
  }

  sendFileEnd(id) {
    if (!this.inCall) return false;
    return this.send({ type: 'file.end', id });
  }

  sendFileCancel(id) {
    return this.send({ type: 'file.cancel', id });
  }

  restartSignaling() {
    if (this.stopped || this.terminal) return;
    if (!this.ws || this.ws.readyState > 1) {
      this.closeAllConnections({ keepPeers: true });
      if (this.role === 'guest' && this.phase === 'inCall') this.disconnectedAt = Date.now();
      this.scheduleReconnect(60);
      return;
    }
    this.restartRequested = true;
    try { this.ws.close(1000, 'restart'); } catch { this.restartRequested = false; }
  }

  /* ------------------------------ messages ------------------------------ */

  handleMessage(msg) {
    if (msg.type === 'pong') return;
    if (msg.type === 'error') {
      this.handleServerError(msg);
      return;
    }
    if (msg.type === 'signal') {
      if (msg.from && msg.data) this.handleSignal(msg.from, msg.data);
      return;
    }
    if (msg.type === 'peer.joined') {
      this.handlePeerJoined(msg.peer);
      return;
    }
    if (msg.type === 'peer.left') {
      this.handlePeerLeft(msg.peerId);
      return;
    }
    if (msg.type === 'peer.state') {
      this.handlePeerState(msg);
      return;
    }
    if (msg.type === 'peer.updated') {
      this.handlePeerUpdated(msg.peer);
      return;
    }
    if (msg.type === 'room.closed') {
      this.handleRoomClosed(msg.reason);
      return;
    }
    if (msg.type === 'chat.message') {
      this.emit('chat-message', {
        id: typeof msg.id === 'string' ? msg.id : '',
        from: msg.from,
        name: msg.name || (msg.from === 'host' ? 'Zisvit' : 'Гость'),
        text: String(msg.text || '').slice(0, 1000),
        at: Number(msg.at) || Date.now(),
        self: msg.from === this.selfId,
      });
      return;
    }
    if (msg.type === 'chat.updated') {
      this.emit('chat-updated', { id: String(msg.id || ''), text: String(msg.text || '').slice(0, 1000), editedAt: Number(msg.editedAt) || Date.now() });
      return;
    }
    if (msg.type === 'chat.deleted') {
      this.emit('chat-deleted', { id: String(msg.id || '') });
      return;
    }
    if (msg.type === 'file.start' || msg.type === 'file.chunk' || msg.type === 'file.end' || msg.type === 'file.cancel') {
      this.emit('file', { ...msg, self: msg.from === this.selfId });
      return;
    }
    if (msg.type === 'chat.history') {
      this.emit('chat-history', { items: Array.isArray(msg.items) ? msg.items : [] });
      return;
    }
    if (msg.type === 'pong') {
      if (this._pingSentAt > 0) {
        const rtt = Date.now() - this._pingSentAt;
        if (Number.isFinite(rtt) && rtt >= 0 && rtt < 60000) this.wsRttMs = Math.round(rtt);
      }
      return;
    }
    if (msg.type === 'peer.typing') {
      this.emit('peer-typing', { from: msg.from, name: msg.name, typing: !!msg.typing });
      return;
    }
    if (msg.type === 'host.mode') {
      if (this.role === 'host') this.handleHostMode(msg);
      return;
    }
    if (this.role === 'host') {
      switch (msg.type) {
        case 'room.state':
          this.handleHostRoomState(msg);
          break;
        case 'join.request':
          if (msg.requestId && !this.pending.some((p) => p.requestId === msg.requestId)) {
            this.pending.push({ requestId: msg.requestId, guestId: msg.guestId, name: msg.name });
            this.emitHostState();
            this.emit('join-request', { requestId: msg.requestId, name: msg.name });
          }
          break;
        default:
          break;
      }
      return;
    }
    // guest-only messages
    switch (msg.type) {
      case 'join.pending':
        this.disconnectedAt = 0;
        this.resuming = false;
        this.emit('join-pending', { requestId: msg.requestId });
        break;
      case 'join.accepted':
        this.handleJoinAccepted(msg);
        break;
      case 'join.declined':
        this.terminal = true;
        this.phase = 'idle';
        this._clearResumeToken();
        this.emit('declined', { reason: msg.reason, message: DECLINE_TEXT[msg.reason] || 'Не удалось войти в комнату.' });
        break;
      case 'kicked':
        this.finishWith('kicked');
        break;
      case 'host.online':
      case 'host.offline': {
        const peer = this.peers.get('host');
        if (peer) {
          peer.online = msg.type === 'host.online';
          this.emitPeers();
        }
        this.emit(msg.type === 'host.online' ? 'host-online' : 'host-offline', {});
        break;
      }
      default:
        break;
    }
  }

  handleServerError(msg) {
    if (msg.code === 'RESUME_EXPIRED' && this.role === 'guest' && this.resuming) {
      this.resuming = false;
      this.finishWith('resume_expired');
      return;
    }
    if (this.role === 'guest' && this.phase === 'pending' && (msg.code === 'INVALID_NAME' || msg.code === 'ALREADY_PENDING')) {
      this.emit('join-error', { code: msg.code, message: msg.message || 'Не удалось отправить заявку.' });
      return;
    }
    if (msg.code === 'UNAUTHORIZED' || msg.code === 'NO_ROOM') {
      if (this.role === 'host') {
        this.finishWith(msg.code === 'UNAUTHORIZED' ? 'unauthorized' : 'no_room');
        return;
      }
    }
    if (msg.code === 'FORBIDDEN' && this.role === 'host') {
      // Stale WS/meta race: re-attach silently. Do not spam toasts.
      const now = Date.now();
      if (!this._forbiddenRetryAt || now - this._forbiddenRetryAt > 1500) {
        this._forbiddenRetryAt = now;
        try {
          const msg = { type: 'host.attach' };
          if (this.roomId) msg.roomId = this.roomId;
          this.send(msg);
        } catch {}
      }
      return;
    }
    this.emit('server-error', { code: msg.code, message: msg.message || 'Ошибка сервера' });
  }

  finishWith(reason) {
    if (this.terminal && this.connState === 'closed') return;
    this.terminal = true;
    this.resuming = false;
    this.clearReconnect();
    this.stopPing();
    if (this.role === 'guest' && reason !== 'reconnecting') this._clearResumeToken();
    const message = ENDED_TEXT[reason] || ENDED_TEXT.closed;
    this.emit('ended', { reason, message });
    this.inCall = false;
    this.phase = this.role === 'guest' ? 'idle' : this.phase;
    this.closeAllConnections({ removePeers: true });
    this.teardownLocalMedia();
    if (this.ws) {
      const ws = this.ws;
      this.ws = null;
      this.wsOpen = false;
      try { ws.close(1000, 'ended'); } catch { /* ignore */ }
    }
    this.connState = 'closed';
    this.emit('connection', { state: 'closed', reason });
  }

  handleRoomClosed(reason) {
    let mapped;
    if (this.role === 'host') mapped = reason === 'host_timeout' ? 'host_timeout' : 'host_ended';
    else if (reason === 'host_ended' || reason === 'host_timeout') mapped = reason === 'host_timeout' ? 'host_timeout' : 'host_ended';
    else mapped = 'closed';
    this.finishWith(mapped);
  }

  /* ------------------------------ host flow ------------------------------ */

  handleHostMode(msg) {
    const mode = msg?.mode === 'observer' ? 'observer' : 'primary';
    const wasObserver = !!this.hostObserver;
    this.hostObserver = mode === 'observer';
    if (this.hostObserver) {
      // Observer: no media/signaling, but keep WS for controls and state.
      this.closeAllConnections({ removePeers: false });
      this.teardownLocalMedia();
      this.emit('host-mode', { mode: 'observer', message: msg?.message || 'Режим просмотра: пульт активен на другом устройстве.' });
      this.emit('status', { level: 'bad', text: 'Режим просмотра (без микрофона)' });
    } else {
      this.emit('host-mode', { mode: 'primary' });
      if (wasObserver) {
        // Promoted back to primary: restart media.
        this.requestMicrophone();
        this.emit('status', { level: 'ok', text: 'Подключено' });
      }
    }
  }

  async handleHostRoomState(msg) {
    const firstAttach = this.awaitingAttach;
    this.awaitingAttach = false;
    if (msg.roomId) this.roomId = msg.roomId;
    if (Array.isArray(msg.iceServers) && msg.iceServers.length) this.iceServers = msg.iceServers;
    if (Number.isInteger(msg.maxParticipants)) this.maxParticipants = msg.maxParticipants;
    this.pending = Array.isArray(msg.pending)
      ? msg.pending.filter((p) => p && p.requestId).map((p) => ({ requestId: p.requestId, guestId: p.guestId, name: p.name || 'Гость' }))
      : [];
    this.inCall = true;
    const guests = (Array.isArray(msg.participants) ? msg.participants : []).filter((p) => p && p.id && p.id !== 'host');
    if (firstAttach) {
      this.closeAllConnections({ removePeers: true });
    }
    if (msg.livekit && msg.livekit.enabled) {
      try { await this.maybeStartSfu(msg.livekit); } catch (e) {
        console.warn('[sfu] connect failed, falling back to mesh', e);
        try { await this.sfu?.disconnect?.(); } catch {}
        this.sfu = null; this.sfuMode = false; this.sfuRoomName = null; this.sfuIdentity = null;
      }
    }
    const seen = new Set();
    for (const p of guests) {
      seen.add(p.id);
      const existing = this.peers.get(p.id);
      if (existing) {
        this.updatePeerFields(existing, p);
        if (firstAttach && !this.sfuMode) this.startOffer(existing);
      } else {
        const peer = this.addPeer(p);
        if (!this.sfuMode) this.startOffer(peer);
      }
    }
    for (const id of [...this.peers.keys()]) {
      if (!seen.has(id)) this.removePeer(id);
    }
    if (firstAttach) this.sendState();
    this.sendProfile();
    this.emitPeers();
    this.emitHostState();
  }

  handlePeerJoined(peer) {
    if (!peer || !peer.id || peer.id === this.self.id) return;
    const existing = this.peers.get(peer.id);
    if (existing) {
      this.updatePeerFields(existing, peer);
      // Existing peer re-joined/resumed: rebuild the connection from scratch.
      if (!this.sfuMode) {
        if (this.role === 'host' || this.isInitiator(peer.id)) {
          this.startOffer(existing);
        } else {
          this.closePeerPc(existing);
        }
      }
      this.emitPeers();
      return;
    }
    const added = this.addPeer(peer);
    if (!this.sfuMode && this.isInitiator(added.id)) this.startOffer(added);
    this.emitPeers();
  }

  handlePeerLeft(peerId) {
    if (!peerId) return;
    if (this.removePeer(peerId)) this.emitPeers();
  }

  handlePeerState(msg) {
    const peer = this.peers.get(msg.peerId);
    if (!peer) return;
    let changed = false;
    if (typeof msg.muted === 'boolean' && peer.muted !== msg.muted) {
      peer.muted = msg.muted;
      changed = true;
    }
    if (typeof msg.speaking === 'boolean' && peer.speaking !== msg.speaking) {
      peer.speaking = msg.speaking;
      changed = true;
    }
    if (typeof msg.screen === 'boolean' && peer.screen !== msg.screen) {
      peer.screen = msg.screen;
      changed = true;
    }
    if (changed) this.emitPeers();
  }

  /* ------------------------------ guest flow ------------------------------ */

  async handleJoinAccepted(msg) {
    this.phase = 'inCall';
    this.inCall = true;
    this.resuming = false;
    this.disconnectedAt = 0;
    if (msg.selfId) {
      this.self.id = msg.selfId;
      if (msg.name) this.self.name = msg.name;
    }
    if (msg.resumeToken) { this.resumeToken = msg.resumeToken; this._saveResumeToken(msg.resumeToken); }
    if (Array.isArray(msg.iceServers) && msg.iceServers.length) this.iceServers = msg.iceServers;
    this.closeAllConnections({ removePeers: true });
    if (msg.livekit && msg.livekit.enabled) {
      try { await this.maybeStartSfu(msg.livekit); } catch (e) {
        console.warn('[sfu] connect failed, falling back to mesh', e);
        try { await this.sfu?.disconnect?.(); } catch {}
        this.sfu = null; this.sfuMode = false; this.sfuRoomName = null; this.sfuIdentity = null;
      }
    }
    const list = Array.isArray(msg.participants) ? msg.participants : [];
    for (const p of list) {
      if (!p || !p.id || p.id === this.self.id) continue;
      const peer = this.addPeer(p);
      if (peer.id === 'host') peer.online = true;
      if (!this.sfuMode && this.isInitiator(peer.id)) this.startOffer(peer);
    }
    this.emitPeers();
    this.sendState();
    this.sendProfile();
    this.emit('accepted', { resumed: !!msg.resumed, selfId: this.self.id, history: Array.isArray(msg.history) ? msg.history : [] });
    if (!this.micAutoTried) {
      this.micAutoTried = true;
      this.requestMicrophone();
    }
  }

  async maybeStartSfu(livekit) {
    if (!livekit || !livekit.enabled || !livekit.url || !livekit.token) return false;
    if (this.sfu && this.sfuRoomName === livekit.roomName && this.sfuIdentity === livekit.token) return true;
    if (this.sfu) { try { await this.sfu.disconnect(); } catch {} this.sfu = null; }
    const sfu = new SfuMedia({
      onTrack: (peerId, kind, stream) => this.onSfuTrack(peerId, kind, stream),
      onPeerState: (peerId, st) => this.onSfuPeerState(peerId, st),
      onStatus: (st) => { if (st === 'disconnected' && !this.stopped) this.emit('status', { level: 'bad', text: 'Медиа-сервер отключился, переподключаемся…' }); },
      onError: (err) => console.warn('[sfu]', err),
    });
    this.sfu = sfu;
    this.sfuMode = true;
    this.sfuRoomName = livekit.roomName;
    this.sfuIdentity = livekit.token;
    const timeoutMs = 4000;
    await Promise.race([
      sfu.connect({ url: livekit.url, token: livekit.token, iceServers: this.iceServers }),
      new Promise((_, rej) => setTimeout(() => rej(new Error('sfu connect timeout')), timeoutMs)),
    ]);
    // publish existing local tracks
    if (this.localStream) {
      try { await sfu.setMicrophoneEnabled(!this.self.muted); } catch (e) { console.warn('[sfu] mic publish', e); }
    }
    if (this.screenSharing) await sfu.setScreenEnabled(true, { audio: this.screenAudioWanted });
    return true;
  }

  onSfuTrack(peerId, kind, stream, track) {
    const peer = this.peers.get(peerId);
    if (!peer) return;
    if (kind === 'video') {
      this.attachRemoteVideo(peer, stream, track);
    } else if (kind === 'audio') {
      this.attachRemoteAudio(peer, stream, track);
    } else if (kind === 'screen-audio') {
      this.attachRemoteScreenAudio(peer, stream, track);
    }
  }

  onSfuPeerState(peerId, st) {
    const peer = this.peers.get(peerId);
    if (!peer) return;
    if (typeof st.speaking === 'boolean') { peer.speaking = st.speaking; this.emitPeers(); }
  }

  /* ------------------------------ peer / pc management ------------------------------ */

  addPeer(info) {
    let volume = 1;
    try {
      const saved = localStorage.getItem(`sozvon.vol.${info.id}`);
      if (saved !== null && !Number.isNaN(Number(saved))) volume = clamp(saved, 0, 1);
    } catch { /* ignore */ }
    let screenVolume = 1;
    try {
      const saved = localStorage.getItem(`sozvon.screenVol.${info.id}`);
      if (saved !== null && !Number.isNaN(Number(saved))) screenVolume = clamp(saved, 0, 1);
    } catch { /* ignore */ }
    const peer = {
      id: info.id,
      name: info.name || 'Участник',
      avatar: typeof info.avatar === 'string' ? info.avatar : '',
      isHost: !!info.isHost,
      muted: !!info.muted,
      speaking: !!info.speaking,
      screen: !!info.screen,
      online: info.online !== false,
      volume,
      screenVolume,
      pc: null,
      audioEl: null,
      screenAudioEl: null,
      videoStream: null,
      videoTrackId: null,
      hasVideo: false,
      pendingCandidates: [],
      signalChain: Promise.resolve(),
      conn: 'idle',
      restartTimer: null,
    };
    this.peers.set(peer.id, peer);
    return peer;
  }

  updatePeerFields(peer, info) {
    if (info.name) peer.name = info.name;
    if (typeof info.avatar === 'string') peer.avatar = info.avatar;
    if (typeof info.isHost === 'boolean') peer.isHost = info.isHost;
    if (typeof info.muted === 'boolean') peer.muted = info.muted;
    if (typeof info.speaking === 'boolean') peer.speaking = info.speaking;
    if (typeof info.screen === 'boolean') peer.screen = info.screen;
  }

  handlePeerUpdated(peerInfo) {
    if (!peerInfo || !peerInfo.id || peerInfo.id === this.self.id) return;
    const peer = this.peers.get(peerInfo.id);
    if (!peer) {
      // host might arrive as update in rare cases
      if (peerInfo.id === 'host') {
        const h = this.addPeer(peerInfo);
        this.emitPeers();
        return;
      }
      return;
    }
    this.updatePeerFields(peer, peerInfo);
    this.emitPeers();
  }

  removePeer(peerId) {
    const peer = this.peers.get(peerId);
    if (!peer) return false;
    this._clearPeerDiscTimer(peerId);
    if (peer.restartTimer) { try { clearTimeout(peer.restartTimer); } catch {} peer.restartTimer = null; }
    this.closePeerPc(peer);
    this.detachAudio(peer);
    this.peers.delete(peerId);
    return true;
  }

  isInitiator(peerId) {
    if (!this.self.id) return false;
    return String(this.self.id) < String(peerId);
  }

  ensureAudioContainer() {
    if (this.audioContainer && document.body.contains(this.audioContainer)) return this.audioContainer;
    let box = document.getElementById('remoteAudio');
    if (box) {
      this.audioContainerOwned = false;
    } else {
      box = document.createElement('div');
      box.id = 'remoteAudio';
      box.hidden = true;
      document.body.appendChild(box);
      this.audioContainerOwned = true;
    }
    this.audioContainer = box;
    return box;
  }

  _detachAudioEl(el) {
    if (!el) return;
    try {
      el.pause();
      el.srcObject = null;
      el.remove();
    } catch { /* ignore */ }
  }

  detachAudio(peer) {
    if (peer.audioEl) { this._detachAudioEl(peer.audioEl); peer.audioEl = null; }
    if (peer.screenAudioEl) { this._detachAudioEl(peer.screenAudioEl); peer.screenAudioEl = null; }
    this.refreshAudioBlocked();
  }

  detachScreenAudio(peer) {
    if (peer.screenAudioEl) { this._detachAudioEl(peer.screenAudioEl); peer.screenAudioEl = null; }
    this.refreshAudioBlocked();
  }

  _attachAudioToEl(peer, kind, stream, track = null) {
    const container = this.ensureAudioContainer();
    const isScreen = kind === 'screen';
    const key = isScreen ? 'screenAudioEl' : 'audioEl';
    let el = peer[key];
    if (!el) {
      el = document.createElement('audio');
      el.autoplay = true;
      el.playsInline = true;
      el.muted = false;
      el.setAttribute('autoplay', '');
      el.setAttribute('playsinline', '');
      el.dataset.peerId = peer.id;
      el.dataset.kind = kind;
      el.addEventListener('loadedmetadata', () => { try { el.play().catch(() => {}); } catch {} });
      container.appendChild(el);
      peer[key] = el;
    }
    el.volume = isScreen ? (peer.screenVolume ?? 1) : (peer.volume ?? 1);
    const incoming = (stream && stream.getAudioTracks ? stream.getAudioTracks() : (track ? [track] : []));
    let merged = el.srcObject;
    if (!(merged instanceof MediaStream)) merged = new MediaStream();
    for (const t of incoming) {
      if (!t) continue;
      const exists = merged.getTracks().some((x) => x.id === t.id);
      if (!exists) merged.addTrack(t);
      t.onended = () => {
        try { merged.removeTrack(t); } catch {}
      };
      t.onunmute = () => { try { el.play().catch(() => {}); } catch {} this.refreshAudioBlocked(); };
    }
    for (const t of merged.getTracks()) { if (t.readyState === 'ended') { try { merged.removeTrack(t); } catch {} } }
    if (el.srcObject !== merged) el.srcObject = merged;
    const playNow = () => {
      try {
        const p = el.play();
        if (p && typeof p.then === 'function') {
          p.then(() => this.refreshAudioBlocked()).catch(() => {
            this.audioBlocked = true;
            this.emit('audio', { blocked: true });
          });
        } else {
          this.refreshAudioBlocked();
        }
      } catch {
        this.audioBlocked = true;
        this.emit('audio', { blocked: true });
      }
    };
    playNow();
    // Автоповтор: новый трек мог прийти без жеста пользователя (autoplay policy).
    setTimeout(() => { if (!this.stopped) playNow(); }, 600);
    setTimeout(() => { if (!this.stopped) playNow(); }, 1800);
  }

  attachRemoteAudio(peer, stream, track = null) {
    this._attachAudioToEl(peer, 'voice', stream, track);
  }

  attachRemoteScreenAudio(peer, stream, track = null) {
    this._attachAudioToEl(peer, 'screen', stream, track);
  }

  attachRemoteVideo(peer, stream, track) {
    let liveTrack = track && track.kind === 'video' && track.readyState !== 'ended' ? track : null;
    if (!liveTrack && stream && stream.getVideoTracks) {
      liveTrack = stream.getVideoTracks().find((t) => t.readyState !== 'ended') || null;
    }
    if (!stream && liveTrack) stream = new MediaStream([liveTrack]);
    peer.videoStream = stream || null;
    peer.videoTrackId = liveTrack ? liveTrack.id : null;
    peer.hasVideo = !!(liveTrack && !liveTrack.muted);
    this.emit('peer-video', { peerId: peer.id, stream: peer.videoStream, hasVideo: peer.hasVideo });
    this.emitPeers();
    if (!liveTrack) return;
    liveTrack.onended = () => {
      if (peer.videoTrackId !== liveTrack.id) return;
      peer.videoStream = null;
      peer.videoTrackId = null;
      peer.hasVideo = false;
      this.emit('peer-video', { peerId: peer.id, stream: null, hasVideo: false });
      this.emitPeers();
    };
    liveTrack.onmute = () => {
      if (peer.videoTrackId !== liveTrack.id) return;
      peer.hasVideo = false;
      this.emit('peer-video', { peerId: peer.id, stream: peer.videoStream, hasVideo: false });
      this.emitPeers();
    };
    liveTrack.onunmute = () => {
      if (peer.videoTrackId !== liveTrack.id || liveTrack.readyState === 'ended') return;
      peer.hasVideo = true;
      this.emit('peer-video', { peerId: peer.id, stream: peer.videoStream, hasVideo: true });
      this.emitPeers();
    };
  }
  detachRemoteVideo(peer) {
    peer.videoStream = null;
    peer.videoTrackId = null;
    peer.hasVideo = false;
    this.emit('peer-video', { peerId: peer.id, stream: null, hasVideo: false });
  }

  closePeerPc(peer) {
    this._clearPeerDiscTimer(peer.id);
    if (peer.restartTimer) {
      window.clearTimeout(peer.restartTimer);
      peer.restartTimer = null;
    }
    const pc = peer.pc;
    if (!pc) return;
    peer.pc = null;
    pc.onicecandidate = null;
    pc.ontrack = null;
    pc.onconnectionstatechange = null;
    pc.oniceconnectionstatechange = null;
    try { pc.close(); } catch { /* ignore */ }
    peer.pendingCandidates = [];
    peer.conn = 'reconnecting';
    this.detachAudio(peer);
    this.detachRemoteVideo(peer);
  }

  closeAllConnections({ keepPeers = false, removePeers = false } = {}) {
    if (this.sfu && removePeers) {
      try { this.sfu.disconnect(); } catch {}
      this.sfu = null;
      this.sfuMode = false;
    }
    for (const peer of [...this.peers.values()]) {
      this.closePeerPc(peer);
      this.detachAudio(peer);
    }
    if (removePeers) {
      for (const t of this._peerDiscTimers.values()) { try { clearTimeout(t); } catch {} }
      this._peerDiscTimers.clear();
      this.peers.clear();
    } else if (keepPeers) {
      for (const peer of this.peers.values()) peer.conn = 'reconnecting';
    }
  }

  _setupTransceivers(pc, { fromRemote = false } = {}) {
    if (!fromRemote) {
      try {
        pc.addTransceiver('audio', { direction: 'sendrecv' });
        pc.addTransceiver('audio', { direction: 'sendrecv' });
        pc.addTransceiver('video', { direction: 'sendrecv' });
      } catch { /* ignore */ }
    }
    let voiceTagged = false;
    let audioIndex = 0;
    for (const tr of pc.getTransceivers()) {
      if (fromRemote) {
        try { tr.direction = 'sendrecv'; } catch { /* ignore */ }
      }
      const sender = tr.sender;
      const receiverKind = tr.receiver && tr.receiver.track && tr.receiver.track.kind;
      const senderKind = sender && sender.track && sender.track.kind;
      const kind = senderKind || receiverKind || (tr.mid != null && tr.mid === '2' ? 'video' : '');
      // Determine role by transceiver order/kind
      let role = tr.__role || null;
      if (!role) {
        if (kind === 'video') role = 'screenVideo';
        else if (kind === 'audio') {
          role = audioIndex === 0 ? 'voice' : 'screenAudio';
          audioIndex += 1;
        } else {
          // unknown kind (no track yet) - infer by position among all transceivers
          // We'll assign later in a second pass; count as audio tentatively by index.
          role = null;
        }
      } else {
        if (kind === 'audio' || role === 'voice' || role === 'screenAudio') audioIndex += 1;
      }
      if (role) {
        try { tr.__role = role; } catch { /* ignore */ }
      }
      if (!sender) continue;
      if (sender.__voiceAudio) voiceTagged = true;
      if (role === 'screenVideo' || kind === 'video') {
        try { sender.__screenVideo = true; tr.__role = 'screenVideo'; } catch { /* ignore */ }
      } else if (role === 'voice' || (kind === 'audio' && !voiceTagged && !sender.__screenAudio && !sender.__voiceAudio)) {
        try { sender.__voiceAudio = true; tr.__role = 'voice'; } catch { /* ignore */ }
        voiceTagged = true;
      } else if (role === 'screenAudio' || (kind === 'audio' && !sender.__voiceAudio)) {
        try { sender.__screenAudio = true; tr.__role = 'screenAudio'; } catch { /* ignore */ }
      }
    }
    // Second pass: assign roles for transceivers that had unknown kind (no track yet, common on answerer before SRD completes in some cases)
    let audioSeen = 0;
    for (const tr of pc.getTransceivers()) {
      if (tr.__role) {
        if (tr.__role === 'voice' || tr.__role === 'screenAudio') audioSeen += 1;
        continue;
      }
      const sender = tr.sender;
      const receiverKind = tr.receiver && tr.receiver.track && tr.receiver.track.kind;
      const kind = (sender && sender.track && sender.track.kind) || receiverKind || '';
      if (kind === 'video') {
        try { tr.__role = 'screenVideo'; if (sender) sender.__screenVideo = true; } catch {}
      } else {
        // assume audio by position
        const role = audioSeen === 0 ? 'voice' : 'screenAudio';
        audioSeen += 1;
        try { tr.__role = role; if (sender) { if (role === 'voice') sender.__voiceAudio = true; else sender.__screenAudio = true; } } catch {}
      }
    }
  }

  _syncTracksToPeer(peer, pc = peer && peer.pc) {
    if (!peer || !pc) return;
    const mic = this.localStream && this.localStream.getAudioTracks
      ? (this.localStream.getAudioTracks().find((t) => t.readyState === 'live') || null)
      : null;
    const video = this.screenVideoTrack && this.screenVideoTrack.readyState === 'live' ? this.screenVideoTrack : null;
    const screenAudio = this.screenAudioTrack && this.screenAudioTrack.readyState === 'live' ? this.screenAudioTrack : null;
    let transceivers = [];
    try { transceivers = pc.getTransceivers(); } catch { /* ignore */ }
    for (const tr of transceivers) {
      const sender = tr.sender;
      if (!sender) continue;
      let track = null;
      if (sender.__voiceAudio) track = mic;
      else if (sender.__screenVideo) track = video;
      else if (sender.__screenAudio) track = screenAudio;
      else continue;
      if (sender.track === track) continue;
      try {
        const p = sender.replaceTrack(track);
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } catch { /* ignore */ }
    }
  }

  createPC(peer, { keepCandidates = false, answerer = false } = {}) {
    const queued = keepCandidates ? peer.pendingCandidates.slice() : [];
    if (peer.pc) this.closePeerPc(peer);
    if (peer.restartTimer) {
      window.clearTimeout(peer.restartTimer);
      peer.restartTimer = null;
    }
    const pc = new RTCPeerConnection({
      iceServers: this.iceServers,
      iceCandidatePoolSize: this.iceTransportPolicy === 'relay' ? 0 : 2,
      bundlePolicy: 'max-bundle',
      rtcpMuxPolicy: 'require',
      iceTransportPolicy: this.iceTransportPolicy === 'relay' ? 'relay' : 'all',
    });
    peer.pc = pc;
    peer.conn = 'new';
    peer.pendingCandidates = queued;
    if (!keepCandidates) {
      this.detachAudio(peer);
      this.detachRemoteVideo(peer);
    }
    if (!answerer) {
      this._setupTransceivers(pc);
      this._syncTracksToPeer(peer, pc);
    }
    pc.onicecandidate = (ev) => {
      if (peer.pc !== pc) return;
      if (ev.candidate) {
        this.sendSignal(peer.id, { type: 'candidate', candidate: ev.candidate.toJSON() });
      }
    };
    pc.ontrack = (ev) => {
      if (peer.pc !== pc) return;
      const track = ev.track;
      const stream = (ev.streams && ev.streams[0]) || new MediaStream([track]);
      if (track && track.kind === 'video') {
        this.attachRemoteVideo(peer, stream, track);
      } else {
        // classify audio: voice vs screen-audio
        let role = ev.transceiver && ev.transceiver.__role;
        if (!role) {
          // infer by audio transceiver order
          try {
            const audios = pc.getTransceivers().filter((t) => {
              const k = (t.receiver && t.receiver.track && t.receiver.track.kind) || (t.sender && t.sender.track && t.sender.track.kind) || '';
              return k === 'audio' || (!k && t !== ev.transceiver && (t.__role === 'voice' || t.__role === 'screenAudio'));
            });
            // fallback: count audio transceivers in order
            const all = pc.getTransceivers();
            let audioPos = 0;
            let foundPos = -1;
            for (const t of all) {
              const k = (t.receiver && t.receiver.track && t.receiver.track.kind) || (t.sender && t.sender.track && t.sender.track.kind) || t.__role || '';
              const isAudio = k === 'audio' || k === 'voice' || k === 'screenAudio' || (k !== 'video' && k !== 'screenVideo');
              if (!isAudio) continue;
              if (t === ev.transceiver) { foundPos = audioPos; break; }
              audioPos += 1;
            }
            role = foundPos >= 1 ? 'screenAudio' : 'voice';
          } catch { role = 'voice'; }
          try { if (ev.transceiver) ev.transceiver.__role = role; } catch {}
        }
        if (role === 'screenAudio') this.attachRemoteScreenAudio(peer, stream, track);
        else this.attachRemoteAudio(peer, stream, track);
      }
      if (peer.conn === 'new') {
        peer.conn = pc.connectionState;
        this.emitPeers();
      }
    };
    pc.onconnectionstatechange = () => {
      if (peer.pc !== pc) return;
      peer.conn = pc.connectionState;
      this.emitPeers();
      if (pc.connectionState === 'failed') {
        if (this.isInitiator(peer.id)) this.scheduleRestart(peer, pc, 250);
      } else if (pc.connectionState === 'disconnected') {
        if (this.isInitiator(peer.id)) this.scheduleRestart(peer, pc, 3500);
      } else if (pc.connectionState === 'connected') {
        this._clearPeerDiscTimer(peer.id);
        this._iceFailCount = 0;
      }
    };
    pc.oniceconnectionstatechange = () => {
      if (peer.pc !== pc) return;
      const ice = pc.iceConnectionState;
      if (ice === 'failed' && this.isInitiator(peer.id)) this.scheduleRestart(peer, pc, 250);
      else if (ice === 'disconnected' && this.isInitiator(peer.id)) this.scheduleRestart(peer, pc, 3500);
      else if (ice === 'connected' || ice === 'completed') { this._clearPeerDiscTimer(peer.id); this._iceFailCount = 0; }
    };
    return pc;
  }

  _clearPeerDiscTimer(peerId) {
    const t = this._peerDiscTimers.get(peerId);
    if (t) { try { clearTimeout(t); } catch {} this._peerDiscTimers.delete(peerId); }
  }

  scheduleRestart(peer, pc, delay = 1500, force = false) {
    if (!peer) return;
    if (pc && peer.pc !== pc) return;
    if (peer.restartTimer) return;
    peer.restartTimer = window.setTimeout(() => {
      peer.restartTimer = null;
      if (this.stopped || (pc && peer.pc !== pc)) return;
      const cur = peer.pc;
      if (!cur) {
        if (this.isInitiator(peer.id)) this.startOffer(peer);
        return;
      }
      const st = cur.connectionState;
      const ice = cur.iceConnectionState;
      if (st === 'closed') return;
      if (!force && (st === 'connected' || st === 'completed')) return;
      if (!force && st !== 'failed' && st !== 'disconnected' && ice !== 'failed' && ice !== 'disconnected') return;
      if ((st === 'failed' || ice === 'failed') && this.iceTransportPolicyPref !== 'relay' && !this._relayFallback) {
        this._iceFailCount = (this._iceFailCount || 0) + 1;
        if (this._iceFailCount >= 2) {
          if (this._maybeEnableRelayFallback('ice-failed')) return;
        }
      }
      if (!this.isInitiator(peer.id)) return;
      this.startOffer(peer, { iceRestart: true });
    }, Math.max(100, delay|0));
  }

  async startOffer(peer, opts = {}) {
    if (this.sfuMode) return;
    if (this.stopped || this.terminal) return;
    if (!this.peers.has(peer.id)) return;
    const wantIceRestart = !!opts.iceRestart;
    let pc = peer.pc;
    try {
      if (!pc || pc.signalingState === 'closed' || (!wantIceRestart && (pc.connectionState === 'failed' || pc.connectionState === 'closed'))) {
        pc = this.createPC(peer);
      } else if (wantIceRestart) {
        // keep existing PC for faster ICE restart
        try { pc.restartIce?.(); } catch {}
      }
    } catch (err) {
      peer.conn = 'failed';
      this.emitPeers();
      this.scheduleRestart(peer, null, 1500);
      return;
    }
    this.emitPeers();
    try {
      const offer = await pc.createOffer(wantIceRestart ? { iceRestart: true } : undefined);
      if (peer.pc !== pc) return;
      await pc.setLocalDescription(offer);
      if (peer.pc !== pc) return;
      if (!pc.localDescription || !pc.localDescription.sdp) return;
      this.sendSignal(peer.id, { type: 'offer', sdp: pc.localDescription.sdp });
    } catch {
      if (peer.pc === pc) {
        // fallback: full PC recreate once
        if (wantIceRestart && !opts._retried) {
          try { this.createPC(peer); } catch {}
          return this.startOffer(peer, { iceRestart: false, _retried: true });
        }
        peer.conn = 'failed';
        this.emitPeers();
        this.scheduleRestart(peer, pc, 1500);
      }
    }
  }

  handleSignal(from, data) {
    const peer = this.peers.get(from);
    if (!peer) return;
    const run = async () => {
      if (this.stopped || this.peers.get(from) !== peer) return;
      if (data.type === 'offer' && typeof data.sdp === 'string') {
        await this.handleRemoteOffer(peer, data.sdp);
      } else if (data.type === 'answer' && typeof data.sdp === 'string') {
        await this.handleRemoteAnswer(peer, data.sdp);
      } else if (data.type === 'candidate' && data.candidate && typeof data.candidate.candidate === 'string') {
        await this.handleRemoteCandidate(peer, data.candidate);
      }
    };
    peer.signalChain = peer.signalChain.then(run).catch(() => {});
  }

  async handleRemoteOffer(peer, sdp) {
    let pc;
    try {
      pc = this.createPC(peer, { keepCandidates: true, answerer: true });
      await pc.setRemoteDescription({ type: 'offer', sdp });
      if (peer.pc !== pc) return;
      this._setupTransceivers(pc, { fromRemote: true });
      this._syncTracksToPeer(peer, pc);
      await this.flushCandidates(peer, pc);
      if (peer.pc !== pc) return;
      const answer = await pc.createAnswer();
      if (peer.pc !== pc) return;
      await pc.setLocalDescription(answer);
      if (peer.pc !== pc) return;
      if (pc.localDescription && pc.localDescription.sdp) {
        this.sendSignal(peer.id, { type: 'answer', sdp: pc.localDescription.sdp });
      }
      this.emitPeers();
    } catch {
      if (peer.pc === pc) {
        peer.conn = 'failed';
        this.emitPeers();
      }
    }
  }

  async handleRemoteAnswer(peer, sdp) {
    const pc = peer.pc;
    if (!pc) return;
    if (pc.signalingState !== 'have-local-offer') return;
    try {
      await pc.setRemoteDescription({ type: 'answer', sdp });
      if (peer.pc !== pc) return;
      await this.flushCandidates(peer, pc);
      this.emitPeers();
    } catch {
      if (peer.pc === pc) {
        peer.conn = 'failed';
        this.emitPeers();
        if (this.isInitiator(peer.id)) this.scheduleRestart(peer, pc);
      }
    }
  }

  async handleRemoteCandidate(peer, cand) {
    const pc = peer.pc;
    const candidate = {
      candidate: cand.candidate,
      sdpMid: cand.sdpMid ?? null,
      sdpMLineIndex: cand.sdpMLineIndex ?? null,
      usernameFragment: cand.usernameFragment ?? null,
    };
    if (pc && pc.remoteDescription && pc.remoteDescription.type) {
      try { await pc.addIceCandidate(candidate); } catch { /* stale or late candidate */ }
    } else {
      peer.pendingCandidates.push(candidate);
    }
  }

  async flushCandidates(peer, pc) {
    if (!peer.pendingCandidates.length) return;
    const list = peer.pendingCandidates.splice(0);
    for (const c of list) {
      if (peer.pc !== pc) return;
      try { await pc.addIceCandidate(c); } catch { /* ignore stale candidate */ }
    }
  }

  /* ------------------------------ screen share ------------------------------ */

  _loadScreenPrefs() {
    const defs = { quality: 'auto', fps: 'auto', audio: false, preview: true, autoAdapt: true };
    try {
      const raw = localStorage.getItem('sozvon.screenPrefs');
      if (!raw) return defs;
      const p = JSON.parse(raw);
      if (p && typeof p === 'object') {
        if (['auto','2160','1440','1080','720','480'].includes(String(p.quality))) defs.quality = String(p.quality);
        if (['auto','60','30','15','5'].includes(String(p.fps))) defs.fps = String(p.fps);
        if (typeof p.audio === 'boolean') defs.audio = p.audio;
        if (typeof p.preview === 'boolean') defs.preview = p.preview;
        if (typeof p.autoAdapt === 'boolean') defs.autoAdapt = p.autoAdapt;
      }
    } catch { /* ignore */ }
    return defs;
  }

  _saveScreenPrefs() {
    try { localStorage.setItem('sozvon.screenPrefs', JSON.stringify(this.screenPrefs)); } catch { /* ignore */ }
  }

  setScreenPrefs(patch = {}) {
    const next = { ...this.screenPrefs };
    if (patch.quality && ['auto','2160','1440','1080','720','480'].includes(String(patch.quality))) next.quality = String(patch.quality);
    if (patch.fps && ['auto','60','30','15','5'].includes(String(patch.fps))) next.fps = String(patch.fps);
    if (typeof patch.audio === 'boolean') next.audio = patch.audio;
    if (typeof patch.preview === 'boolean') next.preview = patch.preview;
    if (typeof patch.autoAdapt === 'boolean') next.autoAdapt = patch.autoAdapt;
    this.screenPrefs = next;
    this.screenAudioWanted = !!next.audio;
    this._saveScreenPrefs();
    this.emitScreen();
    return this.screenPrefs;
  }

  getScreenState() {
    const v = this.screenVideoTrack;
    const s = v && v.getSettings ? v.getSettings() : {};
    return {
      sharing: this.screenSharing,
      audioEnabled: this.screenAudioEnabled,
      audioWanted: !!this.screenAudioWanted,
      hasVideo: !!(v && v.readyState === 'live'),
      error: this.screenError || '',
      requesting: !!this.screenRequest,
      prefs: { ...this.screenPrefs },
      actual: {
        width: s.width || 0,
        height: s.height || 0,
        frameRate: s.frameRate ? Math.round(s.frameRate) : 0,
      },
    };
  }

  emitScreen() {
    this.emit('screen', this.getScreenState());
    this.emitLocal();
    if (this.inCall) this.sendState();
  }

  _buildScreenConstraints(overrides = {}) {
    const prefs = { ...this.screenPrefs, ...(overrides || {}) };
    const video = {};
    const fps = prefs.fps === 'auto' ? null : Number(prefs.fps);
    if (fps && Number.isFinite(fps)) {
      video.frameRate = { ideal: fps, max: fps };
    } else {
      video.frameRate = { ideal: 30, max: 30 };
    }
    const q = prefs.quality;
    if (q === '2160') { video.width = { ideal: 3840 }; video.height = { ideal: 2160 }; }
    else if (q === '1440') { video.width = { ideal: 2560 }; video.height = { ideal: 1440 }; }
    else if (q === '1080') { video.width = { ideal: 1920 }; video.height = { ideal: 1080 }; }
    else if (q === '720') { video.width = { ideal: 1280 }; video.height = { ideal: 720 }; }
    else if (q === '480') { video.width = { ideal: 854 }; video.height = { ideal: 480 }; }
    // auto: let browser decide
    const withAudio = typeof overrides.withAudio === 'boolean' ? overrides.withAudio : !!prefs.audio;
    return { video, audio: !!withAudio, withAudio: !!withAudio };
  }

  async startScreenShare(opts = {}) {
    if (this.hostObserver) { this.screenError = 'В режиме просмотра нельзя начать трансляцию.'; this.emitScreen(); return false; }
    if (this.stopped || this.screenRequest) return false;
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getDisplayMedia !== 'function') {
      this.screenError = 'Трансляция экрана не поддерживается в этом браузере.';
      this.emitScreen();
      return false;
    }
    const { video, audio, withAudio } = this._buildScreenConstraints(opts);
    this.screenError = '';
    this.screenRequest = (async () => {
      try {
        const stream = await navigator.mediaDevices.getDisplayMedia({ video, audio });
        if (this.stopped) {
          for (const t of stream.getTracks()) try { t.stop(); } catch { /* ignore */ }
          return false;
        }
        this._applyScreenStream(stream, !!withAudio);
        return true;
      } catch (err) {
        console.warn('[screen-share] failed', err?.name, err?.message || err);
        if (err && err.name === 'NotAllowedError') {
          this.screenError = 'Доступ к экрану отклонён. Разрешите показ экрана в браузере и попробуйте снова.';
        } else if (err && err.name === 'AbortError') {
          this.screenError = 'Показ экрана отменён.';
        } else if (err && err.name === 'NotFoundError') {
          this.screenError = 'Не найден источник экрана для трансляции.';
        } else if (err && err.name === 'NotReadableError') {
          this.screenError = 'Не удалось получить доступ к экрану. Возможно, он занят другим приложением.';
        } else if (err && err.name === 'SecurityError') {
          this.screenError = 'Браузер заблокировал доступ к экрану (политика безопасности).';
        } else if (err && err.name === 'OverconstrainedError') {
          this.screenError = 'Браузер не поддерживает выбранные параметры экрана. Попробуйте «Авто».';
        } else {
          this.screenError = 'Не удалось запустить трансляцию экрана.';
        }
        this.emitScreen();
        return false;
      } finally {
        this.screenRequest = null;
        this.emitScreen();
      }
    })();
    this.emitScreen();
    return this.screenRequest;
  }

  _applyScreenStream(stream, withAudio) {
    this.stopScreenShare({ silent: true, keepError: true });
    this.localScreenStream = stream;
    this.screenVideoTrack = stream.getVideoTracks()[0] || null;
    this.screenAudioTrack = withAudio ? (stream.getAudioTracks()[0] || null) : null;
    this.screenSharing = !!this.screenVideoTrack;
    this.screenAudioEnabled = !!(this.screenSharing && this.screenAudioTrack);
    const vt = this.screenVideoTrack;
    if (vt) {
      vt.onended = () => {
        if (this.screenVideoTrack === vt && vt.readyState === 'ended') this.stopScreenShare();
      };
    }
    const at = this.screenAudioTrack;
    if (at) {
      at.onended = () => {
        if (this.screenAudioTrack !== at) return;
        this.screenAudioTrack = null;
        this.screenAudioEnabled = false;
        if (this.sfuMode && this.sfu) this.sfu.unpublishScreenAudio().catch(() => {});
        this._syncScreenTracksToPeers();
        this.emitScreen();
      };
    }
    if (this.sfuMode && this.sfu && this.screenVideoTrack) {
      this.sfu.publishScreen(this.screenVideoTrack, this.screenAudioTrack).catch((e) => console.warn('[sfu] screen publish', e));
    } else {
      this._syncScreenTracksToPeers();
    }
    this.emitScreen();
  }

  async toggleScreenShare(opts = {}) {
    if (this.screenSharing) {
      this.stopScreenShare();
      return false;
    }
    const withAudio = typeof opts.withAudio === 'boolean' ? opts.withAudio : !!this.screenPrefs.audio;
    return this.startScreenShare({ ...opts, withAudio });
  }

  stopScreenShare({ silent = false, keepError = false } = {}) {
    const had = this.screenSharing || !!this.localScreenStream || !!this.screenVideoTrack || !!this.screenAudioTrack;
    if (this.localScreenStream) {
      for (const t of this.localScreenStream.getTracks()) {
        try { t.onended = null; t.stop(); } catch { /* ignore */ }
      }
    }
    this.localScreenStream = null;
    this.screenVideoTrack = null;
    this.screenAudioTrack = null;
    this.screenSharing = false;
    this.screenAudioEnabled = false;
    if (!keepError) this.screenError = '';
    if (had) {
      if (this.sfuMode && this.sfu) this.sfu.unpublishScreen().catch(() => {});
      this._syncScreenTracksToPeers();
    }
    if (!silent) this.emitScreen();
  }

  async setScreenAudioEnabled(enabled) {
    const want = !!enabled;
    this.screenAudioWanted = want;
    this.screenPrefs.audio = want;
    this._saveScreenPrefs();
    if (this.stopped) return false;
    if (!this.screenSharing) {
      this.screenAudioEnabled = false;
      this.emitScreen();
      return false;
    }
    if (want && !this.screenAudioTrack) {
      // Browser limitation: to add screen audio we must obtain a fresh capture with audio.
      const ok = await this.startScreenShare({ withAudio: true });
      if (!ok) return false;
      return !!(this.screenSharing && this.screenAudioTrack && this.screenAudioTrack.readyState === 'live');
    }
    if (want) {
      this.screenAudioEnabled = !!(this.screenAudioTrack && this.screenAudioTrack.readyState === 'live');
      this._syncScreenTracksToPeers();
      this.emitScreen();
      return this.screenAudioEnabled;
    }
    if (this.screenAudioTrack) {
      const track = this.screenAudioTrack;
      this.screenAudioTrack = null;
      try { track.onended = null; track.stop(); } catch { /* ignore */ }
    }
    this.screenAudioEnabled = false;
    this._syncScreenTracksToPeers();
    this.emitScreen();
    return false;
  }

  _syncScreenTracksToPeers() {
    for (const peer of this.peers.values()) {
      if (peer && peer.pc) this._syncTracksToPeer(peer, peer.pc);
    }
  }

  /* ------------------------------ network stats ------------------------------ */

  async getNetworkStats() {
    const pcs = [];
    for (const peer of this.peers.values()) {
      if (peer && peer.pc) pcs.push(peer.pc);
    }

    let rttMs = null;
    let jitterMs = null;
    let packetsLost = 0;
    let packetsReceived = 0;
    let bytesReceived = 0;
    let bytesSent = 0;
    let source = 'mesh';

    // SFU (LiveKit) stats
    if (this.sfuMode && this.sfu && typeof this.sfu.getStats === 'function') {
      source = 'sfu';
      try {
        const s = await this.sfu.getStats();
        if (s) {
          if (typeof s.rttMs === 'number') rttMs = s.rttMs;
          if (typeof s.jitterMs === 'number') jitterMs = s.jitterMs;
          packetsLost += Number(s.packetsLost) || 0;
          packetsReceived += Number(s.packetsReceived) || 0;
          bytesReceived += Number(s.bytesReceived) || 0;
          bytesSent += Number(s.bytesSent) || 0;
        }
      } catch { /* ignore */ }
    }

    let pathType = null; // direct | relay | mixed | unknown
    for (const pc of pcs) {
      try {
        const stats = await pc.getStats();
        const byId = new Map();
        stats.forEach((r) => { if (r && r.id) byId.set(r.id, r); });
        stats.forEach((report) => {
          if (report.type === 'candidate-pair' && (report.nominated || report.selected || report.state === 'succeeded')) {
            const rtt = typeof report.currentRoundTripTime === 'number'
              ? report.currentRoundTripTime
              : (typeof report.totalRoundTripTime === 'number' && report.responsesReceived
                ? report.totalRoundTripTime / report.responsesReceived
                : null);
            if (typeof rtt === 'number' && Number.isFinite(rtt)) {
              const ms = Math.round(rtt * 1000);
              rttMs = rttMs == null ? ms : Math.max(rttMs, ms);
            }
            const local = byId.get(report.localCandidateId);
            const remote = byId.get(report.remoteCandidateId);
            const lType = local?.candidateType || local?.type || null;
            const rType = remote?.candidateType || remote?.type || null;
            const isRelay = lType === 'relay' || rType === 'relay';
            const candType = isRelay ? 'relay' : ((lType || rType) ? 'direct' : null);
            if (candType) {
              if (!pathType) pathType = candType;
              else if (pathType !== candType) pathType = 'mixed';
            }
          }
          if (report.type === 'remote-inbound-rtp' && typeof report.roundTripTime === 'number' && Number.isFinite(report.roundTripTime)) {
            const ms = Math.round(report.roundTripTime * 1000);
            rttMs = rttMs == null ? ms : Math.max(rttMs, ms);
          }
          if (report.type === 'inbound-rtp' && !report.isRemote) {
            if (typeof report.packetsLost === 'number') packetsLost += Math.max(0, report.packetsLost);
            if (typeof report.packetsReceived === 'number') packetsReceived += Math.max(0, report.packetsReceived);
            if (typeof report.jitter === 'number' && Number.isFinite(report.jitter)) {
              const ms = Math.round(report.jitter * 1000);
              jitterMs = jitterMs == null ? ms : Math.max(jitterMs, ms);
            }
            if (typeof report.bytesReceived === 'number') bytesReceived += Math.max(0, report.bytesReceived);
          }
          if (report.type === 'outbound-rtp' && !report.isRemote) {
            if (typeof report.bytesSent === 'number') bytesSent += Math.max(0, report.bytesSent);
          }
        });
      } catch { /* ignore */ }
    }

    // Fallback ping from WS pong (always real, works in SFU mode too)
    if (rttMs == null && typeof this.wsRttMs === 'number' && Number.isFinite(this.wsRttMs)) {
      rttMs = this.wsRttMs;
    }

    const now = Date.now();
    let inKbps = null;
    let outKbps = null;
    const prev = this._netPrev;
    let lossPct = null;
    let lossWindowTotal = 0;
    let lossWindowLost = 0;
    if (prev && now > prev.ts) {
      const dt = (now - prev.ts) / 1000;
      if (bytesReceived >= prev.bytesReceived) inKbps = Math.round(((bytesReceived - prev.bytesReceived) * 8) / dt / 1000);
      if (bytesSent >= prev.bytesSent) outKbps = Math.round(((bytesSent - prev.bytesSent) * 8) / dt / 1000);
      const dRecv = Math.max(0, packetsReceived - (prev.packetsReceived || 0));
      const dLost = Math.max(0, packetsLost - (prev.packetsLost || 0));
      lossWindowTotal = dRecv + dLost;
      lossWindowLost = dLost;
      if (lossWindowTotal > 0) lossPct = (dLost / lossWindowTotal) * 100;
      else if (typeof prev.lossPct === 'number') lossPct = prev.lossPct; // keep last window when no new packets
    } else {
      const total = packetsLost + packetsReceived;
      lossPct = total > 0 ? (packetsLost / total) * 100 : null;
      lossWindowTotal = total;
      lossWindowLost = packetsLost;
    }
    this._netPrev = { ts: now, bytesReceived, bytesSent, packetsReceived, packetsLost, lossPct };

    let quality = 'good';
    if (!this.wsOpen) quality = 'offline';
    else if (rttMs == null && !this.inCall) quality = 'waiting';
    else if (rttMs == null) quality = 'connecting';
    else if (rttMs > 450 || (lossPct != null && lossPct > 8) || (jitterMs != null && jitterMs > 120)) quality = 'poor';
    else if (rttMs > 220 || (lossPct != null && lossPct > 3) || (jitterMs != null && jitterMs > 50)) quality = 'ok';

    const peers = pcs.length || (this.sfuMode ? (this.peers?.size || 0) : 0);
    const path = this.sfuMode ? 'sfu' : (pathType || (this._relayFallback || this.iceTransportPolicy === 'relay' ? 'relay' : (pcs.length ? 'unknown' : null)));

    // Watchdog: connected-ish but no inbound RTP growth for long time.
    try {
      const hasPeers = peers > 0;
      const anyConnected = this.sfuMode ? hasPeers : [...this.peers.values()].some((p) => p.pc && (p.pc.connectionState === 'connected' || p.pc.iceConnectionState === 'connected' || p.pc.iceConnectionState === 'completed'));
      const grew = packetsReceived > (this._lastInboundPackets || 0);
      this._lastInboundPackets = packetsReceived;
      if (!hasPeers || !this.inCall || !anyConnected) {
        this._noInboundSince = 0;
      } else if (grew) {
        this._noInboundSince = 0;
      } else {
        if (!this._noInboundSince) this._noInboundSince = now;
        const silentMs = now - this._noInboundSince;
        if (silentMs > 18000 && (now - (this._watchdogLastKick || 0) > 20000)) {
          this._watchdogLastKick = now;
          this._noInboundSince = now;
          this.emit('status', { level: 'bad', text: 'Соединение есть, но звук не идёт — пробую восстановить…' });
          if (this.sfuMode) {
            try { this.sfu?.restart?.(); } catch {}
          } else {
            for (const peer of this.peers.values()) this.maybeRestartPeer(peer, 'watchdog');
            // if still no relay fallback, allow one escalation
            if (!this._relayFallback && this.iceTransportPolicyPref !== 'relay') this._iceFailCount = Math.max(this._iceFailCount || 0, 1);
          }
        }
      }
    } catch {}

    return { rttMs, jitterMs, lossPct: lossPct == null ? null : Math.round(lossPct * 10) / 10, inKbps, outKbps, packetsLost, packetsReceived, quality, peers, source, lossWindowTotal, lossWindowLost, path };
  }

  /* ------------------------------ local media ------------------------------ */

  describeMicError(err) {
    const name = err && err.name;
    if (name === 'NotAllowedError' || name === 'SecurityError') {
      return 'Доступ к микрофону запрещён. Разрешите его в настройках браузера или слушайте комнату в режиме наблюдателя.';
    }
    if (name === 'NotFoundError' || name === 'OverconstrainedError') {
      return 'Микрофон не найден. Подключите его или слушайте комнату в режиме наблюдателя.';
    }
    if (name === 'NotReadableError' || name === 'AbortError') {
      return 'Микрофон занят другим приложением. Освободите его и попробуйте снова.';
    }
    return 'Не удалось включить микрофон. Слушайте комнату в режиме наблюдателя или попробуйте снова.';
  }

  setupSpeakingDetector(stream) {
    this.teardownSpeakingDetector();
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      const ctx = new AC();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.25;
      source.connect(analyser);
      this.audioCtx = ctx;
      this.analyser = analyser;
      this.speakBuf = new Uint8Array(analyser.fftSize);
      this.speakTimer = window.setInterval(() => this.detectSpeaking(), 180);
    } catch {
      this.teardownSpeakingDetector();
    }
  }

  detectSpeaking() {
    if (!this.analyser || this.self.muted || !this.localStream) return;
    try {
      this.analyser.getByteTimeDomainData(this.speakBuf);
      let sum = 0;
      for (let i = 0; i < this.speakBuf.length; i += 1) {
        const v = (this.speakBuf[i] - 128) / 128;
        sum += v * v;
      }
      const rms = Math.sqrt(sum / this.speakBuf.length);
      // Более чувствительный порог + гистерезис, чтобы ловить тихую речь без дребезга.
      const on = this.self.speaking ? 0.008 : 0.014;
      const speaking = rms > on;
      if (speaking !== this.self.speaking) {
        this.self.speaking = speaking;
        this.emitLocal();
        this.emitPeers();
        this.sendState();
      }
    } catch { /* ignore */ }
  }

  teardownSpeakingDetector() {
    if (this.speakTimer) {
      window.clearInterval(this.speakTimer);
      this.speakTimer = null;
    }
    this.analyser = null;
    this.speakBuf = null;
    if (this.audioCtx) {
      try { this.audioCtx.close(); } catch { /* ignore */ }
      this.audioCtx = null;
    }
  }

  teardownLocalMedia() {
    this.teardownSpeakingDetector();
    if (this.localStream) {
      for (const t of this.localStream.getTracks()) {
        try { t.onended = null; t.stop(); } catch { /* ignore */ }
      }
      this.localStream = null;
    }
    if (this.localScreenStream) {
      for (const t of this.localScreenStream.getTracks()) {
        try { t.onended = null; t.stop(); } catch { /* ignore */ }
      }
      this.localScreenStream = null;
    }
    this.screenVideoTrack = null;
    this.screenAudioTrack = null;
    this.screenSharing = false;
    this.screenAudioEnabled = false;
    this.hasMic = false;
  }
}
