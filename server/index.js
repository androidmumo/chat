'use strict';
const path = require('path');
const fs = require('fs');
const express = require('express');
const http = require('http');
const db = require('./db');
const store = require('./store');
const auth = require('./auth');
const realtime = require('./realtime');
const { buildRouter } = require('./api');
const { log } = require('./util');

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = process.env.CHAT_DATA_DIR || path.join(__dirname, '..', 'data');
const DIST = path.join(__dirname, '..', 'dist');

fs.mkdirSync(DATA_DIR, { recursive: true });
db.init(DATA_DIR);
auth.loadSecret(DATA_DIR);

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '100kb' }));

const server = http.createServer(app);
const io = realtime.attach(server);

app.use('/api', buildRouter(io));

// 静态前端
if (fs.existsSync(DIST)) {
  app.use(express.static(DIST, { index: false, maxAge: '1h' }));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/socket.io')) return next();
    return res.sendFile(path.join(DIST, 'index.html'));
  });
} else {
  app.get('*', (req, res) => res.status(503).send('前端未构建（npm run build）'));
}

// 附件清理：每 10 分钟一次
setInterval(() => {
  try {
    const removed = store.gc();
    if (removed) log('gc removed attachments', removed);
  } catch (err) {
    log('gc failed', err.message);
  }
}, 10 * 60 * 1000);
try { store.gc(); } catch { /* ignore */ }

server.listen(PORT, () => log(`chat v2 listening on ${PORT}, data=${DATA_DIR}`));

server.on('error', (err) => {
  console.error('listen error', err);
  process.exit(1);
});

function shutdown(signal) {
  log(`${signal} received, closing`);
  io.close(() => server.close(() => { db.close(); process.exit(0); }));
  setTimeout(() => process.exit(1), 10000);
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('uncaughtException', (err) => { console.error('uncaught', err); });
process.on('unhandledRejection', (reason) => { console.error('unhandled rejection', reason); });
