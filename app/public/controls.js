import { icon } from './shared.js';

export class MicControls {
  constructor(engine, { onAnnounce = null } = {}) {
    this.engine = engine;
    this.onAnnounce = onAnnounce || (() => {});
    this.micBtn = document.getElementById('micBtn');
    this.label = document.getElementById('micStateLabel');
    this.hint = document.getElementById('micStateHint');
    this.error = document.getElementById('micError');
    this.retryBtn = document.getElementById('retryMicBtn');
    this.noiseToggle = document.getElementById('noiseToggle');
    this.micIcon = this.micBtn ? this.micBtn.querySelector('svg') : null;

    if (this.micBtn) {
      this.micBtn.addEventListener('click', () => { this.onMicClick(); });
    }
    if (this.retryBtn) {
      this.retryBtn.addEventListener('click', () => { this.onRetryClick(); });
    }
    if (this.noiseToggle) {
      this.noiseToggle.addEventListener('change', () => {
        const enabled = !!this.noiseToggle.checked;
        this.engine.setNoiseSuppression(enabled);
        this.onAnnounce(enabled ? 'Шумоподавление включено' : 'Шумоподавление выключено');
      });
    }
  }

  onMicClick() {
    const self = this.engine.getSelf();
    if (!self.hasMic) {
      this.request();
      return;
    }
    this.engine.toggleMute();
    const after = this.engine.getSelf();
    this.onAnnounce(after.muted ? 'Микрофон выключен' : 'Микрофон включён');
  }

  onRetryClick() {
    this.request();
  }

  async request() {
    const ok = await this.engine.enableMicrophone();
    if (ok) this.onAnnounce('Микрофон включён');
    this.render(this.engine.getSelf());
  }

  setIcon(name) {
    if (!this.micBtn) return;
    if (!this.micIcon || this.micIcon.dataset.icon !== name) {
      const svg = icon(name, 'icon icon--mic');
      svg.dataset.icon = name;
      if (this.micIcon) this.micIcon.replaceWith(svg);
      else this.micBtn.prepend(svg);
      this.micIcon = svg;
    }
  }

  render(self) {
    const requesting = !!self.requestingMic;
    const hasMic = !!self.hasMic;
    const muted = !!self.muted;

    if (this.noiseToggle) this.noiseToggle.checked = !!self.noiseSuppression;

    this.setIcon(hasMic && !muted ? 'mic' : 'micOff');

    if (this.micBtn) {
      this.micBtn.disabled = requesting;
      this.micBtn.setAttribute('aria-pressed', String(!hasMic || muted));
      this.micBtn.setAttribute('aria-label', hasMic && !muted ? 'Выключить микрофон' : 'Включить микрофон');
      this.micBtn.dataset.state = requesting ? 'requesting' : hasMic ? (muted ? 'muted' : 'on') : 'off';
    }

    if (this.label) {
      if (requesting) this.label.textContent = 'Запрашиваем микрофон…';
      else if (hasMic) this.label.textContent = muted ? 'Микрофон выключен' : 'Микрофон включён';
      else this.label.textContent = 'Микрофон не подключён';
    }

    if (this.hint) {
      // Keep UI compact: no extra hint text.
      this.hint.textContent = '';
      this.hint.hidden = true;
    }

    if (this.error) {
      const show = !hasMic && !requesting && !!self.micError;
      this.error.hidden = !show;
      if (show) this.error.textContent = self.micError;
      else this.error.textContent = '';
    }

    if (this.retryBtn) {
      this.retryBtn.hidden = hasMic || requesting;
      this.retryBtn.disabled = requesting;
      this.retryBtn.textContent = self.micError ? 'Попробовать снова' : 'Включить микрофон';
    }
  }
}
