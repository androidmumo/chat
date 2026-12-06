'use strict';
const { Server } = require('socket.io');
const auth = require('./auth');
const db = require('./db');
const store = require('./store');
const { createMessage, rateLimited } = require('./api');
const { log, now } = require('./util');

/** 在线状态：roomId -> Set(deviceId) */
const online = new Map();

function presenceFor(roomId) {
  const devices = db.listDevices(roomId);
  const ids = online.get(roomId) || new Set();
  return devices.map((d) => ({ ...d, online: ids.has(d.id) }));
}

function attach(httpServer) {
  const io = new Server(httpServer, {
    maxHttpBufferSize: 12 * 1024 * 1024,
    cors: { origin: false },
  });

  io.use((socket, next) => {
    const sess = auth.verifySession(auth.parseCookies(socket.request).chat_sess);
    if (!sess) return next(new Error('unauthorized'));
    const room = db.getRoom(sess.roomId);
    const device = db.getDevice(sess.deviceId);
    if (!room || !device) return next(new Error('unauthorized'));
    socket.data.session = sess;
    socket.data.room = room;
    socket.data.device = device;
    return next();
  });

  io.on('connection', (socket) => {
    const { room, device } = socket.data;
    socket.join(room.id);
    db.touchDevice(device.id);

    if (!online.has(room.id)) online.set(room.id, new Set());
    online.get(room.id).add(device.id);
    io.to(room.id).emit('presence', { devices: presenceFor(room.id) });
    log('socket connected', room.id, device.name);

    socket.on('message:send', (payload, ack) => {
      try {
        if (rateLimited(device.id)) {
          if (typeof ack === 'function') ack({ error: 'rate_limited' });
          socket.emit('app:error', { message: '发送过于频繁，请稍后再试' });
          return;
        }
        const { error, message, duplicate } = createMessage({
          room: db.getRoom(room.id),
          device,
          kind: payload?.kind,
          body: payload?.body,
          meta: payload?.meta,
          clientId: payload?.clientId,
        });
        if (error) {
          if (typeof ack === 'function') ack({ error });
          return;
        }
        if (!duplicate) io.to(room.id).emit('message:new', message);
        if (typeof ack === 'function') ack({ message, duplicate: !!duplicate });
      } catch (err) {
        log('message:send failed', err.message);
        if (typeof ack === 'function') ack({ error: 'server_error' });
      }
    });

    socket.on('typing', (isTyping) => {
      socket.to(room.id).emit('typing', { deviceId: device.id, deviceName: device.name, typing: !!isTyping, at: now() });
    });

    socket.on('read', (payload) => {
      const at = Number(payload?.at) || now();
      store.setRead(device.id, at);
      io.to(room.id).emit('presence', { devices: presenceFor(room.id) });
    });

    socket.on('disconnect', () => {
      const set = online.get(room.id);
      if (set) {
        set.delete(device.id);
        if (!set.size) online.delete(room.id);
      }
      db.touchDevice(device.id);
      io.to(room.id).emit('presence', { devices: presenceFor(room.id) });
      log('socket disconnected', room.id, device.name);
    });
  });

  return io;
}

module.exports = { attach, presenceFor };
