import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import { spawn, execFileSync } from 'node:child_process';
import path from 'node:path';
import { stripBasePath } from './config.js';
import { verifyPassword, signSession, verifySession, parseCookies } from './auth.js';
import { RoomError } from './rooms.js';

const COOKIE_NAME = 'vc_host';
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
const STATIC_PATH_RE = /^\/(?:[A-Za-z0-9._-]+|icons\/[A-Za-z0-9._-]+)$/;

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

export function createHttpHandler({ config, rooms, limiter, staticDir, projectRoot = null, logger = null }) {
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

  function setHostCookie(req, res, token, maxAgeSec) {
    const attrs = [
      `${COOKIE_NAME}=${token}`,
      'HttpOnly',
      'SameSite=Lax',
      `Path=${cookiePath}`,
      `Max-Age=${maxAgeSec}`,
    ];
    if (config.cookieSecure) attrs.push('Secure');
    res.setHeader('Set-Cookie', attrs.join('; '));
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

  async function serveHtml(res, filename) {
    const file = path.join(staticDir, filename);
    let data = await fs.readFile(file, 'utf8');
    data = data.replaceAll('{{BASE}}', base);
    const buf = Buffer.from(data, 'utf8');
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Length': buf.length,
    });
    res.end(buf);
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

  function getSourceCommit() {
    if (!projectRoot) return null;
    try {
      return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: projectRoot, encoding: 'utf8' }).trim();
    } catch { /* prod may ship without .git */ }
    try {
      const v = fsSync.readFileSync(path.join(projectRoot, 'VERSION'), 'utf8').trim();
      return v || null;
    } catch { return null; }
  }

  function serveSourceArchive(req, res) {
    if (!projectRoot) { sendJson(res, 404, { error: 'not_found' }); return; }
    const args = [
      '-czf', '-',
      '--exclude=./.env', '--exclude=./.env.*', '--exclude=./node_modules',
      '--exclude=./.git', '--exclude=*.log', '--exclude=*.pem', '--exclude=*.key',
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
        sendJson(res, 200, { ok: true, service: 'voice-call' });
        return;
      }

      if (pathname === '/' && method === 'GET') {
        redirect(res, `${base}/host`);
        return;
      }

      if (pathname === '/api/source-info' && method === 'GET') {
        sendJson(res, 200, { repository: 'sozvon', branch: 'main', commit: getSourceCommit(), url: config.sourceRepoUrl || null });
        return;
      }

      if (pathname === '/api/source.tar.gz' && method === 'GET') {
        if (!isHost(req)) { sendJson(res, 401, { error: 'unauthorized' }); return; }
        serveSourceArchive(req, res);
        return;
      }

      if (pathname === '/host' && method === 'GET') {
        await serveHtml(res, 'host.html');
        return;
      }

      if (pathname === '/join' && method === 'GET') {
        await serveHtml(res, 'guest.html');
        return;
      }

      if (pathname === '/room' && method === 'GET') {
        if (!isHost(req)) {
          redirect(res, `${base}/host`);
          return;
        }
        await serveHtml(res, 'room.html');
        return;
      }

      if (/^\/j\/[A-Za-z0-9_-]{16,200}$/.test(pathname) && method === 'GET') {
        await serveHtml(res, 'guest.html');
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
        const key = req.socket.remoteAddress || 'local';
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

      if (pathname === '/api/host/room') {
        if (method === 'GET') {
          if (!isHost(req)) {
            sendJson(res, 401, { error: 'unauthorized' });
            return;
          }
          const roomId = parsed.searchParams.get('roomId');
          sendJson(res, 200, { room: rooms.getRoomSummary(roomId) });
          return;
        }
        if (method === 'DELETE') {
          if (!originAllowed(req)) {
            sendJson(res, 403, { error: 'forbidden_origin' });
            return;
          }
          if (!isHost(req)) {
            sendJson(res, 401, { error: 'unauthorized' });
            return;
          }
          const roomId = parsed.searchParams.get('roomId');
          const room = roomId ? rooms.getRoomById(roomId) : rooms.activeRoom;
          if (room) rooms.closeRoom(room, 'ended');
          sendJson(res, 200, { ok: true });
          return;
        }
        sendJson(res, 405, { error: 'method_not_allowed' });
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
        if (!isHost(req)) {
          sendJson(res, 401, { error: 'unauthorized' });
          return;
        }
        let body;
        try {
          body = await readJsonBody(req);
        } catch (err) {
          sendJson(res, err.status || 400, { error: 'bad_request' });
          return;
        }
        try {
          const requestedMax = Object.prototype.hasOwnProperty.call(body, 'maxParticipants') ? body.maxParticipants : undefined;
          const room = rooms.createRoom(requestedMax);
          sendJson(res, 201, { room: rooms.roomSummary(room) });
          return;
        } catch (err) {
          if (err instanceof RoomError && err.code === 'BAD_LIMIT') {
            sendJson(res, 400, { error: 'bad_limit', message: err.message });
            return;
          }
          if (err instanceof RoomError && (err.code === 'ROOM_EXISTS' || err.code === 'ROOM_LIMIT')) {
            sendJson(res, 409, { error: err.code.toLowerCase() });
            return;
          }
          throw err;
        }
      }

      if (pathname.startsWith('/api/')) {
        sendJson(res, 404, { error: 'not_found' });
        return;
      }

      if (method === 'GET') {
        const served = await serveStatic(res, pathname);
        if (served) return;
      }

      res.writeHead(404, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end('Not found');
    } catch (err) {
      logErr(`http handler error: ${err.message}`);
      if (!res.headersSent) {
        sendJson(res, 500, { error: 'internal' });
      } else {
        try {
          res.end();
        } catch {
          // ignore
        }
      }
    }
  }

  return handle;
}
