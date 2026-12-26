import { announce, b64urlEncode, decryptChat, encryptChat, h, icon, isE2EPayload, playNotifySound, toast } from './shared.js';

const CHUNK = 24 * 1024; // raw bytes per WS chunk
const MAX_SIZE = 1024 * 1024 * 1024; // protocol safety bound (1 GiB)
const MAX_FILES = 3;
const SAFE_IMG = /^image\/(png|jpe?g|gif|webp|bmp|avif)$/i;

function b64Encode(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 8192) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
  }
  return btoa(bin);
}

function b64Decode(str) {
  const bin = atob(String(str || ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function formatFileSize(n) {
  const v = Number(n) || 0;
  if (v < 1024) return `${v} Б`;
  if (v < 1024 * 1024) return `${(v / 1024).toFixed(1)} КБ`;
  return `${(v / (1024 * 1024)).toFixed(2)} МБ`;
}

export function sanitizeFileName(name) {
  return String(name || 'файл')
    .replace(/[\\/\x00-\x1f\x7f]/g, '_')
    .trim()
    .slice(0, 120) || 'файл';
}

function randomId() {
  const a = crypto.getRandomValues(new Uint8Array(12));
  return b64urlEncode(a).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 20);
}

async function sha256b64(bytes) {
  if (!globalThis.crypto?.subtle) return null;
  try {
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return b64urlEncode(new Uint8Array(digest));
  } catch { return null; }
}

function fmtTime(at) {
  try {
    return new Date(Number(at) || Date.now()).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  } catch { return ''; }
}

export class FileShare {
  constructor({ engine, chatLog, onItem, getChatKey, toastFn = toast, announceFn = announce, selfLabel = 'Вы' }) {
    this.engine = engine;
    this.chatLog = chatLog;
    this.onItem = onItem || (() => {});
    this.getChatKey = getChatKey || (() => null);
    this.toastFn = toastFn;
    this.announceFn = announceFn;
    this.selfLabel = selfLabel;
    this.incoming = new Map();
    this.urls = [];
    this.busy = false;
  }

  bind(input, button, dropZone = null) {
    button?.addEventListener('click', (e) => {
      e.preventDefault();
      input?.click();
    });
    input?.addEventListener('change', () => {
      const list = Array.from(input.files || []);
      input.value = '';
      if (list.length) this.sendFiles(list);
    });
    if (dropZone) {
      dropZone.addEventListener('dragover', (e) => {
        e.preventDefault();
        dropZone.classList.add('is-dragover');
      });
      dropZone.addEventListener('dragleave', (e) => {
        if (!dropZone.contains(e.relatedTarget)) dropZone.classList.remove('is-dragover');
      });
      dropZone.addEventListener('drop', (e) => {
        e.preventDefault();
        dropZone.classList.remove('is-dragover');
        const list = Array.from(e.dataTransfer?.files || []);
        if (list.length) this.sendFiles(list);
      });
    }
    document.addEventListener('paste', (e) => {
      const list = Array.from(e.clipboardData?.files || []);
      if (list.length) { e.preventDefault(); this.sendFiles(list); }
    });
  }

  _bumpCount() {
    this.onItem();
  }

  _makeBubble({ name, size, mime, self, fromName, at, encrypted }) {
    const metaName = h('span', { class: 'chat-msg__name' }, self ? this.selfLabel : (fromName || 'Участник'));
    const title = h('div', { class: 'chat-file__title' }, icon('paperclip'), h('span', { class: 'chat-file__name' }, name));
    const sub = h('div', { class: 'chat-file__sub' }, `${formatFileSize(size)}${encrypted ? ' · 🔒 E2E' : ''}`);
    const bar = h('div', { class: 'chat-file__bar' }, h('span', { class: 'chat-file__bar-fill' }));
    const status = h('div', { class: 'chat-file__status' }, 'Подготовка…');
    const t0 = performance.now();
    const cancel = h('button', { class: 'chat-file__cancel', type: 'button' }, 'Отменить');
    const body = h('div', { class: 'chat-file__body' }, title, sub, bar, status, cancel);
    const row = h(
      'article',
      { class: `chat-msg chat-msg--file${self ? ' chat-msg--self' : ''}` },
      h('div', { class: 'chat-msg__meta' }, metaName, h('span', { class: 'chat-msg__time' }, fmtTime(at))),
      body,
    );
    this.chatLog?.appendChild(row);
    this.chatLog?.scrollTo?.({ top: this.chatLog.scrollHeight, behavior: 'smooth' });
    this._bumpCount();
    return { row, body, bar, status, cancel, fill: bar.firstChild, t0, bytes: 0 };
  }

  _setProgress(ui, pct, text, bytes = null) {
    const p = Math.max(0, Math.min(100, Math.round(pct)));
    ui.fill.style.width = `${p}%`;
    let extra = '';
    if (bytes != null && p > 0 && p < 100) {
      ui.bytes = bytes;
      const sec = (performance.now() - ui.t0) / 1000;
      if (sec > 0.4) {
        const speed = ui.bytes / sec;
        const eta = speed > 0 ? Math.max(0, (ui.bytes / (p / 100) - ui.bytes) / speed) : 0;
        extra = ` · ${formatFileSize(speed)}/с · ~${Math.ceil(eta)} с`;
      }
    }
    ui.status.textContent = (text || `${p}%`) + extra;
  }

  _renderComplete(ui, blob, name, mime) {
    const url = URL.createObjectURL(blob);
    this.urls.push(url);
    ui.bar.remove();
    ui.status.remove();
    ui.cancel?.remove();
    const type = String(mime || '').toLowerCase();
    const clean = sanitizeFileName(name);
    const download = h('a', { class: 'chat-file__dl', href: url, download: clean }, icon('download'), 'Скачать');
    if (SAFE_IMG.test(type)) {
      const img = h('img', { class: 'chat-file__img', src: url, alt: clean, loading: 'lazy' });
      ui.body.appendChild(img);
    } else if (type.startsWith('audio/')) {
      const audio = document.createElement('audio');
      audio.className = 'chat-file__audio';
      audio.controls = true;
      audio.src = url;
      ui.body.appendChild(audio);
    } else if (type.startsWith('video/')) {
      const video = document.createElement('video');
      video.className = 'chat-file__video';
      video.controls = true;
      video.playsInline = true;
      video.src = url;
      ui.body.appendChild(video);
    }
    ui.body.appendChild(download);
  }

  async sendFiles(files) {
    if (this.busy) { this.toastFn('Дождитесь окончания текущей отправки', 'error'); return; }
    if (!this.engine?.inCall) { this.toastFn('Нет соединения с комнатой', 'error'); return; }
    const list = Array.from(files || []).slice(0, MAX_FILES);
    this.busy = true;
    try {
      for (const file of list) {
        if (file.size > MAX_SIZE) {
          this.toastFn(`«${sanitizeFileName(file.name)}» слишком большой`, 'error');
          continue;
        }
        if (file.size < 1) continue;
        await this._sendOne(file);
      }
    } finally {
      this.busy = false;
    }
  }

  async _sendOne(file) {
    const name = sanitizeFileName(file.name);
    const mime = String(file.type || 'application/octet-stream').slice(0, 100);
    const size = file.size;
    const chunks = Math.max(1, Math.ceil(size / CHUNK));
    const id = randomId();
    const key = this.getChatKey();
    const encrypted = !!key;
    let sha = null;
    try {
      // SHA-256 only for moderate files (Web Crypto has no streaming hash).
      if (size <= 32 * 1024 * 1024) sha = await sha256b64(new Uint8Array(await file.arrayBuffer()));
      const encName = encrypted ? await encryptChat(key, name) : null;
      const ok = this.engine.sendFileStart({ id, name, encName, size, mime, chunks, sha });
      if (!ok) throw new Error('no-ws');
      const ui = this._makeBubble({ name, size, mime, self: true, fromName: this.selfLabel, at: Date.now(), encrypted });
      this._bindCancel(id, ui, true);
      this._setProgress(ui, 0, 'Отправка…');
      for (let i = 0; i < chunks; i++) {
        const raw = new Uint8Array(await file.slice(i * CHUNK, Math.min(size, (i + 1) * CHUNK)).arrayBuffer());
        const b64 = b64Encode(raw);
        const data = encrypted ? await encryptChat(key, b64) : b64;
        if (!this.engine.sendFileChunk(id, i, data)) throw new Error('no-ws');
        this._setProgress(ui, ((i + 1) / chunks) * 100, `Отправка… ${Math.round(((i + 1) / chunks) * 100)}%`, Math.min(size, (i + 1) * CHUNK));
        if (i % 4 === 3) await new Promise((r) => setTimeout(r, 0));
      }
      this.engine.sendFileEnd(id);
      ui.cancel?.remove();
      this._setProgress(ui, 100, 'Отправлено');
      ui.status.textContent = 'Отправлено';
      this.announceFn(`Файл ${name} отправлен`);
    } catch (err) {
      ui?.cancel?.remove?.();
      this.engine.sendFileCancel?.(id);
      this.toastFn(`Не удалось отправить «${name}»`, 'error');
    }
  }

  async onFile(detail) {
    if (!detail || !this.chatLog) return;
    const { type, id, from, name, encName, size, mime, chunks, sha, i, data, at, self } = detail;
    if (type === 'file.start') {
      if (self || this.incoming.has(id)) return;
      let display = name || 'файл';
      let encrypted = false;
      if (encName) {
        encrypted = true;
        const key = this.getChatKey();
        if (key) {
          try { display = sanitizeFileName(await decryptChat(key, encName)); }
          catch { display = '[зашифрованное имя]'; }
        } else {
          display = '[зашифрованное имя: нет ключа]';
        }
      }
      const ui = this._makeBubble({ name: display, size, mime, self: false, fromName: self ? this.selfLabel : (detail.fromName || ''), at, encrypted });
      this.incoming.set(id, { id, from, size, chunks, sha, mime, name: display, parts: new Array(Math.max(0, chunks || 0)), got: 0, ui });
      this._bindCancel(id, ui, false);
      this._setProgress(ui, 0, 'Приём…');
      return;
    }
    const tx = this.incoming.get(id);
    if (!tx || self) return;
    if (type === 'file.chunk') {
      if (i < 0 || i >= tx.chunks || tx.parts[i]) return;
      let payload = String(data || '');
      if (isE2EPayload(payload)) {
        const key = this.getChatKey();
        if (!key) {
          tx.failed = true;
          this._setProgress(tx.ui, 0, 'Нет ключа E2E для расшифровки');
          return;
        }
        try { payload = await decryptChat(key, payload); }
        catch { tx.failed = true; this._setProgress(tx.ui, 0, 'Не удалось расшифровать часть'); return; }
      }
      try { tx.parts[i] = b64Decode(payload); }
      catch { tx.failed = true; this._setProgress(tx.ui, 0, 'Повреждённые данные'); return; }
      tx.got += 1;
      this._setProgress(tx.ui, (tx.got / tx.chunks) * 100, `Приём… ${Math.round((tx.got / tx.chunks) * 100)}%`, Math.min(tx.size, tx.got * CHUNK));
      if (tx.got === 1) playNotifySound();
      return;
    }
    if (type === 'file.cancel') {
      this.incoming.delete(id);
      this._setProgress(tx.ui, 0, 'Отправка отменена');
      return;
    }
    if (type === 'file.end') {
      this.incoming.delete(id);
      if (tx.failed || tx.got !== tx.chunks) {
        this._setProgress(tx.ui, 0, 'Файл получен не полностью');
        return;
      }
      const parts = tx.parts.filter((p) => p instanceof Uint8Array);
      const total = parts.reduce((n, p) => n + p.length, 0);
      const all = new Uint8Array(total);
      let off = 0;
      for (const p of parts) { all.set(p, off); off += p.length; }
      if (tx.sha) {
        const digest = await sha256b64(all);
        if (digest !== tx.sha) {
          this._setProgress(tx.ui, 0, 'Контрольная сумма не совпала');
          return;
        }
      }
      const blob = new Blob([all], { type: tx.mime || 'application/octet-stream' });
      playNotifySound();
      this._renderComplete(tx.ui, blob, tx.name, tx.mime);
      this.announceFn(`Получен файл ${tx.name}`);
    }
  }

  _bindCancel(id, ui, outgoing) {
    ui.cancel?.addEventListener('click', (e) => {
      e.preventDefault();
      this.engine?.sendFileCancel?.(id);
      if (!outgoing) this.incoming.delete(id);
      ui.bar?.remove();
      ui.cancel?.remove();
      if (ui.status) ui.status.textContent = 'Отменено';
    });
  }

  clear() {
    this.incoming.clear();
    for (const url of this.urls) {
      try { URL.revokeObjectURL(url); } catch { /* ignore */ }
    }
    this.urls = [];
  }
}
