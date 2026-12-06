/**
 * 房间级端到端加密（可选）。
 * 口令永不发往服务端：PBKDF2(SHA-256, 200k) 派生 AES-GCM 密钥，密文以 base64 存储。
 * 加密房间的服务端搜索关闭，改为浏览器本地过滤。
 */
const enc = new TextEncoder();
const dec = new TextDecoder();

let cachedKey = null;
let cachedSecret = null;

async function deriveKey(secret) {
  if (cachedKey && cachedSecret === secret) return cachedKey;
  const salt = enc.encode('chat-v2-room-salt');
  const baseKey = await crypto.subtle.importKey('raw', enc.encode(secret), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 200000, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
  cachedKey = key;
  cachedSecret = secret;
  return key;
}

const b64 = (buf) => {
  const bytes = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 1) s += String.fromCharCode(bytes[i]);
  return btoa(s);
};

const unb64 = (str) => {
  const raw = atob(str);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  return bytes;
};

export async function encryptText(secret, text) {
  const key = await deriveKey(secret);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(text));
  return `E2E1.${b64(iv)}.${b64(ct)}`;
}

export async function decryptText(secret, payload) {
  if (typeof payload !== 'string' || !payload.startsWith('E2E1.')) return payload;
  const [, ivB64, ctB64] = payload.split('.');
  const key = await deriveKey(secret);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(ivB64) }, key, unb64(ctB64));
  return dec.decode(pt);
}

export async function encryptBytes(secret, arrayBuffer) {
  const key = await deriveKey(secret);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, arrayBuffer);
  const out = new Uint8Array(12 + ct.byteLength);
  out.set(iv, 0);
  out.set(new Uint8Array(ct), 12);
  return out.buffer;
}

export async function decryptBytes(secret, arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  const iv = bytes.slice(0, 12);
  const ct = bytes.slice(12);
  const key = await deriveKey(secret);
  return crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
}

export function isEncrypted(payload) {
  return typeof payload === 'string' && payload.startsWith('E2E1.');
}
