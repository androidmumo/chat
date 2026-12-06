#!/usr/bin/env node
/**
 * 后端冒烟测试：node --experimental-strip-types 不需要，直接用 node 跑。
 * 用法：BASE=http://127.0.0.1:3100 node scripts/smoke.mjs
 * 覆盖：建房/加入/消息/幂等/附件/删除/搜索/限流/鉴权 + **确认消息没落盘**
 */
import fs from 'node:fs';

const BASE = process.env.BASE || 'http://127.0.0.1:3100';
let pass = 0;
let fail = 0;
const failures = [];

function ok(name, cond, extra = '') {
  if (cond) { pass += 1; console.log(`✅ ${name}`); } else { fail += 1; failures.push(name); console.log(`❌ ${name} ${extra}`); }
}

function jar() {
  let cookie = '';
  return {
    async call(path, { method = 'GET', json, body, headers = {} } = {}) {
      const h = { ...headers };
      if (cookie) h.cookie = cookie;
      let payload = body;
      if (json !== undefined) { h['content-type'] = 'application/json'; payload = JSON.stringify(json); }
      const res = await fetch(BASE + path, { method, headers: h, body: payload });
      const setCookie = res.headers.get('set-cookie');
      if (setCookie) cookie = setCookie.split(';')[0];
      const ct = res.headers.get('content-type') || '';
      if (ct.includes('application/json')) {
        const data = await res.json().catch(() => null);
        return { status: res.status, data, headers: res.headers, cookie };
      }
      const buf = Buffer.from(await res.arrayBuffer());
      return { status: res.status, buf, headers: res.headers, cookie };
    },
  };
}

const main = async () => {
  const A = jar();
  const B = jar();

  // 1. health
  const health = await A.call('/api/health');
  ok('health 200 且 ok:true', health.status === 200 && health.data?.ok === true, JSON.stringify(health.data));

  // 2. 未登录访问受保护路由
  const unauth = await A.call('/api/session');
  ok('没有 cookie 时 /api/session 返回 authenticated:false', unauth.status === 200 && unauth.data?.authenticated === false, JSON.stringify(unauth.data));

  // 其它受保护路由仍然是 401
  const unauthMsgs = await A.call('/api/messages');
  ok('受保护路由无 cookie 时返回 401', unauthMsgs.status === 401, `got ${unauthMsgs.status}`);

  // 3. 建房
  const pin = '2468';
  const created = await A.call('/api/rooms', { method: 'POST', json: { name: '冒烟房间', pin, enc: false, deviceName: '设备A' } });
  ok('建房成功', created.status === 200 && !!created.data?.room?.id, JSON.stringify(created.data));
  const roomId = created.data.room.id;

  // 4. session
  const sess = await A.call('/api/session');
  ok('session 带房间与设备', sess.status === 200 && sess.data?.room?.id === roomId && sess.data?.device?.name === '设备A');
  ok('session 明确声明消息不持久化', sess.data?.persistsMessages === false);

  // 5. 发文本
    const sent = await A.call('/api/messages', { method: 'POST', json: { kind: 'text', body: '冒烟标记 SMOKE-SENTINEL-123', clientId: 'c1' } });
  ok('发送文本成功', sent.status === 200 && sent.data?.message?.kind === 'text');
  const msgId = sent.data?.message?.id;

  // 6. 幂等
  const dup = await A.call('/api/messages', { method: 'POST', json: { kind: 'text', body: '冒烟标记 SMOKE-SENTINEL-123', clientId: 'c1' } });
  ok('相同 clientId 重发 → duplicate 且不新增', dup.status === 200 && dup.data?.duplicate === true);

  const list1 = await A.call('/api/messages');
  ok('列表里只有 1 条（幂等生效）', list1.data?.messages?.length === 1, `len=${list1.data?.messages?.length}`);

  // 7. 附件上传 + 下载
  const bytes = Buffer.from('hello-attachment-bytes-0123456789');
  const up = await A.call('/api/attachments', {
    method: 'POST',
    body: bytes,
    headers: { 'content-type': 'application/octet-stream', 'x-filename': encodeURIComponent('测试 文件.txt'), 'x-mime': 'text/plain', 'x-enc': '0' },
  });
  ok('附件上传成功', up.status === 200 && !!up.data?.attachment?.id, JSON.stringify(up.data));
  const attId = up.data?.attachment?.id;

  const down = await A.call(`/api/attachments/${attId}`);
  ok('附件下载字节一致', down.status === 200 && down.buf?.equals(bytes), `status=${down.status}`);
  ok('附件下载带原始文件名头', decodeURIComponent(down.headers.get('x-filename') || '') === '测试 文件.txt');

  // 8. 文件消息
  const fmsg = await A.call('/api/messages', { method: 'POST', json: { kind: 'file', meta: { attachmentId: attId, filename: '测试 文件.txt', mime: 'text/plain', size: bytes.length } } });
  ok('文件消息发送成功', fmsg.status === 200 && fmsg.data?.message?.kind === 'file');

  // 9. 引用了不存在的附件 → 400
  const badAtt = await A.call('/api/messages', { method: 'POST', json: { kind: 'file', meta: { attachmentId: 'a_nonexistent' } } });
  ok('引用不存在的附件被拒', badAtt.status === 400 && badAtt.data?.error === 'attachment_missing', JSON.stringify(badAtt.data));

  // 10. 非法 kind
  const badKind = await A.call('/api/messages', { method: 'POST', json: { kind: 'hack', body: 'x' } });
  ok('非法 kind 被拒', badKind.status === 400 && badKind.data?.error === 'bad_kind');

  // 11. 搜索（未加密房间）
  const search = await A.call('/api/messages?q=SMOKE-SENTINEL');
  ok('内存内搜索命中', (search.data?.messages?.length || 0) >= 1);

  // 12. 错误 PIN
  const wrong = await B.call(`/api/rooms/${roomId}/join`, { method: 'POST', json: { pin: '9999', deviceName: '设备B' } });
  ok('错误 PIN 被拒 403', wrong.status === 403 && wrong.data?.error === 'wrong_pin', `got ${wrong.status}`);

  // 13. 正确 PIN 加入
  const joined = await B.call(`/api/rooms/${roomId}/join`, { method: 'POST', json: { pin, deviceName: '设备B' } });
  ok('正确 PIN 加入成功', joined.status === 200 && joined.data?.device?.name === '设备B');
  const bSess = await B.call('/api/session');
  ok('B 设备看到同一房间的未读', bSess.status === 200 && bSess.data?.unread >= 1, `unread=${bSess.data?.unread}`);
  const bList = await B.call('/api/messages');
  ok('B 设备能读到 A 发的消息（同房间）', (bList.data?.messages?.length || 0) >= 2);

  // 14. B 删 A 的消息 → 403
  const forbidden = await B.call(`/api/messages/${msgId}`, { method: 'DELETE' });
  ok('非本人消息不可删（403）', forbidden.status === 403);

  // 15. A 删自己的消息
  const del = await A.call(`/api/messages/${msgId}`, { method: 'DELETE' });
  ok('本人消息删除成功', del.status === 200 && del.data?.ok === true);
  const afterDel = await A.call('/api/messages');
  ok('删除后内容不再返回', !(afterDel.data?.messages || []).some((m) => m.id === msgId && m.body));

  // 16. 已读上报
  const read = await A.call('/api/read', { method: 'POST', json: { at: Date.now() } });
  ok('已读上报成功', read.status === 200 && read.data?.ok === true);

  // 17. 改房间设置
  const patched = await A.call('/api/room', { method: 'PATCH', json: { name: '改名后的房间' } });
  ok('房间改名成功', patched.status === 200 && patched.data?.room?.name === '改名后的房间');

  // 18. 内存缓冲上限的语义：stats 报告 capacity
  ok('内存统计带容量上限', typeof list1.data?.memory?.capacity === 'number', JSON.stringify(list1.data?.memory));

  // 19. 限流：连发 70 条
  let hit429 = false;
  for (let i = 0; i < 70; i += 1) {
    const r = await A.call('/api/messages', { method: 'POST', json: { kind: 'text', body: `rate-${i}`, clientId: `r${i}` } });
    if (r.status === 429) { hit429 = true; break; }
  }
  ok('超频发送触发 429', hit429);

  // 20. 关键：消息内容不得落盘
  const dataDir = process.env.CHAT_DATA_DIR;
  if (dataDir) {
    const dbFile = `${dataDir}/meta.db`;
    let leaked = false;
    for (const f of [dbFile, `${dbFile}-wal`]) {
      if (fs.existsSync(f)) {
        const raw = fs.readFileSync(f, 'latin1');
        if (raw.includes('SMOKE-SENTINEL-123')) leaked = true;
      }
    }
    ok('消息正文没有写进数据库文件（不持久化）', !leaked);
  } else {
    console.log('… 跳过落盘检查（未设置 CHAT_DATA_DIR）');
  }

  console.log(`\n通过 ${pass} / 失败 ${fail}`);
  if (fail) { console.log('失败项：', failures.join('、')); process.exit(1); }
};

main().catch((err) => { console.error('冒烟脚本异常：', err); process.exit(1); });
