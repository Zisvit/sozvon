import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import { spawn, execFileSync } from 'node:child_process';
import path from 'node:path';
import { stripBasePath } from './config.js';
import { verifyPassword, signSession, verifySession, parseCookies, newOwnerId, signOwner, verifyOwner } from './auth.js';
import { RoomError } from './rooms.js';
import { readVersion } from './version.js';

const COOKIE_NAME = 'vc_host';
const OWNER_COOKIE = 'vc_owner';
const SECURITY_HEADERS = {
  'Content-Security-Policy':
    "default-src 'self'; connect-src 'self'; media-src 'self' blob:; img-src 'self' data: blob:; style-src 'self'; script-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'microphone=(self), camera=(), display-capture=(self)',
};

const MIME = {
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
};
const STATIC_EXT = new Set(Object.keys(MIME));
const STATIC_PATH_RE = /^\/(?:[A-Za-z0-9._-]+|(?:icons|fonts)\/[A-Za-z0-9._-]+)$/;

function isObj(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function readJsonBody(req, limit = 4096) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        tooLarge = true;
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (tooLarge) {
        const err = new Error('Payload too large');
        err.status = 413;
        reject(err);
        return;
      }
      if (!chunks.length) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!isObj(parsed)) {
          const err = new Error('Bad request');
          err.status = 400;
          reject(err);
          return;
        }
        resolve(parsed);
      } catch {
        const err = new Error('Bad request');
        err.status = 400;
        reject(err);
      }
    });
    req.on('error', (err) => reject(err));
  });
}

function templatePath(pathname) {
  if (pathname.startsWith('/j/')) return '/j/:token';
  return pathname;
}

function clientIp(req, config) {
  if (config && config.trustProxy) {
    const fwd = req.headers['x-forwarded-for'];
    if (typeof fwd === 'string' && fwd.trim()) return fwd.split(',')[0].trim().slice(0, 120) || 'unknown';
    const real = req.headers['x-real-ip'];
    if (typeof real === 'string' && real.trim()) return real.trim().slice(0, 120);
  }
  return req.socket?.remoteAddress || 'unknown';
}

export function createHttpHandler({ config, rooms, limiter, createLimiter = null, suggestionLimiter = null, suggestions = null, staticDir, projectRoot = null, logger = null }) {
  const base = config.basePath;
  const cookiePath = base || '/';
  const log = (msg) => {
    if (logger && typeof logger.info === 'function') logger.info(msg);
  };
  const logErr = (msg) => {
    if (logger && typeof logger.error === 'function') logger.error(msg);
  };

  function getSession(req) {
    const cookies = parseCookies(req.headers.cookie || '');
    const token = cookies[COOKIE_NAME];
    return verifySession(token, config.sessionSecret) ? token : null;
  }

  function isHost(req) {
    return !!getSession(req);
  }

  function getOwner(req) {
    const cookies = parseCookies(req.headers.cookie || '');
    return verifyOwner(cookies[OWNER_COOKIE], config.sessionSecret);
  }

  function appendSetCookie(res, value) {
    const prev = res.getHeader('Set-Cookie');
    if (!prev) { res.setHeader('Set-Cookie', value); return; }
    const arr = Array.isArray(prev) ? prev.slice() : [String(prev)];
    arr.push(value);
    res.setHeader('Set-Cookie', arr);
  }

  function setHostCookie(req, res, token, maxAgeSec) {
    const attrs = [
      `${COOKIE_NAME}=${token}`,
      'HttpOnly',
      'SameSite=Lax',
      `Path=${cookiePath}`,
      `Max-Age=${maxAgeSec}`,
    ];
    if (config.cookieSecure) attrs.push('Secure');
    appendSetCookie(res, attrs.join('; '));
  }

  function setOwnerCookie(req, res, token, maxAgeSec = 30 * 24 * 60 * 60) {
    const attrs = [
      `${OWNER_COOKIE}=${token}`,
      'HttpOnly',
      'SameSite=Lax',
      `Path=${cookiePath}`,
      `Max-Age=${maxAgeSec}`,
    ];
    if (config.cookieSecure) attrs.push('Secure');
    appendSetCookie(res, attrs.join('; '));
  }

  function originAllowed(req) {
    const origin = req.headers.origin;
    if (!origin) return true;
    try {
      return new URL(origin).host === req.headers.host;
    } catch {
      return false;
    }
  }

  function sendJson(res, status, obj, extra = {}) {
    const body = JSON.stringify(obj);
    res.writeHead(status, {
      ...SECURITY_HEADERS,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Length': Buffer.byteLength(body),
      ...extra,
    });
    res.end(body);
  }

  function redirect(res, location) {
    res.writeHead(302, {
      ...SECURITY_HEADERS,
      Location: location,
      'Cache-Control': 'no-store',
      'Content-Length': 0,
    });
    res.end();
  }

  let assetVer = null;
  async function getAssetVer() {
    if (assetVer) return assetVer;
    try {
      const targets = ['styles.css', 'shared.js', 'host.js', 'room.js', 'guest.js', 'call-engine.js'];
      const stats = await Promise.all(targets.map(async (f) => {
        try { return (await fs.stat(path.join(staticDir, f))).mtimeMs; } catch { return 0; }
      }));
      assetVer = Math.max(...stats).toString(36).replace('.', '');
    } catch { assetVer = Date.now().toString(36); }
    return assetVer;
  }

  async function serveHtml(res, filename, method = 'GET') {
    const file = path.join(staticDir, filename);
    let data = await fs.readFile(file, 'utf8');
    const ver = await getAssetVer();
    data = data.replaceAll('{{BASE}}', base).replaceAll('{{VER}}', ver);
    const buf = Buffer.from(data, 'utf8');
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Length': buf.length,
    });
    res.end(method === 'HEAD' ? undefined : buf);
  }

  async function serveStatic(res, pathname) {
    if (!STATIC_PATH_RE.test(pathname)) return false;
    const ext = path.extname(pathname).toLowerCase();
    if (!STATIC_EXT.has(ext)) return false;
    const rel = pathname.slice(1);
    const file = path.resolve(staticDir, rel);
    if (!file.startsWith(path.resolve(staticDir) + path.sep)) return false;
    try {
      const data = await fs.readFile(file);
      res.writeHead(200, {
        ...SECURITY_HEADERS,
        'Content-Type': MIME[ext],
        'Cache-Control': 'no-cache',
        'Content-Length': data.length,
      });
      res.end(data);
      return true;
    } catch (err) {
      if (err && err.code === 'ENOENT') return false;
      throw err;
    }
  }

  function getVersionInfo() {
    if (!projectRoot) return { version: '0.0.0', commit: null };
    return readVersion(projectRoot);
  }

  function getSourceCommit() {
    return getVersionInfo().commit || getVersionInfo().version || null;
  }

  function serveSourceArchive(req, res) {
    if (!projectRoot) { sendJson(res, 404, { error: 'not_found' }); return; }
    const args = [
      '-czf', '-',
      '--exclude=./.env', '--exclude=./.env.*', '--exclude=./node_modules',
      '--exclude=./.git', '--exclude=./data', '--exclude=./backups',
      '--exclude=*.log', '--exclude=*.pem', '--exclude=*.key', '--exclude=*.bak', '--exclude=*.tmp',
      '-C', projectRoot, '.',
    ];
    const child = spawn('tar', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let bytes = 0;
    let failed = false;
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      'Content-Type': 'application/gzip',
      'Content-Disposition': 'attachment; filename="sozvon-source.tar.gz"',
      'Cache-Control': 'no-store',
    });
    child.stdout.on('data', (chunk) => {
      bytes += chunk.length;
      if (bytes > 8 * 1024 * 1024) {
        failed = true;
        child.kill();
        res.destroy();
        return;
      }
      if (!res.destroyed) res.write(chunk);
    });
    child.stderr.on('data', () => { /* ignore */ });
    child.on('error', () => { failed = true; if (!res.headersSent) sendJson(res, 500, { error: 'internal' }); else res.destroy(); });
    child.on('close', (code) => {
      if (!failed && code !== 0 && !res.destroyed) res.destroy();
      else if (!failed && !res.destroyed) res.end();
    });
    req.on('close', () => { if (!res.writableEnded) child.kill(); });
  }

  function isMaintenanceOn() {
    if (config.maintenanceMode) return true;
    const f = config.maintenanceFile ? path.resolve(config.maintenanceFile) : null;
    if (!f) return false;
    try { return fsSync.existsSync(f); } catch { return false; }
  }

  async function serveMaintenance(res, method) {
    const p = path.join(staticDir, 'maintenance.html');
    try {
      let data = await fs.readFile(p, 'utf8');
      const ver = await getAssetVer();
      data = data.replaceAll('{{BASE}}', base).replaceAll('{{VER}}', ver);
      const body = Buffer.from(data, 'utf8');
      res.writeHead(503, { ...SECURITY_HEADERS, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Retry-After': '120', 'Content-Length': body.length });
      if (method === 'HEAD') { res.end(); return; }
      res.end(body);
    } catch {
      res.writeHead(503, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'Retry-After': '120' });
      res.end(method === 'HEAD' ? undefined : 'Технические работы. Сайт временно недоступен. Попробуйте позже.');
    }
  }

  function wantsHtml(req) {
    const a = String(req.headers?.accept || '');
    return a.includes('text/html') || a.includes('*/*');
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>\"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',"'":'&#39;'}[c]));
  }

  function serveErrorHtml(res, method, status, title, text, extraHead = '') {
    const body = `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex,nofollow">
  <meta name="color-scheme" content="dark">
  <title>${escapeHtml(title)} — Zisvit</title>
  <link rel="icon" href="${base}/icons/logo.svg" type="image/svg+xml">
  <link rel="stylesheet" href="${base}/maintenance.css">
  ${extraHead}
</head>
<body>
  <main class="card" role="main">
    <div class="badge">Ошибка ${status}</div>
    <h1>${escapeHtml(title)}</h1>
    <p>${escapeHtml(text)}</p>
    <div class="actions"><a class="btn" href="${base}/host">На главную</a></div>
    <div class="small">Zisvit / курилка</div>
  </main>
</body>
</html>`;
    res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    if (method === 'HEAD') { res.end(); return; }
    res.end(body);
  }

  async function handle(req, res) {
    const method = req.method || 'GET';
    let parsed;
    try {
      parsed = new URL(req.url || '/', 'http://localhost');
    } catch {
      sendJson(res, 400, { error: 'bad_request' });
      return;
    }
    const pathname = stripBasePath(parsed.pathname, base);

    res.on('finish', () => {
      log(`${method} ${templatePath(pathname)} ${res.statusCode}`);
    });

    try {
      if (pathname === '/healthz') {
        if (method !== 'GET' && method !== 'HEAD') {
          sendJson(res, 405, { error: 'method_not_allowed' });
          return;
        }
        const v = getVersionInfo();
        const roomList = typeof rooms.listRooms === 'function' ? rooms.listRooms() : [];
        sendJson(res, 200, { ok: true, service: 'voice-call', version: v.version, rooms: roomList.length });
        return;
      }

      if (pathname === '/api/version') {
        if (method !== 'GET') { sendJson(res, 405, { error: 'method_not_allowed' }); return; }
        const v = getVersionInfo();
        sendJson(res, 200, { name: 'sozvon', ...v });
        return;
      }

      if (isMaintenanceOn() && pathname !== '/healthz') {
        const allowDuringMaintenance = new Set(['/maintenance.css', '/icons/logo.svg', '/cigarette.png', '/manifest.webmanifest']);
        if (allowDuringMaintenance.has(pathname) && (method === 'GET' || method === 'HEAD')) {
          const served = await serveStatic(res, pathname, method);
          if (served) return;
        }
        await serveMaintenance(res, method);
        return;
      }

      if (pathname === '/' && (method === 'GET' || method === 'HEAD')) {
        redirect(res, `${base}/host`);
        return;
      }

      if (pathname === '/api/source-info' && method === 'GET') {
        const v = getVersionInfo(); sendJson(res, 200, { repository: 'sozvon', branch: 'main', version: v.version, commit: v.commit, url: config.sourceRepoUrl || null });
        return;
      }

      if (pathname === '/api/source.tar.gz' && method === 'GET') {
        if (!isHost(req)) { sendJson(res, 401, { error: 'unauthorized' }); return; }
        serveSourceArchive(req, res);
        return;
      }

      if (pathname === '/host' && (method === 'GET' || method === 'HEAD')) {
        await serveHtml(res, 'host.html', method);
        return;
      }

      if (pathname === '/join' && (method === 'GET' || method === 'HEAD')) {
        await serveHtml(res, 'guest.html', method);
        return;
      }

      if (pathname === '/room' && (method === 'GET' || method === 'HEAD')) {
        const roomId = parsed.searchParams.get('roomId');
        if (isHost(req)) {
          await serveHtml(res, 'room.html', method);
          return;
        }
        const owner = getOwner(req);
        if (owner) {
          const ownRoom = rooms.getRoomByOwner(owner.ownerId);
          if (ownRoom && (!roomId || roomId === ownRoom.id)) {
            if (!roomId) {
              redirect(res, `${base}/room?roomId=${encodeURIComponent(ownRoom.id)}`);
              return;
            }
            await serveHtml(res, 'room.html', method);
            return;
          }
        }
        redirect(res, `${base}/host`);
        return;
      }

      if (/^\/j\/[A-Za-z0-9_-]{16,200}$/.test(pathname) && (method === 'GET' || method === 'HEAD')) {
        await serveHtml(res, 'guest.html', method);
        return;
      }

      if (pathname === '/api/me') {
        if (method !== 'GET') { sendJson(res, 405, { error: 'method_not_allowed' }); return; }
        const admin = isHost(req);
        const owner = getOwner(req);
        const ownRoom = owner ? rooms.getRoomByOwner(owner.ownerId) : null;
        sendJson(res, 200, {
          admin,
          owner: !!owner,
          room: ownRoom ? rooms.roomSummary(ownRoom) : null,
        });
        return;
      }

      if (pathname === '/api/host/login') {
        if (method !== 'POST') {
          sendJson(res, 405, { error: 'method_not_allowed' });
          return;
        }
        if (!originAllowed(req)) {
          sendJson(res, 403, { error: 'forbidden_origin' });
          return;
        }
        const key = clientIp(req, config) || 'local';
        const gate = limiter.consume(key);
        if (!gate.allowed) {
          sendJson(res, 429, { error: 'rate_limited' }, { 'Retry-After': String(gate.retryAfterSec) });
          return;
        }
        let body;
        try {
          body = await readJsonBody(req);
        } catch (err) {
          sendJson(res, err.status || 400, { error: 'bad_request' });
          return;
        }
        if (typeof body.password !== 'string' || !verifyPassword(body.password, config.hostPassword)) {
          sendJson(res, 401, { error: 'invalid_password' });
          return;
        }
        limiter.reset(key);
        const token = signSession(config.sessionSecret, { ttlMs: config.sessionTtlMs });
        setHostCookie(req, res, token, Math.floor(config.sessionTtlMs / 1000));
        sendJson(res, 200, { ok: true });
        return;
      }

      if (pathname === '/api/host/logout') {
        if (method !== 'POST') {
          sendJson(res, 405, { error: 'method_not_allowed' });
          return;
        }
        if (!originAllowed(req)) {
          sendJson(res, 403, { error: 'forbidden_origin' });
          return;
        }
        setHostCookie(req, res, '', 0);
        sendJson(res, 200, { ok: true });
        return;
      }

      if (pathname === '/api/host/me') {
        if (method !== 'GET') {
          sendJson(res, 405, { error: 'method_not_allowed' });
          return;
        }
        if (!isHost(req)) {
          sendJson(res, 401, { authenticated: false });
          return;
        }
        sendJson(res, 200, { authenticated: true });
        return;
      }

      if (pathname === '/api/host/rooms') {
        if (method !== 'GET') {
          sendJson(res, 405, { error: 'method_not_allowed' });
          return;
        }
        if (!isHost(req)) {
          sendJson(res, 401, { error: 'unauthorized' });
          return;
        }
        sendJson(res, 200, { rooms: rooms.listRooms() });
        return;
      }

      if (pathname === '/api/host/stats') {
        if (method !== 'GET') { sendJson(res, 405, { error: 'method_not_allowed' }); return; }
        if (!isHost(req)) { sendJson(res, 401, { error: 'unauthorized' }); return; }
        const mem = process.memoryUsage();
        sendJson(res, 200, {
          ok: true,
          version: getVersionInfo(),
          uptimeSec: Math.round(process.uptime()),
          rooms: rooms.listRooms().length,
          sfu: !!config.livekitEnabled,
          rssMb: Math.round(mem.rss / 1024 / 1024),
          heapUsedMb: Math.round(mem.heapUsed / 1024 / 1024),
          now: Date.now(),
        });
        return;
      }

      if (pathname === '/api/host/room/open') {
        if (method !== 'POST') { sendJson(res, 405, { error: 'method_not_allowed' }); return; }
        if (!originAllowed(req)) { sendJson(res, 403, { error: 'forbidden_origin' }); return; }
        const admin = isHost(req);
        const owner = getOwner(req);
        if (!admin && !owner) { sendJson(res, 401, { error: 'unauthorized' }); return; }
        let body;
        try { body = await readJsonBody(req, 4096); } catch (err) { sendJson(res, err.status || 400, { error: 'bad_request' }); return; }
        const roomId = isObj(body) ? String(body.roomId || '') : '';
        const room = admin ? (roomId ? rooms.getRoom(roomId) : rooms.getAnyRoom()) : rooms.getRoomByOwner(owner.ownerId);
        if (!room) { sendJson(res, 404, { error: 'room_not_found' }); return; }
        if (!admin && room.ownerId !== owner.ownerId) { sendJson(res, 403, { error: 'forbidden' }); return; }
        const open = isObj(body) ? !!body.open : false;
        const updated = rooms.setRoomOpen(room.id, open);
        sendJson(res, 200, { ok: true, room: updated });
        return;
      }

      if (pathname === '/api/host/room') {
        if (method === 'GET') {
          const admin = isHost(req);
          const owner = getOwner(req);
          const roomId = parsed.searchParams.get('roomId');
          if (admin) {
            sendJson(res, 200, { room: rooms.getRoomSummary(roomId) });
            return;
          }
          if (owner) {
            const own = rooms.getRoomByOwner(owner.ownerId);
            if (own && (!roomId || roomId === own.id)) {
              sendJson(res, 200, { room: rooms.roomSummary(own) });
              return;
            }
          }
          sendJson(res, 401, { error: 'unauthorized' });
          return;
        }
        if (method === 'DELETE') {
          if (!originAllowed(req)) {
            sendJson(res, 403, { error: 'forbidden_origin' });
            return;
          }
          const admin = isHost(req);
          const owner = getOwner(req);
          const roomId = parsed.searchParams.get('roomId');
          const fullDelete = parsed.searchParams.get('delete') === '1' || parsed.searchParams.get('full') === '1';
          let room = roomId ? rooms.getRoomById(roomId) : (admin ? rooms.activeRoom : null);
          if (!room && !admin && owner) room = rooms.getRoomByOwner(owner.ownerId);
          if (!admin) {
            if (!owner || !room || room.ownerId !== owner.ownerId) {
              sendJson(res, 401, { error: 'unauthorized' });
              return;
            }
          }
          if (room) {
            if (!fullDelete) rooms.endRoomSession(room, 'ended');
            else rooms.closeRoom(room, 'ended');
          }
          sendJson(res, 200, { ok: true, room: room && !fullDelete ? rooms.roomSummary(room) : null });
          return;
        }
        sendJson(res, 405, { error: 'method_not_allowed' });
        return;
      }

      if (pathname === '/api/suggestions') {
        if (!suggestions) { sendJson(res, 404, { error: 'not_found' }); return; }
        if (method === 'POST') {
          const ip = clientIp(req, config) || 'unknown';
          const limitRes = suggestionLimiter?.consume?.(ip) ?? { allowed: true };
          if (!limitRes.allowed) {
            const ra = limitRes.retryAfterSec || 60;
            sendJson(res, 429, { error: 'rate_limited', retryAfter: ra }, { 'Retry-After': String(ra) });
            return;
          }
          try {
            const body = await readJsonBody(req, 4096);
            const text = isObj(body) ? String(body.text || '') : '';
            const name = isObj(body) ? String(body.name || '') : '';
            const contact = isObj(body) ? String(body.contact || '') : '';
            const ua = String(req.headers['user-agent'] || '').slice(0, 180);
            const item = suggestions.add({ text, name, contact, ua });
            log(`suggestion added id=${item.id} ip=${ip}`);
            sendJson(res, 200, { ok: true, id: item.id });
            return;
          } catch (err) {
            if (err?.code === 'INVALID') { sendJson(res, 400, { error: 'invalid_message', message: err.message }); return; }
            if (err?.status === 413) { sendJson(res, 413, { error: 'too_large' }); return; }
            sendJson(res, 400, { error: 'bad_request' });
            return;
          }
        }
        sendJson(res, 405, { error: 'method_not_allowed' }, { Allow: 'POST' });
        return;
      }

      if (pathname === '/api/host/suggestions') {
        if (!suggestions) { sendJson(res, 404, { error: 'not_found' }); return; }
        const admin = isHost(req);
        if (method === 'GET') {
          if (!admin) { sendJson(res, 401, { error: 'unauthorized' }); return; }
          sendJson(res, 200, { ok: true, items: suggestions.list({ limit: 300 }) });
          return;
        }
        if (method === 'DELETE') {
          if (!admin) { sendJson(res, 401, { error: 'unauthorized' }); return; }
          if (!originAllowed(req)) { sendJson(res, 403, { error: 'forbidden_origin' }); return; }
          try {
            const body = await readJsonBody(req, 4096);
            if (isObj(body) && body.clear === true) {
              suggestions.clear();
              sendJson(res, 200, { ok: true, cleared: true });
              return;
            }
            const id = isObj(body) ? String(body.id || '') : '';
            if (!id) { sendJson(res, 400, { error: 'invalid_message' }); return; }
            const removed = suggestions.remove(id);
            sendJson(res, 200, { ok: true, removed });
            return;
          } catch (err) {
            if (err?.status === 413) { sendJson(res, 413, { error: 'too_large' }); return; }
            sendJson(res, 400, { error: 'bad_request' });
            return;
          }
        }
        sendJson(res, 405, { error: 'method_not_allowed' }, { Allow: 'GET, DELETE' });
        return;
      }

      if (pathname === '/api/rooms/open') {
        if (method !== 'GET') { sendJson(res, 405, { error: 'method_not_allowed' }); return; }
        sendJson(res, 200, { ok: true, rooms: rooms.listOpenRooms() });
        return;
      }

      if (pathname === '/api/rooms') {
        if (method !== 'POST') {
          sendJson(res, 405, { error: 'method_not_allowed' });
          return;
        }
        if (!originAllowed(req)) {
          sendJson(res, 403, { error: 'forbidden_origin' });
          return;
        }
        let body;
        try {
          body = await readJsonBody(req);
        } catch (err) {
          sendJson(res, err.status || 400, { error: 'bad_request' });
          return;
        }
        const admin = isHost(req);
        let owner = getOwner(req);
        if (!admin) {
          const key = `create:${clientIp(req, config) || 'local'}`;
          const gate = (createLimiter || limiter).consume(key);
          if (!gate.allowed) {
            sendJson(res, 429, { error: 'rate_limited' }, { 'Retry-After': String(gate.retryAfterSec) });
            return;
          }
          if (!owner) {
            const ownerId = newOwnerId();
            const token = signOwner(config.sessionSecret, ownerId);
            setOwnerCookie(req, res, token);
            owner = { ownerId };
          } else {
            const existing = rooms.getRoomByOwner(owner.ownerId);
            if (existing) {
              sendJson(res, 409, { error: 'owner_room_exists', room: rooms.roomSummary(existing) });
              return;
            }
          }
        }
        try {
          const b = isObj(body) ? body : {};
          const requestedMax = Object.prototype.hasOwnProperty.call(b, 'maxParticipants') ? b.maxParticipants : undefined;
          const persistent = !!b.persistent;
          const open = !!b.open;
          const room = rooms.createRoom(requestedMax, { ownerId: admin ? null : owner.ownerId, persistent, open });
          sendJson(res, 201, { room: rooms.roomSummary(room), owned: !admin });
          return;
        } catch (err) {
          if (err instanceof RoomError && err.code === 'BAD_LIMIT') {
            sendJson(res, 400, { error: 'bad_limit', message: err.message });
            return;
          }
          if (err instanceof RoomError && (err.code === 'ROOM_EXISTS' || err.code === 'ROOM_LIMIT' || err.code === 'OWNER_ROOM_EXISTS')) {
            const payload = { error: err.code.toLowerCase() };
            if (err.code === 'OWNER_ROOM_EXISTS' && owner) {
              const existing = rooms.getRoomByOwner(owner.ownerId);
              if (existing) payload.room = rooms.roomSummary(existing);
            }
            sendJson(res, 409, payload);
            return;
          }
          throw err;
        }
      }

      if (pathname.startsWith('/api/')) {
        sendJson(res, 404, { error: 'not_found' });
        return;
      }

      if (method === 'GET' || method === 'HEAD') {
        const served = await serveStatic(res, pathname, method);
        if (served) return;
      }

      if (wantsHtml(req) && (method === 'GET' || method === 'HEAD')) {
        serveErrorHtml(res, method, 404, 'Страница не найдена', 'Такой страницы нет. Проверьте ссылку или вернитесь на главную.');
        return;
      }
      res.writeHead(404, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(method === 'HEAD' ? undefined : 'Not found');
    } catch (err) {
      logErr(`http handler error: ${err.message}`);
      if (!res.headersSent) {
        const isApi = pathname && pathname.startsWith('/api/');
        if (!isApi && wantsHtml(req)) {
          serveErrorHtml(res, method, 500, 'Что-то пошло не так', 'Произошла внутренняя ошибка. Попробуйте обновить страницу чуть позже.');
        } else {
          sendJson(res, 500, { error: 'internal' });
        }
      } else {
        try { res.end(); } catch { /* ignore */ }
      }
    }
  }

  return handle;
}
