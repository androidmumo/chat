'use strict';
const crypto = require('crypto');
const fs = require('fs');
const nodePath = require('path');
const { hmac, safeEqual, now } = require('./util');

const COOKIE = 'chat_sess';
const SESSION_TTL_MS = 90 * 24 * 3600 * 1000; // 90 天：自用设备，别老要求重输 PIN

let SECRET = null;

function loadSecret(dataDir) {
  if (process.env.CHAT_SECRET) { SECRET = process.env.CHAT_SECRET; return SECRET; }
  const file = nodePath.join(dataDir, 'secret.key');
  try {
    SECRET = fs.readFileSync(file, 'utf8').trim();
  } catch { /* not there yet */ }
  if (!SECRET) {
    SECRET = crypto.randomBytes(32).toString('base64url');
    fs.writeFileSync(file, SECRET, { mode: 0o600 });
  }
  return SECRET;
}

// ---------- PIN ----------
function hashPin(pin) {
  const salt = crypto.randomBytes(16).toString('base64url');
  const hash = crypto.scryptSync(String(pin), salt, 32).toString('base64url');
  return { salt, hash };
}

function verifyPin(pin, salt, expected) {
  const hash = crypto.scryptSync(String(pin), salt, 32).toString('base64url');
  return safeEqual(hash, expected);
}

// ---------- session token ----------
function signSession({ roomId, deviceId }) {
  const payload = Buffer.from(JSON.stringify({ r: roomId, d: deviceId, e: now() + SESSION_TTL_MS })).toString('base64url');
  const sig = hmac(SECRET, payload);
  return `${payload}.${sig}`;
}

function verifySession(token) {
  if (!token || typeof token !== 'string') return null;
  const idx = token.lastIndexOf('.');
  if (idx <= 0) return null;
  const payload = token.slice(0, idx);
  const sig = token.slice(idx + 1);
  if (!safeEqual(hmac(SECRET, payload), sig)) return null;
  let parsed;
  try { parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')); } catch { return null; }
  if (!parsed || typeof parsed.e !== 'number' || parsed.e < now()) return null;
  if (typeof parsed.r !== 'string' || typeof parsed.d !== 'string') return null;
  return { roomId: parsed.r, deviceId: parsed.d };
}

function parseCookies(req) {
  const raw = req.headers.cookie || '';
  const out = {};
  raw.split(';').forEach((part) => {
    const i = part.indexOf('=');
    if (i < 0) return;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  });
  return out;
}

function sessionFromReq(req) {
  const cookies = parseCookies(req);
  return verifySession(cookies[COOKIE]);
}

function cookieHeader(token, { secure }) {
  const parts = [`${COOKIE}=${encodeURIComponent(token)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

function clearCookieHeader({ secure }) {
  const parts = [`${COOKIE}=`, 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0'];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

// ---------- 加入尝试限流（按 IP） ----------
const attempts = new Map();
const JOIN_WINDOW_MS = 60 * 1000;
const JOIN_MAX = 8; // 每分钟 8 次，4 位 PIN 暴力破解需要 10000 次 → 不现实

function joinAllowed(ip) {
  const ts = now();
  const list = (attempts.get(ip) || []).filter((t) => ts - t < JOIN_WINDOW_MS);
  if (list.length >= JOIN_MAX) { attempts.set(ip, list); return false; }
  list.push(ts);
  attempts.set(ip, list);
  return true;
}

function clientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) return fwd.split(',')[0].trim();
  return req.socket?.remoteAddress || 'unknown';
}

module.exports = {
  COOKIE, SESSION_TTL_MS, loadSecret, hashPin, verifyPin,
  signSession, verifySession, sessionFromReq, cookieHeader, clearCookieHeader,
  parseCookies, joinAllowed, clientIp,
};
