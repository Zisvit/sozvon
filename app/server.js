import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { loadConfig, stripBasePath } from './lib/config.js';
import { LoginRateLimiter, verifySession, verifyOwner, parseCookies } from './lib/auth.js';
import { RoomManager } from './lib/rooms.js';
import { Gateway } from './lib/gateway.js';
import { createHttpHandler } from './lib/http-app.js';
import { SuggestionsStore } from './lib/suggestions.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const staticDir = path.join(__dirname, 'public');

const logger = {
  info: (msg) => console.log(`${new Date().toISOString()} INFO ${msg}`),
  error: (msg) => console.error(`${new Date().toISOString()} ERROR ${msg}`),
};

let config;
try {
  config = loadConfig(process.env);
} catch (err) {
  logger.error(`config error: ${err.message}`);
  process.exit(1);
}

const rooms = new RoomManager({ config, logger });
const limiter = new LoginRateLimiter();
const createLimiter = new LoginRateLimiter({ max: 10, windowMs: 10 * 60 * 1000, globalMax: 60 });
const suggestionLimiter = new LoginRateLimiter({ max: 5, windowMs: 10 * 60 * 1000, globalMax: 60 });
const suggestions = new SuggestionsStore({ config, logger });
const baseHandler = createHttpHandler({ config, rooms, limiter, createLimiter, suggestionLimiter, suggestions, staticDir, projectRoot: path.resolve(__dirname, '..'), logger });
const handler = (req, res) => {
  try {
    const u = new URL(req.url || '/', 'http://localhost');
    const pathname = stripBasePath(u.pathname, config.basePath);
    if (pathname === '/livekit' || pathname.startsWith('/livekit/')) {
      return proxyLivekitHttp(req, res, pathname);
    }
  } catch {}
  return baseHandler(req, res);
};
const server = http.createServer((req, res) => {
  Promise.resolve(handler(req, res)).catch((err) => {
    logger.error(`unhandled http error: ${err.message}`);
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Internal error');
    } else {
      try {
        res.end();
      } catch {
        // ignore
      }
    }
  });
});

const wss = new WebSocketServer({ noServer: true, maxPayload: 96 * 1024 });
const gateway = new Gateway({ rooms, config, logger });

const WS_MAX_TOTAL = 1000;
const WS_MAX_PER_IP = 60;
const wsConnByIp = new Map();
function wsIpCount(ip) { return wsConnByIp.get(ip) || 0; }
function wsIpInc(ip) { wsConnByIp.set(ip, wsIpCount(ip) + 1); }
function wsIpDec(ip) {
  const n = wsIpCount(ip) - 1;
  if (n <= 0) wsConnByIp.delete(ip); else wsConnByIp.set(ip, n);
}

function wsOriginAllowed(req) {
  const origin = req.headers.origin;
  if (!origin) return true; // non-browser / same-origin clients
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}
function wsClientIp(req) {
  if (config && config.trustProxy) {
    const fwd = req.headers['x-forwarded-for'];
    if (typeof fwd === 'string' && fwd.trim()) return fwd.split(',')[0].trim().slice(0, 120) || 'unknown';
    const real = req.headers['x-real-ip'];
    if (typeof real === 'string' && real.trim()) return real.trim().slice(0, 120);
  }
  return req.socket?.remoteAddress || 'unknown';
}
function livekitTarget(pathname, search) {
  const p = pathname.replace(/^\/livekit/, '') || '/';
  return p + (search || '');
}

function proxyLivekitHttp(req, res, pathname) {
  if (!config.livekitUrl) { res.writeHead(502); res.end('livekit not configured'); return; }
  const target = new URL(config.livekitUrl);
  const u = new URL(req.url || '/', 'http://localhost');
  const opts = {
    hostname: target.hostname,
    port: target.port || 7880,
    path: livekitTarget(pathname, u.search),
    method: req.method,
    headers: { ...req.headers, host: target.host },
  };
  const proxyReq = http.request(opts, (proxyRes) => {
    res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
    proxyRes.pipe(res);
  });
  proxyReq.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end('livekit upstream error'); });
  req.pipe(proxyReq);
}

function proxyLivekitWs(req, socket, head, pathname) {
  if (!config.livekitUrl) { socket.destroy(); return; }
  const target = new URL(config.livekitUrl);
  const u = new URL(req.url || '/', 'http://localhost');
  const opts = {
    hostname: target.hostname,
    port: target.port || 7880,
    path: livekitTarget(pathname, u.search),
    method: req.method,
    headers: { ...req.headers, host: target.host },
  };
  const proxyReq = http.request(opts);
  proxyReq.on('upgrade', (proxyRes, proxySocket, proxyHead) => {
    let hdr = 'HTTP/1.1 101 Switching Protocols\r\n';
    for (let i = 0; i < proxyRes.rawHeaders.length; i += 2) hdr += `${proxyRes.rawHeaders[i]}: ${proxyRes.rawHeaders[i + 1]}\r\n`;
    hdr += '\r\n';
    socket.write(hdr);
    if (proxyHead && proxyHead.length) socket.write(proxyHead);
    proxySocket.pipe(socket);
    socket.pipe(proxySocket);
    proxySocket.on('error', () => socket.destroy());
    socket.on('end', () => proxySocket.destroy());
    proxySocket.on('error', () => socket.destroy());
    proxySocket.on('end', () => socket.destroy());
  });
  proxyReq.on('error', () => { try { socket.destroy(); } catch {} });
  socket.on('error', () => { try { proxyReq.destroy(); } catch {} });
  proxyReq.end();
}



server.on('upgrade', (req, socket, head) => {
  let url;
  try {
    url = new URL(req.url || '/', 'http://localhost');
  } catch {
    socket.destroy();
    return;
  }
  const pathname = stripBasePath(url.pathname, config.basePath);
  if (pathname === '/livekit' || pathname.startsWith('/livekit/')) {
    proxyLivekitWs(req, socket, head, pathname);
    return;
  }
  if (pathname !== '/ws') {
    socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
    socket.destroy();
    return;
  }
  // maintenance mode: reject new WS connections
  try {
    const mOn = (String(process.env.MAINTENANCE_MODE||'').trim() === '1' || String(process.env.MAINTENANCE_MODE||'').toLowerCase() === 'true')
      || (config.maintenanceFile && fs.existsSync(path.resolve(config.maintenanceFile)));
    if (mOn) {
      socket.write('HTTP/1.1 503 Service Unavailable\r\nRetry-After: 120\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
  } catch {}
  if (!wsOriginAllowed(req)) {
    socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
    socket.destroy();
    return;
  }
  const ip = wsClientIp(req);
  const total = wss.clients.size;
  if (total >= WS_MAX_TOTAL || wsIpCount(ip) >= WS_MAX_PER_IP) {
    socket.write('HTTP/1.1 429 Too Many Requests\r\nRetry-After: 10\r\nConnection: close\r\n\r\n');
    socket.destroy();
    return;
  }
  const cookies = parseCookies(req.headers.cookie || '');
  const hostAuthenticated = verifySession(cookies.vc_host, config.sessionSecret);
  const owner = verifyOwner(cookies.vc_owner, config.sessionSecret);
  wss.handleUpgrade(req, socket, head, (ws) => {
    wsIpInc(ip);
    ws.once('close', () => wsIpDec(ip));
    gateway.attach(ws, { hostAuthenticated, ownerId: owner?.ownerId || null, ip });
  });
});

server.listen(config.port, config.host, () => {
  logger.info(`voice-call listening on ${config.host}:${config.port} base=${config.basePath || '/'}`);
});

let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info(`shutting down (${signal})`);
  try { rooms._saveState(); } catch (err) { logger.error(`state save on shutdown: ${err?.message || err}`); }
  try {
    wss.clients.forEach((ws) => { try { ws.close(1001, 'shutdown'); } catch {} });
  } catch {
    // ignore
  }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('uncaughtException', (err) => {
  logger.error(`uncaughtException: ${err?.stack || err?.message || err}`);
  shutdown('uncaughtException');
});
process.on('unhandledRejection', (reason) => {
  logger.error(`unhandledRejection: ${reason?.stack || reason?.message || reason}`);
});
