export function bindTyping({ getEngine, chatInput, chatForm }) {
  let lastSent = 0;
  let idleTimer = null;
  const stop = () => {
    clearTimeout(idleTimer);
    idleTimer = null;
    getEngine()?.sendTyping?.(false);
  };
  chatInput?.addEventListener('input', () => {
    const now = Date.now();
    if (now - lastSent > 1800) {
      getEngine()?.sendTyping?.(true);
      lastSent = now;
    }
    clearTimeout(idleTimer);
    idleTimer = setTimeout(stop, 2500);
  });
  chatForm?.addEventListener('submit', stop);
  return { stop };
}

export function showTypingNote(el, name, typing) {
  if (!el) return;
  clearTimeout(el._hideTimer);
  if (typing) {
    el.textContent = `${name || 'Участник'} печатает…`;
    el.hidden = false;
    el._hideTimer = setTimeout(() => { el.hidden = true; }, 3500);
  } else {
    el.hidden = true;
  }
}

export async function renderChatHistory(items, appendChatMessage, getChatKey, isSelf) {
  if (!Array.isArray(items) || !items.length) return;
  // Wait briefly for E2E key initialization before decrypting history.
  for (let i = 0; i < 20 && !getChatKey(); i++) {
    await new Promise((r) => setTimeout(r, 50));
  }
  for (const item of items) {
    if (!item || typeof item.text !== 'string') continue;
    const self = typeof isSelf === 'function' ? !!isSelf(item) : false;
    await appendChatMessage({
      id: item.id || '',
      from: item.from,
      name: item.name,
      text: item.text,
      at: item.at,
      editedAt: item.editedAt || 0,
      self,
    });
  }
}

export function createQualityWatchdog({ getEngine, toastFn }) {
  let bad = 0;
  let adaptedForShare = false;
  let wasSharing = false;
  return {
    sample(stats) {
      const engine = getEngine();
      if (!engine) return;
      const sharing = !!engine.screenSharing;
      if (!sharing) {
        bad = 0;
        adaptedForShare = false;
        wasSharing = false;
        return;
      }
      if (!wasSharing) { wasSharing = true; bad = 0; }
      if (engine.screenPrefs?.autoAdapt === false || adaptedForShare) return;
      const loss = Number(stats?.lossPct) || 0;
      const rtt = Number(stats?.rttMs) || 0;
      if (loss > 5 || rtt > 300) bad += 1;
      else bad = 0;
      if (bad < 3) return;
      adaptedForShare = true;
      bad = 0;
      const prefs = { ...(engine.screenPrefs || {}) };
      const next = { ...prefs, quality: '720', fps: '15' };
      engine.setScreenPrefs(next);
      engine.startScreenShare({ withAudio: next.audio, quality: '720', fps: '15' }).catch(() => {});
      toastFn?.('Плохая связь — качество экрана снижено до 720p / 15 fps', 'info');
      return next;
    },
  };
}
