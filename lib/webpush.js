// Sending one Web Push message (moved out of server.js on November 29, 2026, so scripts/corral-health.js can
// tell the phone when the server itself is down). The message is encrypted for the phone (RFC 8291) and
// signed with Corral's own key (VAPID, RFC 8292), so the browser's push service carries it without being able
// to read it. `keys` is what push.json holds: { publicKey, privateKey (JWK) }.
const crypto = require('crypto');

const b64u = (buf) => Buffer.from(buf).toString('base64url');

function vapidHeader(keys, endpoint) {
  const aud = new URL(endpoint).origin;
  const head = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const claims = b64u(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: 'https://github.com/ismayc/corral' }));
  const key = crypto.createPrivateKey({ key: keys.privateKey, format: 'jwk' });
  const sig = crypto.sign('sha256', Buffer.from(`${head}.${claims}`), { key, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${head}.${claims}.${b64u(sig)}, k=${keys.publicKey}`;
}

// aes128gcm content encoding for one subscription (RFC 8291 section 3 and RFC 8188).
function encryptPush(sub, payload) {
  const uaPublic = Buffer.from(sub.keys.p256dh, 'base64url');
  const authSecret = Buffer.from(sub.keys.auth, 'base64url');
  const ecdh = crypto.createECDH('prime256v1');
  const asPublic = ecdh.generateKeys();
  const shared = ecdh.computeSecret(uaPublic);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', shared, authSecret, Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]), 32));
  const salt = crypto.randomBytes(16);
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(4096, 16);
  header[20] = asPublic.length;
  return Buffer.concat([header, asPublic, body]);
}

// Sends `message` (an object, sent as JSON) to one subscription. Answers 'ok', 'gone' (the phone dropped the
// subscription), or 'failed'.
async function sendPush(keys, sub, message) {
  try {
    const r = await fetch(sub.endpoint, {
      method: 'POST',
      headers: { Authorization: vapidHeader(keys, sub.endpoint), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '3600', Urgency: 'high' },
      body: encryptPush(sub, JSON.stringify(message)),
      signal: AbortSignal.timeout(10000),
    });
    if (r.status === 404 || r.status === 410) return 'gone';
    if (!r.ok) console.error(`push to ${new URL(sub.endpoint).host} failed: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
    return r.ok ? 'ok' : 'failed';
  } catch (e) { console.error('push failed:', e.message); return 'failed'; }
}

module.exports = { b64u, vapidHeader, encryptPush, sendPush };
