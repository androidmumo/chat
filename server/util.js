'use strict';
const crypto = require('crypto');

const now = () => Date.now();

function newId(prefix = '') {
  return prefix + crypto.randomUUID().replace(/-/g, '').slice(0, 20);
}

/** 定长短 ID（房间/设备用，肉眼可读） */
function shortId(n = 8) {
  const alphabet = 'abcdefghijkmnpqrstuvwxyz23456789';
  let s = '';
  const bytes = crypto.randomBytes(n);
  for (let i = 0; i < n; i += 1) s += alphabet[bytes[i] % alphabet.length];
  return s;
}

function hmac(secret, ...parts) {
  return crypto.createHmac('sha256', secret).update(parts.join('.')).digest('base64url');
}

function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function json(obj, status = 200, headers = {}) {
  return { status, headers: { 'content-type': 'application/json; charset=utf-8', ...headers }, body: JSON.stringify(obj) };
}

function clampInt(value, min, max, fallback) {
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function log(...args) {
  console.log(new Date().toISOString(), ...args);
}

module.exports = { now, newId, shortId, hmac, safeEqual, json, clampInt, log };
