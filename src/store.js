import { reactive, computed } from 'vue';
import { io } from 'socket.io-client';
import api from './lib/api.js';
import { encryptText, decryptText, encryptBytes, decryptBytes, isEncrypted } from './lib/crypto.js';
import { hhmm } from './lib/format.js';

const LS = {
  lastRoom: 'chat.v2.lastRoom',
  deviceName: 'chat.v2.deviceName',
  secret: (roomId) => `chat.v2.secret.${roomId}`,
};

export const state = reactive({
  booted: false,
  authed: false,
  connected: false,
  busy: false,
  error: null,
  room: null,
  device: null,
  devices: [],
  messages: [],
  unread: 0,
  memory: { inMemory: 0, capacity: 300 },
  secret: '',          // 加密口令（只存在本地）
  secretNeeded: false, // 加密房间但本地没有口令
  search: '',
  pending: [],         // 待发送的附件 {file, url, encrypted}
  uploads: [],         // 正在上传的附件（带进度）{id, name, size, pct, indeterminate}
  lightbox: null,
  toasts: [],
  draft: '',
});

let socket = null;

export const hasMore = computed(() => state.messages.length >= state.memory.capacity);

// ---------- 小工具 ----------
export function toast(message, kind = 'info') {
  const id = Math.random().toString(36).slice(2);
  state.toasts.push({ id, message, kind });
  setTimeout(() => {
    const i = state.toasts.findIndex((t) => t.id === id);
    if (i >= 0) state.toasts.splice(i, 1);
  }, kind === 'danger' ? 4200 : 2200);
}

function fail(err) {
  state.error = typeof err === 'string' ? err : err?.message || '出错了';
  toast(state.error, 'danger');
}

const ERRORS = {
  wrong_pin: 'PIN 不对，再试一次',
  room_not_found: '找不到这个房间',
  too_many_attempts: '尝试太频繁，等一分钟再试',
  rate_limited: '发得太快了，稍等一下',
  pin_must_be_4_digits: 'PIN 必须是 4 位数字',
  unauthorized: '登录状态失效，请重新加入房间',
  session_stale: '房间或设备已失效，请重新加入',
  attachment_missing: '附件已过期，请重新上传',
  bad_body: '内容太长或为空',
};

const human = (code) => ERRORS[code] || code;

export function rememberDeviceName(name) {
  try { localStorage.setItem(LS.deviceName, name); } catch { /* ignore */ }
}
export function savedDeviceName() {
  try { return localStorage.getItem(LS.deviceName) || guessDeviceName(); } catch { return guessDeviceName(); }
}
function guessDeviceName() {
  const ua = navigator.userAgent;
  if (/iPhone/i.test(ua)) return 'iPhone';
  if (/iPad/i.test(ua)) return 'iPad';
  if (/Android/i.test(ua)) return 'Android 设备';
  if (/Macintosh/i.test(ua)) return 'Mac';
  if (/Windows/i.test(ua)) return 'Windows PC';
  return '我的设备';
}

function loadSecret(roomId) {
  try { return localStorage.getItem(LS.secret(roomId)) || ''; } catch { return ''; }
}
function saveSecret(roomId, secret) {
  try {
    if (secret) localStorage.setItem(LS.secret(roomId), secret);
    else localStorage.removeItem(LS.secret(roomId));
  } catch { /* ignore */ }
}

// ---------- 消息解密 ----------
// ---------- 图片缩略图（自动拉取，失败就退回"点击加载"） ----------
const thumbQueue = [];
let thumbActive = 0;
const THUMB_MAX_BYTES = 12 * 1024 * 1024;

function scheduleThumb(id, size) {
  if (typeof size === 'number' && size > THUMB_MAX_BYTES) return;
  thumbQueue.push(id);
  pumpThumbs();
}

async function pumpThumbs() {
  while (thumbActive < 2 && thumbQueue.length) {
    const id = thumbQueue.shift();
    const msg = state.messages.find((m) => m.id === id);
    if (!msg || msg.thumb || !msg.meta?.attachmentId) continue;
    thumbActive += 1;
    try {
      const { buf, mime, enc } = await api.attachmentBlob(msg.meta.attachmentId);
      let data = buf;
      if (enc) {
        if (!state.secret) continue;
        data = await decryptBytes(state.secret, buf);
      }
      const url = URL.createObjectURL(new Blob([data], { type: mime }));
      const target = state.messages.find((m) => m.id === id);
      if (target) target.thumb = url; else URL.revokeObjectURL(url);
    } catch { /* 过期或失败就保持占位 */ } finally {
      thumbActive -= 1;
    }
  }
}

async function decorate(msg) {
  const out = { ...msg, text: msg.body, decryptFailed: false };
  if (state.room?.enc && typeof msg.body === 'string' && isEncrypted(msg.body)) {
    if (!state.secret) { out.text = null; out.secretNeeded = true; return out; }
    try { out.text = await decryptText(state.secret, msg.body); }
    catch { out.text = null; out.decryptFailed = true; }
  }
  return out;
}

async function loadMessages() {
  const data = await api.messages({ limit: 100 });
  state.memory = data.memory || state.memory;
  const decorated = await Promise.all((data.messages || []).map(decorate));
  state.messages = decorated;
  state.secretNeeded = decorated.some((m) => m.secretNeeded);
  for (const m of decorated) {
    if (m.kind === 'image' && m.meta?.attachmentId) scheduleThumb(m.id, m.meta.size);
  }
}

// ---------- socket ----------
function connectSocket() {
  if (socket) socket.disconnect();
  socket = io({ transports: ['websocket', 'polling'], withCredentials: true });
  state.connected = false;

  socket.on('connect', () => { state.connected = true; });
  socket.on('disconnect', () => { state.connected = false; });

  socket.on('message:new', async (msg) => {
    const decorated = await decorate(msg);
    if (state.messages.some((m) => m.id === decorated.id)) return;
    state.messages.push(decorated);
    if (decorated.kind === 'image' && decorated.meta?.attachmentId) {
      setTimeout(() => scheduleThumb(decorated.id, decorated.meta?.size), 0);
    }
    if (decorated.deviceId !== state.device?.id) {
      state.unread += 1;
      if (document.hidden && 'Notification' in window && Notification.permission === 'granted') {
        const body = decorated.kind === 'text' ? (decorated.text || '（加密消息）').slice(0, 120) : `[${decorated.kind === 'image' ? '图片' : '文件'}] ${decorated.meta?.filename || ''}`;
        new Notification(decorated.deviceName || '新消息', { body, tag: decorated.id });
      }
    }
  });

  socket.on('message:delete', ({ id, deletedAt }) => {
    const m = state.messages.find((x) => x.id === id);
    if (m) { m.deletedAt = deletedAt; m.body = null; m.text = null; }
  });

  socket.on('presence', ({ devices }) => { state.devices = devices || []; });

  socket.on('room:update', (room) => {
    state.room = room;
    toast('房间设置已更新');
  });

  socket.on('app:error', ({ message }) => toast(message, 'danger'));
}

// ---------- 生命周期 ----------
export async function boot() {
  try {
    const sess = await api.session();
    if (sess && sess.authenticated === false) { state.authed = false; state.booted = true; return; }
    state.room = sess.room;
    state.device = sess.device;
    state.devices = sess.devices || [];
    state.unread = sess.unread || 0;
    state.memory = sess.memory || state.memory;
    state.secret = loadSecret(sess.room.id);
    state.authed = true;
    await loadMessages();
    connectSocket();
    markRead();
  } catch (err) {
    if (err?.status === 401) {
      state.authed = false;
      state.room = null;
      state.device = null;
    } else {
      fail(err);
    }
  } finally {
    state.booted = true;
  }
}

export async function createRoom({ name, pin, enc, deviceName, secret }) {
  state.busy = true;
  state.error = null;
  try {
    const res = await api.createRoom({ name, pin, enc, deviceName, ttlHours: 24 });
    state.room = res.room;
    state.device = res.device;
    state.authed = true;
    state.secret = enc ? secret : '';
    if (enc && secret) saveSecret(res.room.id, secret);
    rememberDeviceName(deviceName);
    try { localStorage.setItem(LS.lastRoom, res.room.id); } catch { /* ignore */ }
    await loadMessages();
    connectSocket();
    return res.room;
  } catch (err) {
    fail(human(err?.data?.error || err?.message));
    return null;
  } finally {
    state.busy = false;
  }
}

export async function joinRoom({ roomId, pin, deviceName, secret }) {
  state.busy = true;
  state.error = null;
  try {
    const res = await api.joinRoom(roomId, { pin, deviceName });
    state.room = res.room;
    state.device = res.device;
    state.authed = true;
    state.secret = res.room.enc ? secret || loadSecret(res.room.id) : '';
    if (res.room.enc && state.secret) saveSecret(res.room.id, state.secret);
    rememberDeviceName(deviceName);
    try { localStorage.setItem(LS.lastRoom, res.room.id); } catch { /* ignore */ }
    await loadMessages();
    connectSocket();
    return res.room;
  } catch (err) {
    fail(human(err?.data?.error || err?.message));
    return null;
  } finally {
    state.busy = false;
  }
}

export async function leave() {
  try { await api.leave(); } catch { /* ignore */ }
  if (socket) { socket.disconnect(); socket = null; }
  state.authed = false;
  state.room = null;
  state.device = null;
  state.messages = [];
  state.devices = [];
  state.secret = '';
  state.pending.forEach((p) => p.url && URL.revokeObjectURL(p.url));
  state.pending = [];
}

// ---------- 发送 ----------
let clientSeq = 0;
const nextClientId = () => `${Date.now()}-${(clientSeq += 1)}`;

// 服务端 MAX_TEXT = 20000（server/api.js，按 body 长度算；加密房间的 body 是密文，比原文长）。
// 留 2000 余量，超过就不走文本消息，自动转成 txt 附件发送。
const MAX_TEXT_SAFE = 18000;

export async function sendText(text) {
  const trimmed = (text || '').trim();
  if (!trimmed) return;
  // 原文就已经超长：不用加密了，直接转文件
  if (trimmed.length > MAX_TEXT_SAFE) { await sendLongText(trimmed); return; }
  const clientId = nextClientId();
  const body = state.room?.enc && state.secret ? await encryptText(state.secret, trimmed) : trimmed;
  // 加密后超长（密文比原文长）同样转文件
  if (body.length > MAX_TEXT_SAFE) { await sendLongText(trimmed); return; }
  const res = await send({ kind: 'text', body, clientId }, { text: trimmed });
  // 兜底：服务端仍然拒了（阈值变了 / 其它原因判成 bad_body）→ 撤掉那条失败的乐观消息，改发文件
  if (res && res.ok === false && res.error === 'bad_body') {
    const i = state.messages.findIndex((m) => m.id === `local-${clientId}`);
    if (i >= 0) state.messages.splice(i, 1);
    await sendLongText(trimmed);
  }
}

function longTextFilename() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `长文本-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.txt`;
}

async function sendLongText(text) {
  const file = new File([text], longTextFilename(), { type: 'text/plain; charset=utf-8' });
  toast('文字太长，已自动转成 txt 文件发送', 'info');
  await uploadAndSend(file, null);
}

async function send(payload, optimistic) {
  const optimisticMsg = {
    id: `local-${payload.clientId}`,
    kind: payload.kind,
    text: optimistic?.text ?? null,
    body: payload.body ?? null,
    meta: payload.meta ?? null,
    deviceId: state.device?.id,
    deviceName: state.device?.name,
    createdAt: Date.now(),
    pending: true,
    deletedAt: null,
  };
  state.messages.push(optimisticMsg);

  const deliver = async () => {
    if (socket?.connected) {
      return new Promise((resolve) => {
        socket.timeout(8000).emit('message:send', payload, (err, res) => {
          if (err) resolve({ error: 'timeout' });
          else resolve(res || { error: 'no_ack' });
        });
      });
    }
    try { return await api.sendMessage(payload); } catch (err) { return { error: err?.data?.error || err?.message }; }
  };

  const result = await deliver();
  const idx = state.messages.findIndex((m) => m.id === optimisticMsg.id);
  if (result?.error) {
    if (idx >= 0) { state.messages[idx].pending = false; state.messages[idx].failed = true; }
    fail(result.error === 'timeout' ? '发送超时，请重试' : human(result.error));
    return { ok: false, error: result.error };
  }
  const msg = result.message;
  if (idx >= 0) {
    const decorated = await decorate(msg);
    // socket 广播可能已经先到，避免重复
    const exists = state.messages.find((m) => m.id === decorated.id);
    if (exists) state.messages.splice(idx, 1);
    else state.messages.splice(idx, 1, decorated);
  }
  return { ok: true, message: msg };
}

// 上传一个文件并作为附件消息发出（待发队列和「长文本转 txt」共用这一条通道）
async function uploadAndSend(file, url) {
  const uid = Math.random().toString(36).slice(2);
  state.uploads.push({ id: uid, name: file.name, size: file.size, pct: 0, indeterminate: false });
  // 取回响应式代理：直接改 push 进去的原始对象不会触发视图更新
  const task = state.uploads[state.uploads.length - 1];
  try {
    const raw = await file.arrayBuffer();
    const enc = !!(state.room?.enc && state.secret);
    const data = enc ? await encryptBytes(state.secret, raw) : raw;
    const up = await api.uploadAttachment({
      data, filename: file.name, mime: file.type || 'application/octet-stream', encrypted: enc,
      onProgress: (ratio) => {
        if (typeof ratio === 'number' && Number.isFinite(ratio)) task.pct = ratio;
        else task.indeterminate = true;
      },
    });
    const att = up.attachment;
    const isImg = /^image\//.test(file.type || '');
    await send(
      { kind: isImg ? 'image' : 'file', meta: { attachmentId: att.id, filename: att.filename, mime: att.mime, size: att.size, encrypted: att.enc }, clientId: nextClientId() },
      { text: null },
    );
    return true;
  } catch (err) {
    fail(human(err?.data?.error || err?.message));
    return false;
  } finally {
    const i = state.uploads.findIndex((u) => u.id === uid);
    if (i >= 0) state.uploads.splice(i, 1);
    if (url) URL.revokeObjectURL(url);
  }
}

export async function sendPending() {
  const items = [...state.pending];
  state.pending = [];
  for (const item of items) await uploadAndSend(item.file, item.url);
}

export function queueFiles(files) {
  const list = Array.from(files || []);
  for (const file of list) {
    if (!file) continue;
    const preview = /^image\//.test(file.type || '') ? URL.createObjectURL(file) : null;
    state.pending.push({ file, url: preview, encrypted: !!(state.room?.enc && state.secret) });
  }
}

export function removePending(index) {
  const item = state.pending[index];
  if (item?.url) URL.revokeObjectURL(item.url);
  state.pending.splice(index, 1);
}

export async function deleteMessage(id) {
  try {
    await api.deleteMessage(id);
    const m = state.messages.find((x) => x.id === id);
    if (m) { m.deletedAt = Date.now(); m.body = null; m.text = null; }
  } catch (err) {
    fail(human(err?.data?.error || err?.message));
  }
}

export function markRead() {
  const last = state.messages.filter((m) => !m.pending).slice(-1)[0];
  state.unread = 0;
  const at = last?.createdAt || Date.now();
  if (socket?.connected) socket.emit('read', { at });
  else api.markRead(at).catch(() => {});
}

export async function patchRoom(payload) {
  try {
    const res = await api.patchRoom(payload);
    state.room = res.room;
    if (typeof payload.secret === 'string') {
      state.secret = payload.secret;
      saveSecret(res.room.id, payload.secret);
      await loadMessages();
    }
    return res.room;
  } catch (err) {
    fail(human(err?.data?.error || err?.message));
    return null;
  }
}

/** 加密房间补输口令后，重新解密已有消息 */
export async function unlockWithSecret(secret) {
  state.secret = secret;
  if (state.room) saveSecret(state.room.id, secret);
  const decorated = await Promise.all(state.messages.map(async (m) => {
    if (!m.body) return m;
    try { return { ...m, text: await decryptText(secret, m.body), decryptFailed: false, secretNeeded: false }; }
    catch { return { ...m, text: null, decryptFailed: true, secretNeeded: false }; }
  }));
  state.messages = decorated;
  state.secretNeeded = decorated.some((m) => m.secretNeeded);
}

// ---------- 附件下载 ----------
export async function openAttachment(msg) {
  const att = msg.meta?.attachmentId;
  if (!att) return;
  if (msg.downloading) return; // 防重复点击
  msg.downloading = { pct: 0, indeterminate: false };
  try {
    const { buf, filename, mime, enc } = await api.attachmentBlob(att, {
      onProgress: (ratio) => {
        if (!msg.downloading) return;
        if (typeof ratio === 'number' && Number.isFinite(ratio)) msg.downloading.pct = ratio;
        else msg.downloading.indeterminate = true;
      },
    });
    let data = buf;
    if (enc) {
      if (!state.secret) { toast('这个附件是加密的，需要先输入房间口令', 'danger'); return; }
      data = await decryptBytes(state.secret, buf);
    }
    const blob = new Blob([data], { type: mime });
    if (/^image\//.test(mime)) state.lightbox = URL.createObjectURL(blob);
    else {
      const { downloadBlob } = await import('./lib/format.js');
      downloadBlob(blob, filename);
      toast(`已开始下载 ${filename}`);
    }
  } catch (err) {
    fail(err?.status === 410 ? '附件已过期（内存/临时存储，重启或超时会清空）' : human(err?.data?.error || err?.message));
  } finally {
    msg.downloading = null;
  }
}

export async function copyMessage(msg) {
  const { copyText } = await import('./lib/format.js');
  const ok = await copyText(msg.text || '');
  toast(ok ? '已复制' : '复制失败', ok ? 'info' : 'danger');
}

export const timeLabel = (ts) => hhmm(ts);
