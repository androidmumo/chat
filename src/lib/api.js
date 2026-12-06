/** HTTP 客户端：cookie 鉴权（同源），附件走原始字节流 */
const BASE = '/api';

async function call(path, { method = 'GET', json, body, headers = {} } = {}) {
  const opts = { method, credentials: 'same-origin', headers: { ...headers } };
  if (json !== undefined) {
    opts.headers['content-type'] = 'application/json';
    opts.body = JSON.stringify(json);
  } else if (body) {
    opts.body = body;
  }
  const res = await fetch(BASE + path, opts);
  const ct = res.headers.get('content-type') || '';
  if (ct.includes('application/json')) {
    const data = await res.json().catch(() => null);
    if (!res.ok) throw Object.assign(new Error((data && data.error) || `HTTP ${res.status}`), { status: res.status, data });
    return data;
  }
  if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status });
  return res;
}

export const api = {
  health: () => call('/health'),
  createRoom: (payload) => call('/rooms', { method: 'POST', json: payload }),
  joinRoom: (roomId, payload) => call(`/rooms/${roomId}/join`, { method: 'POST', json: payload }),
  leave: () => call('/leave', { method: 'POST' }),
  session: () => call('/session'),
  messages: (params = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => { if (v !== null && v !== undefined && v !== '') qs.set(k, v); });
    return call(`/messages${qs.toString() ? `?${qs}` : ''}`);
  },
  sendMessage: (payload) => call('/messages', { method: 'POST', json: payload }),
  deleteMessage: (id) => call(`/messages/${id}`, { method: 'DELETE' }),
  patchRoom: (payload) => call('/room', { method: 'PATCH', json: payload }),
  devices: () => call('/devices'),
  markRead: (at) => call('/read', { method: 'POST', json: { at } }),

  uploadAttachment: ({ data, filename, mime, encrypted }) =>
    call('/attachments', {
      method: 'POST',
      body: data,
      headers: {
        'content-type': 'application/octet-stream',
        'x-filename': encodeURIComponent(filename),
        'x-mime': mime,
        'x-enc': encrypted ? '1' : '0',
      },
    }),

  async attachmentBlob(id) {
    const res = await call(`/attachments/${id}`);
    const enc = res.headers.get('x-enc') === '1';
    const filename = decodeURIComponent(res.headers.get('x-filename') || 'file');
    const mime = res.headers.get('x-mime') || 'application/octet-stream';
    const buf = await res.arrayBuffer();
    return { buf, filename, mime, enc };
  },
};

export default api;
