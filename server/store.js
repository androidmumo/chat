'use strict';
/**
 * 内存态：消息、附件索引、已读位。进程重启即清空（故意的：消息不持久化）。
 */
const fs = require('fs');
const db = require('./db');
const { now } = require('./util');

const MAX_MESSAGES_PER_ROOM = Number.parseInt(process.env.CHAT_MEMORY_MESSAGES || '300', 10);

/** roomId -> message[]（按时间升序，末尾最新） */
const messages = new Map();
/** attachmentId -> {id, roomId, filename, mime, size, enc, createdAt, deletedAt} */
const attachments = new Map();
/** deviceId -> lastReadAt */
const reads = new Map();

function buffer(roomId) {
  if (!messages.has(roomId)) messages.set(roomId, []);
  return messages.get(roomId);
}

function append(roomId, msg) {
  const buf = buffer(roomId);
  buf.push(msg);
  if (buf.length > MAX_MESSAGES_PER_ROOM) buf.splice(0, buf.length - MAX_MESSAGES_PER_ROOM);
  return msg;
}

function findByClientId(roomId, clientId) {
  if (!clientId) return null;
  return buffer(roomId).find((m) => m.clientId === clientId) || null;
}

function get(roomId, id) {
  return buffer(roomId).find((m) => m.id === id) || null;
}

/** 倒序分页：before 为毫秒时间戳，返回升序数组（前端直接渲染） */
function list(roomId, { before = null, limit = 40 } = {}) {
  const buf = buffer(roomId);
  const filtered = before ? buf.filter((m) => m.createdAt < before) : buf;
  return filtered.slice(-limit);
}

function softDelete(roomId, id) {
  const msg = get(roomId, id);
  if (!msg) return null;
  msg.deletedAt = now();
  msg.body = null;
  msg.meta = null;
  return msg;
}

function count(roomId) {
  return buffer(roomId).length;
}

function roomStats(roomId) {
  const buf = buffer(roomId);
  return { inMemory: buf.length, capacity: MAX_MESSAGES_PER_ROOM };
}

// ---------- 附件（字节落临时目录，索引只在内存） ----------
function registerAttachment(att) {
  attachments.set(att.id, { deletedAt: null, ...att });
  return attachments.get(att.id);
}

function getAttachment(id) {
  const att = attachments.get(id);
  if (!att || att.deletedAt) return null;
  return att;
}

function deleteAttachment(id) {
  const att = attachments.get(id);
  if (!att) return false;
  att.deletedAt = now();
  try { fs.unlinkSync(db.attachmentPath(id)); } catch { /* ignore */ }
  return true;
}

// ---------- 已读 ----------
function setRead(deviceId, at) {
  reads.set(deviceId, at);
}

function lastRead(deviceId) {
  return reads.get(deviceId) || 0;
}

function unread(roomId, deviceId) {
  const since = lastRead(deviceId);
  return buffer(roomId).filter((m) => m.createdAt > since && m.deviceId !== deviceId && !m.deletedAt).length;
}

// ---------- 清理 ----------
function gc() {
  const ts = now();
  let removed = 0;
  for (const [id, att] of attachments) {
    const room = db.getRoom(att.roomId);
    const ttlMs = ((room ? room.ttlHours : 24) || 24) * 3600 * 1000;
    if (att.deletedAt || ts - att.createdAt > ttlMs) {
      try { fs.unlinkSync(db.attachmentPath(id)); } catch { /* ignore */ }
      attachments.delete(id);
      removed += 1;
    }
  }
  // 兜底：删掉目录里没有任何索引指向的孤儿文件（例如进程重启后）
  try {
    const dir = db.attachmentsDir();
    for (const name of fs.readdirSync(dir)) {
      const id = name.replace(/\.bin$/, '');
      if (!attachments.has(id)) {
        const file = `${dir}/${name}`;
        const stat = fs.statSync(file);
        if (ts - stat.mtimeMs > 24 * 3600 * 1000) {
          fs.unlinkSync(file);
          removed += 1;
        }
      }
    }
  } catch { /* ignore */ }
  return removed;
}

module.exports = {
  MAX_MESSAGES_PER_ROOM,
  append, findByClientId, get, list, softDelete, count, roomStats,
  registerAttachment, getAttachment, deleteAttachment,
  setRead, lastRead, unread,
  gc,
};
