// @ts-check
export function normalizeBasePath(value) {
  let base = String(value ?? '').trim();
  if (!base || base === '/') return '';
  if (!base.startsWith('/')) base = '/' + base;
  base = base.replace(/\/+$/, '');
  if (base === '/') return '';
  return base;
}

export function stripBasePath(pathname, basePath) {
  if (!basePath) return pathname || '/';
  if (pathname === basePath) return '/';
  if (pathname.startsWith(basePath + '/')) return pathname.slice(basePath.length) || '/';
  return pathname || '/';
}

export function buildTurnUrl(turnHost) {
  const host = String(turnHost ?? '').trim();
  if (!host) return '';
  if (/^turns?:/i.test(host)) return host;
  const withPort = host.includes(':') ? host : `${host}:10000`;
  return `turns:${withPort}?transport=tcp`;
}

function parseIntStrict(value, fallback, name, min, max) {
  if (value === undefined || value === '') return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new Error(`Invalid ${name}: expected integer ${min}..${max}`);
  }
  return n;
}

function requireSecret(value, name, minLen) {
  const s = String(value ?? '');
  if (s.length < minLen) {
    throw new Error(`${name} must be at least ${minLen} characters`);
  }
  return s;
}

export function loadConfig(env = process.env) {
  const hostPassword = requireSecret(env.HOST_PASSWORD, 'HOST_PASSWORD', 12);
  const sessionSecret = requireSecret(env.SESSION_SECRET, 'SESSION_SECRET', 32);
  const basePath = normalizeBasePath(env.BASE_PATH ?? '/call');
  const publicUrl = String(env.PUBLIC_URL ?? 'https://serv.tailff5581.ts.net:8443').replace(/\/+$/, '');
  const turnHost = String(env.TURN_HOST ?? 'serv.tailff5581.ts.net:10000').trim();
  const turnUrlsRaw = String(env.TURN_URLS ?? '').trim();
  const turnPublicIp = String(env.TURN_PUBLIC_IP ?? '').trim();
  const turnSecret = (turnHost || turnUrlsRaw) ? requireSecret(env.TURN_SECRET, 'TURN_SECRET', 32) : '';
  let turnUrls = [];
  if (turnUrlsRaw) turnUrls = turnUrlsRaw.split(',').map((s) => s.trim()).filter(Boolean);
  else if (turnHost) turnUrls = [buildTurnUrl(turnHost)];
  if (turnPublicIp && turnSecret) {
    for (const u of [`turn:${turnPublicIp}:3478?transport=udp`, `turn:${turnPublicIp}:3478?transport=tcp`]) {
      if (!turnUrls.includes(u)) turnUrls.push(u);
    }
  }
  const maxParticipants = parseIntStrict(env.MAX_PARTICIPANTS, 4, 'MAX_PARTICIPANTS', 2, 50);
  const port = parseIntStrict(env.PORT, 18090, 'PORT', 1, 65535);
  const host = String(env.HOST ?? '127.0.0.1');
  const cookieSecure = env.COOKIE_SECURE !== 'false';
  const pendingTimeoutMs = parseIntStrict(env.PENDING_TIMEOUT_MS, 120000, 'PENDING_TIMEOUT_MS', 500, 3600000);
  const guestResumeMs = parseIntStrict(env.GUEST_RESUME_MS, 1800000, 'GUEST_RESUME_MS', 500, 7200000);
  const hostGraceMs = parseIntStrict(env.HOST_GRACE_MS, 60000, 'HOST_GRACE_MS', 500, 3600000);

  const stunUrlsRaw = String(env.STUN_URLS ?? '').trim();
  const stunUrls = stunUrlsRaw
    ? stunUrlsRaw.split(',').map((s) => s.trim()).filter(Boolean)
    : ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'];

  const livekitUrl = String(env.LIVEKIT_URL ?? '').trim();
  const livekitPublicUrl = String(env.LIVEKIT_PUBLIC_URL ?? '').trim();
  const livekitApiKey = String(env.LIVEKIT_API_KEY ?? '').trim();
  const livekitApiSecret = String(env.LIVEKIT_API_SECRET ?? '').trim();
  if ((livekitApiKey && !livekitApiSecret) || (!livekitApiKey && livekitApiSecret)) {
    throw new Error('LIVEKIT_API_KEY and LIVEKIT_API_SECRET must be set together');
  }
  const livekitEnabled = !!(livekitUrl && livekitPublicUrl && livekitApiKey && livekitApiSecret);

  const stateFile = String(env.STATE_FILE ?? '').trim();
  const maxRoomAgeMs = parseIntStrict(env.MAX_ROOM_AGE_MS, 12 * 60 * 60 * 1000, 'MAX_ROOM_AGE_MS', 60_000, 7 * 24 * 60 * 60 * 1000);
  const maintenanceFile = String(env.MAINTENANCE_FILE ?? './data/maintenance.on').trim();
  const maintenanceMode = String(env.MAINTENANCE_MODE ?? '').trim() === '1' || String(env.MAINTENANCE_MODE ?? '').trim().toLowerCase() === 'true';
  const sourceRepoUrl = String(env.SOURCE_REPO_URL ?? '').trim() || 'https://github.com/Zisvit/sozvon';
  const trustProxy = String(env.TRUST_PROXY ?? '').trim() === '1' || String(env.TRUST_PROXY ?? '').trim().toLowerCase() === 'true';
  return {
    hostPassword,
    sessionSecret,
    basePath,
    publicUrl,
    turnHost,
    turnSecret,
    turnUrl: turnUrls[0] || '',
    turnUrls,
    stunUrls,
    maxParticipants,
    port,
    host,
    cookieSecure,
    pendingTimeoutMs,
    guestResumeMs,
    hostGraceMs,
    sessionTtlMs: 7 * 24 * 60 * 60 * 1000, // 7 days
    turnTtlSec: 3600,
    livekitUrl,
    livekitPublicUrl,
    livekitApiKey,
    livekitApiSecret,
    livekitEnabled,
    stateFile,
    maxRoomAgeMs,
    maintenanceFile,
    maintenanceMode,
    sourceRepoUrl,
    trustProxy,
  };
}
