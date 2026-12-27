// @ts-check
import crypto from 'node:crypto';

function b64url(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input));
  return buf.toString('base64url');
}

function signJwt(payload, secret) {
  const header = { alg: 'HS256', typ: 'JWT' };
  const data = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`;
  const sig = crypto.createHmac('sha256', secret).update(data).digest('base64url');
  return `${data}.${sig}`;
}

export function createLiveKitToken({ apiKey, apiSecret, roomName, identity, name, ttlSec = 3600, canPublish = true, canSubscribe = true, now = Date.now() }) {
  const nowSec = Math.floor(now / 1000);
  const payload = {
    iss: apiKey,
    sub: identity,
    name: name || identity,
    nbf: nowSec - 10,
    exp: nowSec + ttlSec,
    iat: nowSec,
    jti: crypto.randomBytes(8).toString('hex'),
    video: {
      roomJoin: true,
      room: roomName,
      canPublish: !!canPublish,
      canSubscribe: !!canSubscribe,
      canPublishData: true,
    },
  };
  return signJwt(payload, apiSecret);
}
