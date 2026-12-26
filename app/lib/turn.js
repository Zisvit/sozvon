// @ts-check
import crypto from 'node:crypto';

export function makeTurnCredentials(secret, peerId, { ttlSec = 3600, now = Date.now() } = {}) {
  const expiry = Math.floor(now / 1000) + ttlSec;
  const username = `${expiry}:${peerId}`;
  const password = crypto.createHmac('sha1', secret).update(username).digest('base64');
  return { username, password, ttlSec };
}

export const DEFAULT_STUN_URLS = ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'];
export const STUN_URLS = DEFAULT_STUN_URLS;

export function buildIceServers(config, peerId, { now = Date.now() } = {}) {
  const stunUrls = Array.isArray(config.stunUrls) && config.stunUrls.length ? config.stunUrls : DEFAULT_STUN_URLS;
  const servers = [{ urls: [...stunUrls] }];
  const urls = Array.isArray(config.turnUrls) && config.turnUrls.length
    ? config.turnUrls
    : (config.turnUrl ? [config.turnUrl] : []);
  if (config.turnSecret && urls.length) {
    const cred = makeTurnCredentials(config.turnSecret, peerId, { ttlSec: config.turnTtlSec ?? 3600, now });
    servers.push({ urls, username: cred.username, credential: cred.password });
  }
  return servers;
}
