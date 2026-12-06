'use strict';
/**
 * 只持久化「元数据」：房间（名字/PIN 摘要/加密开关）与设备名。
 * 消息内容永不落盘 —— 一律存进程内存（见 store.js）。
 */
const fs = require('fs');
const nodePath = require('path');
const { DatabaseSync } = require('node:sqlite');
const { now } = require('./util');

let db = null;
let DATA_DIR = null;
let ATT_DIR = null;

const SCHEMA = `
PRAGMA journal_mode = WAL;

CREATE TABLE IF NOT EXISTS rooms (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  pin_salt TEXT NOT NULL,
  pin_hash TEXT NOT NULL,
  enc INTEGER NOT NULL DEFAULT 0,
  attachment_ttl_hours INTEGER NOT NULL DEFAULT 24,
  created_at INTEGER NOT NULL,
  last_activity INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  ua TEXT,
  created_at INTEGER NOT NULL,
  last_seen INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_devices_room ON devices(room_id, last_seen DESC);
`;

function init(dataDir) {
  DATA_DIR = dataDir;
  ATT_DIR = nodePath.join(dataDir, 'attachments');
  fs.mkdirSync(ATT_DIR, { recursive: true });
  db = new DatabaseSync(nodePath.join(dataDir, 'meta.db'));
  db.exec(SCHEMA);
  return db;
}

function getDb() {
  if (!db) throw new Error('db not initialized');
  return db;
}

const attachmentsDir = () => ATT_DIR;
const attachmentPath = (id) => nodePath.join(ATT_DIR, `${id}.bin`);

// ---------- rooms ----------
function createRoom({ id, name, pinSalt, pinHash, enc, ttlHours }) {
  const ts = now();
  getDb()
    .prepare('INSERT INTO rooms (id,name,pin_salt,pin_hash,enc,attachment_ttl_hours,created_at,last_activity) VALUES (?,?,?,?,?,?,?,?)')
    .run(id, name, pinSalt, pinHash, enc ? 1 : 0, ttlHours, ts, ts);
  return getRoom(id);
}

function getRoom(id) {
  const row = getDb().prepare('SELECT * FROM rooms WHERE id = ?').get(id);
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    enc: !!row.enc,
    ttlHours: row.attachment_ttl_hours,
    createdAt: row.created_at,
    lastActivity: row.last_activity,
  };
}

function getRoomSecret(id) {
  return getDb().prepare('SELECT pin_salt, pin_hash FROM rooms WHERE id = ?').get(id) || null;
}

function touchRoom(id) {
  getDb().prepare('UPDATE rooms SET last_activity = ? WHERE id = ?').run(now(), id);
}

function updateRoom(id, { name, enc, pinSalt, pinHash, ttlHours }) {
  const sets = [];
  const vals = [];
  if (name !== undefined) { sets.push('name = ?'); vals.push(name); }
  if (enc !== undefined) { sets.push('enc = ?'); vals.push(enc ? 1 : 0); }
  if (pinSalt !== undefined) { sets.push('pin_salt = ?'); vals.push(pinSalt); }
  if (pinHash !== undefined) { sets.push('pin_hash = ?'); vals.push(pinHash); }
  if (ttlHours !== undefined) { sets.push('attachment_ttl_hours = ?'); vals.push(ttlHours); }
  if (!sets.length) return getRoom(id);
  vals.push(id);
  getDb().prepare(`UPDATE rooms SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
  return getRoom(id);
}

// ---------- devices ----------
function createDevice({ id, roomId, name, ua }) {
  const ts = now();
  getDb()
    .prepare('INSERT INTO devices (id,room_id,name,ua,created_at,last_seen) VALUES (?,?,?,?,?,?)')
    .run(id, roomId, name, ua || '', ts, ts);
  return getDevice(id);
}

function getDevice(id) {
  const row = getDb().prepare('SELECT * FROM devices WHERE id = ?').get(id);
  if (!row) return null;
  return { id: row.id, roomId: row.room_id, name: row.name, createdAt: row.created_at, lastSeen: row.last_seen };
}

function touchDevice(id) {
  getDb().prepare('UPDATE devices SET last_seen = ? WHERE id = ?').run(now(), id);
}

function listDevices(roomId) {
  return getDb()
    .prepare('SELECT * FROM devices WHERE room_id = ? ORDER BY last_seen DESC')
    .all(roomId)
    .map((row) => ({ id: row.id, name: row.name, createdAt: row.created_at, lastSeen: row.last_seen, ua: row.ua || '' }));
}

function close() {
  if (db) { try { db.close(); } catch { /* ignore */ } db = null; }
}

module.exports = {
  init, getDb, close, attachmentsDir, attachmentPath,
  createRoom, getRoom, getRoomSecret, touchRoom, updateRoom,
  createDevice, getDevice, touchDevice, listDevices,
};
