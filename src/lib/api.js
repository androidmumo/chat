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

  // 上传走 XHR：fetch 拿不到上传进度
  uploadAttachment: ({ data, filename, mime, encrypted, onProgress }) =>
    new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `${BASE}/attachments`, true);
      xhr.setRequestHeader('content-type', 'application/octet-stream');
      xhr.setRequestHeader('x-filename', encodeURIComponent(filename));
      xhr.setRequestHeader('x-mime', mime);
      xhr.setRequestHeader('x-enc', encrypted ? '1' : '0');
      if (xhr.upload && onProgress) {
        xhr.upload.onprogress = (e) => {
          if (e.lengthComputable && e.total > 0) onProgress(e.loaded / e.total, e.loaded, e.total);
        };
      }
      xhr.onload = () => {
        let payload = null;
        try { payload = JSON.parse(xhr.responseText); } catch { /* 非 JSON 响应 */ }
        if (xhr.status >= 200 && xhr.status < 300) resolve(payload);
        else reject(Object.assign(new Error((payload && payload.error) || `HTTP ${xhr.status}`), { status: xhr.status, data: payload }));
      };
      xhr.onerror = () => reject(new Error('network_error'));
      xhr.onabort = () => reject(new Error('aborted'));
      xhr.send(data);
    }),

  async attachmentBlob(id, { onProgress } = {}) {
    const res = await fetch(`${BASE}/attachments/${id}`, { credentials: 'same-origin' });
    if (!res.ok) {
      const ct = res.headers.get('content-type') || '';
      const data = ct.includes('application/json') ? await res.json().catch(() => null) : null;
      throw Object.assign(new Error((data && data.error) || `HTTP ${res.status}`), { status: res.status, data });
    }
    const enc = res.headers.get('x-enc') === '1';
    const filename = decodeURIComponent(res.headers.get('x-filename') || 'file');
    const mime = res.headers.get('x-mime') || 'application/octet-stream';
    const total = Number(res.headers.get('content-length') || 0);
    let buf;
    if (res.body && typeof res.body.getReader === 'function' && total > 0) {
      const reader = res.body.getReader();
      const chunks = [];
      let loaded = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        loaded += value.length;
        if (onProgress) onProgress(Math.min(1, loaded / total), loaded, total);
      }
      const out = new Uint8Array(loaded);
      let off = 0;
      for (const c of chunks) { out.set(c, off); off += c.length; }
      buf = out.buffer;
    } else {
      buf = await res.arrayBuffer();
      if (onProgress) onProgress(1, buf.byteLength, total || buf.byteLength);
    }
    return { buf, filename, mime, enc };
  },
};

export default api;
