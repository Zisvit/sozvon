import { $, announce, api, bindNetworkBanner, copyText, generateChatKey, h, icon, initMotion, initSeasonalDecor, recallChatKey, rememberChatKey, toast, withChatKey } from './shared.js';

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
};

let rooms = [];
let loadingRoom = false;
let chatKeyRaw = '';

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
  setLoginError('');
  if (els.passwordInput) els.passwordInput.value = '';
}

function showDashboard() {
  if (els.loginView) els.loginView.hidden = true;
  if (els.dashboardView) els.dashboardView.hidden = false;
  if (els.topbarAuthed) els.topbarAuthed.hidden = false;
  loadRooms();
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
  } catch {
    chatKeyRaw = '';
  }
  return chatKeyRaw;
}

function renderRooms() {
  if (!els.roomsList) return;
  els.roomsList.replaceChildren();
  const list = Array.isArray(rooms) ? rooms : [];
  if (els.roomsEmpty) els.roomsEmpty.hidden = list.length > 0;
  for (const room of list) {
    const link = shareLink(room);
    const max = Number(room?.maxParticipants) || 4;
    const total = Number(room?.totalParticipants) || 1;
    const pending = Number(room?.pending) || 0;
    const hostOnline = !!room?.hostOnline;
    const roomId = room?.roomId || room?.id || '';
    const openHref = `${(document.documentElement.dataset.base || '').replace(/\/$/, '')}/room${roomId ? `?roomId=${encodeURIComponent(roomId)}` : ''}`;

    const meta = h('div', { class: 'room-item__meta' },
      h('span', { class: `badge ${hostOnline ? 'badge--ok' : 'badge--warn'}` }, hostOnline ? 'пульт подключён' : 'пульт не открыт'),
      h('span', { class: 'muted small' }, `участников: ${total}/${max}`),
      h('span', { class: 'muted small' }, `заявок: ${pending}`),
      h('span', { class: 'muted small room-item__id' }, `id: ${roomId.slice(0, 8)}`),
    );

    const linkRow = h('div', { class: 'copyrow' },
      h('input', { class: 'copyrow__input', type: 'text', readonly: true, value: link, 'aria-label': 'Ссылка для гостей' }),
      h('button', { class: 'btn btn--secondary btn--sm', type: 'button', 'data-action': 'copy', 'data-link': link }, 'Копировать'),
    );

    const actions = h('div', { class: 'room-actions room-actions--compact' },
      h('a', { class: 'btn btn--primary btn--sm', href: openHref }, 'Открыть пульт'),
      h('button', { class: 'btn btn--ghost btn--sm', type: 'button', 'data-action': 'end', 'data-room-id': roomId }, 'Завершить'),
    );

    const item = h('article', { class: 'room-item' },
      h('div', { class: 'room-item__head' },
        h('div', {}, h('p', { class: 'eyebrow' }, 'Комната'), h('h3', { class: 'room-item__title' }, 'Курилка')),
        h('span', { class: `badge ${room?.active ? 'badge--live' : 'badge--muted'}` }, room?.active ? 'Активна' : 'Закрыта'),
      ),
      meta,
      linkRow,
      actions,
    );
    els.roomsList.appendChild(item);
  }
}

async function loadRooms({ silent = false } = {}) {
  if (loadingRoom) return;
  loadingRoom = true;
  try {
    const { res, data } = await api('/api/host/rooms');
    if (res.status === 401) { showLogin(); return; }
    if (!res.ok) {
      // fallback to single-room endpoint
      const r2 = await api('/api/host/room');
      if (r2.res.ok) {
        const room = r2.data?.room;
        rooms = room && room.active ? [room] : [];
        if (rooms.length) await ensureChatKey();
        renderRooms();
        return;
      }
      if (!silent) toast('Не удалось загрузить комнаты', 'error');
      return;
    }
    rooms = Array.isArray(data?.rooms) ? data.rooms : [];
    if (rooms.length) await ensureChatKey();
    renderRooms();
  } catch {
    if (!silent) toast('Нет связи с сервером. Попробуйте ещё раз.', 'error');
  } finally {
    loadingRoom = false;
  }
}

async function checkSession() {
  try {
    const { res, data } = await api('/api/host/me');
    if (res.ok && data?.authenticated) showDashboard();
    else showLogin();
  } catch {
    showLogin();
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
    if (!password) {
      setLoginError('Введите пароль Zisvit');
      if (els.passwordInput) els.passwordInput.focus();
      return;
    }
    if (els.loginSubmit) { els.loginSubmit.disabled = true; els.loginSubmit.setAttribute('aria-busy', 'true'); }
    try {
      const { res, data } = await api('/api/host/login', { method: 'POST', body: { password } });
      if (res.ok) { if (els.passwordInput) els.passwordInput.value = ''; showDashboard(); return; }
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
    finally { els.logoutBtn.disabled = false; showLogin(); toast('Вы вышли из панели Zisvit'); }
  });
}

if (els.createRoomBtn) {
  els.createRoomBtn.addEventListener('click', async () => {
    els.createRoomBtn.disabled = true;
    els.createRoomBtn.setAttribute('aria-busy', 'true');
    try {
      const maxParticipants = Number(els.roomLimitSelect?.value || 4);
      const { res, data } = await api('/api/rooms', { method: 'POST', body: { maxParticipants } });
      if (res.status === 201 && data?.room) {
        await ensureChatKey();
        toast('Комната создана', 'ok');
        announce('Комната создана. Ссылка готова.');
        await loadRooms({ silent: true });
        return;
      }
      if (res.status === 400 && data?.error === 'bad_limit') {
        toast(data?.message || 'Некорректный лимит участников (2–6).', 'error');
        return;
      }
      if (res.status === 409) {
        await loadRooms({ silent: true });
        const msg = data?.error === 'room_limit' ? 'Достигнут лимит комнат' : 'Комната уже существует';
        toast(msg, 'info');
        return;
      }
      if (res.status === 401) { showLogin(); toast('Сессия истекла. Войдите снова.', 'error'); return; }
      toast('Не удалось создать комнату. Попробуйте ещё раз.', 'error');
    } catch {
      toast('Нет связи с сервером. Попробуйте ещё раз.', 'error');
    } finally {
      els.createRoomBtn.disabled = false;
      els.createRoomBtn.removeAttribute('aria-busy');
    }
  });
}

if (els.refreshBtn) {
  els.refreshBtn.addEventListener('click', async () => {
    els.refreshBtn.disabled = true;
    try { await loadRooms(); } finally { els.refreshBtn.disabled = false; }
  });
}

if (els.roomsList) {
  els.roomsList.addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    const action = btn.dataset.action;
    if (action === 'copy') {
      const link = btn.dataset.link || '';
      const copied = await copyText(link);
      if (copied) { toast('Ссылка скопирована', 'ok'); announce('Ссылка скопирована'); }
      else toast('Не удалось скопировать', 'error');
      return;
    }
    if (action === 'end') {
      const roomId = btn.dataset.roomId || '';
      if (!roomId) return;
      btn.disabled = true;
      try {
        const { res } = await api(`/api/host/room?roomId=${encodeURIComponent(roomId)}`, { method: 'DELETE' });
        if (res.ok || res.status === 404) { toast('Комната завершена', 'ok'); await loadRooms({ silent: true }); }
        else toast('Не удалось завершить комнату', 'error');
      } catch { toast('Нет связи с сервером', 'error'); }
      finally { btn.disabled = false; }
    }
  });
}

checkSession();
