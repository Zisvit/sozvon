import { announce, clamp, colorIndex, getAvatar, h, icon, initials } from './shared.js';

const PEER_CONN_LABEL = {
  new: 'Соединение…',
  connecting: 'Соединение…',
  connected: '',
  disconnected: 'Связь прерывается…',
  failed: 'Нет связи',
  closed: 'Соединение закрыто',
};

export class TileBoard {
  constructor({ role, engine, onKick = null, onVolume = null, onToggleSelf = null } = {}) {
    this.role = role;
    this.engine = engine;
    this.onKick = onKick;
    this.onVolume = onVolume || (() => {});
    this.onToggleSelf = onToggleSelf;
    this.root = document.getElementById('tiles');
    this.emptyNote = document.getElementById('emptyTilesNote');
    this.meta = this.role === 'host' ? document.getElementById('roomMeta') : document.getElementById('callMeta');
    this.tiles = new Map();
    this.selfNode = null;
    this.maxParticipants = 4;
    this._speakingTimer = null;
    this._speakingId = null;
  }

  _toggleFullscreen(target) {
    if (!target) return;
    const d = document;
    const fsEl = d.fullscreenElement || d.webkitFullscreenElement;
    if (fsEl === target) {
      try { (d.exitFullscreen || d.webkitExitFullscreen || (() => {})).call(d); } catch { /* ignore */ }
      return;
    }
    const req = target.requestFullscreen || target.webkitRequestFullscreen || target.webkitEnterFullscreen;
    if (req) {
      try {
        const p = req.call(target);
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } catch { /* ignore */ }
      return;
    }
    if (fsEl) {
      try { (d.exitFullscreen || d.webkitExitFullscreen || (() => {})).call(d); } catch { /* ignore */ }
    }
  }

  setMaxParticipants(n) {
    if (Number.isInteger(n) && n > 0) this.maxParticipants = n;
    this.renderMeta();
  }

  setRoomMeta(text) {
    this.roomMetaText = text;
    if (this.meta && text) this.meta.textContent = text;
  }

  renderMeta() {
    if (!this.meta) return;
    const peers = this.engine.getPeers();
    const total = peers.length + 1;
    if (this.roomMetaText) {
      this.meta.textContent = this.roomMetaText;
      return;
    }
    const label = this.role === 'guest' ? `Участников: ${total}` : `Участников: ${total} из ${this.maxParticipants}`;
    this.meta.textContent = label;
  }

  render() {
    if (!this.root) return;
    const self = this.engine.getSelf();
    const peers = this.engine.getPeers();
    const localScreen = this.engine.localScreenStream || null;

    const nextIds = new Set(['__self__', ...peers.map((p) => p.id)]);
    for (const [id, tile] of this.tiles) {
      if (!nextIds.has(id)) {
        tile.el.remove();
        this.tiles.delete(id);
      }
    }

    this.renderSelf(self, localScreen);

    for (const peer of peers) {
      this.renderPeer(peer);
    }

    if (this.emptyNote) {
      const alone = peers.length === 0;
      this.emptyNote.hidden = !alone;
      if (alone) {
        this.emptyNote.textContent = this.role === 'guest'
          ? 'Пока только вы. Ждём остальных участников…'
          : 'Пока только вы — отправьте ссылку друзьям, чтобы начать звонок.';
      }
    }
    this.renderMeta();
  }

  ensureTile(id) {
    let tile = this.tiles.get(id);
    if (tile) return tile;
    const nameEl = h('span', { class: 'tile__name' });
    const statusEl = h('span', { class: 'tile__status' });
    const eq = h('span', { class: 'tile__eq', 'aria-hidden': 'true' }, h('span'), h('span'), h('span'), h('span'));
    const avatar = h('span', { class: 'avatar avatar--lg', 'aria-hidden': 'true' });
    const tags = h('div', { class: 'tile__tags' });
    const top = h('div', { class: 'tile__top' }, tags);
    const volumePct = h('span', { class: 'volume__pct' });
    const range = h('input', {
      type: 'range',
      min: '0',
      max: '100',
      step: '1',
      value: '100',
      'aria-label': 'Громкость участника',
    });
    const volume = h(
      'div',
      { class: 'tile__volume' },
      h('div', { class: 'volume volume--stack' },
        h('div', { class: 'volume__row' },
          h('span', { class: 'volume__icon', 'aria-hidden': 'true' }, icon('volume')),
          h('span', { class: 'volume__label' }, 'Громкость'),
          volumePct,
        ),
        range,
      ),
    );
    const screenVolumePct = h('span', { class: 'volume__pct' });
    const screenRange = h('input', {
      type: 'range',
      min: '0',
      max: '100',
      step: '1',
      value: '100',
      'aria-label': 'Громкость звука экрана',
    });
    const screenVolume = h(
      'div',
      { class: 'tile__volume tile__volume--screen', hidden: '' },
      h('div', { class: 'volume volume--stack' },
        h('div', { class: 'volume__row' },
          h('span', { class: 'volume__icon', 'aria-hidden': 'true' }, icon('monitor')),
          h('span', { class: 'volume__label' }, 'Звук экрана'),
          screenVolumePct,
        ),
        screenRange,
      ),
    );
    const video = document.createElement('video');
    video.className = 'tile__video';
    video.autoplay = true;
    video.playsInline = true;
    video.muted = true; // remote audio goes through audio elements; self preview muted
    video.setAttribute('disablepictureinpicture', '');
    const fsBtn = h('button', { class: 'tile__fs-btn', type: 'button', title: 'На весь экран', 'aria-label': 'На весь экран', hidden: '' }, icon('maximize'));
    const screenBadge = h('span', { class: 'tile__screen-badge', hidden: '' }, 'Ваш экран');
    const media = h('div', { class: 'tile__media' }, video, screenBadge, fsBtn);
    media.hidden = true;
    const el = h(
      'article',
      { class: 'tile', role: 'listitem' },
      top,
      h('div', { class: 'tile__avatar-wrap' }, avatar, eq),
      media,
      h('div', { class: 'tile__info' }, nameEl, statusEl),
    );
    fsBtn.addEventListener('click', (e) => {
      e.preventDefault(); e.stopPropagation();
      this._toggleFullscreen(media);
    });
    media.addEventListener('dblclick', (e) => {
      if (e.target.closest('button,input') || el.classList.contains('tile--self')) return;
      e.preventDefault();
      this._toggleFullscreen(media);
    });
    tile = { id, el, nameEl, statusEl, avatar, tags, top, volume, range, volumePct, screenVolume, screenRange, screenVolumePct, key: '', video, fsBtn, media, screenBadge };
    this.tiles.set(id, tile);
    return tile;
  }

  renderSelf(self, localScreen = null) {
    const tile = this.ensureTile('__self__');
    tile.el.classList.add('tile--self');
    if (!tile.selfBound) {
      tile.selfBound = true;
      tile.el.tabIndex = 0;
      tile.el.setAttribute('role', 'button');
      tile.el.setAttribute('aria-label', 'Переключить микрофон');
      tile.el.addEventListener('click', (e) => {
        if (e.target.closest('button,input,a,[role="button"]') && e.target.closest('button,input,a,[role="button"]') !== tile.el) return;
        this.onToggleSelf?.();
      });
      tile.el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this.onToggleSelf?.(); }
      });
    }
    tile.el.classList.toggle('tile--speaking', !!self.speaking && !self.muted && !!self.hasMic);
    tile.el.classList.toggle('tile--muted', !self.hasMic || !!self.muted);
    tile.el.classList.remove('tile--connecting');
    tile.avatar.className = `avatar avatar--lg avatar--c${colorIndex(self.id || self.name)}`;
    const av = (typeof getAvatar === 'function' ? getAvatar() : '');
    if (av) {
      tile.el.setAttribute('aria-label', 'Переключить микрофон. Клик по аватару откроет фото на весь экран');
      tile.avatar.textContent = '';
      tile.avatar.classList.add('has-avatar');
      let img = tile.avatar.querySelector('img.avatar__photo');
      if (!img) {
        img = document.createElement('img');
        img.className = 'avatar__photo';
        img.alt = '';
        img.draggable = false;
        img.title = 'Открыть аватар на весь экран';
        img.addEventListener('click', (e) => {
          e.preventDefault(); e.stopPropagation();
          this._toggleFullscreen(img);
        });
        tile.avatar.appendChild(img);
      }
      if (img.getAttribute('src') !== av) img.setAttribute('src', av);
      tile.avatar.style.removeProperty('background-image');
      tile.avatar.style.removeProperty('background-size');
      tile.avatar.style.removeProperty('background-position');
    } else {
      tile.el.setAttribute('aria-label', 'Переключить микрофон');
      tile.avatar.classList.remove('has-avatar');
      const img = tile.avatar.querySelector('img.avatar__photo');
      if (img) img.remove();
      tile.avatar.style.removeProperty('background-image');
      tile.avatar.style.removeProperty('background-size');
      tile.avatar.style.removeProperty('background-position');
      tile.avatar.textContent = initials(self.name);
    }
    tile.nameEl.textContent = self.name || 'Вы';

    const sharing = !!self.screenSharing;
    const tagKey = `self|${self.isHost ? 'host' : 'guest'}|${!!self.hasMic}|${!!self.muted}|${sharing?'sh':''}`;
    if (tile.key !== tagKey || !tile.tags.querySelector('.tile__tag--self')) {
      tile.key = tagKey;
      tile.tags.replaceChildren();
      if (self.isHost) tile.tags.appendChild(h('span', { class: 'tile__tag tile__tag--host' }, 'Zisvit'));
      tile.tags.appendChild(h('span', { class: 'tile__tag tile__tag--self' }, 'Вы'));
      if (sharing) tile.tags.appendChild(h('span', { class: 'tile__tag tile__tag--live' }, icon('monitor'), 'Экран'));
      if (!self.hasMic) tile.tags.appendChild(h('span', { class: 'tile__tag tile__tag--warn' }, 'Наблюдатель'));
    }

    const statusKey = `${self.hasMic ? 'mic' : 'nom'}${self.muted ? 'm' : ''}${self.speaking ? 's' : ''}${sharing ? 'sh' : ''}`;
    if (tile.statusKey !== statusKey) {
      tile.statusKey = statusKey;
      tile.statusEl.replaceChildren();
      tile.statusEl.className = 'tile__status';
      if (sharing) {
        tile.statusEl.classList.add('tile__status--live');
        tile.statusEl.append(icon('monitor'), 'Вы показываете экран');
      } else if (!self.hasMic) {
        tile.statusEl.classList.add('tile__status--warn');
        tile.statusEl.append(icon('micOff'), 'Микрофон не подключён');
      } else if (self.muted) {
        tile.statusEl.classList.add('tile__status--muted');
        tile.statusEl.append(icon('micOff'), 'Микрофон выключен');
      } else if (self.speaking) {
        tile.statusEl.classList.add('tile__status--speak');
        tile.statusEl.append(icon('mic'), 'Говорит');
      } else {
        tile.statusEl.append('Микрофон включён');
      }
    }

    tile.volume.remove();
    if (tile.screenVolume) tile.screenVolume.hidden = true;
    if (tile.screenVolume && tile.screenVolume.isConnected) tile.screenVolume.remove();
    // No local video preview: showing your own capture while capturing the screen
    // creates an infinite screen-in-screen feedback loop (blurry/green recursion).
    // Sharing is indicated by the status line, the live tag and the share button.
    this._setTileVideo(tile, null, { muted: true, self: true });
    if (tile.screenBadge) tile.screenBadge.hidden = true;
    tile.fsBtn.hidden = true;
    this.selfNode = tile.el;
    this.placeTile(tile.el, 0);
  }

  renderPeer(peer) {
    const tile = this.ensureTile(peer.id);
    tile.el.classList.remove('tile--self');
    tile.el.classList.toggle('tile--host', !!peer.isHost);
    tile.el.classList.toggle('tile--speaking', !!peer.speaking && !peer.muted && peer.online !== false);
    tile.el.classList.toggle('tile--muted', !!peer.muted || peer.online === false);
    const connecting = peer.conn !== 'connected' && peer.online !== false;
    tile.el.classList.toggle('tile--connecting', connecting);

    tile.avatar.className = `avatar avatar--lg avatar--c${colorIndex(peer.id)}`;
    const av = typeof peer.avatar === 'string' ? peer.avatar : '';
    if (av) {
      tile.avatar.textContent = '';
      tile.avatar.classList.add('has-avatar');
      let img = tile.avatar.querySelector('img.avatar__photo');
      if (!img) {
        img = document.createElement('img');
        img.className = 'avatar__photo';
        img.alt = '';
        img.draggable = false;
        img.title = 'Открыть аватар на весь экран';
        img.addEventListener('click', (e) => {
          e.preventDefault(); e.stopPropagation();
          this._toggleFullscreen(img);
        });
        tile.avatar.appendChild(img);
      }
      if (img.getAttribute('src') !== av) img.setAttribute('src', av);
    } else {
      tile.avatar.classList.remove('has-avatar');
      const img = tile.avatar.querySelector('img.avatar__photo');
      if (img) img.remove();
      tile.avatar.textContent = initials(peer.name);
    }
    tile.nameEl.textContent = peer.name;

    const canKick = this.role === 'host' && !peer.isHost && typeof this.onKick === 'function';
    const sharing = !!peer.screen;
    const tagKey = `${peer.isHost ? 'h' : 'g'}${peer.muted ? 'm' : ''}${peer.online === false ? 'o' : ''}${canKick ? 'k' : ''}${sharing ? 's' : ''}`;
    if (tile.key !== tagKey) {
      tile.key = tagKey;
      tile.tags.replaceChildren();
      if (peer.isHost) tile.tags.appendChild(h('span', { class: 'tile__tag tile__tag--host' }, 'Zisvit'));
      if (sharing) tile.tags.appendChild(h('span', { class: 'tile__tag tile__tag--live' }, icon('monitor'), 'Экран'));
      if (peer.online === false) tile.tags.appendChild(h('span', { class: 'tile__tag tile__tag--warn' }, 'Не в сети'));
      else if (peer.muted) tile.tags.appendChild(h('span', { class: 'tile__tag' }, icon('micOff'), 'Тихо'));
      if (canKick) {
        tile.top.querySelector('.tile__kick')?.remove();
        tile.top.appendChild(h(
          'button',
          {
            class: 'btn btn--danger-ghost btn--sm tile__kick',
            type: 'button',
            'aria-label': `Исключить ${peer.name}`,
            onClick: () => {
              const ok = this.onKick(peer.id);
              if (ok) announce(`${peer.name} исключён из комнаты`);
            },
          },
          'Исключить',
        ));
      } else {
        tile.top.querySelector('.tile__kick')?.remove();
      }
    }

    let statusClass = 'tile__status';
    let statusIcon = null;
    let statusText = '';
    if (peer.online === false) {
      statusClass += ' tile__status--warn';
      statusIcon = 'clock';
      statusText = 'Нет на связи';
    } else if (peer.muted) {
      statusClass += ' tile__status--muted';
      statusIcon = 'micOff';
      statusText = 'Микрофон выключен';
    } else if (peer.speaking) {
      statusClass += ' tile__status--speak';
      statusIcon = 'mic';
      statusText = 'Говорит';
    } else if (peer.conn !== 'connected') {
      statusClass += ' tile__status--warn';
      statusIcon = 'activity';
      statusText = PEER_CONN_LABEL[peer.conn] || 'Соединение…';
    } else {
      statusText = 'В комнате';
    }
    const statusKey = `${statusClass}|${statusIcon || ''}|${statusText}`;
    if (tile.statusKey !== statusKey) {
      tile.statusKey = statusKey;
      tile.statusEl.className = statusClass;
      tile.statusEl.replaceChildren();
      if (statusIcon) tile.statusEl.appendChild(icon(statusIcon));
      tile.statusEl.append(statusText);
    }

    // volume control only for remote peers
    const pct = Math.round((peer.volume ?? 1) * 100);
    const volKey = `${pct}|${peer.id}`;
    if (tile.volKey !== volKey) {
      tile.volKey = volKey;
      tile.range.value = String(pct);
      tile.range.setAttribute('aria-label', `Громкость голоса: ${peer.name}`);
      tile.volumePct.textContent = `${pct}%`;
      if (!tile.range.dataset.bound) {
        tile.range.dataset.bound = '1';
        const apply = () => {
          const value = clamp(Number(tile.range.value) / 100, 0, 1);
          this.engine.setPeerVolume(peer.id, value);
          tile.volumePct.textContent = `${Math.round(value * 100)}%`;
        };
        tile.range.addEventListener('input', apply);
        tile.range.addEventListener('change', apply);
      }
    }
    if (!tile.volume.isConnected) tile.el.appendChild(tile.volume);

    // screen audio volume (separate) - shown when peer shares screen
    const sPct = Math.round((peer.screenVolume ?? 1) * 100);
    const showScreenVol = !!peer.screen;
    if (tile.screenVolume) {
      tile.screenVolume.hidden = !showScreenVol;
      if (showScreenVol) {
        const sKey = `${sPct}|${peer.id}`;
        if (tile.screenVolKey !== sKey) {
          tile.screenVolKey = sKey;
          tile.screenRange.value = String(sPct);
          tile.screenRange.setAttribute('aria-label', `Громкость звука экрана: ${peer.name}`);
          tile.screenVolumePct.textContent = `${sPct}%`;
          if (!tile.screenRange.dataset.bound) {
            tile.screenRange.dataset.bound = '1';
            const applyS = () => {
              const value = clamp(Number(tile.screenRange.value) / 100, 0, 1);
              this.engine.setPeerScreenVolume(peer.id, value);
              tile.screenVolumePct.textContent = `${Math.round(value * 100)}%`;
            };
            tile.screenRange.addEventListener('input', applyS);
            tile.screenRange.addEventListener('change', applyS);
          }
        }
        if (!tile.screenVolume.isConnected) tile.el.appendChild(tile.screenVolume);
      } else if (tile.screenVolume.isConnected) {
        tile.screenVolume.remove();
      }
    }

    const showVideo = !!(peer.screen && peer.hasVideo && peer.videoStream);
    this._setTileVideo(tile, showVideo ? peer.videoStream : null, { muted: false, self: false, label: `Экран: ${peer.name}` });
    if (tile.screenBadge) {
      tile.screenBadge.hidden = !showVideo;
      tile.screenBadge.textContent = `Экран: ${peer.name}`;
    }
    this.placeTile(tile.el, 1);
  }

  _setTileVideo(tile, stream, { muted = false, self = false, label = '' } = {}) {
    if (!tile || !tile.video || !tile.media) return;
    const has = !!(stream && stream.getVideoTracks && stream.getVideoTracks().some((t) => t.readyState !== 'ended'));
    tile.media.hidden = !has;
    tile.el.classList.toggle('tile--has-video', has);
    tile.video.muted = !!muted;
    tile.video.playsInline = true;
    tile.video.autoplay = true;
    if (label) tile.video.setAttribute('aria-label', label);
    if (has && !self) {
      if (tile.video.srcObject !== stream) tile.video.srcObject = stream;
      const p = tile.video.play?.();
      if (p && p.catch) p.catch(() => {});
      tile.fsBtn.hidden = false;
      tile.fsBtn.setAttribute('aria-label', label ? `На весь экран: ${label}` : 'На весь экран');
    } else {
      if (tile.video.srcObject) tile.video.srcObject = null;
      tile.fsBtn.hidden = true;
    }
  }

  placeTile(el, order) {
    if (!this.root) return;
    const children = [...this.root.children];
    const current = children.indexOf(el);
    if (order === 0) {
      if (current > 0) this.root.prepend(el);
      else if (current === -1) this.root.prepend(el);
      return;
    }
    if (current === -1) this.root.insertBefore(el, this.root.children[order] || null);
  }

  setPeerVolumeDisplay(peerId, volume) {
    const tile = this.tiles.get(peerId);
    if (!tile) return;
    const pct = Math.round(clamp(volume, 0, 1) * 100);
    tile.range.value = String(pct);
    tile.volumePct.textContent = `${pct}%`;
    tile.volKey = `${pct}|${peerId}`;
  }
}
