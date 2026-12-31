import { $, announce, api, bindNetworkBanner, copyText, generateChatKey, h, initMotion, initSeasonalDecor, recallChatKey, rememberChatKey, toast, withChatKey,
  isLiteMode, setLiteMode, getSnowCapsEnabled, setSnowCapsEnabled, getBigText, setBigText,
  getPalette, setPalette, getCustomAccent, setCustomAccent,
} from './shared.js';

const els = {
  loginView: $('#loginView'),
  dashboardView: $('#dashboardView'),
  topbarAuthed: $('#topbarAuthed'),
  loginForm: $('#loginForm'),
  passwordInput: $('#passwordInput'),
  togglePassword: $('#togglePassword'),
  loginError: $('#loginError'),
  loginSubmit: $('#loginSubmit'),
  logoutBtn: $('#logoutBtn'),
  roomsList: $('#roomsList'),
  roomsEmpty: $('#roomsEmpty'),
  refreshBtn: $('#refreshBtn'),
  createRoomBtn: $('#createRoomBtn'),
  roomLimitSelect: $('#roomLimitSelect'),
  publicRoomCard: $('#publicRoomCard'),
  publicCreateRoomBtn: $('#publicCreateRoomBtn'),
  publicRoomLimitSelect: $('#publicRoomLimitSelect'),
  publicRoomEmpty: $('#publicRoomEmpty'),
  publicRoomInfo: $('#publicRoomInfo'),
  suggestionsList: $('#suggestionsList'),
  suggestionsEmpty: $('#suggestionsEmpty'),
  refreshSuggestionsBtn: $('#refreshSuggestionsBtn'),
  clearSuggestionsBtn: $('#clearSuggestionsBtn'),
};

let rooms = [];
let myRoom = null;
let myRooms = [];
let isAdmin = false;
let loadingRoom = false;
let chatKeyRaw = '';
let suggestions = [];

bindNetworkBanner();
initMotion();
initSeasonalDecor();

function setLoginError(message) {
  if (!els.loginError) return;
  els.loginError.textContent = message || '';
  els.loginError.hidden = !message;
}

function showLogin() {
  if (els.loginView) els.loginView.hidden = false;
  if (els.dashboardView) els.dashboardView.hidden = true;
  if (els.topbarAuthed) els.topbarAuthed.hidden = true;
  if (els.publicRoomCard) els.publicRoomCard.hidden = false;
  setLoginError('');
}

function showDashboard() {
  if (els.loginView) els.loginView.hidden = true;
  if (els.dashboardView) els.dashboardView.hidden = false;
  if (els.topbarAuthed) els.topbarAuthed.hidden = false;
  // Админу не нужен дублирующий блок личной комнаты — у него есть панель управления.
  if (els.publicRoomCard) els.publicRoomCard.hidden = true;
}

function shareLink(room) {
  const base = (document.documentElement.dataset.base || '').replace(/\/$/, '');
  const raw = room?.url ? room.url : `${location.origin}${base}/join`;
  return chatKeyRaw ? withChatKey(raw, chatKeyRaw) : raw;
}

async function ensureChatKey() {
  if (chatKeyRaw) return chatKeyRaw;
  const remembered = recallChatKey();
  if (remembered) { chatKeyRaw = remembered; return chatKeyRaw; }
  try {
    const generated = await generateChatKey();
    chatKeyRaw = generated.raw;
    rememberChatKey(chatKeyRaw);
  } catch { chatKeyRaw = ''; }
  return chatKeyRaw;
}

function roomCard(room, { admin = false } = {}) {
  const link = shareLink(room);
  const max = Number(room?.maxParticipants) || 4;
  const total = Number(room?.totalParticipants) || 1;
  const pending = Number(room?.pending) || 0;
  const hostOnline = !!room?.hostOnline;
  const persistent = !!room?.persistent;
  const isOpen = !!room?.open;
  const roomId = room?.roomId || room?.id || '';
  const base = (document.documentElement.dataset.base || '').replace(/\/$/, '');
  const openHref = `${base}/room${roomId ? `?roomId=${encodeURIComponent(roomId)}` : ''}`;
  const owner = room?.ownerId ? String(room.ownerId) : null;
  const participants = Array.isArray(room?.participants) ? room.participants : [];
  const meta = h('div', { class: 'room-item__meta' },
    h('span', { class: `badge ${hostOnline ? 'badge--ok' : 'badge--warn'}` }, hostOnline ? 'пульт подключён' : 'пульт не открыт'),
    ...(persistent ? [h('span', { class: 'badge badge--ok' }, 'постоянная')] : []),
    ...(isOpen ? [h('span', { class: 'badge badge--ok' }, 'открытая')] : []),
    h('span', { class: 'muted small' }, `участников: ${total}/${max}`),
    h('span', { class: 'muted small' }, `заявок: ${pending}`),
    h('span', { class: 'muted small room-item__id' }, `id: ${roomId.slice(0, 8)}`),
    ...(owner ? [h('span', { class: 'muted small' }, `владелец: ${owner}`)] : [h('span', { class: 'muted small' }, 'владелец: админ')]),
  );
  const people = participants.length
    ? h('div', { class: 'room-item__people muted small' },
        'В комнате: ',
        ...participants.map((p, i) => h('span', { class: `room-person ${p.online ? 'is-online' : 'is-offline'}` }, `${p.name || p.id}${p.role === 'host' ? ' (хост)' : ''}${i < participants.length - 1 ? ', ' : ''}`))
      )
    : null;
  const linkRow = h('div', { class: 'copyrow' },
    h('input', { class: 'copyrow__input', type: 'text', readonly: true, value: link, 'aria-label': 'Ссылка для гостей' }),
    h('button', { class: 'btn btn--secondary btn--sm', type: 'button', 'data-action': 'copy', 'data-link': link }, 'Копировать'),
  );
  const actions = h('div', { class: 'room-actions room-actions--compact' },
    h('a', { class: 'btn btn--primary btn--sm', href: openHref }, admin ? 'Открыть комнату' : 'Открыть пульт'),
    h('button', { class: 'btn btn--ghost btn--sm', type: 'button', 'data-action': 'toggle-open', 'data-room-id': roomId, 'data-open': isOpen ? '1' : '0' }, isOpen ? 'Сделать закрытой' : 'Сделать открытой'),
    h('button', { class: 'btn btn--ghost btn--sm', type: 'button', 'data-action': 'end', 'data-room-id': roomId, 'data-scope': admin ? 'admin' : 'mine', 'data-persistent': persistent ? '1' : '0' }, 'Завершить звонок'),
    h('button', { class: 'btn btn--ghost btn--sm', type: 'button', 'data-action': 'delete', 'data-room-id': roomId, 'data-scope': admin ? 'admin' : 'mine' }, 'Удалить комнату'),
  );
  return h('article', { class: 'room-item' },
    h('div', { class: 'room-item__head' },
      h('div', {}, h('p', { class: 'eyebrow' }, admin ? 'Комната' : 'Моя комната'), h('h3', { class: 'room-item__title' }, 'Курилка')),
      h('span', { class: `badge ${persistent ? 'badge--live' : (room?.active ? 'badge--live' : 'badge--muted')}` }, persistent ? 'Постоянная' : (room?.active ? 'Активна' : 'Закрыта')),
    ),
    meta,
    ...(people ? [people] : []),
    linkRow,
    actions,
  );
}

function renderRooms() {
  if (!els.roomsList) return;
  els.roomsList.replaceChildren();
  const list = Array.isArray(rooms) ? rooms : [];
  if (els.roomsEmpty) els.roomsEmpty.hidden = list.length > 0;
  for (const room of list) els.roomsList.appendChild(roomCard(room, { admin: true }));
}

function renderMyRoom() {
  if (!els.publicRoomInfo || !els.publicRoomEmpty) return;
  els.publicRoomInfo.replaceChildren();
  const list = Array.isArray(myRooms) ? myRooms : (myRoom ? [myRoom] : []);
  if (!list.length) {
    els.publicRoomEmpty.hidden = false;
    els.publicRoomInfo.hidden = true;
    if (els.publicCreateRoomBtn) { els.publicCreateRoomBtn.disabled = false; els.publicCreateRoomBtn.textContent = 'Создать комнату'; }
    return;
  }
  els.publicRoomEmpty.hidden = true;
  els.publicRoomInfo.hidden = false;
  for (const room of list) els.publicRoomInfo.appendChild(roomCard(room, { admin: false }));
  if (els.publicCreateRoomBtn) {
    const limitReached = list.length >= 5;
    els.publicCreateRoomBtn.disabled = limitReached;
    els.publicCreateRoomBtn.textContent = limitReached ? 'Лимит 5 комнат' : 'Создать комнату';
  }
}

function fmtTs(ts) {
  try { return new Date(ts).toLocaleString('ru-RU'); } catch { return ''; }
}

function renderSuggestions() {
  if (!els.suggestionsList) return;
  els.suggestionsList.replaceChildren();
  if (els.suggestionsEmpty) els.suggestionsEmpty.hidden = suggestions.length > 0;
  for (const item of suggestions) {
    const delBtn = h('button', { class: 'btn btn--ghost btn--sm', type: 'button', 'data-sug-id': item.id, 'data-sug-action': 'delete' }, 'Удалить');
    const meta = [item.name ? `Имя: ${item.name}` : null, item.contact ? `Контакт: ${item.contact}` : null, fmtTs(item.at)].filter(Boolean).join(' · ');
    els.suggestionsList.appendChild(
      h('article', { class: 'room-row' },
        h('div', { class: 'room-row__main' },
          h('div', { class: 'room-row__title' }, item.name || 'Аноним'),
          h('p', { class: 'muted muted--sm suggestion-text' }, item.text || ''),
          h('p', { class: 'muted muted--sm suggestion-meta' }, meta),
        ),
        h('div', { class: 'room-row__actions' }, delBtn),
      )
    );
  }
}

async function loadMyRooms({ silent = false } = {}) {
  try {
    const { res, data } = await api('/api/host/my-rooms');
    if (!res.ok) return;
    myRooms = Array.isArray(data?.rooms) ? data.rooms : [];
    myRoom = myRooms[0] || null;
    if (myRooms.length) await ensureChatKey();
    renderMyRoom();
  } catch {
    if (!silent) { /* ignore */ }
  }
}

async function loadSuggestions({ silent = false } = {}) {
  try {
    const { res, data } = await api('/api/host/suggestions');
    if (res.status === 401) { suggestions = []; renderSuggestions(); return; }
    suggestions = Array.isArray(data?.items) ? data.items : [];
    renderSuggestions();
  } catch (e) {
    if (!silent) toast('Не удалось загрузить предложения', 'error');
  }
}

async function loadRooms({ silent = false } = {}) {
  if (loadingRoom) return;
  loadingRoom = true;
  try {
    const { res, data } = await api('/api/host/rooms');
    if (res.status === 401) { isAdmin = false; rooms = []; renderRooms(); showLogin(); return; }
    if (res.ok) {
      isAdmin = true;
      rooms = Array.isArray(data?.rooms) ? data.rooms : [];
      if (rooms.length || myRoom) await ensureChatKey();
      renderRooms();
      showDashboard();
      return;
    }
    if (!silent) toast('Не удалось загрузить комнаты', 'error');
  } catch {
    if (!silent) toast('Нет связи с сервером. Попробуйте ещё раз.', 'error');
  } finally {
    loadingRoom = false;
  }
}

async function loadMe() {
  try {
    const { res, data } = await api('/api/me');
    if (!res.ok) { showLogin(); renderMyRoom(); return; }
    isAdmin = !!data?.admin;
    myRoom = data?.room?.active ? data.room : null;
    myRooms = myRoom ? [myRoom] : [];
    if (myRoom) await ensureChatKey();
    renderMyRoom();
    try { await loadMyRooms(); } catch {}
    if (isAdmin) { showDashboard(); await Promise.all([loadRooms({ silent: true }), loadSuggestions({ silent: true })]); }
    else showLogin();
  } catch {
    showLogin();
    renderMyRoom();
    toast('Нет связи с сервером', 'error');
  }
}

if (els.togglePassword && els.passwordInput) {
  els.togglePassword.addEventListener('click', () => {
    const show = els.passwordInput.type === 'password';
    els.passwordInput.type = show ? 'text' : 'password';
    els.togglePassword.setAttribute('aria-pressed', String(show));
    els.togglePassword.setAttribute('aria-label', show ? 'Скрыть пароль' : 'Показать пароль');
    els.togglePassword.textContent = show ? 'Скрыть' : 'Показать';
    els.passwordInput.focus();
  });
}

if (els.loginForm) {
  els.loginForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    setLoginError('');
    const password = els.passwordInput ? els.passwordInput.value : '';
    if (!password) { setLoginError('Введите пароль Zisvit'); els.passwordInput?.focus(); return; }
    if (els.loginSubmit) { els.loginSubmit.disabled = true; els.loginSubmit.setAttribute('aria-busy', 'true'); }
    try {
      const { res, data } = await api('/api/host/login', { method: 'POST', body: { password } });
      if (res.ok) { if (els.passwordInput) els.passwordInput.value = ''; await loadVersion(); await loadMe(); return; }
      if (res.status === 429 || data?.error === 'rate_limited') setLoginError('Слишком много попыток входа. Подождите минуту и попробуйте снова.');
      else if (res.status === 401 || data?.error === 'invalid_password') setLoginError('Неверный пароль. Проверьте раскладку и попробуйте снова.');
      else if (res.status === 403) setLoginError('Запрос отклонён. Обновите страницу и попробуйте снова.');
      else setLoginError('Не удалось войти. Попробуйте ещё раз.');
      announce(els.loginError?.textContent || 'Ошибка входа');
    } catch {
      setLoginError('Нет связи с сервером. Проверьте подключение к интернету.');
      announce('Нет связи с сервером');
    } finally {
      if (els.loginSubmit) { els.loginSubmit.disabled = false; els.loginSubmit.removeAttribute('aria-busy'); }
    }
  });
}

if (els.logoutBtn) {
  els.logoutBtn.addEventListener('click', async () => {
    els.logoutBtn.disabled = true;
    try { await api('/api/host/logout', { method: 'POST' }); } catch {}
    finally { els.logoutBtn.disabled = false; isAdmin = false; rooms = []; renderRooms(); showLogin(); toast('Вы вышли из панели Zisvit'); }
  });
}

async function createRoom({ maxParticipants, admin = false, persistent = false, open = false }) {
  const { res, data } = await api('/api/rooms', { method: 'POST', body: { maxParticipants, persistent: !!persistent, open: !!open } });
  if (res.status === 201 && data?.room) {
    await ensureChatKey();
    if (admin) { toast('Комната создана', 'ok'); await loadRooms({ silent: true }); }
    else { myRoom = data.room; myRooms = [data.room, ...(myRooms||[])].filter((r,i,a)=>a.findIndex(x=>x.id===r.id)===i); renderMyRoom(); toast('Комната создана. Ссылка готова.', 'ok'); announce('Комната создана. Ссылка готова.'); loadMyRooms?.().catch(()=>{}); }
    return;
  }
  if (res.status === 400 && data?.error === 'bad_limit') { toast(data?.message || 'Некорректный лимит участников (2–50).', 'error'); return; }
  if (res.status === 409) {
    if (data?.error === 'owner_room_exists' && data?.room) { myRoom = data.room; myRooms = [data.room]; renderMyRoom(); toast('У вас уже есть активная комната', 'info'); return; }
    if (data?.error === 'owner_room_limit') { toast(data?.message || 'Можно создать не больше 5 комнат', 'error'); return; }
    if (admin) await loadRooms({ silent: true });
    const msg = data?.error === 'room_limit' ? 'Достигнут лимит комнат на сервере' : 'Комната уже существует';
    toast(msg, 'info');
    return;
  }
  if (res.status === 401) { if (admin) { showLogin(); toast('Сессия истекла. Войдите снова.', 'error'); } else toast('Не удалось создать комнату', 'error'); return; }
  if (res.status === 429) { toast('Слишком много попыток. Подождите немного.', 'error'); return; }
  toast('Не удалось создать комнату. Попробуйте ещё раз.', 'error');
}

if (els.createRoomBtn) {
  els.createRoomBtn.addEventListener('click', async () => {
    els.createRoomBtn.disabled = true; els.createRoomBtn.setAttribute('aria-busy', 'true');
    try { await createRoom({ maxParticipants: Number(els.roomLimitSelect?.value || 4), admin: true, persistent: !!document.getElementById('roomPersistent')?.checked, open: !!document.getElementById('roomOpen')?.checked }); }
    catch { toast('Нет связи с сервером. Попробуйте ещё раз.', 'error'); }
    finally { els.createRoomBtn.disabled = false; els.createRoomBtn.removeAttribute('aria-busy'); }
  });
}

if (els.publicCreateRoomBtn) {
  els.publicCreateRoomBtn.addEventListener('click', async () => {
    els.publicCreateRoomBtn.disabled = true; els.publicCreateRoomBtn.setAttribute('aria-busy', 'true');
    try { await createRoom({ maxParticipants: Number(els.publicRoomLimitSelect?.value || 4), admin: false, persistent: !!document.getElementById('publicRoomPersistent')?.checked, open: !!document.getElementById('publicRoomOpen')?.checked }); await loadMyRooms({ silent: true }); }
    catch { toast('Нет связи с сервером. Попробуйте ещё раз.', 'error'); }
    finally { els.publicCreateRoomBtn.disabled = false; els.publicCreateRoomBtn.removeAttribute('aria-busy'); renderMyRoom(); }
  });
}

if (els.refreshBtn) {
  els.refreshBtn.addEventListener('click', async () => {
    els.refreshBtn.disabled = true;
    try { await loadRooms(); } finally { els.refreshBtn.disabled = false; }
  });
}

async function handleRoomActionClick(e) {
  const btn = e.target.closest('button[data-action]');
  if (!btn) return;
  const action = btn.dataset.action;
  if (action === 'copy') {
    const link = btn.dataset.link || '';
    const copied = await copyText(link);
    if (copied) {
      toast('Ссылка скопирована', 'ok'); announce('Ссылка скопирована');
      const prev = btn.textContent; btn.textContent = 'Скопировано'; setTimeout(() => { btn.textContent = prev; }, 1200);
    } else toast('Не удалось скопировать', 'error');
    return;
  }
  if (action === 'toggle-open') {
    const roomId = btn.dataset.roomId || '';
    if (!roomId) return;
    const nextOpen = btn.dataset.open !== '1';
    btn.disabled = true;
    try {
      const { res, data } = await api('/api/host/room/open', { method: 'POST', body: { roomId, open: nextOpen } });
      if (res.ok && data?.room) {
        toast(nextOpen ? 'Комната теперь открытая' : 'Комната теперь закрытая', 'ok');
        await loadRooms({ silent: true });
        await loadMe({ silent: true });
      } else {
        toast('Не удалось изменить статус комнаты', 'error');
      }
    } catch { toast('Нет связи с сервером', 'error'); }
    finally { btn.disabled = false; }
    return;
  }
  if (action === 'end') {
    const roomId = btn.dataset.roomId || '';
    if (!roomId) return;
    btn.disabled = true;
    const persistent = btn.dataset.persistent === '1';
    try {
      const { res, data } = await api(`/api/host/room?roomId=${encodeURIComponent(roomId)}`, { method: 'DELETE' });
      if (res.ok || res.status === 404) {
        toast('Звонок завершён (комната сохранена)', 'ok');
        if (btn.dataset.scope === 'mine') {
          if (data?.room) { myRoom = data.room; }
          else { await loadMe(); }
          renderMyRoom();
        } else await loadRooms({ silent: true });
      } else toast('Не удалось завершить комнату', 'error');
    } catch { toast('Нет связи с сервером', 'error'); }
    finally { btn.disabled = false; }
  }
  if (action === 'delete') {
    const roomId = btn.dataset.roomId || '';
    if (!roomId) return;
    if (!confirm('Удалить комнату полностью? Статичная ссылка перестанет работать.')) return;
    btn.disabled = true;
    try {
      const { res } = await api(`/api/host/room?roomId=${encodeURIComponent(roomId)}&delete=1`, { method: 'DELETE' });
      if (res.ok || res.status === 404) {
        toast('Комната удалена', 'ok');
        if (btn.dataset.scope === 'mine') { myRooms = (myRooms||[]).filter(r=>r.id!==id); myRoom = myRooms[0] || null; renderMyRoom(); loadMyRooms?.().catch(()=>{}); }
        else await loadRooms({ silent: true });
      } else toast('Не удалось удалить комнату', 'error');
    } catch { toast('Нет связи с сервером', 'error'); }
    finally { btn.disabled = false; }
  }
}

if (els.roomsList) els.roomsList.addEventListener('click', handleRoomActionClick);
if (els.refreshSuggestionsBtn) els.refreshSuggestionsBtn.addEventListener('click', () => loadSuggestions());
if (els.clearSuggestionsBtn) els.clearSuggestionsBtn.addEventListener('click', async () => {
  if (!confirm('Очистить все предложения?')) return;
  try {
    await api('/api/host/suggestions', { method: 'DELETE', body: { clear: true } });
    suggestions = [];
    renderSuggestions();
    toast('Предложения очищены', 'ok');
  } catch (e) { toast(e?.message || 'Не удалось очистить', 'error'); }
});
if (els.suggestionsList) els.suggestionsList.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-sug-action="delete"]');
  if (!btn) return;
  const id = btn.getAttribute('data-sug-id');
  if (!id) return;
  try {
    await api('/api/host/suggestions', { method: 'DELETE', body: { id } });
    suggestions = suggestions.filter((x) => x.id !== id);
    renderSuggestions();
  } catch (err) { toast(err?.message || 'Не удалось удалить', 'error'); }
});
if (els.publicRoomInfo) els.publicRoomInfo.addEventListener('click', handleRoomActionClick);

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
  if (liteModeToggle) {
    const sync = () => { const on = isLiteMode(); liteModeToggle.checked = on; liteModeToggle.setAttribute('aria-checked', String(on)); };
    sync();
    liteModeToggle.addEventListener('change', () => { const on = setLiteMode(!!liteModeToggle.checked); sync(); toast(on ? 'Лёгкий режим включён' : 'Лёгкий режим выключен', 'info'); if (!on) setTimeout(() => location.reload(), 250); });
  }
  const snowCapsToggle = $('#snowCapsToggle');
  if (snowCapsToggle) {
    const sync = () => { const on = getSnowCapsEnabled(); snowCapsToggle.checked = on; snowCapsToggle.setAttribute('aria-checked', String(on)); };
    sync();
    snowCapsToggle?.addEventListener('change', () => { setSnowCapsEnabled(!!snowCapsToggle.checked); sync(); location.reload(); });
  }
  const bigTextToggle = $('#bigTextToggle');
  if (bigTextToggle) {
    const sync = () => { const on = getBigText(); bigTextToggle.checked = on; bigTextToggle.setAttribute('aria-checked', String(on)); };
    sync();
    bigTextToggle?.addEventListener('change', () => { setBigText(!!bigTextToggle.checked); sync(); });
  }
  const palettePicker = $('#palettePicker');
  const paletteColor = $('#paletteColor');
  function syncPaletteUi() {
    const cur = getPalette();
    const custom = getCustomAccent();
    palettePicker?.querySelectorAll('[data-palette]').forEach((btn) => {
      const on = btn.getAttribute('data-palette') === cur;
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-pressed', String(on));
    });
    if (paletteColor) paletteColor.value = custom || paletteColor.value || '#bdbdbd';
  }
  syncPaletteUi();
  palettePicker?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-palette]');
    if (!btn) return;
    const val = btn.getAttribute('data-palette');
    if (val === 'custom') { if (paletteColor) { try { paletteColor.click(); } catch {} } setPalette('custom'); syncPaletteUi(); return; }
    if (val) { setPalette(val); syncPaletteUi(); }
  });
  paletteColor?.addEventListener('input', () => {
    setCustomAccent(paletteColor.value);
    setPalette('custom');
    syncPaletteUi();
  });
}

initSettings();

async function loadVersion() {
  let version = '';
  let commit = '';
  try {
    const { res, data } = await api('/api/version');
    if (res.ok && data?.version) {
      version = data.version;
      commit = data.commit || '';
      const el = document.getElementById('appVersion');
      if (el) el.textContent = `v${version}${commit ? ` (${commit})` : ''}`;
    }
  } catch {}
  try {
    const { res, data } = await api('/api/source-info');
    if (res.ok && data) {
      if (!version && data.version) version = data.version;
      if (!commit && data.commit) commit = data.commit;
      const sc = document.getElementById('sourceCommit');
      if (sc) sc.textContent = `sozvon · ${data.branch || 'main'}${commit ? ' · ' + commit : ''}`;
      const sr = document.getElementById('sourceRepoLink');
      if (sr) {
        const url = (data.url && /^https?:/i.test(data.url)) ? data.url : sr.getAttribute('href');
        if (url && /^https?:/i.test(url)) { sr.href = url; sr.hidden = false; }
        else sr.hidden = true;
      }
    }
  } catch {}
  const sv = document.getElementById('settingsVersion');
  if (sv) sv.textContent = version ? `v${version}${commit ? ` (${commit})` : ''}` : '—';
}
loadVersion();
loadMe();
