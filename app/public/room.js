import {
  $,
  $$,
  BASE,
  announce,
  api,
  bindNetworkBanner,
  initMotion, initSeasonalDecor,
  colorIndex,
  copyText,
  decryptChat,
  encryptChat,
  formatDuration,
  generateChatKey,
  getChatKeyFromLocation,
  h,
  importChatKey,
  initials,
  isE2EPayload,
  isLiteMode,
  playNotifySound,
  recallChatKey,
  rememberChatKey,
  setLiteMode,
  getSnowCapsEnabled,
  setSnowCapsEnabled,
  getBigText,
  setBigText,
  getPalette,
  setPalette,
  getCustomAccent,
  setCustomAccent,
  initLayoutControls,
  getBackground,
  setBackground,
  getProfile,
  setProfile,
  getIcePolicyPref,
  setIcePolicyPref,
  setStatus,
  toast,
  withChatKey,
} from './shared.js';
import { CallEngine } from './call-engine.js';
import { TileBoard } from './tiles.js';
import { FileShare } from './file-share.js';
import { MicControls } from './controls.js';
import { bindTyping, createQualityWatchdog, renderChatHistory, showTypingNote } from './chat-extras.js';

bindNetworkBanner();
initMotion();
  initSeasonalDecor();
try { initLayoutControls(); } catch (e) { console.warn('layout init failed', e); }

const unlockAudioOnce = () => {
  requestNotifyPermission();
  ensureRingContext().catch(() => {});
  try { engine?.unlockAudio?.(); } catch {}
};
document.addEventListener('pointerdown', unlockAudioOnce, { passive: true });
document.addEventListener('keydown', unlockAudioOnce, { passive: true });
document.addEventListener('touchstart', unlockAudioOnce, { passive: true });

const pill = $('#connPill');
const connBanner = $('#connBanner');
const connBannerText = connBanner;
const audioBanner = $('#audioBanner');
const pendingList = $('#pendingList');
const pendingCount = $('#pendingCount');
const pendingEmpty = $('#pendingEmpty');
const endedView = $('#endedView');
const endedTitle = $('#endedTitle');
const endedText = $('#endedText');
const endedPrimary = $('#endedPrimary');
const endedReconnect = $('#endedReconnect');
const confirmDialog = $('#confirmEnd');
const roomLink = $('#roomLink');
const chatLog = $('#chatLog');
const chatEmpty = $('#chatEmpty');
const chatCount = $('#chatCount');
const chatForm = $('#chatForm');
const chatInput = $('#chatInput');

const chatE2E = $('#chatE2E');
const autoAcceptToggle = $('#autoAcceptToggle');
let autoAccept = localStorage.getItem('sozvon.autoAccept') === '1';
const autoApprovedIds = new Set();

const screenShareBtn = $('#screenShareBtn');
const screenShareLabel = $('#screenShareLabel');
const screenSettingsBtn = $('#screenSettingsBtn');
const screenSettingsPanel = $('#screenSettingsPanel');
const screenQualitySel = $('#screenQuality');
const screenFpsSel = $('#screenFps');
const screenAudioToggle = $('#screenAudioToggle');
const autoAdaptToggle = $('#autoAdaptToggle');
const typingNote = $('#typingNote');
const screenPreviewToggle = $('#screenPreviewToggle');
const screenPreviewFloat = $('#screenPreviewFloat');
const screenPreviewVideo = $('#screenPreviewVideo');
let previewExpanded = false;
const screenStatusEl = $('#screenStatus');
const screenErrorEl = $('#screenError');
let screenAudioWanted = localStorage.getItem('sozvon.screenAudioWanted') === '1';

function applyScreenPrefsToUI(prefs = {}) {
  if (screenQualitySel && prefs.quality) screenQualitySel.value = prefs.quality;
  if (screenFpsSel && prefs.fps) screenFpsSel.value = prefs.fps;
  if (screenAudioToggle) screenAudioToggle.checked = !!prefs.audio;
  if (screenPreviewToggle) screenPreviewToggle.checked = !!prefs.preview;
  if (autoAdaptToggle) autoAdaptToggle.checked = prefs.autoAdapt !== false;
}

function readScreenPrefsFromUI() {
  return {
    quality: screenQualitySel ? screenQualitySel.value : 'auto',
    fps: screenFpsSel ? screenFpsSel.value : 'auto',
    audio: !!(screenAudioToggle && screenAudioToggle.checked),
    preview: !!(screenPreviewToggle && screenPreviewToggle.checked),
    autoAdapt: autoAdaptToggle ? autoAdaptToggle.checked : true,
  };
}

function isPreviewFullscreen() {
  const fs = document.fullscreenElement || document.webkitFullscreenElement;
  return !!screenPreviewFloat && fs === screenPreviewFloat;
}

async function togglePreviewFullscreen() {
  if (!screenPreviewFloat || !engine?.screenSharing) return;
  if (isPreviewFullscreen()) {
    try { await (document.exitFullscreen || document.webkitExitFullscreen || (() => {})).call(document); } catch { /* ignore */ }
    return;
  }
  if (!engine.screenPrefs.preview) {
    if (screenPreviewToggle) screenPreviewToggle.checked = true;
    engine.setScreenPrefs({ preview: true });
  }
  updateScreenPreview();
  const req = screenPreviewFloat.requestFullscreen || screenPreviewFloat.webkitRequestFullscreen;
  if (req) {
    try {
      const p = req.call(screenPreviewFloat);
      if (p && typeof p.then === 'function') await p;
      return;
    } catch { /* fall back to enlarged overlay */ }
  }
  previewExpanded = !previewExpanded;
  updateScreenPreview();
}

function updateScreenPreview() {
  if (!screenPreviewFloat || !screenPreviewVideo) return;
  const want = !!(engine && engine.screenPrefs && engine.screenPrefs.preview && engine.screenSharing && engine.localScreenStream);
  if (!want) previewExpanded = false;
  screenPreviewFloat.hidden = !want;
  const fs = isPreviewFullscreen();
  screenPreviewFloat.classList.toggle('screen-preview-float--big', want && previewExpanded && !fs);
  const label = screenPreviewFloat.querySelector('.screen-preview-float__label');
  if (label) label.textContent = fs ? 'Ваш экран · полный экран (ESC — выйти)' : 'Ваш экран · нажмите для полного экрана';
  if (want) {
    if (screenPreviewVideo.srcObject !== engine.localScreenStream) screenPreviewVideo.srcObject = engine.localScreenStream;
    const p = screenPreviewVideo.play?.();
    if (p && p.catch) p.catch(() => {});
  } else if (screenPreviewVideo.srcObject) {
    screenPreviewVideo.srcObject = null;
  }
}

document.addEventListener('fullscreenchange', () => {
  previewExpanded = isPreviewFullscreen();
  updateScreenPreview();
});
document.addEventListener('webkitfullscreenchange', () => {
  previewExpanded = isPreviewFullscreen();
  updateScreenPreview();
});

function renderScreenState(st = {}) {
  const sharing = !!st.sharing;
  const requesting = !!st.requesting;
  const prefs = st.prefs || {};
  const actual = st.actual || {};
  screenAudioWanted = typeof prefs.audio === 'boolean' ? prefs.audio : screenAudioWanted;
  if (screenShareBtn) {
    screenShareBtn.classList.toggle('is-active', sharing);
    screenShareBtn.setAttribute('aria-pressed', String(sharing));
    screenShareBtn.disabled = requesting;
    if (requesting) screenShareBtn.setAttribute('aria-busy', 'true');
    else screenShareBtn.removeAttribute('aria-busy');
    screenShareBtn.title = requesting ? 'Выбор экрана…' : sharing ? 'Остановить трансляцию экрана' : 'Показать экран';
  }
  if (screenShareLabel) screenShareLabel.textContent = requesting ? 'Выбор экрана…' : sharing ? 'Остановить экран' : 'Показать экран';
  if (screenAudioToggle) {
    screenAudioToggle.checked = sharing ? !!st.audioEnabled : !!(prefs.audio ?? screenAudioWanted);
  }
  if (screenQualitySel && prefs.quality && document.activeElement !== screenQualitySel) screenQualitySel.value = prefs.quality;
  if (screenFpsSel && prefs.fps && document.activeElement !== screenFpsSel) screenFpsSel.value = prefs.fps;
  if (screenPreviewToggle && typeof prefs.preview === 'boolean' && document.activeElement !== screenPreviewToggle) screenPreviewToggle.checked = !!prefs.preview;
  updateScreenPreview();
  if (screenStatusEl) {
    if (requesting) {
      screenStatusEl.textContent = 'Выберите окно или экран для трансляции…';
      screenStatusEl.dataset.state = 'pending';
    } else if (sharing) {
      const parts = ['Экран транслируется'];
      if (actual.width && actual.height) parts.push(`${actual.width}×${actual.height}`);
      if (actual.frameRate) parts.push(`${actual.frameRate} fps`);
      parts.push(st.audioEnabled ? 'со звуком системы' : 'без звука системы');
      screenStatusEl.textContent = parts.join(' · ');
      screenStatusEl.dataset.state = 'live';
    } else {
      screenStatusEl.textContent = 'Экран не транслируется. Нажмите «Показать экран», чтобы начать.';
      screenStatusEl.dataset.state = 'idle';
    }
  }
  if (screenErrorEl) {
    const msg = st.error || '';
    screenErrorEl.textContent = msg;
    screenErrorEl.hidden = !msg;
  }
}

let engine = null;
const chatTyping = bindTyping({ getEngine: () => engine, chatInput, chatForm });
const qualityWatchdog = createQualityWatchdog({ getEngine: () => engine, toastFn: toast });
let selectedRoomId = new URLSearchParams(location.search).get('roomId') || '';

let netStatsTimer = null;
function qualityLabel(q) {
  if (q === 'good') return 'хорошая';
  if (q === 'ok') return 'средняя';
  if (q === 'poor') return 'слабая';
  if (q === 'offline') return 'нет сети';
  if (q === 'connecting') return 'подключение…';
  return 'ожидание';
}
function metricState(kind, v) {
  if (v == null || !Number.isFinite(v)) return 'na';
  if (kind === 'rtt') return v > 450 ? 'bad' : v > 220 ? 'warn' : 'good';
  if (kind === 'jitter') return v > 120 ? 'bad' : v > 50 ? 'warn' : 'good';
  if (kind === 'loss') return v > 8 ? 'bad' : v > 3 ? 'warn' : 'good';
  if (kind === 'bitrate') return v <= 0 ? 'na' : v < 8 ? 'bad' : v < 20 ? 'warn' : 'good';
  return 'na';
}
function setMetric(id, value, kind, fmt) {
  const el = $(id);
  if (!el) return;
  const has = typeof value === 'number' && Number.isFinite(value);
  el.textContent = has ? fmt(value) : '—';
  const wrap = el.closest('.net-metric');
  if (wrap) wrap.dataset.q = has ? metricState(kind, value) : 'na';
}
function renderNetQuality(stats) {
  const pill = $('#netQuality');
  const text = $('#netQualityText');
  if (!pill || !text) return;
  const q = (stats && stats.quality) || 'waiting';
  pill.dataset.quality = q;
  const hasRtt = typeof stats?.rttMs === 'number' && Number.isFinite(stats.rttMs);
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const rtt = hasRtt ? `${stats.rttMs} мс` : '—';
  const label = qualityLabel(q);
  const peers = (typeof stats?.peers === 'number' ? stats.peers : 0);
  text.textContent = (q === 'offline' || q === 'waiting' || q === 'connecting')
    ? `связь: ${label}`
    : `связь: ${label}`;
  const fmtMs = (v) => {
    const n = Math.round(v);
    if (n >= 10000) return `${(n/1000).toFixed(1)}s`;
    if (n >= 1000) return `${(n/1000).toFixed(2)}s`;
    return `${n}ms`;
  };
  const fmtKbps = (v) => {
    const n = Math.round(v);
    if (n >= 10000) return `${(n/1000).toFixed(1)}M`;
    if (n >= 1000) return `${(n/1000).toFixed(2)}M`;
    return `${n}k`;
  };
  setMetric('#mRtt', stats?.rttMs, 'rtt', fmtMs);
  setMetric('#mJit', stats?.jitterMs, 'jitter', fmtMs);
  setMetric('#mLoss', stats?.lossPct, 'loss', (v) => `${Math.round(v * 10) / 10}%`);
  setMetric('#mIn', stats?.inKbps, 'bitrate', fmtKbps);
  setMetric('#mOut', stats?.outKbps, 'bitrate', fmtKbps);
  const mPath = $('#mPath');
  if (mPath) {
    const map = { direct:'DIRECT', relay:'TURN', mixed:'MIXED', sfu:'SFU', unknown:'?' };
    mPath.textContent = map[stats?.path] || '—';
  }
  const fmtD = (v, suf='') => (typeof v === 'number' && Number.isFinite(v) ? `${Math.round(v*10)/10}${suf}` : '—');
  const detail = [
    `PING ${fmtD(stats?.rttMs,' ms')}`,
    `JIT ${fmtD(stats?.jitterMs,' ms')}`,
    `LOSS ${fmtD(stats?.lossPct,'%')}`,
    `IN ${fmtD(stats?.inKbps,' kbps')}`,
    `OUT ${fmtD(stats?.outKbps,' kbps')}`,
    `PKT recv ${fmtD(stats?.packetsReceived,'')} / lost ${fmtD(stats?.packetsLost,'')}`,
    `PEERS ${peers}`,
    stats?.source ? `SRC ${stats.source}` : '',
  ].filter(Boolean).join(' · ');
  pill.title = detail;
}
async function pollNetQuality() {
  if (!engine || typeof engine.getNetworkStats !== 'function') return;
  try {
    const stats = await engine.getNetworkStats();
    renderNetQuality(stats);
    const adapted = qualityWatchdog.sample(stats);
    if (adapted) {
      if (screenQualitySel) screenQualitySel.value = adapted.quality;
      if (screenFpsSel) screenFpsSel.value = adapted.fps;
    }
  } catch { /* ignore */ }
}
function startNetStats() {
  stopNetStats();
  pollNetQuality();
  netStatsTimer = setInterval(pollNetQuality, 2500);
}
function stopNetStats() {
  if (netStatsTimer) { clearInterval(netStatsTimer); netStatsTimer = null; }
}

$('#copyDiagBtn')?.addEventListener('click', async () => {
  try {
    const stats = await engine?.getNetworkStats?.();
    const report = {
      v: document.querySelector('meta[name="theme-color"]') ? (window.__APP_VER__ || '') : '',
      ts: new Date().toISOString(),
      role: 'host',
      room: actualRoomId || '',
      conn: engine?.connState || '',
      inCall: !!engine?.inCall,
      peers: engine?.peers?.size || 0,
      sfu: !!engine?.sfuMode,
      ice: engine?.iceTransportPolicy || '',
      relayFallback: !!engine?._relayFallback,
      ua: navigator.userAgent,
      stats,
    };
    await copyText(JSON.stringify(report, null, 2));
    toast('Диагностика скопирована', 'ok');
  } catch { toast('Не удалось скопировать диагностику', 'error'); }
});

let tiles = null;
let fileShare = null;
let controls = null;
let ended = false;
let hostObserver = false;
let elapsedTimer = null;
let roomUrl = '';
let chatTotal = 0;
let ringCtx = null;
let ringTimer = null;
let ringGain = null;
let lastNotifiedRequestId = '';
let chatKey = null;
let chatKeyRaw = '';
let chatEditId = null;

async function ensureRingContext() {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  if (!ringCtx) ringCtx = new Ctx();
  if (ringCtx.state === 'suspended') {
    try { await ringCtx.resume(); } catch {}
  }
  return ringCtx;
}

function stopRingtone() {
  if (ringTimer) { clearInterval(ringTimer); ringTimer = null; }
  if (ringGain) {
    try { ringGain.gain.cancelScheduledValues(ringCtx?.currentTime || 0); ringGain.gain.value = 0; } catch {}
  }
}

function beepOnce(ctx) {
  const now = ctx.currentTime;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(0.18, now + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.42);
  const o1 = ctx.createOscillator();
  const o2 = ctx.createOscillator();
  o1.type = 'sine'; o2.type = 'sine';
  o1.frequency.setValueAtTime(740, now);
  o2.frequency.setValueAtTime(988, now + 0.12);
  o1.connect(gain); o2.connect(gain);
  gain.connect(ctx.destination);
  o1.start(now); o1.stop(now + 0.18);
  o2.start(now + 0.12); o2.stop(now + 0.4);
}

async function startRingtone() {
  if (ringTimer) return;
  const ctx = await ensureRingContext();
  if (!ctx) return;
  const play = () => { if (ctx.state === 'running') beepOnce(ctx); };
  play();
  ringTimer = setInterval(play, 1400);
}

async function requestNotifyPermission() {
  if (!('Notification' in window)) return;
  if (Notification.permission === 'default') {
    try { await Notification.requestPermission(); } catch {}
  }
}

function notifyJoinRequest(name, requestId) {
  const who = name || 'Гость';
  toast(`Заявка на вход: ${who} хочет войти в курилку.`, 'warn');
  announce(`Новая заявка на вход: ${who}`);
  startRingtone();
  if (!('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;
  if (requestId && requestId === lastNotifiedRequestId) return;
  lastNotifiedRequestId = requestId || '';
  try {
    const n = new Notification('Заявка в курилку', {
      body: `${who} хочет подключиться. Открой пульт, чтобы принять или отклонить.`,
      tag: 'sozvon-join-request',
      renotify: true,
      silent: false,
    });
    n.onclick = () => { try { window.focus(); n.close(); } catch {} };
  } catch {}
}

function redirectToHost() {
  location.href = `${BASE}/host`;
}

function showEnded(title, text, { retry = false, primaryLabel = 'Создать новую комнату', primaryHref = `${BASE}/host` } = {}) {
  stopRingtone();
  if (endedView) endedView.hidden = false;
  if (endedTitle) endedTitle.textContent = title;
  if (endedText) endedText.textContent = text || '';
  if (endedPrimary) {
    endedPrimary.href = primaryHref;
    endedPrimary.textContent = primaryLabel;
  }
  if (endedReconnect) endedReconnect.hidden = !retry;
  if (confirmDialog && confirmDialog.open) confirmDialog.close();
  if (ended) return;
  announce(`${title}. ${text || ''}`);
}

function timerKey() {
  const rid = new URLSearchParams(location.search).get('roomId') || 'active';
  return `sozvon.callStartedAt.${rid}`;
}
function stopTimer() {
  if (elapsedTimer) {
    clearInterval(elapsedTimer);
    elapsedTimer = null;
  }
}
function clearTimerStart() { try { sessionStorage.removeItem(timerKey()); } catch {} }

function startTimer() {
  let startedAt = Date.now();
  try {
    const saved = Number(sessionStorage.getItem(timerKey()) || 0);
    if (saved > 0 && (Date.now() - saved) < 24 * 60 * 60 * 1000) startedAt = saved;
    else sessionStorage.setItem(timerKey(), String(startedAt));
  } catch {}
  const elapsed = $('#elapsed');
  const tick = () => {
    if (elapsed) elapsed.textContent = formatDuration(Date.now() - startedAt);
  };
  tick();
  elapsedTimer = setInterval(tick, 1000);
}

function handleEnded(reason, message) {
  fileShare?.clear?.();
  fileShare = null;
  if (ended) return;
  ended = true;
  stopTimer();
  switch (reason) {
    case 'replaced':
      showEnded('Пульт открыт в другой вкладке', message || 'Комната открыта в другой вкладке. Здесь соединение остановлено.', {
        primaryLabel: 'На главную',
      });
      break;
    case 'unauthorized':
      showEnded('Сессия истекла', message || 'Войдите снова, чтобы управлять комнатой.', {
        primaryLabel: 'Войти снова',
      });
      break;
    case 'no_room':
      showEnded('Комната не найдена', message || 'Активная комната не найдена. Создайте новую.', {});
      break;
    case 'network':
      showEnded('Соединение потеряно', message || 'Не удалось восстановить соединение с сервером.', {
        retry: true,
        primaryLabel: 'На главную',
      });
      break;
    case 'host_ended':
    case 'host_timeout':
    case 'closed':
      clearTimerStart();
      showEnded('Звонок завершён', message || 'Звонок завершён.', {});
      break;
    default:
      showEnded('Звонок завершён', message || 'Звонок завершён.', {});
  }
}

let connBannerTimer = null;
function handleConnection(state) {
  if (!pill) return;
  const showBanner = (show) => {
    if (!connBanner) return;
    clearTimeout(connBannerTimer);
    connBannerTimer = null;
    if (show) connBannerTimer = setTimeout(() => { if (connBanner) connBanner.hidden = false; }, 1800);
    else connBanner.hidden = true;
  };
  if (state === 'online') {
    setStatus(pill, 'live', 'На связи');
    showBanner(false);
  } else if (state === 'connecting') {
    setStatus(pill, 'connecting', 'Подключение…');
    showBanner(false);
  } else if (state === 'reconnecting') {
    setStatus(pill, 'warn', 'Переподключение…');
    showBanner(true);
  } else if (state === 'closed') {
    stopRingtone();
    setStatus(pill, 'offline', 'Отключено');
    showBanner(false);
  }
}

function decide(requestId, accept) {
  if (!engine || ended) return;
  engine.decide(requestId, accept);
  stopRingtone();
  // Optimistically remove from UI; server host-state will confirm.
  if (pendingList) {
    const left = pendingList.querySelectorAll('.request').length - 1;
    if (left <= 0) {
      if (pendingEmpty) pendingEmpty.hidden = false;
      if (pendingCount) { pendingCount.textContent = '0'; pendingCount.dataset.empty = 'true'; }
    }
  }
  announce(accept ? 'Гость впущен в комнату' : 'Заявка отклонена');
}

function renderPending(pending) {
  const list = Array.isArray(pending) ? pending : [];
  if (pendingCount) {
    pendingCount.textContent = String(list.length);
    pendingCount.dataset.empty = list.length === 0 ? 'true' : 'false';
  }
  if (pendingEmpty) pendingEmpty.hidden = list.length > 0;
  if (list.length === 0) {
    stopRingtone();
  } else {
    startRingtone();
  }
  if (!pendingList) return;
  pendingList.replaceChildren();
  for (const item of list) {
    const name = item.name || 'Гость';
    const info = h(
      'div',
      { class: 'request__info' },
      h('span', { class: `avatar avatar--md avatar--c${colorIndex(item.guestId || name)}`, 'aria-hidden': 'true' }, initials(name)),
      h(
        'div',
        { class: 'request__text' },
        h('span', { class: 'request__name' }, name),
        h('span', { class: 'request__meta' }, 'Просит доступ'),
      ),
    );
    const actions = h(
      'div',
      { class: 'request__actions' },
      h(
        'button',
        {
          class: 'btn btn--primary btn--sm',
          type: 'button',
          onClick: () => decide(item.requestId, true),
        },
        'Впустить',
      ),
      h(
        'button',
        {
          class: 'btn btn--danger-ghost btn--sm',
          type: 'button',
          onClick: () => decide(item.requestId, false),
        },
        'Отклонить',
      ),
    );
    pendingList.appendChild(h('li', { class: 'request' }, info, actions));
  }
}

function setChatE2EStatus(ok, note = '') {
  if (!chatE2E) return;
  chatE2E.textContent = note;
  chatE2E.dataset.state = ok ? 'ok' : 'warn';
}

async function initChatKey() {
  let raw = getChatKeyFromLocation() || recallChatKey() || '';
  if (!raw) {
    try {
      const generated = await generateChatKey();
      raw = generated.raw || '';
    } catch { raw = ''; }
  }
  if (!raw) {
    chatKey = null;
    chatKeyRaw = '';
    setChatE2EStatus(false, 'E2E выкл');
    return;
  }
  try {
    chatKey = await importChatKey(raw);
    chatKeyRaw = raw;
    rememberChatKey(raw);
    setChatE2EStatus(true, 'E2E');
  } catch {
    chatKey = null;
    chatKeyRaw = '';
    setChatE2EStatus(false, 'E2E выкл');
  }
}

function fmtTime(ts) {
  try {
    return new Date(ts || Date.now()).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

function chatMsgEl(id) {
  if (!id || !chatLog) return null;
  return chatLog.querySelector(`[data-msg-id="${CSS.escape(String(id))}"]`);
}
function setChatEditMode(id, text = '') {
  chatEditId = id || null;
  if (chatInput) {
    chatInput.value = text || '';
    chatInput.focus();
  }
  const btn = chatForm?.querySelector('button[type="submit"], .chat__send');
  if (btn) btn.textContent = chatEditId ? 'Сохранить' : 'Отправить';
}
async function copyTextSafe(text) {
  try { await navigator.clipboard.writeText(text); toast('Скопировано'); return true; }
  catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text; ta.style.position='fixed'; ta.style.opacity='0';
      document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
      toast('Скопировано'); return true;
    } catch { toast('Не удалось скопировать', 'error'); return false; }
  }
}
async function appendChatMessage(msg) {
  if (!chatLog) return;
  const name = (msg && msg.name) ? String(msg.name) : 'Участник';
  const rawText = (msg && msg.text) ? String(msg.text) : '';
  let text = rawText;
  const self = !!(msg && msg.self);
  const msgId = (msg && msg.id) ? String(msg.id) : '';
  if (isE2EPayload(text)) {
    if (chatKey) {
      try { text = await decryptChat(chatKey, text); }
      catch { text = '[не удалось расшифровать сообщение]'; }
    } else {
      text = '[зашифрованное сообщение: нет ключа]';
    }
  }
  const menu = h('div', { class: 'chat-msg__menu', hidden: '' });
  const mkAction = (action, label, danger=false) => h('button', { type:'button', class:`chat-msg__menu-item${danger?' chat-msg__menu-item--danger':''}`, 'data-action': action }, label);
  menu.appendChild(mkAction('reply', 'Ответить'));
  menu.appendChild(mkAction('copy', 'Копировать'));
  if (self && msgId) {
    menu.appendChild(mkAction('edit', 'Изменить'));
    menu.appendChild(mkAction('delete', 'Удалить', true));
  }
  const row = h(
    'article',
    { class: `chat-msg${self ? ' chat-msg--self' : ''}`, 'data-msg-id': msgId, 'data-self': self ? '1' : '0' },
    h(
      'div',
      { class: 'chat-msg__meta' },
      h('span', { class: 'chat-msg__name' }, self ? 'Zisvit' : name),
      h('span', { class: 'chat-msg__time' }, fmtTime(msg?.at)),
      msg?.editedAt ? h('span', { class: 'chat-msg__edited' }, 'изменено') : null,
    ),
    h('p', { class: 'chat-msg__text' }, text),
    menu,
  );
  row._rawText = rawText;
  row._plainText = text;
  row._fromName = name;
  row._at = msg?.at || Date.now();
  row.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) {
      // toggle menu on message tap
      const wasOpen = !menu.hidden;
      chatLog?.querySelectorAll('.chat-msg__menu').forEach((m) => { m.hidden = true; });
      menu.hidden = wasOpen;
      return;
    }
    e.stopPropagation();
    menu.hidden = true;
    const action = btn.getAttribute('data-action');
    if (action === 'copy') {
      await copyTextSafe(row._plainText || '');
      return;
    }
    if (action === 'reply') {
      const who = self ? 'Вы' : (row._fromName || 'Участник');
      const snippet = String(row._plainText || '').replace(/\s+/g, ' ').trim().slice(0, 80);
      if (chatInput) {
        chatInput.value = `↪ ${who}: ${snippet}\n`;
        chatInput.focus();
        chatInput.setSelectionRange(chatInput.value.length, chatInput.value.length);
      }
      return;
    }
    if (action === 'edit' && self && msgId) {
      setChatEditMode(msgId, row._plainText || '');
      return;
    }
    if (action === 'delete' && self && msgId) {
      if (!confirm('Удалить сообщение?')) return;
      engine?.sendChatDelete?.(msgId);
      return;
    }
  });
  chatLog.appendChild(row);
  chatTotal += 1;
  if (chatCount) chatCount.textContent = String(chatTotal);
  if (chatEmpty) chatEmpty.hidden = true;
  chatLog.scrollTop = chatLog.scrollHeight;
  if (!self) playNotifySound();
}

async function applyChatUpdated(detail) {
  const row = chatMsgEl(detail?.id);
  if (!row) return;
  let text = String(detail?.text || '');
  const rawText = text;
  if (isE2EPayload(text)) {
    if (chatKey) {
      try { text = await decryptChat(chatKey, text); }
      catch { text = '[не удалось расшифровать сообщение]'; }
    } else {
      text = '[зашифрованное сообщение: нет ключа]';
    }
  }
  row._rawText = rawText;
  row._plainText = text;
  const p = row.querySelector('.chat-msg__text');
  if (p) p.textContent = text;
  const meta = row.querySelector('.chat-msg__meta');
  if (meta && !meta.querySelector('.chat-msg__edited')) meta.appendChild(h('span', { class: 'chat-msg__edited' }, 'изменено'));
  if (chatEditId && chatEditId === detail?.id) setChatEditMode(null, '');
}
function applyChatDeleted(detail) {
  const row = chatMsgEl(detail?.id);
  if (!row) return;
  row.remove();
  chatTotal = Math.max(0, chatTotal - 1);
  if (chatCount) chatCount.textContent = String(chatTotal);
  if (chatEmpty) chatEmpty.hidden = chatTotal > 0;
}

function bindEngineEvents(instance) {
  instance.on((type, detail = {}) => {
    switch (type) {
      case 'connection':
        handleConnection(detail.state);
        break;
      case 'local':
        if (tiles) tiles.render();
        if (controls) controls.render(detail);
        break;
      case 'peers':
        if (tiles) tiles.render();
        break;
      case 'host-state':
        if (tiles && Number.isInteger(detail.maxParticipants)) tiles.setMaxParticipants(detail.maxParticipants);
        renderPending(detail.pending);
        if (autoAccept && Array.isArray(detail.pending) && detail.pending.length) {
          stopRingtone();
          for (const req of detail.pending) {
            if (req?.requestId && !autoApprovedIds.has(req.requestId)) {
              autoApprovedIds.add(req.requestId);
              engine?.decide(req.requestId, true);
            }
          }
        }
        if (tiles) tiles.render();
        break;
      case 'join-request':
        if (autoAccept && detail.requestId) {
          stopRingtone();
          if (!autoApprovedIds.has(detail.requestId)) {
            autoApprovedIds.add(detail.requestId);
            engine?.decide(detail.requestId, true);
            toast(`${detail.name || 'Гость'}: заявка принята автоматически.`, 'ok');
          }
        } else {
          notifyJoinRequest(detail.name || 'Гость', detail.requestId || '');
        }
        break;
      case 'server-error': {
        const msg = detail.message || 'Ошибка сервера';
        if (autoAccept && /заявк/i.test(msg) && /не найд/i.test(msg)) break;
        toast(msg, 'error');
        break;
      }
      case 'chat-message':
        appendChatMessage(detail);
        break;
      case 'chat-updated':
        applyChatUpdated(detail);
        break;
      case 'chat-deleted':
        applyChatDeleted(detail);
        break;
      case 'file':
        fileShare?.onFile(detail);
        break;
      case 'chat-history':
        renderChatHistory(detail.items, appendChatMessage, () => chatKey, (item) => item.from === 'host');
        break;
      case 'peer-typing':
        showTypingNote(typingNote, detail.name, detail.typing);
        break;
      case 'audio':
        if (audioBanner) audioBanner.hidden = !detail.blocked;
        if (detail.blocked) announce('Браузер заблокировал звук. Нажмите «Включить звук».');
        break;
      case 'volume':
        if (tiles) tiles.setPeerVolumeDisplay(detail.peerId, detail.volume);
        break;
      case 'screen':
        renderScreenState(detail);
        if (tiles) tiles.render();
        break;
      case 'peer-video':
        if (tiles) tiles.render();
        break;
      case 'host-mode':
        hostObserver = detail.mode === 'observer';
        if (connBanner && connBannerText) {
          if (hostObserver) {
            connBanner.hidden = false;
            connBannerText.textContent = detail.message || 'Режим просмотра: пульт открыт на другом устройстве.';
          } else {
            connBanner.hidden = true;
            connBannerText.textContent = 'Соединение с сервером нестабильно. Пробуем восстановить звонок…';
          }
        }
        if (hostObserver) {
          setStatus(pill, 'warn', 'Режим просмотра');
          announce('Этот пульт в режиме просмотра. Активный пульт на другом устройстве.');
        } else {
          setStatus(pill, 'ok', 'Подключено');
        }
        break;
      case 'ended':
        handleEnded(detail.reason, detail.message);
        break;
      default:
        break;
    }
  });
}

function startRoom(room) {
  const rawRoomUrl = room.url || '';
  roomUrl = rawRoomUrl && chatKeyRaw ? withChatKey(rawRoomUrl, chatKeyRaw) : rawRoomUrl;
  if (roomLink) roomLink.value = roomUrl;
  startTimer();

  const actualRoomId = room.roomId || room.id || selectedRoomId;
  if (actualRoomId && actualRoomId !== selectedRoomId) {
    selectedRoomId = actualRoomId;
    try { history.replaceState(null, '', `${BASE}/room?roomId=${encodeURIComponent(actualRoomId)}`); } catch {}
  }
  engine = new CallEngine({ role: 'host', roomId: actualRoomId, iceTransportPolicy: getIcePolicyPref() });
  applyScreenPrefsToUI(engine.screenPrefs || {});
  renderScreenState(engine.getScreenState ? engine.getScreenState() : {});
  startNetStats();
  fileShare = new FileShare({
    engine,
    chatLog,
    getChatKey: () => chatKey,
    selfLabel: 'Zisvit',
    onItem: () => {
      chatTotal += 1;
      if (chatCount) chatCount.textContent = String(chatTotal);
      if (chatEmpty) chatEmpty.hidden = true;
    },
  });
  fileShare.bind($('#fileInput'), $('#fileAttachBtn'), $('.chat-card'));

  tiles = new TileBoard({
    role: 'host',
    engine,
    onKick: (peerId) => {
      if (!engine || ended) return false;
      engine.kick(peerId);
      return true;
    },
    onToggleSelf: () => { controls?.onMicClick(); },
  });
  controls = new MicControls(engine, { onAnnounce: announce });
  tiles.setMaxParticipants(room.maxParticipants || 4);
  tiles.render();
  controls.render(engine.getSelf());
  bindEngineEvents(engine);
  engine.startHost();

  setStatus(pill, 'connecting', 'Подключение…');
  if (connBanner) connBanner.hidden = true;
}

async function loadRoom() {
  try {
    const q = selectedRoomId ? `?roomId=${encodeURIComponent(selectedRoomId)}` : '';
    let { res, data } = await api(`/api/host/room${q}`, { method: 'GET' });
    if (res.status === 401 || data?.error === 'unauthorized') {
      redirectToHost();
      return;
    }
    // stale roomId in URL: fallback to current owner/admin room
    if (res.ok && !data?.room && selectedRoomId) {
      ({ res, data } = await api('/api/host/room', { method: 'GET' }));
    }
    if (res.status === 401 || data?.error === 'unauthorized') {
      redirectToHost();
      return;
    }
    if (!res.ok) {
      handleEnded('network', 'Не удалось загрузить данные комнаты.');
      return;
    }
    const room = data?.room || null;
    if (!room) {
      ended = true;
      showEnded('Активная комната не найдена', 'Комната не найдена или была удалена. Откройте панель и создайте новую (можно с галкой «Постоянная») — она сохранится после перезагрузки.', {
        primaryLabel: 'Открыть панель',
        primaryHref: `${BASE}/host`,
      });
      return;
    }
    if (!room.active) {
      ended = true;
      showEnded('Комната завершена', 'Эта комната сейчас не активна. Откройте её из панели или создайте новую.', {
        primaryLabel: 'К панели',
        primaryHref: `${BASE}/host`,
      });
      return;
    }
    startRoom(room);
  } catch (err) {
    console.error('loadRoom failed', err);
    handleEnded('network', 'Не удалось связаться с сервером.');
  }
}

async function copyRoomLink() {
  const value = roomLink?.value || roomUrl;
  if (!value) return;
  const ok = await copyText(value);
  if (ok) {
    toast('Ссылка скопирована', 'ok');
    announce('Ссылка скопирована');
  } else {
    roomLink?.focus();
    roomLink?.select();
    toast('Не удалось скопировать — выделите ссылку вручную', 'error');
  }
}

$('#copyLinkBtn')?.addEventListener('click', copyRoomLink);
$('#copyLinkBtnTop')?.addEventListener('click', copyRoomLink);
$('#qrBtn')?.addEventListener('click', () => {
  const url = roomLink?.value || roomUrl;
  if (!url || typeof globalThis.qrcode !== 'function') { toast('QR-код недоступен', 'error'); return; }
  try {
    const qr = globalThis.qrcode(0, 'M');
    qr.addData(url);
    qr.make();
    const img = $('#qrImg');
    if (img) img.src = qr.createDataURL(6);
    const label = $('#qrUrl');
    if (label) label.textContent = url;
    $('#qrDialog')?.showModal?.();
  } catch { toast('Не удалось создать QR-код', 'error'); }
});
$('#qrCloseBtn')?.addEventListener('click', () => $('#qrDialog')?.close?.());
$('#qrDialog')?.addEventListener('click', (e) => {
  if (e.target === $('#qrDialog')) $('#qrDialog')?.close?.();
});

if (screenSettingsBtn && screenSettingsPanel) {
  const toggleScreenSettings = () => {
    const open = screenSettingsPanel.hidden;
    screenSettingsPanel.hidden = !open;
    screenSettingsBtn.setAttribute('aria-expanded', String(open));
  };
  screenSettingsBtn?.addEventListener('click', toggleScreenSettings);
  screenStatusEl?.addEventListener('click', toggleScreenSettings);
}
const syncScreenPrefs = async () => {
  if (!engine) return;
  const prefs = readScreenPrefsFromUI();
  screenAudioWanted = !!prefs.audio;
  try { localStorage.setItem('sozvon.screenAudioWanted', screenAudioWanted ? '1' : '0'); } catch {}
  engine.setScreenPrefs(prefs);
  // Apply quality/FPS immediately by re-acquiring capture while sharing.
  if (engine.screenSharing) {
    try { await engine.startScreenShare({ withAudio: prefs.audio, quality: prefs.quality, fps: prefs.fps }); }
    catch (e) { console.error('[screen-share] reconfigure failed', e); }
  }
};
screenPreviewToggle?.addEventListener('change', () => {
  if (!screenPreviewToggle.checked) previewExpanded = false;
  engine?.setScreenPrefs({ preview: !!screenPreviewToggle.checked });
  updateScreenPreview();
});
$('#screenPreviewClose')?.addEventListener('click', async (e) => {
  e.stopPropagation();
  if (isPreviewFullscreen()) {
    try { await (document.exitFullscreen || document.webkitExitFullscreen || (() => {})).call(document); } catch { /* ignore */ }
  }
  previewExpanded = false;
  if (screenPreviewToggle) screenPreviewToggle.checked = false;
  engine?.setScreenPrefs({ preview: false });
  updateScreenPreview();
});
screenPreviewFloat?.addEventListener('click', (e) => {
  if (e.target.closest('#screenPreviewClose')) return;
  togglePreviewFullscreen();
});
$('#screenPreviewBtn')?.addEventListener('click', () => {
  if (!engine || !engine.screenSharing) { toast('Сначала нажмите «Показать экран»', 'info'); return; }
  togglePreviewFullscreen();
});
autoAdaptToggle?.addEventListener('change', () => engine?.setScreenPrefs({ autoAdapt: !!autoAdaptToggle.checked }));
screenQualitySel?.addEventListener('change', syncScreenPrefs);
screenFpsSel?.addEventListener('change', syncScreenPrefs);
screenAudioToggle?.addEventListener('change', async () => {
  if (!engine) { syncScreenPrefs(); return; }
  const want = !!screenAudioToggle.checked;
  screenAudioWanted = want;
  try { localStorage.setItem('sozvon.screenAudioWanted', want ? '1' : '0'); } catch {}
  if (engine.screenSharing) {
    await engine.setScreenAudioEnabled(want);
  } else {
    engine.setScreenPrefs({ ...readScreenPrefsFromUI(), audio: want });
  }
  renderScreenState(engine.getScreenState ? engine.getScreenState() : {});
});
screenShareBtn?.addEventListener('click', async () => {
  if (!engine || screenShareBtn.disabled) return;
  if (engine.screenSharing) {
    engine.stopScreenShare();
    return;
  }
  const prefs = readScreenPrefsFromUI();
  screenAudioWanted = !!prefs.audio;
  try { localStorage.setItem('sozvon.screenAudioWanted', screenAudioWanted ? '1' : '0'); } catch {}
  engine.setScreenPrefs(prefs);
  try {
    await engine.startScreenShare({ withAudio: prefs.audio, quality: prefs.quality, fps: prefs.fps });
  } catch (e) {
    console.error('[screen-share] click handler error', e);
    if (screenErrorEl) { screenErrorEl.textContent = 'Не удалось запустить трансляцию экрана.'; screenErrorEl.hidden = false; }
    else if (screenStatusEl) screenStatusEl.textContent = 'Не удалось запустить трансляцию экрана.';
  }
});

const settingsDialog = $('#settingsDialog');
let sourceInfoLoaded = false;
async function loadSourceInfo() {
  if (sourceInfoLoaded) return;
  sourceInfoLoaded = true;
  try {
    const { res, data } = await api('/api/source-info');
    if (!res.ok || !data) return;
    const commit = $('#sourceCommit');
    if (commit) commit.textContent = `sozvon · ${data.branch || 'main'}${data.commit ? ' · ' + data.commit : ''}`;
    const link = $('#sourceRepoLink');
    if (link) {
      const url = (data.url && /^https?:/i.test(data.url)) ? data.url : link.getAttribute('href');
      if (url && /^https?:/i.test(url)) { link.href = url; link.hidden = false; link.textContent = 'Открыть репозиторий ↗'; }
      else { link.hidden = true; }
    }
    const ver = $('#settingsVersion');
    if (ver) ver.textContent = `v${data.version || '?'}${data.commit ? ` (${data.commit})` : ''}`;
  } catch { /* ignore */ }
  // Fallback: version endpoint
  try {
    const ver = $('#settingsVersion');
    if (ver && (ver.textContent === '—' || !ver.textContent)) {
      const { res, data } = await api('/api/version');
      if (res.ok && data?.version) ver.textContent = `v${data.version}${data.commit ? ` (${data.commit})` : ''}`;
    }
  } catch { /* ignore */ }
}
$('#settingsBtn')?.addEventListener('click', () => {
  if (!settingsDialog) return;
  loadSourceInfo();
  if (typeof settingsDialog.showModal === 'function') settingsDialog.showModal();
  else settingsDialog.setAttribute('open', '');
});
$('#settingsCloseBtn')?.addEventListener('click', () => settingsDialog?.close());
settingsDialog?.addEventListener('click', (e) => {
  if (e.target === settingsDialog) settingsDialog.close();
});

if (autoAcceptToggle) {
  autoAcceptToggle.checked = autoAccept;
  autoAcceptToggle?.addEventListener('change', () => {
    autoAccept = !!autoAcceptToggle.checked;
    localStorage.setItem('sozvon.autoAccept', autoAccept ? '1' : '0');
    autoAcceptToggle.setAttribute('aria-checked', String(autoAccept));
    toast(autoAccept ? 'Автоприём заявок включён.' : 'Автоприём заявок выключен.', 'info');
  });
}


// Lite mode toggle
const liteModeToggle = $('#liteModeToggle');
if (liteModeToggle) {
  const syncLite = () => {
    const on = isLiteMode();
    liteModeToggle.checked = on;
    liteModeToggle.setAttribute('aria-checked', String(on));
  };
  syncLite();
  liteModeToggle?.addEventListener('change', () => {
    const on = setLiteMode(!!liteModeToggle.checked);
    liteModeToggle.setAttribute('aria-checked', String(on));
    syncLite();
    if (on) {
      document.querySelectorAll('.bg-scene,.garland').forEach((n) => n.remove());
      document.querySelectorAll('.reveal').forEach((el) => { el.classList.add('is-visible'); el.style.removeProperty('--reveal-delay'); });
    }
    toast(on ? 'Урезанный режим включён: анимации и декор отключены.' : 'Урезанный режим выключен. Перезагружаю…', 'info');
    if (!on) {
      setTimeout(() => location.reload(), 350);
    }
  });
}

// Extra customization toggles
const snowCapsToggle = $('#snowCapsToggle');
if (snowCapsToggle) {
  const sync = () => { const on = getSnowCapsEnabled(); snowCapsToggle.checked = on; snowCapsToggle.setAttribute('aria-checked', String(on)); };
  snowCapsToggle?.addEventListener('change', () => { setSnowCapsEnabled(!!snowCapsToggle.checked); sync(); toast(snowCapsToggle.checked ? 'Снег на панелях включён (обнови страницу для полного эффекта)' : 'Снег на панелях выключен', 'info'); });
  sync();
}
const bigTextToggle = $('#bigTextToggle');
if (bigTextToggle) {
  const sync = () => { const on = getBigText(); bigTextToggle.checked = on; bigTextToggle.setAttribute('aria-checked', String(on)); };
  bigTextToggle?.addEventListener('change', () => { setBigText(!!bigTextToggle.checked); sync(); });
  sync();
}

const relayOnlyToggle = $('#relayOnlyToggle');
if (relayOnlyToggle) {
  const sync = () => { const on = getIcePolicyPref() === 'relay'; relayOnlyToggle.checked = on; relayOnlyToggle.setAttribute('aria-checked', String(on)); };
  relayOnlyToggle?.addEventListener('change', () => {
    const v = relayOnlyToggle.checked ? 'relay' : 'all';
    setIcePolicyPref(v);
    sync();
    toast(v === 'relay' ? 'Только TURN включён. Переподключаю…' : 'Обычный режим сети. Переподключаю…', 'info');
    try { if (engine) { engine.setIceTransportPolicyPref?.(v); engine.iceTransportPolicy = v; engine.restartSignaling?.(); } } catch {}
  });
  sync();
}

// Palette picker
const palettePicker = $('#palettePicker');
if (palettePicker) {
  const syncPalette = () => {
    const cur = getPalette();
    palettePicker.querySelectorAll('[data-palette]').forEach((btn) => {
      const on = btn.dataset.palette === cur;
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-pressed', String(on));
    });
  };
  syncPalette();
  palettePicker?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-palette]');
    if (!btn) return;
    setPalette(btn.dataset.palette);
    syncPalette();
  });
}

const bgPresets = $('#bgPresets');
const bgColorInput = $('#bgColorInput');
const bgColorApply = $('#bgColorApply');
const bgImageInput = $('#bgImageInput');
const bgResetBtn = $('#bgResetBtn');
const bgPreview = $('#bgPreview');
const BG_PRESETS = {
  default: { type: 'default', value: '' },
  aurora: { type: 'gradient', value: 'radial-gradient(1100px 620px at 18% 12%, rgba(120,255,214,.20), transparent 62%), radial-gradient(900px 560px at 82% 22%, rgba(120,170,255,.20), transparent 64%), radial-gradient(700px 460px at 55% 78%, rgba(255,140,210,.12), transparent 66%), radial-gradient(900px 520px at 50% 110%, rgba(40,120,110,.14), transparent 70%), linear-gradient(180deg,#07131a 0%,#061015 38%,#04070b 100%)' },
  sunset: { type: 'gradient', value: 'radial-gradient(1100px 640px at 18% 10%, rgba(255,176,110,.26), transparent 62%), radial-gradient(900px 560px at 82% 24%, rgba(255,110,150,.18), transparent 64%), radial-gradient(800px 500px at 55% 82%, rgba(120,70,180,.14), transparent 68%), radial-gradient(900px 520px at 50% 115%, rgba(90,35,50,.18), transparent 72%), linear-gradient(180deg,#1b1016 0%,#120b12 42%,#070608 100%)' },
  space: { type: 'gradient', value: 'radial-gradient(900px 520px at 20% 20%, rgba(120,160,255,.18), transparent 62%), radial-gradient(900px 560px at 78% 72%, rgba(180,120,255,.16), transparent 64%), radial-gradient(700px 420px at 70% 18%, rgba(90,220,255,.08), transparent 66%), radial-gradient(1px 1px at 12% 28%, rgba(255,255,255,.9), transparent 60%), radial-gradient(1px 1px at 72% 18%, rgba(255,255,255,.75), transparent 60%), radial-gradient(1px 1px at 84% 62%, rgba(255,255,255,.7), transparent 60%), radial-gradient(1px 1px at 34% 76%, rgba(255,255,255,.65), transparent 60%), linear-gradient(180deg,#050814 0%,#03040c 45%,#010208 100%)' },
};
const DEFAULT_BG_PREVIEW = 'radial-gradient(1200px 700px at 50% -12%, rgba(170,200,230,.16), transparent 62%), radial-gradient(900px 520px at 10% 10%, rgba(255,255,255,.08), transparent 64%), radial-gradient(900px 560px at 88% 18%, rgba(140,170,210,.10), transparent 66%), radial-gradient(1100px 700px at 50% 118%, rgba(80,110,140,.12), transparent 68%), linear-gradient(180deg,#0b1016 0%,#080b10 38%,#050607 100%)';
function syncBgPreview() {
  if (!bgPreview) return;
  const bg = getBackground();
  if (bg.type === 'image' && bg.value) { bgPreview.style.backgroundImage = `url("${bg.value}")`; bgPreview.style.backgroundColor = ''; }
  else if (bg.type === 'color' && bg.value) { bgPreview.style.backgroundImage = 'none'; bgPreview.style.backgroundColor = bg.value; }
  else if (bg.type === 'gradient' && bg.value) { bgPreview.style.backgroundImage = bg.value; bgPreview.style.backgroundColor = ''; }
  else { bgPreview.style.backgroundImage = DEFAULT_BG_PREVIEW; bgPreview.style.backgroundColor = ''; }
  if (bgColorInput && bg.type === 'color' && /^#[0-9a-f]{6}$/i.test(bg.value)) bgColorInput.value = bg.value;
}
bgPresets?.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-bg]');
  if (!btn) return;
  const preset = BG_PRESETS[btn.dataset.bg] || BG_PRESETS.default;
  setBackground(preset);
  syncBgPreview();
  toast('Фон применён', 'ok');
});
bgColorApply?.addEventListener('click', () => {
  const color = bgColorInput?.value || '#0b1020';
  setBackground({ type: 'color', value: color });
  syncBgPreview();
  toast('Фон применён', 'ok');
});
bgResetBtn?.addEventListener('click', () => { setBackground({ type: 'default', value: '' }); syncBgPreview(); toast('Фон сброшен', 'ok'); });
bgImageInput?.addEventListener('change', async (e) => {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  try {
    const dataUrl = await fileToDataUrl(file, 1600, 0.82);
    setBackground({ type: 'image', value: dataUrl });
    syncBgPreview();
    toast('Фон применён', 'ok');
  } catch (err) {
    console.warn(err);
    toast('Не удалось загрузить фон', 'error');
  } finally { bgImageInput.value = ''; }
});
syncBgPreview();

// Profile (nickname + avatar) — remembered locally
const profileNameInput = $('#profileNameInput');
const avatarInput = $('#avatarInput');
const avatarPreview = $('#avatarPreview');
const avatarFallback = $('#avatarFallback');
const avatarRemoveBtn = $('#avatarRemoveBtn');
const profileSaveBtn = $('#profileSaveBtn');

function syncProfileUI() {
  const p = getProfile();
  if (profileNameInput && document.activeElement !== profileNameInput) profileNameInput.value = p.name || '';
  const has = !!p.avatar;
  if (avatarPreview) {
    if (has) { avatarPreview.src = p.avatar; avatarPreview.hidden = false; }
    else { avatarPreview.removeAttribute('src'); avatarPreview.hidden = true; }
  }
  if (avatarFallback) { avatarFallback.hidden = has; avatarFallback.className = `avatar-pick__fallback avatar-pick__fallback--fill avatar--c${colorIndex((p.name||'Zisvit'))}`; }
}
syncProfileUI();

async function fileToDataUrl(file, max = 256, quality = 0.9) {
  if (!file) return '';
  const data = await new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result || ''));
    r.onerror = () => reject(new Error('read'));
    r.readAsDataURL(file);
  });
  const img = await new Promise((resolve, reject) => {
    const i = new Image();
    i.onload = () => resolve(i);
    i.onerror = () => reject(new Error('img'));
    i.src = data;
  });
  let curMax = max;
  let curQuality = quality;
  for (let attempt = 0; attempt < 6; attempt++) {
    const scale = Math.min(1, curMax / Math.max(img.width || 1, img.height || 1));
    const w = Math.max(1, Math.round((img.width || 1) * scale));
    const h = Math.max(1, Math.round((img.height || 1) * scale));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#111'; ctx.fillRect(0,0,w,h);
    ctx.drawImage(img, 0, 0, w, h);
    const out = c.toDataURL('image/jpeg', curQuality);
    if (out.length <= 64000 || (curQuality <= 0.5 && curMax <= 96)) return out;
    if (curQuality > 0.5) curQuality = Math.max(0.5, curQuality - 0.12);
    else curMax = Math.max(96, Math.round(curMax * 0.75));
  }
  // last attempt smallest
  const c = document.createElement('canvas');
  c.width = 96; c.height = 96;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#111'; ctx.fillRect(0,0,96,96);
  ctx.drawImage(img, 0, 0, 96, 96);
  return c.toDataURL('image/jpeg', 0.5);
}

async function fileToAvatarDataUrl(file) {
  return fileToDataUrl(file, 256, 0.82);
}

avatarInput?.addEventListener('change', async () => {
  const file = avatarInput.files && avatarInput.files[0];
  if (!file) return;
  try {
    const avatar = await fileToAvatarDataUrl(file);
    setProfile({ avatar });
    syncProfileUI();
    try { tiles?.render?.(); } catch {}
    try { engine.sendProfile?.(); } catch {}
    toast('Аватар сохранён');
  } catch {
    toast('Не удалось загрузить аватар', 'error');
  } finally {
    avatarInput.value = '';
  }
});
avatarRemoveBtn?.addEventListener('click', () => {
  setProfile({ avatar: '' });
  syncProfileUI();
  try { tiles?.render?.(); } catch {}
  try { engine.sendProfile?.(); } catch {}
  toast('Аватар убран');
});
profileSaveBtn?.addEventListener('click', () => {
  const name = String(profileNameInput?.value || '').trim().replace(/\s+/g,' ').slice(0,32);
  setProfile({ name });
  syncProfileUI();
  try { if (engine) { if (engine.self) engine.self.name = name || (engine.role === 'host' ? 'Zisvit' : (engine.self.name || 'Гость')); if (engine.role === 'guest' && name) engine.guestName = name; } } catch {}
  try { engine.sendProfile?.(); } catch {}
  try { tiles?.render?.(); } catch {}
  toast(name ? 'Профиль сохранён' : 'Никнейм очищен');
});
profileNameInput?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); profileSaveBtn?.click(); }
});


function doEndRoom() {
  if (!engine || ended) return;
  stopRingtone();
  try { engine.endRoom(); } catch {}
  // REST fallback in case WS is disconnected/stuck.
  const rid = new URLSearchParams(location.search).get('roomId') || '';
  api(`/api/host/room${rid ? `?roomId=${encodeURIComponent(rid)}` : ''}`, { method: 'DELETE' }).catch(() => {});
  // Fallback: if server doesn't confirm quickly, end locally so UI is never stuck.
  setTimeout(() => {
    if (!ended) {
      try { engine?.stop?.(); } catch {}
      showEnded('Звонок завершён', 'Звонок завершён.', {});
    }
  }, 1500);
}

$('#endRoomBtn')?.addEventListener('click', () => {
  if (ended) return;
  if (confirmDialog && typeof confirmDialog.showModal === 'function') {
    try {
      if (!confirmDialog.open) confirmDialog.showModal();
      return;
    } catch {
      // fall through
    }
  }
  if (window.confirm('Завершить звонок для всех?')) doEndRoom();
});

$('#confirmEndBtn')?.addEventListener('click', (e) => {
  e.preventDefault();
  try { confirmDialog?.close('confirm'); } catch { try { confirmDialog?.close(); } catch {} }
  doEndRoom();
});
confirmDialog?.addEventListener('click', (e) => {
  if (e.target === confirmDialog) confirmDialog.close('cancel');
});
confirmDialog?.addEventListener('close', () => {
  // If closed via form submit/value=confirm, ensure end happens.
  if (confirmDialog.returnValue === 'confirm' && !ended) doEndRoom();
});

$('#enableSoundBtn')?.addEventListener('click', () => {
  if (engine) engine.unlockAudio();
});

if (endedReconnect) {
  endedReconnect?.addEventListener('click', () => location.reload());
}

$('#logoutBtn')?.addEventListener('click', async () => {
  stopRingtone();
  try {
    if (engine) engine.stop();
  } catch {}
  try {
    await api('/api/host/logout', { method: 'POST', body: {} });
  } catch {}
  redirectToHost();
});

chatForm?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = String(chatInput?.value || '').trim();
  if (!text || !engine || ended) return;
  let payload = text;
  if (chatKey) {
    try { payload = await encryptChat(chatKey, text); }
    catch { toast('Не удалось зашифровать сообщение', 'error'); return; }
  }
  const ok = chatEditId ? engine.sendChatEdit(chatEditId, payload) : engine.sendChat(payload);
  if (ok && chatInput) {
    chatInput.value = '';
    if (chatEditId) setChatEditMode(null, '');
    chatInput.focus();
  }
});
chatInput?.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && chatEditId) {
    e.preventDefault();
    setChatEditMode(null, '');
  }
});

// Suggestion box
const suggestionText = $('#suggestionText');
const suggestionName = $('#suggestionName');
const suggestionSendBtn = $('#suggestionSendBtn');
const suggestionStatus = $('#suggestionStatus');
suggestionSendBtn?.addEventListener('click', async () => {
  const text = String(suggestionText?.value || '').trim();
  if (text.length < 3) { if (suggestionStatus) suggestionStatus.textContent = 'Напиши чуть подробнее (минимум 3 символа).'; return; }
  suggestionSendBtn.disabled = true;
  if (suggestionStatus) suggestionStatus.textContent = 'Отправляю...';
  try {
    await api('/api/suggestions', { method: 'POST', body: { text, name: String(suggestionName?.value || '').trim() } });
    if (suggestionText) suggestionText.value = '';
    if (suggestionStatus) suggestionStatus.textContent = 'Отправлено. Спасибо!';
    toast('Предложение отправлено', 'success');
  } catch (e) {
    if (suggestionStatus) suggestionStatus.textContent = e?.message || 'Не удалось отправить.';
  } finally {
    suggestionSendBtn.disabled = false;
  }
});

initChatKey().finally(() => { loadRoom(); });

document.addEventListener('click', (e) => { if (!e.target.closest('.chat-msg')) document.querySelectorAll('.chat-msg__menu').forEach(m=>m.hidden=true); });
