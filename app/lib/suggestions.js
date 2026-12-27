import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export class SuggestionsStore {
  constructor({ config, logger }) {
    this.logger = logger;
    const base = config.stateFile ? path.dirname(path.resolve(config.stateFile)) : process.cwd();
    this.file = path.join(base, 'suggestions.json');
    this.items = [];
    this._load();
  }

  _load() {
    try {
      if (!fs.existsSync(this.file)) return;
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      this.items = Array.isArray(raw?.items) ? raw.items.filter((x) => x && typeof x.text === 'string').slice(-500) : [];
    } catch (err) {
      this.logger?.error?.(`suggestions load failed: ${err.message}`);
      this.items = [];
    }
  }

  _save() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify({ items: this.items.slice(-500) }, null, 2));
      fs.renameSync(tmp, this.file);
    } catch (err) {
      this.logger?.error?.(`suggestions save failed: ${err.message}`);
    }
  }

  list({ limit = 200 } = {}) {
    return this.items.slice(-limit).reverse();
  }

  add({ text, name = '', contact = '', ua = '' }) {
    const clean = String(text || '').trim().slice(0, 1000);
    if (clean.length < 3) {
      const err = new Error('Предложение слишком короткое');
      err.code = 'INVALID';
      throw err;
    }
    const item = {
      id: randomUUID(),
      text: clean,
      name: String(name || '').trim().slice(0, 60),
      contact: String(contact || '').trim().slice(0, 80),
      ua: String(ua || '').trim().slice(0, 180),
      at: Date.now(),
    };
    this.items.push(item);
    if (this.items.length > 500) this.items = this.items.slice(-500);
    this._save();
    return item;
  }

  remove(id) {
    const before = this.items.length;
    this.items = this.items.filter((x) => x.id !== id);
    if (this.items.length !== before) this._save();
    return before !== this.items.length;
  }

  clear() {
    this.items = [];
    this._save();
  }
}
