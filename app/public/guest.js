import {
  $,
  BASE,
  announce,
  bindNetworkBanner,
  initMotion, initSeasonalDecor,
  colorIndex,
  decryptChat,
  encryptChat,
  getAvatar,
  getChatKeyFromLocation,
  h,
  icon,
  importChatKey,
  initials,
  playNotifySound,
  isE2EPayload,
  recallChatKey,
  rememberChatKey,
  getProfile,
  setProfile,
  setStatus,
  toast,
  api,
  isLiteMode, setLiteMode, getSnowCapsEnabled, setSnowCapsEnabled, getBigText, setBigText,
  getPalette, setPalette, getCustomAccent, setCustomAccent,
  applyBackground, setBackground,
  initLayoutControls,
  getIcePolicyPref, setIcePolicyPref,
} from './shared.js';
import { CallEngine } from './call-engine.js';
import { FileShare } from './file-share.js';
import { TileBoard } from './tiles.js';
import { MicControls } from './controls.js';
import { bindTyping, createQualityWatchdog, renderChatHistory, showTypingNote } from './chat-extras.js';

const entryView = $('#entryView');
const waitingView = $('#waitingView');
const callView = $('#callView');
const callTopbar = $('#callTopbar');
const connPill = $('#connPill');
const connBanner = $('#connBanner');
const joinForm = $('#joinForm');
const nameInput = $('#nameInput');
const joinError = $('#joinError');
const joinSubmit = $('#joinSubmit');
const waitingAvatar = $('#waitingAvatar');
const waitingName = $('#waitingName');
const waitingStatus = $('#waitingStatus');
const waitingError = $('#waitingError');
const cancelJoinBtn = $('#cancelJoinBtn');
const hostPresence = $('#hostPresence');
const audioBanner = $('#audioBanner');
const enableSoundBtn = $('#enableSoundBtn');
const leaveBtn = $('#leaveBtn');
const endedView = $('#endedView');
const endedIcon = $('#endedIcon');
const endedEyebrow = $('#endedEyebrow');
const endedTitle = $('#endedTitle');
const endedText = $('#endedText');
const endedRetryBtn = $('#endedRetryBtn');
const chatLog = $('#chatLog');
const chatEmpty = $('#chatEmpty');
const chatCount = $('#chatCount');
const chatForm = $('#chatForm');
const chatInput = $('#chatInput');
const chatE2E = $('#chatE2E');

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
  if (screenAudioToggle) screenAudioToggle.checked = sharing ? !!st.audioEnabled : !!(prefs.audio ?? screenAudioWanted);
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

let token = null;
let openRoomId = '';
let engine = null;
const chatTyping = bindTyping({ getEngine: () => engine, chatInput, chatForm });
const qualityWatchdog = createQualityWatchdog({ getEngine: () => engine, toastFn: toast });
let fileShare = null;

let netStatsTimer = null;
function qualityLabel(q) {
  if (q === 'good') return 'хорошая';
  if (q === 'ok') return 'средняя';
  if (q === 'poor') return 'слабая';
  if (q === 'offline') return 'нет сети';
  if (q === 'connecting') return 'подключение…';
  return 'ожидание';
}
function renderNetQuality(stats) {
  const pill = document.querySelector('#netQuality');
  const text = document.querySelector('#netQualityText');
  if (!pill || !text) return;
  const q = (stats && stats.quality) || 'waiting';
  pill.dataset.quality = q;
  const hasRtt = stats && typeof stats.rttMs === 'number' && Number.isFinite(stats.rttMs);
  const rttMs = hasRtt ? Math.round(stats.rttMs) : null;
  const rtt = hasRtt ? `${rttMs} мс` : '—';
  const label = qualityLabel(q);
  text.textContent = (q === 'offline' || q === 'waiting' || q === 'connecting')
    ? `связь: ${label}${hasRtt ? ` · ${rtt}` : ''}`
    : `пинг ${rtt} · ${label}`;
  const parts = [`Качество: ${label}`];
  parts.push(`Пинг: ${hasRtt ? rttMs + ' мс' : '—'}`);
  if (typeof stats?.jitterMs === 'number') parts.push(`Джиттер: ${Math.round(stats.jitterMs)} мс`);
  if (typeof stats?.lossPct === 'number') parts.push(`Потери: ${stats.lossPct}%`);
  if (typeof stats?.inKbps === 'number') parts.push(`Вход: ${Math.round(stats.inKbps)} kbps`);
  if (typeof stats?.outKbps === 'number') parts.push(`Выход: ${Math.round(stats.outKbps)} kbps`);
  pill.title = parts.join(' · ');
  const set = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
  set('mRtt', hasRtt ? `${rttMs} ms` : '—');
  set('mJit', typeof stats?.jitterMs === 'number' ? `${Math.round(stats.jitterMs)} ms` : '—');
  set('mLoss', typeof stats?.lossPct === 'number' ? `${stats.lossPct}%` : '—');
  set('mIn', typeof stats?.inKbps === 'number' ? `${Math.round(stats.inKbps)} kbps` : '—');
  set('mOut', typeof stats?.outKbps === 'number' ? `${Math.round(stats.outKbps)} kbps` : '—');
  const mPath = document.getElementById('mPath');
  if (mPath) { const map = { direct:'DIRECT', relay:'TURN', mixed:'MIXED', sfu:'SFU', unknown:'?' }; mPath.textContent = map[stats?.path] || '—'; }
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

document.getElementById('copyDiagBtn')?.addEventListener('click', async () => {
  try {
    const stats = await engine?.getNetworkStats?.();
    const report = {
      ts: new Date().toISOString(),
      role: 'guest',
      room: roomId || '',
      conn: engine?.connState || '',
      inCall: !!engine?.inCall,
      peers: engine?.peers?.size || 0,
      sfu: !!engine?.sfuMode,
      ice: engine?.iceTransportPolicy || '',
      relayFallback: !!engine?._relayFallback,
      ua: navigator.userAgent,
      stats,
    };
    await copyTextSafe(JSON.stringify(report, null, 2));
    toast('Диагностика скопирована', 'ok');
  } catch { toast('Не удалось скопировать диагностику', 'error'); }
});
function stopNetStats() {
  if (netStatsTimer) { clearInterval(netStatsTimer); netStatsTimer = null; }
}

let tiles = null;
let controls = null;
let inCall = false;
let chatTotal = 0;
let chatKey = null;
let chatKeyRaw = '';
let chatEditId = null;
let joinBusy = false;

const CONN_COPY = {
  online: { tone: 'live', label: 'На связи', banner: false },
  connecting: { tone: 'connecting', label: 'Подключение…', banner: false },
  reconnecting: { tone: 'warn', label: 'Переподключение…', banner: true },
  closed: { tone: 'offline', label: 'Отключено', banner: false },
};

const DECLINED_COPY = {
  invalid_link: {
    title: 'Ссылка недействительна',
    text: 'Проверьте ссылку или попросите у хоста новую.',
    retry: true,
    retryLabel: 'Вернуться ко входу',
    icon: 'link',
  },
  full: {
    title: 'Комната заполнена',
    text: 'В комнате уже максимальное количество участников.',
    retry: true,
    retryLabel: 'Вернуться ко входу',
    icon: 'users',
  },
  busy: {
    title: 'Комната занята',
    text: 'Сейчас в комнате идёт другой вход. Попробуйте позже.',
    retry: true,
    retryLabel: 'Вернуться ко входу',
    icon: 'clock',
  },
  declined_by_host: {
    title: 'Заявка отклонена',
    text: 'Хост отклонил заявку. Можно попробовать ещё раз.',
    retry: true,
    icon: 'x',
  },
  timeout: {
    title: 'Хост не ответил',
    text: 'Заявка истекла. Можно попробовать снова.',
    retry: true,
    icon: 'clock',
  },
  room_closed: {
    title: 'Комната закрыта',
    text: 'Хост уже закрыл комнату.',
    retry: true,
    retryLabel: 'Вернуться ко входу',
    icon: 'lock',
  },
};

const ENDED_COPY = {
  kicked: {
    eyebrow: 'Доступ закрыт',
    title: 'Вас исключили из звонка',
    text: 'Хост исключил вас из звонка.',
    retry: true,
    retryLabel: 'Вернуться ко входу',
    icon: 'userMinus',
  },
  host_ended: {
    title: 'Хост завершил звонок',
    text: 'Звонок завершён хостом.',
    retry: true,
    retryLabel: 'Вернуться ко входу',
    icon: 'phoneOff',
  },
  host_timeout: {
    title: 'Хост отключился',
    text: 'Хост отключился, комната закрыта.',
    retry: true,
    retryLabel: 'Вернуться ко входу',
    icon: 'clock',
  },
  closed: {
    title: 'Комната закрыта',
    text: 'Комната больше недоступна.',
    retry: true,
    retryLabel: 'Вернуться ко входу',
    icon: 'lock',
  },
  resume_expired: {
    title: 'Сессия истекла',
    text: 'Соединение прервалось, войдите в комнату снова.',
    retry: true,
    icon: 'clock',
  },
  network: {
    title: 'Соединение потеряно',
    text: 'Не удалось восстановить соединение с сервером. Проверьте интернет и попробуйте снова.',
    retry: true,
    icon: 'activity',
  },
};

function parseToken() {
  const pathname = location.pathname;
  let path = pathname;
  if (BASE && (path === BASE || path.startsWith(`${BASE}/`))) {
    path = path.slice(BASE.length);
  }
  if (!path.startsWith('/')) path = `/${path}`;
  const match = path.match(/^\/j\/([A-Za-z0-9_-]{16,200})$/);
  return match ? match[1] : null;
}
function parseOpenRoomId() {
  try {
    const u = new URL(location.href);
    const r = u.searchParams.get('room') || '';
    return /^[A-Za-z0-9_-]{6,80}$/.test(r) ? r : '';
  } catch { return ''; }
}
async function loadOpenRooms() {
  const block = $('#openRoomsBlock');
  const list = $('#openRoomsList');
  if (!block || !list) return;
  try {
    const { res, data } = await api('/api/rooms/open');
    const rooms = (res.ok && data && Array.isArray(data.rooms)) ? data.rooms : [];
    list.replaceChildren();
    if (!rooms.length) {
      block.hidden = false;
      const empty = document.createElement('p');
      empty.className = 'muted muted--sm';
      empty.textContent = 'Сейчас нет открытых комнат. Попросите ссылку у хоста.';
      list.appendChild(empty);
      if (needsRoomSelection && joinSubmit) { joinSubmit.disabled = true; joinSubmit.textContent = 'Попросить доступ'; }
      return;
    }
    block.hidden = false;
    if (needsRoomSelection && joinSubmit) {
      if (rooms.length === 1) {
        openRoomId = rooms[0].roomId;
        joinSubmit.disabled = false;
        joinSubmit.textContent = 'Войти в комнату';
      } else {
        joinSubmit.disabled = true;
        joinSubmit.textContent = 'Выберите комнату';
      }
    }
    for (const room of rooms) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn--secondary btn--block open-room-item';
      const count = Number.isInteger(room.participantCount) ? room.participantCount : 0;
      const max = Number.isInteger(room.maxParticipants) ? room.maxParticipants : 4;
      btn.textContent = `Открытая комната · ${count}/${max}`;
      btn.addEventListener('click', () => {
        openRoomId = room.roomId;
        const name = (nameInput?.value || '').trim() || (getProfile().name || '').trim();
        if (!name) { nameInput?.focus(); setJoinError('Введите имя, затем выберите комнату.'); return; }
        startJoinWithName(name, { manual: true });
      });
      list.appendChild(btn);
    }
  } catch {
    block.hidden = false;
    list.replaceChildren();
    const err = document.createElement('p');
    err.className = 'muted';
    err.textContent = 'Не удалось загрузить список комнат. Обновите страницу.';
    list.appendChild(err);
    if (needsRoomSelection && joinSubmit) { joinSubmit.disabled = true; joinSubmit.textContent = 'Попросить доступ'; }
  }
}

function setJoinError(message) {
  joinError.textContent = message || '';
  joinError.hidden = !message;
}

function setWaitingError(message) {
  waitingError.textContent = message || '';
  waitingError.hidden = !message;
}

function showEntry({ clearError = true } = {}) {
  joinBusy = false;
  inCall = false;
  entryView.hidden = false;
  waitingView.hidden = true;
  callView.hidden = true;
  callTopbar.hidden = true;
  endedView.hidden = true;
  connBanner.hidden = true;
  audioBanner.hidden = true;
  if (clearError) setJoinError('');
  setWaitingError('');
}

function showWaiting(name, { statusText = 'Отправляем заявку хосту…', open = false } = {}) {
  const wEyebrow = $('#waitingEyebrow');
  const wTitle = $('#waitingTitle');
  const wDesc = $('#waitingDesc');
  if (wEyebrow) wEyebrow.textContent = open ? 'Открытая комната' : 'Заявка отправлена';
  if (wTitle) wTitle.textContent = open ? 'Подключаемся к комнате' : 'Ожидаем подтверждение хоста';
  if (wDesc) wDesc.textContent = open
    ? 'Открытая комната — подтверждение хоста не требуется. Звонок начнётся автоматически, не закрывайте вкладку.'
    : 'Как только хост примет заявку, звонок начнётся автоматически. Не закрывайте эту вкладку.';
  inCall = false;
  entryView.hidden = true;
  waitingView.hidden = false;
  callView.hidden = true;
  callTopbar.hidden = true;
  endedView.hidden = true;
  audioBanner.hidden = true;
  setWaitingError('');
  waitingName.textContent = name;
  const av = getAvatar();
  waitingAvatar.className = `avatar avatar--md avatar--c${colorIndex(name)}${av ? ' has-avatar' : ''}`;
  waitingAvatar.replaceChildren();
  if (av) {
    const img = document.createElement('img');
    img.className = 'avatar__photo';
    img.alt = '';
    img.draggable = false;
    img.src = av;
    waitingAvatar.appendChild(img);
  } else {
    waitingAvatar.textContent = initials(name);
  }
  waitingStatus.textContent = statusText;
}

function showCallView() {
  entryView.hidden = true;
  waitingView.hidden = true;
  endedView.hidden = true;
  callView.hidden = false;
  callTopbar.hidden = false;
}

function showEnded({ eyebrow = 'Звонок завершён', title, text, retry = false, retryLabel = 'Попробовать снова', icon: iconName = 'phoneOff' }) {
  inCall = false;
  entryView.hidden = true;
  waitingView.hidden = true;
  callView.hidden = true;
  callTopbar.hidden = true;
  endedView.hidden = false;
  connBanner.hidden = true;
  audioBanner.hidden = true;
  endedEyebrow.textContent = eyebrow;
  endedTitle.textContent = title;
  endedText.textContent = text;
  endedRetryBtn.hidden = !retry;
  endedRetryBtn.textContent = retryLabel;
  endedIcon.replaceChildren(icon(iconName));
  announce(`${title}. ${text}`);
}

function showDeclined(detail) {
  const copy = DECLINED_COPY[detail.reason] || {
    title: 'Не удалось войти',
    text: detail.message || 'Хост не впустил вас в комнату.',
    retry: false,
    icon: 'x',
  };
  showEnded({
    eyebrow: 'Доступ не получен',
    title: copy.title,
    text: copy.text,
    retry: copy.retry,
    icon: copy.icon,
  });
  toast(copy.title, 'error');
}

let _autoRejoinTried = false;
function showEndedReason(reason, message) {
  // Auto-rejoin once for stale session/resume after reload/deploy.
  if ((reason === 'resume_expired' || reason === 'network') && !_autoRejoinTried && (token || openRoomId) && !endedByUser) {
    _autoRejoinTried = true;
    try {
      const key = token || openRoomId;
      if (key) sessionStorage.removeItem(`sozvon.resume.${key}`);
    } catch {}
    const savedName = (() => { try { return (getProfile().name || '').trim(); } catch { return ''; } })();
    if (savedName) {
      toast('Переподключаемся…', 'info');
      setTimeout(() => { try { startJoinWithName(savedName); } catch { showEndedReason(reason, ''); } }, 350);
      return;
    }
  }
  const copy = ENDED_COPY[reason] || {
    title: 'Звонок завершён',
    text: message || 'Соединение с комнатой потеряно.',
    retry: false,
    icon: 'phoneOff',
  };
  showEnded(copy);
  if (reason === 'host_ended' || reason === 'host_timeout' || reason === 'closed') {
    toast(copy.title, 'info');
  }
}

let connBannerTimer = null;
function handleConnection(detail) {
  const copy = CONN_COPY[detail.state] || CONN_COPY.connecting;
  setStatus(connPill, copy.tone, copy.label);
  clearTimeout(connBannerTimer);
  connBannerTimer = null;
  if (copy.banner) {
    connBannerTimer = setTimeout(() => { connBanner.hidden = false; }, 1800);
  } else {
    connBanner.hidden = true;
  }
}

function updateHostPresence(online) {
  if (!hostPresence) return;
  hostPresence.dataset.online = online ? 'true' : 'false';
  hostPresence.classList.toggle('badge--ok', online);
  hostPresence.classList.toggle('badge--warn', !online);
  hostPresence.replaceChildren(
    h('span', { class: 'dot' }),
    document.createTextNode(online ? 'Хост на связи' : 'Хост не на связи'),
  );
}

function ensureCallUi(inst) {
  if (!tiles) tiles = new TileBoard({ role: 'guest', engine: inst, onToggleSelf: () => { controls?.onMicClick(); } });
  else tiles.engine = inst;
  if (!controls) controls = new MicControls(inst, { onAnnounce: announce });
  else controls.engine = inst;
}

function stopEngine() {
  fileShare?.clear?.();
  fileShare = null;
  stopNetStats();
  const old = engine;
  engine = null;
  if (!old) return;
  try { old.stop(); } catch (err) { console.error('engine stop failed', err); }
}

function setChatE2EStatus(ok, note = '') {
  if (!chatE2E) return;
  chatE2E.textContent = note;
  chatE2E.dataset.state = ok ? 'ok' : 'warn';
}

async function initChatKey() {
  const fromHash = getChatKeyFromLocation();
  const raw = fromHash || recallChatKey() || '';
  if (!raw) {
    chatKey = null;
    chatKeyRaw = '';
    setChatE2EStatus(false, 'E2E: ключ не найден');
    return;
  }
  try {
    chatKey = await importChatKey(raw);
    chatKeyRaw = raw;
    rememberChatKey(raw);
    setChatE2EStatus(true, 'E2E: включено');
  } catch {
    chatKey = null;
    chatKeyRaw = '';
    setChatE2EStatus(false, 'E2E: ключ не найден');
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
  if (chatInput) { chatInput.value = text || ''; chatInput.focus(); }
  const btn = chatForm?.querySelector('button[type="submit"], .chat__send');
  if (btn) btn.textContent = chatEditId ? 'Сохранить' : 'Отправить';
}
async function copyTextSafe(text) {
  try { await navigator.clipboard.writeText(text); toast('Скопировано'); return true; }
  catch { try { const ta=document.createElement('textarea'); ta.value=text; ta.style.position='fixed'; ta.style.opacity='0'; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); toast('Скопировано'); return true; } catch { toast('Не удалось скопировать','error'); return false; } }
}
async function appendChatMessage(msg) {
  if (!chatLog) return;
  const name = (msg && msg.name) ? String(msg.name) : 'Участник';
  const rawText = (msg && msg.text) ? String(msg.text) : '';
  let text = rawText;
  const self = !!(msg && msg.self);
  const msgId = (msg && msg.id) ? String(msg.id) : '';
  if (isE2EPayload(text)) {
    if (chatKey) { try { text = await decryptChat(chatKey, text); } catch { text = '[не удалось расшифровать сообщение]'; } }
    else { text = '[зашифрованное сообщение: нет ключа]'; }
  }
  const menu = h('div', { class: 'chat-msg__menu', hidden: '' });
  const mkAction = (action, label, danger=false) => h('button', { type:'button', class:`chat-msg__menu-item${danger?' chat-msg__menu-item--danger':''}`, 'data-action': action }, label);
  menu.appendChild(mkAction('reply', 'Ответить'));
  menu.appendChild(mkAction('copy', 'Копировать'));
  if (self && msgId) { menu.appendChild(mkAction('edit', 'Изменить')); menu.appendChild(mkAction('delete', 'Удалить', true)); }
  const row = h('article', { class:`chat-msg${self ? ' chat-msg--self' : ''}`, 'data-msg-id': msgId, 'data-self': self ? '1':'0' },
    h('div', { class:'chat-msg__meta' },
      h('span', { class:'chat-msg__name' }, self ? 'Вы' : name),
      h('span', { class:'chat-msg__time' }, fmtTime(msg?.at)),
      msg?.editedAt ? h('span', { class:'chat-msg__edited' }, 'изменено') : null,
    ),
    h('p', { class:'chat-msg__text' }, text),
    menu,
  );
  row._plainText = text;
  row._fromName = name;
  row.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) {
      const wasOpen = !menu.hidden;
      chatLog?.querySelectorAll('.chat-msg__menu').forEach((m) => { m.hidden = true; });
      menu.hidden = wasOpen;
      return;
    }
    e.stopPropagation();
    menu.hidden = true;
    const action = btn.getAttribute('data-action');
    if (action === 'copy') return copyTextSafe(row._plainText || '');
    if (action === 'reply') {
      const who = self ? 'Вы' : (row._fromName || 'Участник');
      const snippet = String(row._plainText || '').replace(/\s+/g, ' ').trim().slice(0, 80);
      if (chatInput) { chatInput.value = `↪ ${who}: ${snippet}\n`; chatInput.focus(); chatInput.setSelectionRange(chatInput.value.length, chatInput.value.length); }
      return;
    }
    if (action === 'edit' && self && msgId) return setChatEditMode(msgId, row._plainText || '');
    if (action === 'delete' && self && msgId) { if (!confirm('Удалить сообщение?')) return; engine?.sendChatDelete?.(msgId); }
  });
  chatLog.appendChild(row);
  chatTotal += 1;
  if (chatCount) chatCount.textContent = String(chatTotal);
  if (chatEmpty) chatEmpty.hidden = true;
  chatLog.scrollTop = chatLog.scrollHeight;
  if (!self) playNotifySound();
}
async function applyChatUpdated(detail) {
  const row = chatMsgEl(detail?.id); if (!row) return;
  let text = String(detail?.text || '');
  if (isE2EPayload(text)) {
    if (chatKey) { try { text = await decryptChat(chatKey, text); } catch { text='[не удалось расшифровать сообщение]'; } }
    else text='[зашифрованное сообщение: нет ключа]';
  }
  row._plainText = text;
  const p=row.querySelector('.chat-msg__text'); if (p) p.textContent=text;
  const meta=row.querySelector('.chat-msg__meta'); if (meta && !meta.querySelector('.chat-msg__edited')) meta.appendChild(h('span',{class:'chat-msg__edited'},'изменено'));
  if (chatEditId && chatEditId===detail?.id) setChatEditMode(null,'');
}
function applyChatDeleted(detail) {
  const row=chatMsgEl(detail?.id); if (!row) return;
  row.remove(); chatTotal=Math.max(0,chatTotal-1);
  if (chatCount) chatCount.textContent=String(chatTotal);
  if (chatEmpty) chatEmpty.hidden = chatTotal>0;
}

function bindEngine(inst) {
  inst.on((type, detail) => {
    if (inst !== engine) return;
    switch (type) {
      case 'connection':
        handleConnection(detail || {});
        break;
      case 'join-pending':
        waitingStatus.textContent = 'Хост уже видит заявку';
        setWaitingError('');
        announce('Заявка отправлена. Ждём ответа хоста.');
        break;
      case 'join-error': {
        const text = detail.code === 'INVALID_NAME'
          ? 'Имя не подошло. Проверьте его и попробуйте снова.'
          : 'Не удалось отправить заявку. Попробуйте ещё раз.';
        waitingStatus.textContent = 'Заявка не отправлена';
        setWaitingError(text);
        announce(text);
        break;
      }
      case 'accepted': {
        const resumed = !!(detail && detail.resumed);
        inCall = true;
        ensureCallUi(inst);
        showCallView();
        const hostPeer = inst.getPeers().find((p) => p.isHost);
        updateHostPresence(hostPeer ? hostPeer.online !== false : true);
        audioBanner.hidden = true;
        tiles.render();
        controls.render(inst.getSelf());
        announce(resumed ? 'Соединение восстановлено' : 'Вы в звонке');
        if (resumed) toast('Соединение восстановлено', 'ok');
        if (detail && Array.isArray(detail.history)) renderChatHistory(detail.history, appendChatMessage, () => chatKey, (item) => item.from === (engine?.selfId || ''));
        break;
      }
      case 'local':
        if (!inCall) break;
        if (tiles) tiles.render();
        if (controls) controls.render(detail);
        break;
      case 'peers':
        if (!inCall) break;
        if (tiles) tiles.render();
        break;
      case 'volume':
        if (tiles) tiles.setPeerVolumeDisplay(detail.peerId, detail.volume);
        break;
      case 'host-online':
        updateHostPresence(true);
        announce('Хост на связи');
        break;
      case 'host-offline':
        updateHostPresence(false);
        announce('Хост не на связи');
        break;
      case 'audio':
        audioBanner.hidden = !detail.blocked;
        if (detail.blocked) announce('Звук заблокирован браузером. Нажмите «Включить звук».');
        break;
      case 'server-error': {
        const map = {
          RATE_LIMITED: 'Слишком много запросов. Подождите немного.',
          TOO_LARGE: 'Слишком длинное сообщение.',
          INVALID_MESSAGE: 'Некорректное сообщение.',
          INTERNAL: 'Внутренняя ошибка сервера.',
        };
        const text = map[detail.code] || 'Ошибка соединения с сервером. Попробуйте ещё раз.';
        if (!inCall && detail.code === 'RATE_LIMITED') {
          stopEngine();
          showEntry();
          setJoinError(text);
          announce(text);
        } else {
          toast(text, 'error');
        }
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
        renderChatHistory(detail.items, appendChatMessage, () => chatKey, (item) => item.from === (engine?.selfId || ''));
        break;
      case 'peer-typing':
        showTypingNote(typingNote, detail.name, detail.typing);
        break;
      case 'screen':
        renderScreenState(detail);
        if (tiles) tiles.render();
        break;
      case 'peer-video':
        if (tiles) tiles.render();
        break;
      case 'declined':
        showDeclined(detail);
        break;
      case 'ended':
        showEndedReason(detail.reason, detail.message);
        break;
      default:
        break;
    }
  });
}

function startJoinWithName(name, { manual = false } = {}) {
  if (joinBusy) return;
  name = String(name || '').trim().replace(/\s+/g, ' ').slice(0, 32);
  if (!name) { setJoinError('Введите имя'); nameInput?.focus(); return; }
  joinBusy = true;
  setTimeout(() => { joinBusy = false; }, 1500);
  setJoinError('');
  if (manual) _autoRejoinTried = false;
  try { setProfile({ name }); } catch {}
  stopEngine();
  const inst = new CallEngine({ role: 'guest', token, guestName: name, roomId: openRoomId || '', iceTransportPolicy: getIcePolicyPref() });
  engine = inst;
  applyScreenPrefsToUI(inst.screenPrefs || {});
  renderScreenState(inst.getScreenState ? inst.getScreenState() : {});
  startNetStats();
  bindEngine(inst);
  fileShare = new FileShare({
    engine: inst,
    chatLog,
    getChatKey: () => chatKey,
    selfLabel: 'Вы',
    onItem: () => {
      chatTotal += 1;
      if (chatCount) chatCount.textContent = String(chatTotal);
      if (chatEmpty) chatEmpty.hidden = true;
    },
  });
  fileShare.bind($('#fileInput'), $('#fileAttachBtn'), $('.chat-card'));
  const openJoin = !!(openRoomId && !token);
  showWaiting(name, { statusText: openJoin ? 'Подключаемся к открытой комнате…' : 'Отправляем заявку хосту…', open: openJoin });
  announce(openJoin ? 'Подключаемся к открытой комнате…' : 'Заявка отправлена. Ждём ответа хоста.');
  try {
    inst.startGuest();
  } catch (err) {
    console.error('failed to start guest engine', err);
    showEndedReason('network');
  }
}

function handleJoinSubmit() {
  const name = nameInput.value.trim().replace(/\s+/g, ' ');
  if (!name) {
    setJoinError('Введите имя');
    announce('Введите имя');
    nameInput.focus();
    return;
  }
  if (name.length > 32) {
    setJoinError('Имя слишком длинное');
    announce('Имя слишком длинное');
    nameInput.focus();
    return;
  }
  if (needsRoomSelection && !openRoomId) {
    setJoinError('Выберите открытую комнату ниже.');
    announce('Выберите открытую комнату');
    return;
  }
  startJoinWithName(name, { manual: true });
}

joinForm?.addEventListener('submit', (event) => {
  event.preventDefault();
  handleJoinSubmit();
});

nameInput?.addEventListener('input', () => {
  if (!joinError.hidden) setJoinError('');
});

cancelJoinBtn?.addEventListener('click', () => {
  if (engine) {
    try { engine.cancelJoin(); } catch (err) { console.error('cancel failed', err); }
    try { engine._clearResumeToken?.(); } catch {}
    stopEngine();
  }
  showEntry({ clearError: true });
  toast('Заявка отменена');
  announce('Заявка отменена');
  nameInput.focus();
});

leaveBtn?.addEventListener('click', () => {
  try { engine?._clearResumeToken?.(); } catch {}
  stopEngine();
  showEntry({ clearError: true });
  toast('Вы вышли из звонка');
  announce('Вы вышли из звонка');
  nameInput.focus();
});

endedRetryBtn?.addEventListener('click', () => {
  stopEngine();
  showEntry({ clearError: true });
  announce('Введите имя, чтобы попробовать снова');
  nameInput.focus();
});

enableSoundBtn?.addEventListener('click', () => {
  if (engine) engine.unlockAudio();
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
  if (engine.screenSharing) { engine.stopScreenShare(); return; }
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

chatForm?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = String(chatInput?.value || '').trim();
  if (!text || !engine || !inCall) return;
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
  if (e.key === 'Escape' && chatEditId) { e.preventDefault(); setChatEditMode(null, ''); }
});

bindNetworkBanner();
initMotion();
initSeasonalDecor();
try { applyBackground(); } catch {}

const unlockAudioOnce = () => {
  try { engine?.unlockAudio?.(); } catch {}
};
document.addEventListener('pointerdown', unlockAudioOnce, { passive: true });
document.addEventListener('keydown', unlockAudioOnce, { passive: true });
document.addEventListener('touchstart', unlockAudioOnce, { passive: true });
initChatKey().catch(() => {});

token = parseToken();
openRoomId = parseOpenRoomId();
const isPublicJoin = !token && (location.pathname.endsWith('/join'));
const isOpenJoin = !token && !!openRoomId;
const needsRoomSelection = !token && !openRoomId;
// Prefill remembered nickname
try {
  const saved = (getProfile().name || '').trim();
  if (saved && nameInput && !nameInput.value) nameInput.value = saved;
} catch {}
if (needsRoomSelection && joinSubmit) {
  joinSubmit.disabled = true;
  joinSubmit.textContent = 'Попросить доступ';
}
function hasGuestResume() {
  try {
    const key = token || openRoomId;
    return !!(key && sessionStorage.getItem(`sozvon.resume.${key}`));
  } catch { return false; }
}
if (!token && !isPublicJoin && !isOpenJoin) {
  // no token - show open rooms picker anyway
  showEntry({ clearError: true });
  loadOpenRooms();
} else if (hasGuestResume()) {
  // Auto-resume after hard reload (Ctrl+F5) to avoid dropping from the call.
  // Small delay lets server process the old WS close before we send guest.resume.
  const savedName = (() => { try { return (getProfile().name || '').trim().replace(/\s+/g,' ').slice(0,32); } catch { return ''; } })() || 'Гость';
  const restoreOpen = !!(openRoomId && !token);
  showWaiting(savedName, { statusText: 'Восстанавливаем подключение…', open: restoreOpen });
  try {
    const wEyebrow = $('#waitingEyebrow');
    const wTitle = $('#waitingTitle');
    if (wEyebrow) wEyebrow.textContent = 'Подключение';
    if (wTitle) wTitle.textContent = 'Восстанавливаем соединение';
  } catch {}
  setWaitingError('');
  setTimeout(() => startJoinWithName(savedName), 700);
} else {
  showEntry({ clearError: true });
  if (isPublicJoin || isOpenJoin || !token) loadOpenRooms();
  try {
    const saved = (getProfile().name || '').trim().replace(/\s+/g,' ').slice(0,32);
    if (saved && nameInput && !nameInput.value) nameInput.value = saved;
  } catch {}
}

async function fileToAvatarDataUrl(file) {
  if (!file) return '';
  const data = await new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result || ''));
    r.onerror = () => reject(new Error('read'));
    r.readAsDataURL(file);
  });
  const img = await new Promise((resolve, reject) => {
    const i = new Image(); i.onload = () => resolve(i); i.onerror = () => reject(new Error('img')); i.src = data;
  });
  let max = 256, quality = 0.82;
  for (let attempt = 0; attempt < 6; attempt++) {
    const scale = Math.min(1, max / Math.max(img.width || 1, img.height || 1));
    const w = Math.max(1, Math.round((img.width || 1) * scale));
    const h = Math.max(1, Math.round((img.height || 1) * scale));
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const ctx = c.getContext('2d'); ctx.fillStyle = '#111'; ctx.fillRect(0,0,w,h); ctx.drawImage(img,0,0,w,h);
    const out = c.toDataURL('image/jpeg', quality);
    if (out.length <= 64000 || (quality <= 0.5 && max <= 96)) return out;
    if (quality > 0.5) quality = Math.max(0.5, quality - 0.12);
    else max = Math.max(96, Math.round(max * 0.75));
  }
  const c = document.createElement('canvas'); c.width = 96; c.height = 96;
  const ctx = c.getContext('2d'); ctx.fillStyle = '#111'; ctx.fillRect(0,0,96,96); ctx.drawImage(img,0,0,96,96);
  return c.toDataURL('image/jpeg', 0.5);
}
function syncGuestProfileUI() {
  try {
    const p = getProfile();
    const name = (p?.name || '').trim();
    const av = p?.avatar || '';
    const prev = document.getElementById('guestAvatarPreviewSettings');
    const nameEl = document.getElementById('guestNameSettings');
    if (nameEl && !nameEl.value && name) nameEl.value = name;
    if (prev) {
      prev.replaceChildren();
      if (av) { const img=document.createElement('img'); img.src=av; img.alt=''; img.className='avatar__photo'; img.style.width='100%'; img.style.height='100%'; img.style.objectFit='cover'; prev.appendChild(img); }
      else { prev.textContent = initials(name || '?'); prev.className = `avatar-pick__fallback avatar-pick__fallback--fill avatar--c${colorIndex(name || 'guest')}`; }
    }
  } catch {}
}
function initSettings() {
  const settingsDialog = $('#settingsDialog');
  const settingsBtn = $('#settingsBtn');
  const closeBtn = $('#settingsCloseBtn');
  settingsBtn?.addEventListener('click', () => {
    if (!settingsDialog) return;
    if (typeof settingsDialog.showModal === 'function') settingsDialog.showModal();
    else settingsDialog.setAttribute('open', '');
  });
  closeBtn?.addEventListener('click', () => settingsDialog?.close());
  settingsDialog?.addEventListener('click', (e) => { if (e.target === settingsDialog) settingsDialog.close(); });
  const liteModeToggle = $('#liteModeToggle');
  if (liteModeToggle) { const sync=()=>{const on=isLiteMode(); liteModeToggle.checked=on; liteModeToggle.setAttribute('aria-checked',String(on));}; sync(); liteModeToggle.addEventListener('change',()=>{const on=setLiteMode(!!liteModeToggle.checked); sync(); toast(on?'Лёгкий режим включён':'Лёгкий режим выключен (эффект декора полностью после перезагрузки)','info'); }); }
  const snowCapsToggle = $('#snowCapsToggle');
  if (snowCapsToggle) { const sync=()=>{const on=getSnowCapsEnabled(); snowCapsToggle.checked=on; snowCapsToggle.setAttribute('aria-checked',String(on));}; sync(); snowCapsToggle.addEventListener('change',()=>{setSnowCapsEnabled(!!snowCapsToggle.checked); sync(); if(!snowCapsToggle.checked){ document.querySelectorAll('.snow-cap').forEach(n=>n.remove()); } else { toast('Снег включён. Для появления шапок перезагрузите страницу (сессия восстановится).','info'); } }); }
  const bigTextToggle = $('#bigTextToggle');
  if (bigTextToggle) { const sync=()=>{const on=getBigText(); bigTextToggle.checked=on; bigTextToggle.setAttribute('aria-checked',String(on));}; sync(); bigTextToggle.addEventListener('change',()=>{setBigText(!!bigTextToggle.checked); sync();}); }
  const palettePicker = $('#palettePicker');
  const paletteColor = $('#paletteColor');
  function syncPaletteUi() {
    const cur = getPalette();
    const custom = getCustomAccent();
    palettePicker?.querySelectorAll('[data-palette]').forEach((btn) => { const on = btn.getAttribute('data-palette') === cur; btn.classList.toggle('is-active', on); btn.setAttribute('aria-pressed', String(on)); });
    if (paletteColor) paletteColor.value = custom || paletteColor.value || '#bdbdbd';
  }
  syncPaletteUi();
  palettePicker?.addEventListener('click', (e) => { const btn = e.target.closest('[data-palette]'); if(!btn) return; const val = btn.getAttribute('data-palette'); if(val==='custom'){ try{paletteColor?.click();}catch{} setPalette('custom'); syncPaletteUi(); return;} if(val){ setPalette(val); syncPaletteUi(); }});
  paletteColor?.addEventListener('input', () => { setCustomAccent(paletteColor.value); setPalette('custom'); syncPaletteUi(); });

  // background
  const bgPresets = document.getElementById('bgPresets');
  const bgColorInput = document.getElementById('bgColorInput');
  const bgColorApply = document.getElementById('bgColorApply');
  const bgImageInput = document.getElementById('bgImageInput');
  const bgResetBtn = document.getElementById('bgResetBtn');
  const BG_PRESETS = {
    default: { type: 'default', value: '' },
    aurora: { type: 'gradient', value: 'radial-gradient(1100px 620px at 18% 12%, rgba(120,255,214,.20), transparent 62%), radial-gradient(900px 560px at 82% 22%, rgba(120,170,255,.20), transparent 64%), radial-gradient(700px 460px at 55% 78%, rgba(255,140,210,.12), transparent 66%), radial-gradient(900px 520px at 50% 110%, rgba(40,120,110,.14), transparent 70%), linear-gradient(180deg,#07131a 0%,#061015 38%,#04070b 100%)' },
    sunset: { type: 'gradient', value: 'radial-gradient(1100px 640px at 18% 10%, rgba(255,176,110,.26), transparent 62%), radial-gradient(900px 560px at 82% 24%, rgba(255,110,150,.18), transparent 64%), radial-gradient(800px 500px at 55% 82%, rgba(120,70,180,.14), transparent 68%), radial-gradient(900px 520px at 50% 115%, rgba(90,35,50,.18), transparent 72%), linear-gradient(180deg,#1b1016 0%,#120b12 42%,#070608 100%)' },
    space: { type: 'gradient', value: 'radial-gradient(900px 520px at 20% 20%, rgba(120,160,255,.18), transparent 62%), radial-gradient(900px 560px at 78% 72%, rgba(180,120,255,.16), transparent 64%), radial-gradient(700px 420px at 70% 18%, rgba(90,220,255,.08), transparent 66%), radial-gradient(1px 1px at 12% 28%, rgba(255,255,255,.9), transparent 60%), radial-gradient(1px 1px at 72% 18%, rgba(255,255,255,.75), transparent 60%), radial-gradient(1px 1px at 84% 62%, rgba(255,255,255,.7), transparent 60%), radial-gradient(1px 1px at 34% 76%, rgba(255,255,255,.65), transparent 60%), linear-gradient(180deg,#050814 0%,#03040c 45%,#010208 100%)' },
  };
  bgPresets?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-bg]'); if (!btn) return;
    const preset = BG_PRESETS[btn.getAttribute('data-bg')] || BG_PRESETS.default;
    setBackground(preset);
    toast('Фон применён', 'ok');
  });
  bgColorApply?.addEventListener('click', () => { setBackground({ type: 'color', value: bgColorInput?.value || '#0b1020' }); toast('Цвет фона применён', 'ok'); });
  bgImageInput?.addEventListener('change', async () => {
    const file = bgImageInput.files && bgImageInput.files[0];
    if (!file) return;
    try {
      const data = await new Promise((resolve, reject) => { const r = new FileReader(); r.onload=()=>resolve(String(r.result||'')); r.onerror=()=>reject(new Error('read')); r.readAsDataURL(file); });
      setBackground({ type: 'image', value: data });
      toast('Фон-картинка применён', 'ok');
    } catch { toast('Не удалось загрузить картинку', 'error'); }
    finally { bgImageInput.value=''; }
  });
  bgResetBtn?.addEventListener('click', () => { setBackground({ type: 'default', value: '' }); toast('Фон сброшен', 'info'); });

  const relayOnlyToggle = document.getElementById('relayOnlyToggle');
  if (relayOnlyToggle) {
    relayOnlyToggle.checked = getIcePolicyPref() === 'relay';
    relayOnlyToggle.addEventListener('change', () => {
      const v = relayOnlyToggle.checked ? 'relay' : 'all';
      setIcePolicyPref(v);
      toast(v === 'relay' ? 'Только TURN включён. Переподключаю…' : 'Обычный режим сети. Переподключаю…', 'info');
      try { if (engine) { engine.setIceTransportPolicyPref?.(v); engine.iceTransportPolicy = v; engine.restartSignaling?.(); } } catch {}
    });
  }

  // profile/avatar
  syncGuestProfileUI();
  document.getElementById('guestProfileSave')?.addEventListener('click', () => {
    const name = String(document.getElementById('guestNameSettings')?.value || '').trim().replace(/\s+/g,' ').slice(0, 32);
    if (name) {
      try { setProfile({ name }); } catch {}
      if (nameInput) nameInput.value = name;
      if (engine) { engine.guestName = name; if (engine.self) engine.self.name = name; }
      try { engine?.sendProfile?.(); } catch {}
      toast('Профиль сохранён', 'ok');
    } else {
      toast('Введите имя', 'error');
    }
    syncGuestProfileUI();
  });
  const avInput = document.getElementById('guestAvatarFileSettings');
  document.getElementById('guestAvatarPickSettings')?.addEventListener('click', () => avInput?.click());
  avInput?.addEventListener('change', async () => {
    const file = avInput.files && avInput.files[0];
    if (!file) return;
    try {
      const avatar = await fileToAvatarDataUrl(file);
      setProfile({ avatar });
      syncGuestProfileUI();
      try { engine?.sendProfile?.(); } catch {}
      toast('Аватар сохранён');
    } catch { toast('Не удалось загрузить аватар', 'error'); }
    finally { avInput.value = ''; }
  });
  document.getElementById('guestAvatarRemoveSettings')?.addEventListener('click', () => {
    try { setProfile({ avatar: '' }); } catch {}
    syncGuestProfileUI();
    try { engine?.sendProfile?.(); } catch {}
    toast('Аватар убран', 'info');
  });
}
initSettings();
try{initLayoutControls();}catch{}
// suggestion
(() => {
  const btn = document.getElementById('suggestionSendBtn');
  const textEl = document.getElementById('suggestionText');
  const statusEl = document.getElementById('suggestionStatus');
  if (!btn || !textEl) return;
  const CD = 30000;
  const key = 'sozvon.suggestion.lastAt';
  const leftMs = () => { try { return Math.max(0, CD - (Date.now() - Number(localStorage.getItem(key)||0))); } catch { return 0; } };
  const tick = () => {
    const ms = leftMs();
    btn.disabled = ms > 0;
    if (ms > 0 && statusEl && !statusEl.dataset.busy) statusEl.textContent = `Подождите ${Math.ceil(ms/1000)} сек.`;
    if (ms <= 0 && statusEl && !statusEl.dataset.busy && statusEl.textContent.startsWith('Подождите')) statusEl.textContent = '';
  };
  setInterval(tick, 500); tick();
  btn.addEventListener('click', async () => {
    const text = String(textEl.value || '').trim();
    if (!text) { if (statusEl) statusEl.textContent = 'Напишите предложение.'; return; }
    if (leftMs() > 0) { tick(); return; }
    btn.disabled = true;
    if (statusEl) { statusEl.dataset.busy = '1'; statusEl.textContent = 'Отправка…'; }
    try {
      const { res, data } = await api('/api/suggestions', { method: 'POST', body: { text, page: location.pathname } });
      if (res.ok && data?.ok) {
        try { localStorage.setItem(key, String(Date.now())); } catch {}
        textEl.value = '';
        if (statusEl) statusEl.textContent = 'Отправлено. Спасибо!';
        toast('Предложение отправлено', 'ok');
      } else {
        if (statusEl) statusEl.textContent = data?.message || 'Не удалось отправить.';
      }
    } catch {
      if (statusEl) statusEl.textContent = 'Нет связи с сервером.';
    } finally { if (statusEl) delete statusEl.dataset.busy; tick(); }
  });
})();

async function loadGuestVersion() {
  const el = document.getElementById('appVersion');
  const sv = document.getElementById('settingsVersion');
  const sc = document.getElementById('sourceCommit');
  const sr = document.getElementById('sourceRepoLink');
  try {
    const { res, data } = await api('/api/version');
    if (res.ok && data?.version) {
      const v = `v${data.version}${data.commit ? ` (${data.commit})` : ''}`;
      if (el) el.textContent = v;
      if (sv) sv.textContent = v;
      if (sc) sc.textContent = data.commit || 'sozvon';
    }
    if (res.ok && data?.repo && sr) sr.href = data.repo;
  } catch { /* ignore */ }
}
loadGuestVersion();
document.addEventListener('click', (e) => { if (!e.target.closest('.chat-msg')) document.querySelectorAll('.chat-msg__menu').forEach(m=>m.hidden=true); });
