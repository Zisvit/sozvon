import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { loadConfig, stripBasePath } from './lib/config.js';
import { LoginRateLimiter, verifySession, verifyOwner, parseCookies } from './lib/auth.js';
import { RoomManager } from './lib/rooms.js';
import { Gateway } from './lib/gateway.js';
import { createHttpHandler } from './lib/http-app.js';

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
const handler = createHttpHandler({ config, rooms, limiter, createLimiter, staticDir, projectRoot: path.resolve(__dirname, '..'), logger });
const server = http.createServer((req, res) => {
  handler(req, res).catch((err) => {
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

server.on('upgrade', (req, socket, head) => {
  let url;
  try {
    url = new URL(req.url || '/', 'http://localhost');
  } catch {
    socket.destroy();
    return;
  }
  const pathname = stripBasePath(url.pathname, config.basePath);
  if (pathname !== '/ws') {
    socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
    socket.destroy();
    return;
  }
  if (!wsOriginAllowed(req)) {
    socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
    socket.destroy();
    return;
  }
  const ip = req.socket.remoteAddress || 'unknown';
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

function shutdown(signal) {
  logger.info(`shutting down (${signal})`);
  try {
    wss.clients.forEach((ws) => ws.close(1001, 'shutdown'));
  } catch {
    // ignore
  }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
