export const BASE = document.documentElement.dataset.base || '';

// Cross-browser: replaceChildren is missing in older Safari/Firefox ESR.
if (typeof Element !== 'undefined' && !Element.prototype.replaceChildren) {
  Element.prototype.replaceChildren = function replaceChildren(...nodes) {
    while (this.firstChild) this.removeChild(this.firstChild);
    this.append(...nodes);
  };
  if (typeof DocumentFragment !== 'undefined' && !DocumentFragment.prototype.replaceChildren) {
    DocumentFragment.prototype.replaceChildren = Element.prototype.replaceChildren;
  }
}

// Cross-browser: replaceChildren (Safari < 14 / old browsers)
if (!Element.prototype.replaceChildren) {
  Element.prototype.replaceChildren = function (...nodes) {
    while (this.lastChild) this.removeChild(this.lastChild);
    this.append(...nodes);
  };
  if (typeof DocumentFragment !== 'undefined' && !DocumentFragment.prototype.replaceChildren) {
    DocumentFragment.prototype.replaceChildren = function (...nodes) {
      while (this.lastChild) this.removeChild(this.lastChild);
      this.append(...nodes);
    };
  }
}


export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

// Cross-browser: <dialog> fallback (very old browsers)
if (typeof HTMLDialogElement !== 'undefined') {
  if (!HTMLDialogElement.prototype.showModal) {
    HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  }
  if (!HTMLDialogElement.prototype.close) {
    HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); this.dispatchEvent(new Event('close')); };
  }
}

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, Number(value) || 0));
}

function appendChild(node, child) {
  if (child == null || child === false || child === true) return;
  if (Array.isArray(child)) {
    for (const item of child) appendChild(node, item);
    return;
  }
  if (child instanceof Node) {
    node.appendChild(child);
    return;
  }
  node.appendChild(document.createTextNode(String(child)));
}

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value == null || value === false) continue;
    if (key === 'class') el.className = value;
    else if (key === 'text') el.textContent = value;
    else if (key === 'dataset') {
      for (const [dataKey, dataValue] of Object.entries(value)) {
        if (dataValue != null) el.dataset[dataKey] = dataValue;
      }
    } else if (key === 'value') el.value = value;
    else if (key === 'checked') el.checked = Boolean(value);
    else if (key.startsWith('on') && typeof value === 'function') {
      el.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (key === 'style' && typeof value === 'object') {
      Object.assign(el.style, value);
    } else if (key === 'style' && typeof value === 'string') {
      // Avoid setAttribute('style', ...) which breaks strict CSP.
      value.split(';').forEach((part) => {
        const i = part.indexOf(':');
        if (i < 0) return;
        const prop = part.slice(0, i).trim();
        const val = part.slice(i + 1).trim();
        if (!prop) return;
        const jsProp = prop.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
        try { el.style[jsProp] = val; } catch {}
      });
    } else if (value === true) {
      el.setAttribute(key, '');
    } else {
      el.setAttribute(key, String(value));
    }
  }
  for (const child of children) appendChild(el, child);
  return el;
}

const ICONS = {
  wave: '<path d="M2 10v4"/><path d="M6 6v12"/><path d="M10 3v18"/><path d="M14 8v8"/><path d="M18 5v14"/><path d="M22 10v4"/>',
  mic: '<path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><path d="M12 19v3"/>',
  micOff: '<path d="M9 9v3a3 3 0 0 0 5.12 2.12"/><path d="M15 9.34V5a3 3 0 0 0-5.68-1.33"/><path d="M17 16.95A7 7 0 0 1 5 12v-2"/><path d="M19 10v2a7 7 0 0 1-.11 1.23"/><path d="M12 19v3"/><path d="m2 2 20 20"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  userMinus: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><line x1="22" x2="16" y1="11" y2="11"/>',
  copy: '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  phoneOff: '<path d="M10.68 13.31a16 16 0 0 0 3.41 2.6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7 2 2 0 0 1 1.72 2v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.42 19.42 0 0 1-3.33-2.67m-2.67-3.34a19.79 19.79 0 0 1-3.07-8.63A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91"/><path d="m2 2 20 20"/>',
  volume: '<path d="M11 5 6 9H2v6h4l5 4V5Z"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/>',
  shield: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  activity: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" x2="9" y1="12" y2="12"/>',
  arrowRight: '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
  refresh: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
  clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
  lock: '<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  maximize: '<path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/>',
  monitor: '<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8"/><path d="M12 17v4"/>',
  paperclip: '<path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/>',
};

export function icon(name, className = 'icon') {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.setAttribute('class', className);
  svg.innerHTML = ICONS[name] || ICONS.wave;
  return svg;
}

export function initials(name) {
  const text = String(name || '').trim();
  if (!text) return '?';
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 1) return [...words[0]].slice(0, 2).join('').toUpperCase();
  return ([...words[0]][0] + [...words[1]][0]).toUpperCase();
}

export function colorIndex(seed) {
  let hash = 0;
  for (const ch of String(seed || 'x')) hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
  return hash % 5;
}

export async function api(path, options = {}) {
  const opts = { credentials: 'same-origin', ...options };
  if (opts.body && typeof opts.body !== 'string') {
    opts.body = JSON.stringify(opts.body);
    opts.headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  }
  const res = await fetch(BASE + path, opts);
  let data = null;
  try { data = await res.json(); } catch { /* non-json response */ }
  return { res, data };
}

export async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* fall through to legacy copy */ }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.className = 'sr-only';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

export function wsUrl() {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${location.host}${BASE}/ws`;
}

export function setStatus(el, tone, label) {
  if (!el) return;
  el.dataset.tone = tone;
  el.classList.remove('status-pill--live', 'status-pill--warn', 'status-pill--offline', 'status-pill--connecting');
  el.classList.add(`status-pill--${tone}`);
  const text = el.querySelector('.status-pill__text');
  if (text) text.textContent = label;
  else el.textContent = label;
  el.setAttribute('aria-label', label);
}

export function announce(message) {
  const live = document.getElementById('liveRegion');
  if (!live) return;
  live.textContent = '';
  window.setTimeout(() => { live.textContent = message; }, 30);
}

export function toast(message, tone = 'info') {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = message;
  el.dataset.tone = tone;
  el.hidden = false;
  el.classList.add('toast--visible');
  window.clearTimeout(toast._timer);
  toast._timer = window.setTimeout(() => {
    el.classList.remove('toast--visible');
    window.setTimeout(() => { el.hidden = true; }, 220);
  }, 3600);
}

export function loadNoisePref() {
  try {
    const raw = localStorage.getItem('sozvon.noise');
    return raw === null ? true : raw === '1';
  } catch { return true; }
}

export function saveNoisePref(enabled) {
  try { localStorage.setItem('sozvon.noise', enabled ? '1' : '0'); } catch { /* storage unavailable */ }
}

const ICE_POLICY_KEY = 'sozvon.icePolicy';
export function getIcePolicyPref() {
  try { return localStorage.getItem(ICE_POLICY_KEY) === 'relay' ? 'relay' : 'all'; } catch { return 'all'; }
}
export function setIcePolicyPref(v) {
  try { localStorage.setItem(ICE_POLICY_KEY, v === 'relay' ? 'relay' : 'all'); } catch {}
}


const LITE_KEY = 'sozvon.lite';
export function isLiteMode() {
  try { return localStorage.getItem(LITE_KEY) === '1'; } catch { return false; }
}
export function applyLiteMode(enabled = isLiteMode()) {
  const on = !!enabled;
  document.documentElement.dataset.lite = on ? '1' : '0';
  document.body?.classList.toggle('lite-mode', on);
  return on;
}
export function setLiteMode(enabled) {
  const on = !!enabled;
  try { localStorage.setItem(LITE_KEY, on ? '1' : '0'); } catch {}
  applyLiteMode(on);
  return on;
}

const PALETTE_KEY = 'sozvon.palette';
const SNOW_KEY = 'sozvon.snowCaps';
const BIGTEXT_KEY = 'sozvon.bigText';
export function getSeason(date = new Date()) {
  const m = date.getMonth(); // 0=Jan
  if (m >= 2 && m <= 4) return 'spring';
  if (m >= 5 && m <= 7) return 'summer';
  if (m >= 8 && m <= 10) return 'autumn';
  return 'winter';
}
export function applySeason(season = getSeason()) {
  const s = ['spring','summer','autumn','winter'].includes(season) ? season : 'winter';
  document.documentElement.dataset.season = s;
  return s;
}
try { applySeason(); } catch {}
export function getSnowCapsEnabled(){ try { return localStorage.getItem(SNOW_KEY) !== '0'; } catch { return true; } }
export function setSnowCapsEnabled(v){ const on=!!v; try{localStorage.setItem(SNOW_KEY,on?'1':'0');}catch{} applySnowCapsEnabled(on); return on; }
export function applySnowCapsEnabled(on=getSnowCapsEnabled()){ document.documentElement.dataset.snow = on ? '1' : '0'; return on; }
export function getBigText(){ try { return localStorage.getItem(BIGTEXT_KEY) === '1'; } catch { return false; } }
export function setBigText(v){ const on=!!v; try{localStorage.setItem(BIGTEXT_KEY,on?'1':'0');}catch{} applyBigText(on); return on; }
export function applyBigText(on=getBigText()){ document.documentElement.dataset.bigtext = on ? '1':'0'; return on; }
const ACCENT_KEY = 'sozvon.accent';
function hexToRgb(hex){
  const m = String(hex||'').trim().match(/^#?([0-9a-f]{6})$/i);
  if(!m) return null;
  const v = parseInt(m[1],16);
  return { r:(v>>16)&255, g:(v>>8)&255, b:v&255 };
}
function rgbToHex({r,g,b}){ return '#'+[r,g,b].map(x=>clamp(Math.round(x),0,255).toString(16).padStart(2,'0')).join(''); }
function mix(a,b,t){ return { r:a.r+(b.r-a.r)*t, g:a.g+(b.g-a.g)*t, b:a.b+(b.b-a.b)*t }; }
function rgba({r,g,b},a){ return `rgba(${Math.round(r)},${Math.round(g)},${Math.round(b)},${a})`; }
function lum({r,g,b}){ return (0.2126*r+0.7152*g+0.0722*b)/255; }
export function getCustomAccent(){
  try { const v = localStorage.getItem(ACCENT_KEY) || ''; return /^#[0-9a-f]{6}$/i.test(v) ? v : '#7bc8ff'; } catch { return '#7bc8ff'; }
}
export function applyCustomAccent(hex = getCustomAccent()){
  const root = document.documentElement;
  const rgb = hexToRgb(hex) || hexToRgb('#7bc8ff');
  if (!rgb) return '#7bc8ff';
  const dark = {r:6,g:6,b:6};
  const light = {r:247,g:247,b:247};
  const isLight = lum(rgb) > 0.72;
  const bg = mix(dark, rgb, 0.08);
  const bg2 = mix(dark, rgb, 0.11);
  const surface = mix(dark, rgb, 0.14);
  const surface2 = mix(dark, rgb, 0.18);
  const surface3 = mix(dark, rgb, 0.22);
  const text = mix(light, rgb, 0.08);
  const textSoft = mix({r:212,g:212,b:212}, rgb, 0.10);
  const muted = mix({r:163,g:163,b:163}, rgb, 0.10);
  root.style.setProperty('--accent', rgbToHex(rgb));
  root.style.setProperty('--accent-2', rgbToHex(mix(rgb, light, 0.28)));
  root.style.setProperty('--accent-3', rgbToHex(mix(rgb, dark, 0.25)));
  root.style.setProperty('--accent-soft', rgba(rgb, 0.16));
  root.style.setProperty('--line', rgba(rgb, 0.20));
  root.style.setProperty('--line-strong', rgba(rgb, 0.34));
  root.style.setProperty('--bg', rgbToHex(bg));
  root.style.setProperty('--bg-2', rgbToHex(bg2));
  root.style.setProperty('--bg-elev', rgba(surface, 0.94));
  root.style.setProperty('--bg-elev-2', rgba(surface2, 0.96));
  root.style.setProperty('--surface', rgbToHex(surface));
  root.style.setProperty('--surface-2', rgbToHex(surface2));
  root.style.setProperty('--surface-3', rgbToHex(surface3));
  root.style.setProperty('--text', rgbToHex(text));
  root.style.setProperty('--text-soft', rgbToHex(textSoft));
  root.style.setProperty('--muted', rgbToHex(muted));
  root.style.setProperty('--shadow', isLight ? '0 18px 40px rgba(0,0,0,0.20)' : '0 18px 40px rgba(0,0,0,0.35)');
  return rgbToHex(rgb);
}
export function clearCustomAccentVars(){
  const root = document.documentElement;
  ['--accent','--accent-2','--accent-3','--accent-soft','--line','--line-strong','--bg','--bg-2','--bg-elev','--bg-elev-2','--surface','--surface-2','--surface-3','--text','--text-soft','--muted','--shadow'].forEach((k)=>root.style.removeProperty(k));
}
export function getPalette() {
  try { return localStorage.getItem(PALETTE_KEY) || 'graphite'; } catch { return 'graphite'; }
}
export function applyPalette(name = getPalette()) {
  const p = name || 'graphite';
  document.documentElement.dataset.palette = p;
  if (p === 'custom') applyCustomAccent(getCustomAccent());
  else clearCustomAccentVars();
  return p;
}
export function setPalette(name) {
  const p = name || 'graphite';
  try { localStorage.setItem(PALETTE_KEY, p); } catch {}
  return applyPalette(p);
}
export function setCustomAccent(hex){
  const v = (hex && /^#[0-9a-f]{6}$/i.test(hex)) ? hex : '#7bc8ff';
  try { localStorage.setItem(ACCENT_KEY, v); localStorage.setItem(PALETTE_KEY, 'custom'); } catch {}
  applyPalette('custom');
  return v;
}

const BG_KEY = 'sozvon.bg';
const RANDOM_BG_PRESETS = [
  { type: 'default', value: '' },
  { type: 'gradient', value: 'radial-gradient(1100px 620px at 18% 12%, rgba(120,255,214,.20), transparent 62%), radial-gradient(900px 560px at 82% 22%, rgba(120,170,255,.20), transparent 64%), radial-gradient(700px 460px at 55% 78%, rgba(255,140,210,.12), transparent 66%), radial-gradient(900px 520px at 50% 110%, rgba(40,120,110,.14), transparent 70%), linear-gradient(180deg,#07131a 0%,#061015 38%,#04070b 100%)' },
  { type: 'gradient', value: 'radial-gradient(1100px 640px at 18% 10%, rgba(255,176,110,.26), transparent 62%), radial-gradient(900px 560px at 82% 24%, rgba(255,110,150,.18), transparent 64%), radial-gradient(800px 500px at 55% 82%, rgba(120,70,180,.14), transparent 68%), radial-gradient(900px 520px at 50% 115%, rgba(90,35,50,.18), transparent 72%), linear-gradient(180deg,#1b1016 0%,#120b12 42%,#070608 100%)' },
  { type: 'gradient', value: 'radial-gradient(900px 520px at 20% 20%, rgba(120,160,255,.18), transparent 62%), radial-gradient(900px 560px at 78% 72%, rgba(180,120,255,.16), transparent 64%), radial-gradient(700px 420px at 70% 18%, rgba(90,220,255,.08), transparent 66%), radial-gradient(1px 1px at 12% 28%, rgba(255,255,255,.9), transparent 60%), radial-gradient(1px 1px at 72% 18%, rgba(255,255,255,.75), transparent 60%), radial-gradient(1px 1px at 84% 62%, rgba(255,255,255,.7), transparent 60%), radial-gradient(1px 1px at 34% 76%, rgba(255,255,255,.65), transparent 60%), linear-gradient(180deg,#050814 0%,#03040c 45%,#010208 100%)' },
];
let _sessionRandomBg = null;
function pickRandomBackground() {
  if (!_sessionRandomBg) _sessionRandomBg = RANDOM_BG_PRESETS[Math.floor(Math.random() * RANDOM_BG_PRESETS.length)];
  return _sessionRandomBg;
}
function hasStoredBackground() {
  try { return localStorage.getItem(BG_KEY) != null; } catch { return false; }
}
export function getBackground() {
  try {
    const rawStr = localStorage.getItem(BG_KEY);
    if (rawStr == null) return { ...pickRandomBackground(), __random: true };
    const raw = JSON.parse(rawStr || '{}');
    const type = raw && typeof raw.type === 'string' ? raw.type : 'default';
    const value = raw && typeof raw.value === 'string' ? raw.value : '';
    return { type, value };
  } catch { return { ...pickRandomBackground(), __random: true }; }
}
function isGuestPage() {
  try { return !!document.body?.classList?.contains('page--guest'); } catch { return false; }
}
export function applyBackground(bg = getBackground()) {
  let b = bg && typeof bg === 'object' ? bg : { type: 'default', value: '' };
  // If background not explicitly set, pick a random preset on each load (not persisted).
  if (b.__random || (!hasStoredBackground() && (!b.type || b.type === 'default') && !b.value)) {
    b = pickRandomBackground();
  }
  const root = document.documentElement;
  const body = document.body;
  const type = (b.type === 'color' || b.type === 'image' || b.type === 'gradient') ? b.type : 'default';
  root.dataset.bg = type;
  root.style.removeProperty('--custom-bg-image');
  root.style.removeProperty('--custom-bg-color');
  body?.style.removeProperty('background-image');
  body?.style.removeProperty('background-color');
  body?.style.removeProperty('background-size');
  body?.style.removeProperty('background-position');
  body?.style.removeProperty('background-attachment');
  body?.style.removeProperty('background-repeat');
  const sky = document.querySelector('.bg-scene__sky');
  sky?.style.removeProperty('background-image');
  sky?.style.removeProperty('background-size');
  sky?.style.removeProperty('background-position');
  if (type === 'color' && b.value) {
    root.style.setProperty('--custom-bg-color', b.value);
    body?.style.setProperty('background-color', b.value, 'important');
    body?.style.setProperty('background-image', 'none', 'important');
  } else if (type === 'image' && b.value) {
    const safe = b.value.replace(/"/g, '');
    root.style.setProperty('--custom-bg-image', `url("${safe}")`);
    body?.style.setProperty('background-image', `linear-gradient(rgba(0,0,0,.38), rgba(0,0,0,.52)), url("${safe}")`, 'important');
    body?.style.setProperty('background-size', 'cover', 'important');
    body?.style.setProperty('background-position', 'center', 'important');
    body?.style.setProperty('background-attachment', 'fixed', 'important');
  } else if (type === 'gradient' && b.value) {
    // Keep scene layers visible/animated; apply preset gradient to sky layer.
    body?.style.setProperty('background-image', b.value, 'important');
    body?.style.setProperty('background-size', 'cover', 'important');
    body?.style.setProperty('background-attachment', 'fixed', 'important');
    if (sky) {
      sky.style.setProperty('background-image', b.value, 'important');
      sky.style.setProperty('background-size', 'cover', 'important');
      sky.style.setProperty('background-position', 'center', 'important');
    }
  }
  return { type, value: b.value || '' };
}
export function setBackground(bg) {
  const cur = getBackground();
  const next = { ...cur, ...(bg || {}) };
  if (!['default','color','image','gradient'].includes(next.type)) next.type = 'default';
  if (typeof next.value !== 'string') next.value = '';
  if ((next.type === 'image' || next.type === 'gradient') && next.value.length > 700000) next.value = cur.value;
  try { localStorage.setItem(BG_KEY, JSON.stringify(next)); } catch {}
  return applyBackground(next);
}

const PROFILE_KEY = 'sozvon.profile';
export function getProfile() {
  try {
    const raw = JSON.parse(localStorage.getItem(PROFILE_KEY) || '{}');
    return {
      name: typeof raw.name === 'string' ? raw.name.trim().replace(/\s+/g,' ').slice(0, 32) : '',
      avatar: typeof raw.avatar === 'string' && raw.avatar.startsWith('data:image/') ? raw.avatar : '',
    };
  } catch { return { name: '', avatar: '' }; }
}
export function setProfile(patch) {
  const cur = getProfile();
  const next = { ...cur, ...(patch || {}) };
  next.name = typeof next.name === 'string' ? next.name.trim().replace(/\s+/g,' ').slice(0, 32) : cur.name;
  if (typeof next.avatar !== 'string') next.avatar = cur.avatar;
  if (next.avatar && !next.avatar.startsWith('data:image/')) next.avatar = cur.avatar;
  if (next.avatar.length > 350000) next.avatar = cur.avatar; // keep localStorage safe
  try { localStorage.setItem(PROFILE_KEY, JSON.stringify(next)); } catch {}
  return next;
}
export function getSavedName() { return getProfile().name; }
export function setSavedName(name) { return setProfile({ name }).name; }
export function getAvatar() { return getProfile().avatar; }


export function formatDuration(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function bindNetworkBanner() {
  const banner = document.getElementById('netBanner');
  if (!banner) return;
  const update = () => { banner.hidden = navigator.onLine !== false; };
  window.addEventListener('online', update);
  window.addEventListener('offline', update);
  update();
}

export function initMotion() {
  const lite = applyLiteMode();
  const reduce = lite || (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const selectors = [
    '.topbar', '.hero__text', '.hero__aside > *', '.dash-grid > *',
    '.room-card', '.sidebar > *', '.card--auth', '.card--waiting', '.card--ended',
    '.auth-card', '.panel', '.info-card'
  ];
  const nodes = Array.from(document.querySelectorAll(selectors.join(',')))
    .filter((el, i, arr) => arr.indexOf(el) === i && !el.classList.contains('reveal'));
  nodes.forEach((el, i) => {
    el.classList.add('reveal');
    el.style.setProperty('--reveal-delay', `${Math.min(i * 55, 420)}ms`);
  });
  if (reduce) {
    nodes.forEach((el) => el.classList.add('is-visible'));
    return;
  }
  requestAnimationFrame(() => {
    nodes.forEach((el) => el.classList.add('is-visible'));
  });
}

// --- E2E chat crypto (AES-GCM 256, key in URL fragment #k=...) ---
const CHAT_KEY_STORE = 'sozvon.chat.key';

export function b64urlEncode(bytes) {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function b64urlDecode(str) {
  const b64 = String(str || '').replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(String(str || '').length / 4) * 4, '=');
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function generateChatKey() {
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', key));
  return { key, raw: b64urlEncode(raw) };
}

export async function importChatKey(rawStr) {
  const bytes = b64urlDecode(rawStr);
  return crypto.subtle.importKey('raw', bytes, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export function getChatKeyFromLocation() {
  try {
    const hash = new URLSearchParams((location.hash || '').slice(1));
    return hash.get('k') || '';
  } catch { return ''; }
}

export function rememberChatKey(raw) {
  try { if (raw) sessionStorage.setItem(CHAT_KEY_STORE, raw); } catch {}
}

export function recallChatKey() {
  try { return sessionStorage.getItem(CHAT_KEY_STORE) || ''; } catch { return ''; }
}

export function clearRememberedChatKey() {
  try { sessionStorage.removeItem(CHAT_KEY_STORE); } catch {}
}

export async function encryptChat(key, text) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const enc = new TextEncoder().encode(String(text));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc));
  return JSON.stringify({ v: 1, n: b64urlEncode(iv), c: b64urlEncode(ct) });
}

export async function decryptChat(key, payload) {
  const obj = JSON.parse(String(payload || ''));
  if (!obj || obj.v !== 1 || typeof obj.n !== 'string' || typeof obj.c !== 'string') throw new Error('bad-e2e');
  const iv = b64urlDecode(obj.n);
  const ct = b64urlDecode(obj.c);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
  return new TextDecoder().decode(pt);
}

export function withChatKey(url, rawKey) {
  if (!rawKey) return url;
  const u = new URL(url, location.origin);
  u.hash = 'k=' + encodeURIComponent(rawKey);
  return u.toString();
}

export function isE2EPayload(text) {
  if (typeof text !== 'string' || !text.startsWith('{')) return false;
  try { const o = JSON.parse(text); return o && o.v === 1 && typeof o.c === 'string' && typeof o.n === 'string'; } catch { return false; }
}

export function initSeasonalDecor() {
  if (document.querySelector('.bg-scene')) return;
  const lite = isLiteMode();
  const reduce = lite || (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  if (lite) {
    document.documentElement.dataset.lite = '1';
    return; // no decorative DOM in lite mode
  }
  const scene = document.createElement('div');
  scene.className = 'bg-scene';
  scene.setAttribute('aria-hidden', 'true');
  scene.innerHTML = ''
    + '<div class="bg-scene__sky"></div>'
    + '<div class="bg-scene__stars" id="bgStars"></div>'
    + '<div class="bg-scene__aurora"></div>'
    + '<div class="bg-scene__glow bg-scene__glow--a"></div>'
    + '<div class="bg-scene__glow bg-scene__glow--b"></div>'
    + '<div class="bg-scene__orbs"><span></span><span></span><span></span><span></span><span></span></div>'
    + '<div class="bg-scene__horizon"></div>'
    + '<div class="bg-scene__noise"></div>'
    + '<div class="bg-scene__snow" id="bgSnow"></div>';
  document.body.prepend(scene);

  const stars = scene.querySelector('#bgStars');
  const starCount = reduce ? 0 : (window.innerWidth < 700 ? 18 : 30);
  for (let i = 0; i < starCount; i++) {
    const s = document.createElement('span');
    s.className = 'bg-star';
    const size = 1 + Math.random() * 2.6;
    s.style.left = (Math.random() * 100).toFixed(2) + '%';
    s.style.top = (Math.random() * 62).toFixed(2) + '%';
    s.style.width = size.toFixed(2) + 'px';
    s.style.height = size.toFixed(2) + 'px';
    s.style.setProperty('--tw', (2.8 + Math.random() * 4.5).toFixed(2) + 's');
    s.style.setProperty('--td', (-Math.random() * 5).toFixed(2) + 's');
    s.style.opacity = (0.25 + Math.random() * 0.75).toFixed(2);
    stars.appendChild(s);
  }

  const garland = document.createElement('div');
  garland.className = 'garland';
  garland.setAttribute('aria-label', 'Гирлянда (можно нажимать на лампочки)');
  const count = window.innerWidth < 700 ? 18 : 34;
  const colors = ['#ffd36a','#ff8a8a','#8fd3ff','#9dffb0','#ffb3f0','#fff3a3'];
  for (let i = 0; i < count; i++) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'garland__bulb';
    const hang = 6 + Math.sin(i * 0.55) * 7 + Math.sin(i * 1.3) * 2.5;
    const rot = Math.sin(i * 0.8) * 7;
    b.style.setProperty('--bulb-color', colors[i % colors.length]);
    b.style.setProperty('--hang', hang.toFixed(1) + 'px');
    b.style.setProperty('--rot', rot.toFixed(1) + 'deg');
    b.style.animationDelay = (Math.random() * 2.5).toFixed(2) + 's';
    b.innerHTML = '<span class="garland__wire"></span><span class="garland__cap"></span><span class="garland__glass"></span><span class="garland__glow"></span>';
    b.title = 'Лампочка: нажми, чтобы снять/починить';
    garland.appendChild(b);
  }
  document.body.appendChild(garland);

  // Interactive garland: take bulb apart -> robot repairs it
  let robotBusy = false;
  const ensureRobot = () => {
    let r = garland.querySelector('.garland-robot');
    if (!r) {
      r = document.createElement('div');
      r.className = 'garland-robot';
      r.setAttribute('aria-hidden', 'true');
      r.innerHTML = ''
        + '<span class="garland-robot__shadow"></span>'
        + '<span class="garland-robot__antenna"><span class="garland-robot__antenna-tip"></span></span>'
        + '<span class="garland-robot__head">'
        +   '<span class="garland-robot__visor">'
        +     '<span class="garland-robot__eye"></span><span class="garland-robot__eye"></span>'
        +   '</span>'
        +   '<span class="garland-robot__mouth"></span>'
        + '</span>'
        + '<span class="garland-robot__neck"></span>'
        + '<span class="garland-robot__body">'
        +   '<span class="garland-robot__bolt garland-robot__bolt--tl"></span>'
        +   '<span class="garland-robot__bolt garland-robot__bolt--tr"></span>'
        +   '<span class="garland-robot__bolt garland-robot__bolt--bl"></span>'
        +   '<span class="garland-robot__bolt garland-robot__bolt--br"></span>'
        +   '<span class="garland-robot__panel">'
        +     '<span class="garland-robot__panel-light"></span>'
        +     '<span class="garland-robot__panel-bars"><i></i><i></i><i></i></span>'
        +   '</span>'
        + '</span>'
        + '<span class="garland-robot__arm garland-robot__arm--left"><span class="garland-robot__claw"><span class="garland-robot__spare"></span></span></span>'
        + '<span class="garland-robot__arm garland-robot__arm--right"><span class="garland-robot__tool"><span class="garland-robot__tool-head"></span></span></span>'
        + '<span class="garland-robot__tracks"><span class="garland-robot__wheel"></span><span class="garland-robot__wheel"></span><span class="garland-robot__wheel"></span></span>'
        + '<span class="garland-robot__speech">чиню…</span>';
      garland.appendChild(r);
    }
    return r;
  };
  const spawnSparks = (robot) => {
    const host = robot.querySelector('.garland-robot__tool-head') || robot;
    const n = 7;
    for (let i = 0; i < n; i++) {
      const s = document.createElement('span');
      s.className = 'garland-robot__spark';
      const a = (Math.random() * Math.PI * 1.2) - Math.PI * 0.1;
      const dist = 10 + Math.random() * 18;
      s.style.setProperty('--sx', Math.cos(a) * dist + 'px');
      s.style.setProperty('--sy', (-8 - Math.random() * 18) + 'px');
      s.style.setProperty('--sd', (220 + Math.random() * 260) + 'ms');
      host.appendChild(s);
      s.addEventListener('animationend', () => s.remove(), { once: true });
    }
  };
  const repairBulb = async (bulb) => {
    if (!bulb || !bulb.classList.contains('is-broken') || robotBusy) return;
    robotBusy = true;
    const robot = ensureRobot();
    const g = garland.getBoundingClientRect();
    const b = bulb.getBoundingClientRect();
    const targetX = Math.max(24, Math.min(g.width - 56, b.left - g.left + b.width / 2 - 8));
    robot.className = 'garland-robot is-active';
    robot.style.transition = 'none';
    robot.style.opacity = '0';
    robot.style.setProperty('--robot-x', '-90px');
    robot.style.setProperty('--robot-y', '0px');
    void robot.offsetWidth;
    robot.style.transition = 'transform .62s cubic-bezier(.2,.85,.2,1), opacity .22s ease';
    robot.style.opacity = '1';
    robot.style.setProperty('--robot-x', targetX + 'px');
    // drive in
    await new Promise(r => setTimeout(r, 650));
    robot.classList.add('is-scanning');
    await new Promise(r => setTimeout(r, 260));
    robot.classList.remove('is-scanning');
    robot.classList.add('is-working');
    // unscrew / fix
    await new Promise(r => setTimeout(r, 180));
    spawnSparks(robot);
    bulb.classList.add('is-fixing');
    await new Promise(r => setTimeout(r, 520));
    spawnSparks(robot);
    await new Promise(r => setTimeout(r, 340));
    bulb.classList.remove('is-broken');
    bulb.classList.remove('is-fixing');
    bulb.classList.add('is-fixed');
    setTimeout(() => bulb.classList.remove('is-fixed'), 900);
    robot.classList.remove('is-working');
    robot.classList.add('is-done');
    await new Promise(r => setTimeout(r, 520));
    robot.classList.remove('is-done');
    robot.style.transition = 'transform .6s cubic-bezier(.4,.0,.8,.2), opacity .28s ease';
    robot.style.setProperty('--robot-x', (garland.getBoundingClientRect().width + 100) + 'px');
    robot.style.opacity = '0';
    await new Promise(r => setTimeout(r, 640));
    robot.className = 'garland-robot';
    robot.style.opacity = '';
    robot.style.transition = '';
    robotBusy = false;
  };
  garland.addEventListener('click', (e) => {
    const bulb = e.target.closest('.garland__bulb');
    if (!bulb) return;
    if (!bulb.classList.contains('is-broken')) {
      bulb.classList.add('is-broken');
      bulb.classList.remove('is-fixed');
      bulb.classList.remove('is-fixing');
      // robot comes after a moment
      setTimeout(() => { repairBulb(bulb).catch(() => { robotBusy = false; }); }, 420);
    } else {
      // already broken - call robot now
      repairBulb(bulb).catch(() => { robotBusy = false; });
    }
  });

  const snow = scene.querySelector('#bgSnow');
  const season = applySeason();
  const flakes = window.innerWidth < 700 ? 45 : 90;
  const glyphs = {
    winter: ['❄', '✦', '•', '❅'],
    spring: ['❀', '✿', '🌸', '·'],
    summer: ['🍃', '☘', '❁', '·'],
    autumn: ['🍂', '🍁', '🍃', '·'],
  }[season] || ['❄'];
  for (let i = 0; i < flakes; i++) {
    const f = document.createElement('span');
    f.className = `snowflake snowflake--${season}`;
    f.textContent = glyphs[i % glyphs.length];
    const size = season === 'winter' ? (5 + Math.random() * 12) : (8 + Math.random() * 10);
    const left = Math.random() * 100;
    const dur = season === 'summer' ? (10 + Math.random() * 14) : (8 + Math.random() * 14);
    const delay = Math.random() * 14;
    const drift = (Math.random() * 80 - 40).toFixed(0) + 'px';
    f.style.left = left + 'vw';
    f.style.fontSize = size.toFixed(0) + 'px';
    f.style.animationDuration = dur.toFixed(2) + 's';
    f.style.animationDelay = (-delay).toFixed(2) + 's';
    f.style.setProperty('--snow-drift', drift);
    f.style.setProperty('--snow-o', (0.32 + Math.random() * 0.55).toFixed(2));
    if (reduce) { f.style.animation = 'none'; f.style.top = (Math.random()*100)+'vh'; f.style.opacity = '0.25'; }
    snow.appendChild(f);
  }
  initSnowCaps(season);
}

function initSnowCaps(season = (document.documentElement.dataset.season || getSeason())) {
  if (isLiteMode()) return;
  if (season !== 'winter') return; // snow caps only in winter; other seasons use seasonal particles
  try { if (localStorage.getItem('sozvon.snowCaps') === '0') return; } catch {}
  // snow on main panels (stage + chat), not on settings/entry/buttons
  const cards = Array.from(document.querySelectorAll('.stage, .chat-card'));
  const caps = [];
  for (const card of cards) {
    if (getComputedStyle(card).position === 'static') card.style.position = 'relative';
    card.style.overflow = 'visible';
    const c = document.createElement('canvas');
    c.className = 'snow-cap';
    c.setAttribute('aria-hidden', 'true');
    card.appendChild(c);
    caps.push({ card, c, ctx: c.getContext('2d'), h: [], n: [], bump: [], warmup: 6 });
  }

  function sizeCap(cap) {
    const r = getComputedStyle(cap.card);
    const radius = parseFloat(r.borderTopLeftRadius) || 0;
    const radiusR = parseFloat(r.borderTopRightRadius) || radius;
    cap.c.style.borderTopLeftRadius = radius + 'px';
    cap.c.style.borderTopRightRadius = radiusR + 'px';
    cap.c.style.left = '2px';
    cap.c.style.width = 'calc(100% - 4px)';
    const w = Math.max(60, Math.floor(cap.card.clientWidth - 4));
    const h = 28;
    if (cap.c.width !== w || cap.c.height !== h) {
      cap.c.width = w; cap.c.height = h;
      // очень тонкая шапка
      cap.h = Array.from({length:w}, (_,i) => 2 + Math.random()*2.2 + Math.sin(i*0.14)*0.7 + Math.sin(i*0.05)*0.9);
      cap.n = Array.from({length:w}, () => Math.random());
      cap.bump = Array.from({length:w}, () => Math.random());
      cap.warmup = 3;
    }
  }

  function draw(cap) {
    const {c, ctx, h} = cap;
    if (!ctx) return;
    ctx.clearRect(0,0,c.width,c.height);
    const base = c.height;
    const radius = Math.max(parseFloat(cap.c.style.borderTopLeftRadius) || 0, parseFloat(cap.c.style.borderTopRightRadius) || 0);
    const edgePad = Math.max(18, Math.min(40, Math.floor(c.width * 0.07), radius + 12));
    // очень тонкая линия снега строго по верхней кромке
    const baseY = base - 4;
    const pts = [];
    for (let x=0;x<c.width;x++) {
      const t = Math.min(x, c.width - 1 - x);
      const edgeFade = Math.min(1, t / Math.max(12, edgePad * 0.5));
      const edgeFadeSmooth = edgeFade * edgeFade * (3 - 2 * edgeFade);
      const cornerZone = Math.max(0, edgePad - t);
      const cornerLift = cornerZone > 0 ? Math.pow(cornerZone / edgePad, 2.1) * Math.min(4, radius * 0.12 + 1.5) : 0;
      const taper = Math.min(1, t / Math.max(8, edgePad * 0.85));
      const smoothTaper = 0.55 + 0.45 * (taper * taper * (3 - 2 * taper));
      const pile = Math.max(0, ((h[x] || 0) * smoothTaper + cornerLift) * (0.2 + 0.8 * edgeFadeSmooth));
      const noise = ((cap.n[x]||0)-0.5) * 0.45 * edgeFadeSmooth;
      pts[x] = baseY - Math.max(0.15, pile + noise);
    }
    // smoothing
    let smooth = pts.slice();
    for (let pass=0; pass<3; pass++) {
      const next = smooth.slice();
      for (let x=1;x<c.width-1;x++) next[x] = smooth[x-1]*0.2 + smooth[x]*0.6 + smooth[x+1]*0.2;
      smooth = next;
    }
    for (let x=0;x<c.width;x++) pts[x] = Math.min(baseY, smooth[x]);

    const bodyGrad = ctx.createLinearGradient(0, 0, 0, base);
    bodyGrad.addColorStop(0,'rgba(255,255,255,0.98)');
    bodyGrad.addColorStop(0.35,'rgba(248,252,255,0.94)');
    bodyGrad.addColorStop(0.72,'rgba(232,242,250,0.62)');
    bodyGrad.addColorStop(1,'rgba(232,242,250,0.0)');
    ctx.fillStyle = bodyGrad;
    ctx.beginPath();
    const rEdge = Math.min(radius, 22, c.width / 6);
    ctx.moveTo(0, base);
    // плавный подъём от левого края (скругление)
    ctx.quadraticCurveTo(0, Math.min(base, pts[0] + 8), Math.min(rEdge, 10), pts[Math.min(c.width-1, Math.floor(rEdge))] || pts[0]);
    for (let x=Math.min(c.width-1, Math.floor(rEdge))+1;x<c.width-Math.floor(rEdge);x++) {
      const prevX = x-1;
      const midX = (prevX + x) / 2;
      const midY = (pts[prevX] + pts[x]) / 2;
      ctx.quadraticCurveTo(prevX, pts[prevX], midX, midY);
    }
    // плавный спуск к правому краю
    const rx = Math.max(0, c.width - 1 - Math.floor(rEdge));
    ctx.quadraticCurveTo(c.width - 1, Math.min(base, pts[c.width-1] + 8), c.width, base);
    ctx.closePath();
    ctx.fill();

    // мягкая тень под сугробом (объём)
    ctx.strokeStyle = 'rgba(180,205,225,0.18)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, Math.min(base-1, pts[0]+5));
    for (let x=1;x<c.width;x++) {
      const prevX=x-1; const midX=(prevX+x)/2; const midY=(pts[prevX]+pts[x])/2 + 5;
      ctx.quadraticCurveTo(prevX, Math.min(base-1, pts[prevX]+5), midX, Math.min(base-1, midY));
    }
    ctx.stroke();

    // верхний контур
    ctx.strokeStyle = 'rgba(255,255,255,0.78)';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(0, pts[0]+1);
    for (let x=1;x<c.width;x++) {
      const prevX=x-1; const midX=(prevX+x)/2; const midY=(pts[prevX]+pts[x])/2 + 1;
      ctx.quadraticCurveTo(prevX, pts[prevX]+1, midX, midY);
    }
    ctx.stroke();

    // пушистые бугорки
    for (let x=10;x<c.width-10;x+=7) {
      const t = Math.min(x, c.width - 1 - x);
      const taper = Math.min(1, t / edgePad);
      const smoothTaper = taper * taper * (3 - 2 * taper);
      const pile = Math.max(0, (h[x]||0) * smoothTaper);
      if (pile > 2.0 && (cap.bump[x]||0) > 0.45) {
        const topY = pts[x];
        const r2 = (1.2 + (cap.bump[x]||0)*2.2) * (0.7 + smoothTaper*0.3);
        ctx.fillStyle = `rgba(255,255,255,${0.12 + (cap.n[x]||0)*0.22})`;
        ctx.beginPath();
        ctx.arc(x, topY + r2*0.55, r2, Math.PI, Math.PI*2);
        ctx.fill();
      }
    }
  }

  function spawnFallingSnow(cap, x, amount, edgeSide = 0) {
    if (!cap || amount < 0.8) return;
    if (cap.warmup > 0) return; // no particle burst on initial load
    const r = cap.c.getBoundingClientRect();
    if (!r.width) return;
    const count = Math.min(2, 1 + Math.floor(amount / 4));
    for (let k=0;k<count;k++) {
      const p = document.createElement('span');
      p.className = 'snow-fall-particle';
      const size = 3 + Math.random()*4;
      // fall from edge, outward (not onto the window)
      const outward = edgeSide < 0 ? -(8 + Math.random()*18) : edgeSide > 0 ? (8 + Math.random()*18) : ((Math.random()*20)-10);
      const left = r.left + x + outward;
      const top = r.top + Math.max(2, cap.c.height - (cap.h[x]||0) - 8);
      p.style.left = left + 'px';
      p.style.top = top + 'px';
      p.style.width = size + 'px';
      p.style.height = size + 'px';
      const driftX = edgeSide < 0 ? -(10 + Math.random()*18) : edgeSide > 0 ? (10 + Math.random()*18) : ((Math.random()*16)-8);
      p.style.setProperty('--fall-x', driftX.toFixed(1) + 'px');
      p.style.setProperty('--fall-dur', (1.0 + Math.random()*1.0).toFixed(2) + 's');
      p.style.opacity = (0.45 + Math.random()*0.25).toFixed(2);
      document.body.appendChild(p);
      p.addEventListener('animationend', () => p.remove(), { once: true });
    }
  }

  let settleCount = 0;
  function settle() {
    settleCount++;
    for (const cap of caps) {
      if (cap.warmup == null) cap.warmup = 6;
      sizeCap(cap);
      const max = 6;
      for (let i=1;i<cap.h.length-1;i++) {
        if (cap.h[i] > max) { const excess=(cap.h[i]-max)*0.22; cap.h[i]-=excess; cap.h[i-1]+=excess*0.5; cap.h[i+1]+=excess*0.5; }
        const avg=(cap.h[i-1]+cap.h[i]+cap.h[i+1])/3;
        cap.h[i]+= (avg-cap.h[i]) * 0.18;
      }
      // тонкая шапка: мало снега
      for (let i=0;i<cap.h.length;i++) {
        const settleRate = cap.warmup > 0 ? 0.0012 : 0.00055;
        cap.h[i] *= (1 - settleRate);
        if (cap.warmup <= 0 && Math.random() < 0.015) cap.h[i] = Math.min(6.5, cap.h[i] + 0.15 + Math.random()*0.2);
        if (cap.h[i] < 0.35) cap.h[i] = 0.35;
      }
      if (cap.warmup > 0) cap.warmup -= 1;
      draw(cap);
    }
  }

  for (const cap of caps) { sizeCap(cap); draw(cap); }
  // мягкое оседание, реже и меньше
  const timer = setInterval(settle, 2200);

  // erase with mouse/touch (bigger radius)
  function eraseAt(clientX, clientY) {
    for (const cap of caps) {
      const r = cap.c.getBoundingClientRect();
      if (clientX < r.left-20 || clientX > r.right+20 || clientY < r.top-24 || clientY > r.bottom+20) continue;
      const x = Math.floor(clientX - r.left);
      const radius = 34;
      for (let i=Math.max(0,x-radius); i<Math.min(cap.h.length,x+radius); i++) {
        const dx = i-x;
        const cut = Math.sqrt(Math.max(0, radius*radius - dx*dx));
        cap.h[i] = Math.max(0, (cap.h[i]||0) - cut*0.85);
      }
      draw(cap);
    }
  }
  let down=false;
  window.addEventListener('pointerdown', (e)=>{ down=true; eraseAt(e.clientX,e.clientY); });
  window.addEventListener('pointerup', ()=>{ down=false; });
  window.addEventListener('pointermove', (e)=>{ if (down) eraseAt(e.clientX,e.clientY); else {
    for (const cap of caps){ const r=cap.c.getBoundingClientRect(); if(e.clientX>=r.left-10&&e.clientX<=r.right+10&&e.clientY>=r.top-12&&e.clientY<=r.bottom+10){ eraseAt(e.clientX,e.clientY); break; } }
  } });
  window.addEventListener('resize', () => { for (const cap of caps) { sizeCap(cap); draw(cap); } });
  void timer;
}

// apply saved palette early
try { applyPalette(); } catch {}
try { applyBackground(); } catch {}
try { applyCompactMode(); } catch {}
try { applyBigText(); } catch {}
try { applySnowCapsEnabled(); } catch {}

let notifyCtx = null;
export function playNotifySound() {
  if (document.hidden === false) return; // only when tab is in background
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    if (!notifyCtx) notifyCtx = new AC();
    if (notifyCtx.state === 'suspended') notifyCtx.resume().catch(() => {});
    const now = notifyCtx.currentTime;
    const osc = notifyCtx.createOscillator();
    const gain = notifyCtx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, now);
    osc.frequency.setValueAtTime(1175, now + 0.09);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.08, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);
    osc.connect(gain);
    gain.connect(notifyCtx.destination);
    osc.start(now);
    osc.stop(now + 0.3);
  } catch { /* ignore */ }
}

/* Layout editor / visibility */
const LAYOUT_KEY = 'sozvon.layout.v3';
const LAYOUT_DEFAULT = {
  preset: 'classic', showChat: true, showScreen: true, showMetrics: true, swap: false,
  sidebarWidth: 0, chatHeight: 0, chatWidth: 0, stageHeight: 0, stageWidth: 0, sidebarHeight: 0, stack: false, editMode: false, free: false,
  order: { stage: 1, chat: 2, sidebar: 3 },
  pos: { stage:{l:20,t:20,w:700,h:420}, chat:{l:20,t:460,w:700,h:260}, sidebar:{l:740,t:20,w:340,h:700} },
  hidden: {},
  blockOrder: {},
};
function _mergeObj(base, raw){ return { ...(base||{}), ...((raw && typeof raw==='object') ? raw : {}) }; }
export function getLayoutPrefs() {
  try {
    const raw = JSON.parse(localStorage.getItem(LAYOUT_KEY) || '{}') || {};
    return { ...LAYOUT_DEFAULT, ...raw, order: _mergeObj(LAYOUT_DEFAULT.order, raw.order), hidden: _mergeObj({}, raw.hidden), blockOrder: _mergeObj({}, raw.blockOrder), pos: { ...LAYOUT_DEFAULT.pos, ...(raw.pos||{}), stage:{...LAYOUT_DEFAULT.pos.stage,...((raw.pos||{}).stage||{})}, chat:{...LAYOUT_DEFAULT.pos.chat,...((raw.pos||{}).chat||{})}, sidebar:{...LAYOUT_DEFAULT.pos.sidebar,...((raw.pos||{}).sidebar||{})} } };
  } catch { return { ...LAYOUT_DEFAULT, hidden:{}, blockOrder:{} }; }
}
export function setLayoutPrefs(patch) {
  const cur = getLayoutPrefs();
  const next = { ...cur, ...(patch || {}), order: _mergeObj(cur.order, (patch || {}).order), hidden: _mergeObj(cur.hidden, (patch || {}).hidden), blockOrder: _mergeObj(cur.blockOrder, (patch || {}).blockOrder), pos: { ...cur.pos, ...((patch||{}).pos||{}), stage:{...cur.pos.stage,...(((patch||{}).pos||{}).stage||{})}, chat:{...cur.pos.chat,...(((patch||{}).pos||{}).chat||{})}, sidebar:{...cur.pos.sidebar,...(((patch||{}).pos||{}).sidebar||{})} } };
  try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(next)); } catch {}
  applyLayoutPrefs(next);
  return next;
}
export function applyLayoutPrefs(prefs = getLayoutPrefs()) {
  const p = { ...LAYOUT_DEFAULT, ...(prefs || {}), order: { ...LAYOUT_DEFAULT.order, ...((prefs||{}).order||{}) } };
  document.documentElement.dataset.layout = p.stack ? 'stack' : (p.preset || 'classic');
  const setShow = (sel, on) => { document.querySelectorAll(sel).forEach((el) => { el.hidden = !on; el.style.display = on ? '' : 'none'; }); };
  setShow('.chat-card, #chatPanel, .chat-panel', !!p.showChat);
  setShow('#screenCard, .screen-card, [data-layout="screen"]', !!p.showScreen);
  setShow('.net-metrics, #netMetrics', !!p.showMetrics);

  const layout = document.querySelector('.room-layout');
  const stageCol = document.querySelector('.stage-column');
  const stage = document.querySelector('.stage');
  const chat = document.querySelector('.chat-card');
  const side = document.querySelector('.sidebar');

  const free = !!p.free && !p.stack && window.innerWidth > 760;
  if (layout) {
    layout.style.gridTemplateColumns = free ? '1fr' : (p.stack ? '1fr' : (p.sidebarWidth ? `minmax(0,1fr) ${Math.max(260, Math.min(720, Number(p.sidebarWidth)))}px` : ''));
    layout.style.position = free ? 'relative' : '';
    layout.style.minHeight = free ? '120vh' : '';
    layout.style.display = free ? 'block' : '';
  }
  if (stageCol) {
    stageCol.style.order = p.swap ? '2' : '';
    stageCol.style.display = free ? 'contents' : '';
  }
  const applyBox = (el, key, defaults) => {
    if (!el) return;
    if (free) {
      const pos = (p.pos && p.pos[key]) || defaults;
      el.style.position = 'absolute';
      el.style.left = Math.max(0, Number(pos.l||defaults.l)) + 'px';
      el.style.top = Math.max(0, Number(pos.t||defaults.t)) + 'px';
      el.style.width = Math.max(260, Number(pos.w||defaults.w)) + 'px';
      el.style.height = Math.max(140, Number(pos.h||defaults.h)) + 'px';
      el.style.minHeight = '0';
      el.style.maxWidth = 'calc(100% - 10px)';
      el.style.zIndex = key === 'sidebar' ? '4' : '3';
      el.style.overflow = 'auto';
    } else {
      el.style.position = '';
      el.style.left = ''; el.style.top=''; el.style.width = ''; el.style.height=''; el.style.zIndex=''; el.style.overflow='';
      el.style.maxWidth = '';
    }
  };
  if (side) {
    side.style.order = p.swap ? '1' : String(p.order.sidebar ?? 3);
    side.style.maxWidth = '';
    side.style.minHeight = (!free && p.sidebarHeight) ? `${Math.max(180, Math.min(1400, Number(p.sidebarHeight)))}px` : '';
    applyBox(side,'sidebar',{l:740,t:20,w:340,h:700});
  }
  if (stage) {
    stage.style.order = String(p.order.stage ?? 1);
    stage.style.minHeight = (!free && p.stageHeight) ? `${Math.max(180, Math.min(1400, Number(p.stageHeight)))}px` : '';
    stage.style.width = (!free && p.stageWidth) ? `${Math.max(260, Math.min(1600, Number(p.stageWidth)))}px` : (free ? stage.style.width : '');
    stage.style.maxWidth = (!free && p.stageWidth) ? '100%' : '';
    applyBox(stage,'stage',{l:20,t:20,w:700,h:420});
  }
  if (chat) {
    chat.style.order = String(p.order.chat ?? 2);
    chat.style.height = (!free && p.chatHeight) ? `${Math.max(140, Math.min(1400, Number(p.chatHeight)))}px` : (free ? chat.style.height : '');
    chat.style.width = (!free && p.chatWidth) ? `${Math.max(260, Math.min(1600, Number(p.chatWidth)))}px` : (free ? chat.style.width : '');
    chat.style.maxWidth = (!free && p.chatWidth) ? '100%' : '';
    applyBox(chat,'chat',{l:20,t:460,w:700,h:260});
  }
  document.documentElement.classList.toggle('layout-edit', !!p.editMode);
  document.documentElement.classList.toggle('layout-free', !!free);
  applyCustomBlocks(p);
}

const CUSTOM_BLOCK_DEFS = [
  { id:'top.brand', sel:'.topbar .brand', label:'Лого' },
  { id:'top.net', sel:'#netQuality', label:'Пинг/связь' },
  { id:'top.timer', sel:'#elapsed', label:'Таймер' },
  { id:'top.settings', sel:'#settingsBtn', label:'Настройки', locked:true },
  { id:'top.logout', sel:'#logoutBtn, .topbar__logout', label:'Выход' },
  { id:'stage.head', sel:'.stage__head', label:'Шапка комнаты' },
  { id:'stage.tiles', sel:'#tiles', label:'Плитки участников' },
  { id:'stage.note', sel:'#emptyTilesNote', label:'Подсказка пустой комнаты' },
  { id:'stage.chat', sel:'.chat-card', label:'Чат' },
  { id:'side.controls', sel:'.controls-card', label:'Управление' },
  { id:'side.mic', sel:'.mic-row', label:'Микрофон' },
  { id:'side.screen', sel:'.screen-share-block', label:'Демонстрация экрана' },
  { id:'side.metrics', sel:'#netMetrics', label:'Метрики' },
  { id:'side.requests', sel:'.requests-card', label:'Заявки' },
  { id:'side.link', sel:'.link-card', label:'Ссылка гостя' },
  { id:'side.end', sel:'#endRoomBtn', label:'Кнопка завершить' },
  { id:'chat.form', sel:'#chatForm', label:'Поле чата' },
  { id:'chat.log', sel:'#chatLog', label:'Лента чата' },
];
function getCustomBlocks() {
  return CUSTOM_BLOCK_DEFS.map(d => ({ ...d, el: document.querySelector(d.sel) })).filter(x => x.el);
}
function applyCustomBlocks(p) {
  const hidden = (p && p.hidden) || {};
  const order = (p && p.blockOrder) || {};
  for (const b of getCustomBlocks()) {
    const isHidden = !!hidden[b.id] && !b.locked;
    b.el.dataset.layoutBlock = b.id;
    b.el.classList.toggle('layout-hidden-block', isHidden);
    if (isHidden && !p.editMode) { b.el.style.display = 'none'; b.el.setAttribute('aria-hidden','true'); }
    else { if (b.el.style.display === 'none') b.el.style.display = ''; b.el.removeAttribute('aria-hidden'); }
    if (order[b.id] != null) b.el.style.order = String(order[b.id]);
  }
  // sidebar children order
  const side = document.querySelector('.sidebar');
  if (side) {
    const kids = Array.from(side.children).filter(el => el.dataset.layoutBlock);
    kids.sort((a,b)=> (Number(order[a.dataset.layoutBlock]||999)-Number(order[b.dataset.layoutBlock]||999)));
    for (const k of kids) side.appendChild(k);
  }
  // topbar actions order
  const top = document.querySelector('.topbar__actions');
  if (top) {
    const kids = Array.from(top.children).filter(el => el.dataset.layoutBlock);
    kids.sort((a,b)=> (Number(order[a.dataset.layoutBlock]||999)-Number(order[b.dataset.layoutBlock]||999)));
    for (const k of kids) top.appendChild(k);
  }
}

function ensureEditorBar() {
  let bar = document.getElementById('layoutEditorBar');
  if (bar) return bar;
  bar = document.createElement('div');
  bar.id = 'layoutEditorBar';
  bar.className = 'layout-editor-bar';
  bar.innerHTML = `
    <div class="layout-editor-bar__inner">
      <div class="layout-editor-bar__head">
        <strong class="layout-editor-bar__title">Редактор</strong>
        <button type="button" class="btn btn--ghost btn--sm" data-layout-action="hide" aria-label="Свернуть">_</button>
      </div>
      <span class="muted muted--sm">Тяните блоки за верх. Тяните за угол — размер.</span>
      <div class="layout-editor-bar__actions">
        <button type="button" class="btn btn--ghost btn--sm" data-layout-action="swap">Стороны</button>
        <button type="button" class="btn btn--ghost btn--sm" data-layout-action="stack">Стек</button>
        <button type="button" class="btn btn--ghost btn--sm" data-layout-action="free">Свободно</button>
        <button type="button" class="btn btn--ghost btn--sm" data-layout-action="reset">Сброс</button>
        <button type="button" class="btn btn--primary btn--sm" data-layout-action="done">Готово</button>
      </div>
    </div>`;
  document.body.appendChild(bar);
  bar.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-layout-action]');
    if (!btn) return;
    const a = btn.getAttribute('data-layout-action');
    if (a === 'done') { setEditMode(false); syncLayoutControls(); }
    if (a === 'reset') { try { localStorage.removeItem(LAYOUT_KEY); } catch {} applyLayoutPrefs({ ...LAYOUT_DEFAULT }); setEditMode(false); syncLayoutControls(); }
    if (a === 'swap') { setLayoutPrefs({ swap: !getLayoutPrefs().swap }); syncLayoutControls(); }
    if (a === 'stack') { const p=getLayoutPrefs(); setLayoutPrefs({ stack: !p.stack, preset: !p.stack ? 'stack':'classic' }); syncLayoutControls(); }
    if (a === 'free') { const p=getLayoutPrefs(); setLayoutPrefs({ free: !p.free, stack:false }); syncLayoutControls(); }
    if (a === 'hide') { bar.classList.toggle('is-min'); }
  });
  return bar;
}

function markEditableBlocks(on) {
  const blocks = [
    { el: document.querySelector('.stage'), key: 'stage' },
    { el: document.querySelector('.chat-card'), key: 'chat' },
    { el: document.querySelector('.sidebar'), key: 'sidebar' },
  ].filter(x => x.el);
  for (const { el, key } of blocks) {
    el.classList.toggle('layout-editable', !!on);
    el.dataset.layoutKey = key;
    let handle = el.querySelector(':scope > .layout-resize-handle');
    if (on && !handle) {
      handle = document.createElement('div');
      handle.className = 'layout-resize-handle';
      handle.title = 'Потянуть для изменения размера';
      el.appendChild(handle);
      bindResizeHandle(el, handle, key);
    }
    if (!on && handle) handle.remove();
    bindDragBlock(el, key);
  }
  markCustomBlocks(on);
}

function markCustomBlocks(on) {
  const blocks = getCustomBlocks();
  for (const b of blocks) {
    b.el.classList.toggle('layout-block-editable', !!on);
    let bar = b.el.querySelector(':scope > .layout-block-bar');
    if (on && !bar) {
      bar = document.createElement('div');
      bar.className = 'layout-block-bar';
      const label = document.createElement('span');
      label.className = 'layout-block-bar__label';
      label.textContent = b.label;
      const hideBtn = document.createElement('button');
      hideBtn.type = 'button'; hideBtn.className = 'layout-block-bar__btn'; hideBtn.dataset.blockAction='toggle';
      if (b.locked) { hideBtn.disabled = true; hideBtn.title = 'Этот элемент нельзя скрыть'; }
      const leftBtn = document.createElement('button');
      leftBtn.type = 'button'; leftBtn.className = 'layout-block-bar__btn'; leftBtn.dataset.blockAction='up'; leftBtn.textContent='←';
      const rightBtn = document.createElement('button');
      rightBtn.type = 'button'; rightBtn.className = 'layout-block-bar__btn'; rightBtn.dataset.blockAction='down'; rightBtn.textContent='→';
      bar.append(label, leftBtn, rightBtn, hideBtn);
      bar.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-block-action]');
        if (!btn) return;
        e.preventDefault(); e.stopPropagation();
        const action = btn.dataset.blockAction;
        const prefs = getLayoutPrefs();
        if (action === 'toggle') {
          if (b.locked) return;
          const hidden = { ...(prefs.hidden||{}) };
          hidden[b.id] = !hidden[b.id];
          setLayoutPrefs({ hidden });
        } else if (action === 'up' || action === 'down') {
          const order = { ...(prefs.blockOrder||{}) };
          const cur = Number(order[b.id] || 100);
          order[b.id] = cur + (action === 'down' ? 1 : -1);
          setLayoutPrefs({ blockOrder: order });
        }
        syncLayoutControls();
        markCustomBlocks(true);
      });
      b.el.appendChild(bar);
    }
    if (bar) {
      const hidden = !!(getLayoutPrefs().hidden||{})[b.id];
      const hideBtn = bar.querySelector('[data-block-action="toggle"]');
      if (hideBtn) hideBtn.textContent = b.locked ? 'Закреплён' : (hidden ? 'Показать' : 'Скрыть');
      bar.querySelector('.layout-block-bar__label').textContent = b.label + (hidden ? ' (скрыт)' : '');
    }
    if (!on && bar) bar.remove();
    if (!on) b.el.classList.remove('layout-block-editable');
  }
}

function bindResizeHandle(el, handle, key) {
  if (handle._bound) return; handle._bound = true;
  let start = null;
  handle.addEventListener('pointerdown', (e) => {
    if (!getLayoutPrefs().editMode) return;
    e.preventDefault(); e.stopPropagation();
    const r = el.getBoundingClientRect();
    start = { x: e.clientX, y: e.clientY, w: r.width, h: r.height, key, sidebarW: getLayoutPrefs().sidebarWidth || r.width };
    handle.setPointerCapture?.(e.pointerId);
  });
  handle.addEventListener('pointermove', (e) => {
    if (!start) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    const p = getLayoutPrefs();
    if (p.free && window.innerWidth > 760) {
      const pos = { ...(p.pos||{}) };
      const cur = { ...(pos[key] || {l:20,t:20,w:start.w,h:start.h}) };
      cur.w = Math.max(260, Math.min(1800, Math.round(start.w + dx)));
      cur.h = Math.max(140, Math.min(1600, Math.round(start.h + dy)));
      pos[key] = cur;
      setLayoutPrefs({ pos });
      return;
    }
    if (key === 'stage') setLayoutPrefs({ stageHeight: Math.max(180, Math.min(1400, Math.round(start.h + dy))), stageWidth: Math.max(260, Math.min(1600, Math.round(start.w + dx))) });
    if (key === 'chat') setLayoutPrefs({ chatHeight: Math.max(140, Math.min(1400, Math.round(start.h + dy))), chatWidth: Math.max(260, Math.min(1600, Math.round(start.w + dx))) });
    if (key === 'sidebar') {
      const nextW = p.swap ? Math.round((start.sidebarW || start.w) - dx) : Math.round((start.sidebarW || start.w) + dx);
      setLayoutPrefs({ sidebarWidth: Math.max(260, Math.min(900, nextW)), sidebarHeight: Math.max(180, Math.min(1400, Math.round(start.h + dy))) });
    }
  });
  const end = () => { start = null; syncLayoutControls(); };
  handle.addEventListener('pointerup', end);
  handle.addEventListener('pointercancel', end);
}

function bindDragBlock(el, key) {
  if (el._layoutDragBound) return;
  el._layoutDragBound = true;
  let drag = null;
  el.addEventListener('pointerdown', (e) => {
    const p0 = getLayoutPrefs();
    if (!p0.editMode) return;
    if (e.target.closest('.layout-resize-handle,button,input,textarea,select,a,label,.chat-msg,.chat-log')) return;
    const rect = el.getBoundingClientRect();
    if (e.clientY - rect.top > 64) return;
    const layout = document.querySelector('.layout');
    const lrect = layout ? layout.getBoundingClientRect() : { left:0, top:0 };
    const curPos = (p0.pos && p0.pos[key]) || { l: rect.left - lrect.left, t: rect.top - lrect.top, w: rect.width, h: rect.height };
    drag = { key, pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, origL: curPos.l, origT: curPos.t, moved:false, free: !!p0.free && window.innerWidth > 760 };
    el.setPointerCapture?.(e.pointerId);
    el.classList.add('is-dragging');
    e.preventDefault();
  });
  el.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (Math.abs(dx)+Math.abs(dy) > 4) drag.moved = true;
    if (!drag.moved) return;
    const p = getLayoutPrefs();
    const free = !!p.free && window.innerWidth > 760;
    if (free) {
      const pos = { ...(p.pos||{}) };
      const cur = { ...(pos[drag.key]||{}) };
      cur.l = Math.max(0, Math.round(drag.origL + dx));
      cur.t = Math.max(0, Math.round(drag.origT + dy));
      pos[drag.key] = cur;
      setLayoutPrefs({ pos });
    }
  });
  el.addEventListener('pointerup', (e) => {
    if (!drag) return;
    el.classList.remove('is-dragging');
    const d = drag; drag = null;
    if (!d.moved) return;
    const p = getLayoutPrefs();
    const free = !!p.free && window.innerWidth > 760;
    if (free) { syncLayoutControls(); return; }
    const targets = [
      { key:'stage', el: document.querySelector('.stage') },
      { key:'chat', el: document.querySelector('.chat-card') },
      { key:'sidebar', el: document.querySelector('.sidebar') },
    ].filter(x=>x.el && x.key !== d.key);
    let best = null;
    for (const t of targets) {
      const r = t.el.getBoundingClientRect();
      const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
      const dx2 = Math.max(r.left - e.clientX, 0, e.clientX - r.right);
      const dy2 = Math.max(r.top - e.clientY, 0, e.clientY - r.bottom);
      const dist = Math.hypot(dx2,dy2);
      if (inside || dist < 140) { if (!best || dist < best.dist) best = { ...t, dist, inside }; }
    }
    if (!best) return;
    if ((d.key === 'sidebar' && best.key !== 'sidebar') || (best.key === 'sidebar' && d.key !== 'sidebar')) {
      setLayoutPrefs({ swap: !p.swap });
    } else {
      const order = { ...p.order };
      const a = order[d.key] ?? 1; const b = order[best.key] ?? 2;
      order[d.key] = b; order[best.key] = a;
      setLayoutPrefs({ order });
    }
    syncLayoutControls();
  });
  el.addEventListener('pointercancel', () => { el.classList.remove('is-dragging'); drag=null; });
}

function setEditMode(on) {
  const patch = { editMode: !!on };
  if (on && window.innerWidth > 760) {
    const cur = getLayoutPrefs();
    // enable free mode by default for full editor experience
    if (!cur.stack) patch.free = cur.free !== false ? true : cur.free;
    patch.free = true;
  }
  const p = setLayoutPrefs(patch);
  ensureEditorBar().classList.toggle('is-on', !!p.editMode);
  markEditableBlocks(!!p.editMode);
  document.body.classList.toggle('layout-edit-mode', !!p.editMode);
}

function syncLayoutControls() {
  const p = getLayoutPrefs();
  const byId = (id) => document.getElementById(id);
  const chat = byId('layoutShowChat');
  const screen = byId('layoutShowScreen');
  const metrics = byId('layoutShowMetrics');
  const swap = byId('layoutSwap');
  if (chat) chat.checked = !!p.showChat;
  if (screen) screen.checked = !!p.showScreen;
  if (metrics) metrics.checked = !!p.showMetrics;
  if (swap) swap.checked = !!p.swap;
  const sw = byId('layoutSidebarWidth'); if (sw) sw.value = String(p.sidebarWidth || 320);
  const ch = byId('layoutChatHeight'); if (ch) ch.value = String(p.chatHeight || 260);
  const sh = byId('layoutStageHeight'); if (sh) sh.value = String(p.stageHeight || 420);
  const st = byId('layoutStack'); if (st) st.checked = !!p.stack;
  const em = byId('layoutEditMode'); if (em) em.checked = !!p.editMode;
  const label = byId('layoutEditModeLabel'); if (label) label.textContent = p.editMode ? 'Редактор активен' : 'Полный редактор: перетаскивание и размеры блоков';
  document.querySelectorAll('[data-layout-preset]').forEach((b) => b.classList.toggle('is-active', b.getAttribute('data-layout-preset') === (p.stack ? 'stack' : p.preset)));
  const bar = document.getElementById('layoutEditorBar'); if (bar) bar.classList.toggle('is-on', !!p.editMode);
}

export function initLayoutControls() {
  applyLayoutPrefs(getLayoutPrefs());
  const byId = (id) => document.getElementById(id);
  const chat = byId('layoutShowChat');
  const screen = byId('layoutShowScreen');
  const metrics = byId('layoutShowMetrics');
  const swap = byId('layoutSwap');
  syncLayoutControls();
  chat?.addEventListener('change', () => { setLayoutPrefs({ showChat: !!chat.checked }); syncLayoutControls(); });
  screen?.addEventListener('change', () => { setLayoutPrefs({ showScreen: !!screen.checked }); syncLayoutControls(); });
  metrics?.addEventListener('change', () => { setLayoutPrefs({ showMetrics: !!metrics.checked }); syncLayoutControls(); });
  swap?.addEventListener('change', () => { setLayoutPrefs({ swap: !!swap.checked }); syncLayoutControls(); });
  byId('layoutStack')?.addEventListener('change', (e) => { setLayoutPrefs({ stack: !!e.target.checked, preset: e.target.checked ? 'stack' : 'classic' }); syncLayoutControls(); });

  byId('layoutOpenEditorBtn')?.addEventListener('click', () => {
    // close settings dialog if open
    const dlg = byId('settingsDialog'); try { dlg?.close?.(); } catch {}
    setEditMode(true); syncLayoutControls();
  });
  byId('layoutResetBtn')?.addEventListener('click', () => {
    try { localStorage.removeItem(LAYOUT_KEY); } catch {}
    applyLayoutPrefs({ ...LAYOUT_DEFAULT });
    setEditMode(false);
    syncLayoutControls();
  });

  document.getElementById('layoutPresets')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-layout-preset]');
    if (!btn) return;
    const preset = btn.getAttribute('data-layout-preset');
    const patch = { preset, stack: preset === 'stack' };
    if (preset === 'classic') Object.assign(patch, { showChat:true, showScreen:true, showMetrics:true, swap:false, sidebarWidth:320, chatHeight:260, stageHeight:420, sidebarHeight:0, chatWidth:0, stageWidth:0 });
    if (preset === 'focus-screen') Object.assign(patch, { showChat:true, showScreen:true, showMetrics:true, swap:false, sidebarWidth:300, chatHeight:200, stageHeight:560, sidebarHeight:0, chatWidth:0, stageWidth:0 });
    if (preset === 'focus-chat') Object.assign(patch, { showChat:true, showScreen:false, showMetrics:false, swap:true, sidebarWidth:320, chatHeight:520, stageHeight:280, sidebarHeight:0, chatWidth:0, stageWidth:0 });
    if (preset === 'stack') Object.assign(patch, { showChat:true, showScreen:true, showMetrics:true, swap:false, sidebarWidth:320, chatHeight:280, stageHeight:360, sidebarHeight:0, chatWidth:0, stageWidth:0 });
    setLayoutPrefs(patch); syncLayoutControls();
  });

  setEditMode(!!getLayoutPrefs().editMode);
}
