'use strict';
/**
 * HTTP API。消息只进内存（store），附件字节落临时目录并在内存里登记。
 */
const fs = require('fs');
const express = require('express');
const db = require('./db');
const store = require('./store');
const auth = require('./auth');
const { newId, shortId, clampInt, now, log } = require('./util');

const MAX_TEXT = 20000;
const MAX_UPLOAD = clampInt(process.env.CHAT_MAX_UPLOAD_MB, 1, 500, 64) * 1024 * 1024;
const KINDS = new Set(['text', 'image', 'file', 'system']);

const RATE_WINDOW_MS = 60 * 1000;
const RATE_MAX = 60;
const rateMap = new Map();
function rateLimited(key) {
  const ts = now();
  const list = (rateMap.get(key) || []).filter((t) => ts - t < RATE_WINDOW_MS);
  if (list.length >= RATE_MAX) { rateMap.set(key, list); return true; }
  list.push(ts);
  rateMap.set(key, list);
  return false;
}

const secureCookies = () => process.env.CHAT_COOKIE_SECURE !== '0';

function attachSession(req, res, next) {
  const sess = auth.sessionFromReq(req);
  if (!sess) return res.status(401).json({ error: 'unauthorized' });
  const room = db.getRoom(sess.roomId);
  const device = db.getDevice(sess.deviceId);
  if (!room || !device) return res.status(401).json({ error: 'session_stale' });
  req.session = sess;
  req.room = room;
  req.device = device;
  db.touchDevice(device.id);
  return next();
}

/** 供 HTTP 与 socket 复用的发送逻辑（幂等去重 + 内存缓冲） */
function createMessage({ room, device, kind, body, meta, clientId }) {
  if (!KINDS.has(kind)) return { error: 'bad_kind' };
  if (clientId) {
    const dup = store.findByClientId(room.id, clientId);
    if (dup) return { message: dup, duplicate: true };
  }
  if (kind === 'text' && (typeof body !== 'string' || !body.length || body.length > MAX_TEXT)) {
    return { error: 'bad_body' };
  }
  if (meta && typeof meta === 'object' && meta.attachmentId && !store.getAttachment(String(meta.attachmentId))) {
    return { error: 'attachment_missing' };
  }
  const message = store.append(room.id, {
    id: newId('m_'),
    kind,
    body: typeof body === 'string' ? body : null,
    meta: meta && typeof meta === 'object' ? meta : null,
    deviceId: device.id,
    deviceName: device.name,
    clientId: clientId || null,
    createdAt: now(),
    deletedAt: null,
  });
  db.touchRoom(room.id);
  return { message };
}

function buildRouter(io) {
  const router = express.Router();

  router.get('/health', (req, res) => {
    res.json({ ok: true, version: process.env.APP_VERSION || 'dev', uptime: Math.round(process.uptime()) });
  });

  // ---------- 建房 ----------
  router.post('/rooms', (req, res) => {
    if (!auth.joinAllowed(auth.clientIp(req))) return res.status(429).json({ error: 'too_many_attempts' });
    const name = String(req.body?.name || '').trim().slice(0, 40) || '我的设备';
    const pin = String(req.body?.pin || '').trim();
    if (!/^\d{4}$/.test(pin)) return res.status(400).json({ error: 'pin_must_be_4_digits' });
    const enc = req.body?.enc ? 1 : 0;
    const ttl = clampInt(req.body?.ttlHours, 1, 720, 24);
    const { salt, hash } = auth.hashPin(pin);
    const room = db.createRoom({ id: shortId(8), name, pinSalt: salt, pinHash: hash, enc, ttlHours: ttl });
    const dev = db.createDevice({ id: newId('d_'), roomId: room.id, name: String(req.body?.deviceName || '设备 1').slice(0, 40), ua: req.headers['user-agent'] || '' });
    const token = auth.signSession({ roomId: room.id, deviceId: dev.id });
    log('room created', room.id, 'enc=' + enc);
    return res.setHeader('Set-Cookie', auth.cookieHeader(token, { secure: secureCookies() }))
      .json({ room, device: { id: dev.id, name: dev.name }, token });
  });

  // ---------- 加入 ----------
  router.post('/rooms/:roomId/join', (req, res) => {
    if (!auth.joinAllowed(auth.clientIp(req))) return res.status(429).json({ error: 'too_many_attempts' });
    const room = db.getRoom(String(req.params.roomId || ''));
    if (!room) return res.status(404).json({ error: 'room_not_found' });
    const secret = db.getRoomSecret(room.id);
    const pin = String(req.body?.pin || '').trim();
    if (!auth.verifyPin(pin, secret.pin_salt, secret.pin_hash)) {
      log('join failed', room.id, auth.clientIp(req));
      return res.status(403).json({ error: 'wrong_pin' });
    }
    const deviceName = String(req.body?.deviceName || '').trim().slice(0, 40) || '未命名设备';
    const dev = db.createDevice({ id: newId('d_'), roomId: room.id, name: deviceName, ua: req.headers['user-agent'] || '' });
    const token = auth.signSession({ roomId: room.id, deviceId: dev.id });
    log('device joined', room.id, dev.id, deviceName);
    return res.setHeader('Set-Cookie', auth.cookieHeader(token, { secure: secureCookies() }))
      .json({ room, device: { id: dev.id, name: dev.name }, token });
  });

  router.post('/leave', (req, res) => {
    res.setHeader('Set-Cookie', auth.clearCookieHeader({ secure: secureCookies() })).json({ ok: true });
  });

  // ---------- 会话（软鉴权：未登录返回 authenticated:false，而不是 401，避免前端首屏报红） ----------
  router.get('/session', (req, res) => {
    const sess = auth.sessionFromReq(req);
    const room = sess ? db.getRoom(sess.roomId) : null;
    const device = sess ? db.getDevice(sess.deviceId) : null;
    if (!room || !device) return res.json({ authenticated: false });
    req.session = sess;
    req.room = room;
    req.device = device;
    db.touchDevice(device.id);
    return res.json({
      authenticated: true,
      room: req.room,
      device: { id: req.device.id, name: req.device.name },
      unread: store.unread(req.room.id, req.device.id),
      memory: store.roomStats(req.room.id),
      devices: db.listDevices(req.room.id),
      persistsMessages: false,
    });
  });

  // ---------- 消息（只在内存里） ----------
  router.get('/messages', attachSession, (req, res) => {
    const limit = clampInt(req.query.limit, 1, 200, 60);
    const before = req.query.before ? Number.parseInt(req.query.before, 10) : null;
    const q = typeof req.query.q === 'string' && req.query.q.trim() ? req.query.q.trim().slice(0, 100) : null;
    let list = store.list(req.room.id, { before: Number.isFinite(before) ? before : null, limit });
    if (q && !req.room.enc) {
      const buf = store.list(req.room.id, { limit: store.MAX_MESSAGES_PER_ROOM });
      list = buf.filter((m) => typeof m.body === 'string' && m.body.includes(q));
    }
    res.json({ messages: list, memory: store.roomStats(req.room.id), persistsMessages: false });
  });

  router.post('/messages', attachSession, (req, res) => {
    if (rateLimited(req.device.id)) return res.status(429).json({ error: 'rate_limited' });
    const { error, message, duplicate } = createMessage({
      room: req.room,
      device: req.device,
      kind: req.body?.kind,
      body: req.body?.body,
      meta: req.body?.meta,
      clientId: req.body?.clientId,
    });
    if (error) return res.status(400).json({ error });
    if (!duplicate && io) io.to(req.room.id).emit('message:new', message);
    return res.json({ message, duplicate: !!duplicate });
  });

  router.delete('/messages/:id', attachSession, (req, res) => {
    const msg = store.get(req.room.id, String(req.params.id));
    if (!msg) return res.status(404).json({ error: 'not_found' });
    if (msg.deviceId !== req.device.id) return res.status(403).json({ error: 'forbidden' });
    const updated = store.softDelete(req.room.id, msg.id);
    if (msg.meta && msg.meta.attachmentId) store.deleteAttachment(String(msg.meta.attachmentId));
    if (io) io.to(req.room.id).emit('message:delete', { id: msg.id, deletedAt: updated.deletedAt });
    return res.json({ ok: true });
  });

  // ---------- 房间设置 ----------
  router.patch('/room', attachSession, (req, res) => {
    const p = {};
    if (typeof req.body?.name === 'string' && req.body.name.trim()) p.name = req.body.name.trim().slice(0, 40);
    if (typeof req.body?.enc === 'boolean') p.enc = req.body.enc;
    if (req.body?.ttlHours !== undefined) p.ttlHours = clampInt(req.body.ttlHours, 1, 720, req.room.ttlHours);
    if (req.body?.pin !== undefined) {
      const pin = String(req.body.pin).trim();
      if (!/^\d{4}$/.test(pin)) return res.status(400).json({ error: 'pin_must_be_4_digits' });
      const { salt, hash } = auth.hashPin(pin);
      p.pinSalt = salt;
      p.pinHash = hash;
    }
    const room = db.updateRoom(req.room.id, p);
    if (io) io.to(room.id).emit('room:update', room);
    return res.json({ room });
  });

  // ---------- 附件（字节临时落盘，索引在内存） ----------
  router.post('/attachments', attachSession, express.raw({ type: 'application/octet-stream', limit: MAX_UPLOAD }), (req, res) => {
    const buf = req.body;
    if (!Buffer.isBuffer(buf) || !buf.length) return res.status(400).json({ error: 'empty_body' });
    const id = newId('a_');
    let filename = 'file';
    try { filename = decodeURIComponent(String(req.headers['x-filename'] || 'file')).slice(0, 200); }
    catch { filename = String(req.headers['x-filename'] || 'file').slice(0, 200); }
    const mime = String(req.headers['x-mime'] || 'application/octet-stream').slice(0, 100);
    const enc = req.headers['x-enc'] === '1';
    try {
      fs.writeFileSync(db.attachmentPath(id), buf);
    } catch (err) {
      log('attachment write failed', err.message);
      return res.status(500).json({ error: 'write_failed' });
    }
    const att = store.registerAttachment({ id, roomId: req.room.id, filename, mime, size: buf.length, enc, createdAt: now() });
    return res.json({ attachment: { id: att.id, filename: att.filename, mime: att.mime, size: att.size, enc: att.enc } });
  });

  router.get('/attachments/:id', attachSession, (req, res) => {
    const att = store.getAttachment(String(req.params.id || ''));
    if (!att || att.roomId !== req.room.id) return res.status(404).json({ error: 'not_found' });
    const file = db.attachmentPath(att.id);
    if (!fs.existsSync(file)) return res.status(410).json({ error: 'expired' });
    res.setHeader('content-type', 'application/octet-stream');
    res.setHeader('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(att.filename)}`);
    res.setHeader('x-filename', encodeURIComponent(att.filename));
    res.setHeader('x-mime', att.mime);
    res.setHeader('x-enc', att.enc ? '1' : '0');
    res.setHeader('cache-control', 'private, max-age=3600');
    res.sendFile(file);
  });

  router.delete('/attachments/:id', attachSession, (req, res) => {
    const att = store.getAttachment(String(req.params.id || ''));
    if (!att || att.roomId !== req.room.id) return res.status(404).json({ error: 'not_found' });
    store.deleteAttachment(att.id);
    res.json({ ok: true });
  });

  // ---------- 设备 / 已读 ----------
  router.get('/devices', attachSession, (req, res) => {
    res.json({ devices: db.listDevices(req.room.id) });
  });

  router.post('/read', attachSession, (req, res) => {
    const at = clampInt(req.body?.at, 0, now() + 60000, now());
    store.setRead(req.device.id, at);
    if (io) io.to(req.room.id).emit('presence', { devices: db.listDevices(req.room.id) });
    res.json({ ok: true, at });
  });

  router.use((req, res) => res.status(404).json({ error: 'not_found' }));
  return router;
}

module.exports = { buildRouter, createMessage, rateLimited, attachSession };
