<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch, nextTick } from 'vue';
import AppIcon from '../components/AppIcon.vue';
import MessageItem from '../components/MessageItem.vue';
import Composer from '../components/Composer.vue';
import {
  state, deleteMessage, copyMessage, openAttachment, queueFiles, removePending,
  sendPending, sendText, markRead, patchRoom, unlockWithSecret, leave, toast,
} from '../store.js';
import { copyText, dayLabel, relTime } from '../lib/format.js';

const stream = ref(null);
const draft = ref('');
const searching = ref(false);
const searchInput = ref(null);
const showSheet = ref(false);
const sheet = ref({ name: '', pin: '', ttl: 24, enc: false });
const secretInput = ref('');

const myId = computed(() => state.device?.id);

const visible = computed(() => {
  const q = state.search.trim().toLowerCase();
  if (!q) return state.messages;
  return state.messages.filter((m) => {
    if (m.deletedAt) return false;
    const text = (m.text || '').toLowerCase();
    const name = (m.meta?.filename || '').toLowerCase();
    return text.includes(q) || name.includes(q);
  });
});

const grouped = computed(() => {
  const msgs = visible.value;
  // 连续同设备、间隔 3 分钟内的消息合并为一个"段"，只在段首/段尾显示时间，减少重复
  const isRunStart = (i) => {
    if (i === 0) return true;
    const a = msgs[i - 1]; const b = msgs[i];
    return a.deviceId !== b.deviceId || b.createdAt - a.createdAt > 3 * 60 * 1000 || dayLabel(a.createdAt) !== dayLabel(b.createdAt);
  };
  const isRunEnd = (i) => {
    if (i === msgs.length - 1) return true;
    const a = msgs[i]; const b = msgs[i + 1];
    return a.deviceId !== b.deviceId || b.createdAt - a.createdAt > 3 * 60 * 1000 || dayLabel(a.createdAt) !== dayLabel(b.createdAt);
  };
  const out = [];
  let lastDay = '';
  for (let i = 0; i < msgs.length; i += 1) {
    const msg = msgs[i];
    const day = dayLabel(msg.createdAt);
    if (day !== lastDay) { out.push({ type: 'day', key: `d-${day}-${msg.id}`, label: day }); lastDay = day; }
    out.push({ type: 'msg', key: msg.id, msg, showMeta: isRunEnd(i) });
  }
  return out;
});

const onlineCount = computed(() => state.devices.filter((d) => d.online).length);
const loadedCount = computed(() => state.messages.filter((m) => !m.deletedAt).length);
const joinUrl = computed(() => `${window.location.origin}/?room=${state.room?.id || ''}`);

function scrollToBottom(smooth = true) {
  const el = stream.value;
  if (!el) return;
  el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
}

function nearBottom() {
  const el = stream.value;
  if (!el) return true;
  return el.scrollHeight - el.scrollTop - el.clientHeight < 120;
}

watch(() => state.messages.length, () => { if (nearBottom()) nextTick(() => scrollToBottom()); });
watch(() => state.room?.enc, (enc) => { if (enc && !state.secret) state.secretNeeded = true; });

function onSend() {
  sendText(draft.value);
  draft.value = '';
}
function onFiles(files) {
  queueFiles(files);
  if (state.pending.length) sendPending();
}
async function onCopy(msg) { await copyMessage(msg); }
async function onDelete(msg) {
  if (!window.confirm('删除这条消息？（只是从当前内存里移除）')) return;
  await deleteMessage(msg.id);
}
function openSheet() {
  sheet.value = { name: state.room?.name || '', pin: '', ttl: state.room?.ttlHours || 24, enc: !!state.room?.enc };
  showSheet.value = true;
}
async function saveSheet() {
  const payload = { name: sheet.value.name };
  if (/^\d{4}$/.test(sheet.value.pin.trim())) payload.pin = sheet.value.pin.trim();
  payload.ttlHours = Number(sheet.value.ttl) || 24;
  if (sheet.value.enc !== !!state.room?.enc) payload.enc = sheet.value.enc;
  const ok = await patchRoom(payload);
  if (ok) { showSheet.value = false; toast('已保存'); }
}
async function copyJoinLink() {
  const ok = await copyText(joinUrl.value);
  toast(ok ? '房间链接已复制，在另一台设备打开它' : '复制失败', ok ? 'info' : 'danger');
}
async function doUnlock() {
  if (secretInput.value.trim().length < 6) { toast('口令至少 6 位', 'danger'); return; }
  await unlockWithSecret(secretInput.value.trim());
  secretInput.value = '';
  toast('已尝试解密');
}
function toggleSearch() {
  searching.value = !searching.value;
  if (searching.value) nextTick(() => searchInput.value?.focus());
  else state.search = '';
}
function onKey(e) {
  if (e.key === 'Escape') { state.lightbox = null; showSheet.value = false; state.search = ''; searching.value = false; }
  if (e.key === '/' && document.activeElement?.tagName !== 'TEXTAREA' && !searching.value) {
    e.preventDefault();
    toggleSearch();
  }
}
function onVisibility() { if (!document.hidden) markRead(); }

onMounted(() => {
  window.addEventListener('keydown', onKey);
  document.addEventListener('visibilitychange', onVisibility);
  nextTick(() => scrollToBottom(false));
  if ('Notification' in window && Notification.permission === 'default') {
    try { Notification.requestPermission(); } catch { /* ignore */ }
  }
});
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey);
  document.removeEventListener('visibilitychange', onVisibility);
});
</script>

<template>
  <div class="shell">
    <header class="topbar">
      <div class="room-badge">
        <span class="dot" :class="state.connected ? 'on' : 'off'" />
        {{ state.room?.name || '房间' }}
        <span class="mono muted" style="font-weight: 500">#{{ state.room?.id }}</span>
      </div>

      <div class="grow" />

      <div v-if="searching" class="row gap-2" style="width: min(260px, 40vw)">
        <input ref="searchInput" v-model="state.search" class="input" style="height: 32px" placeholder="搜索内存里的消息…" />
        <button class="btn icon" @click="toggleSearch"><AppIcon name="close" :size="15" /></button>
      </div>
      <button v-else class="btn icon" title="搜索（/）" @click="toggleSearch"><AppIcon name="search" :size="17" /></button>

      <div class="row gap-2 small muted" :title="`在线 ${onlineCount} 台设备`">
        <AppIcon name="users" :size="16" />
        <span class="mono">{{ onlineCount }}/{{ state.devices.length }}</span>
      </div>

      <button class="btn icon" title="房间设置" @click="openSheet"><AppIcon name="settings" :size="17" /></button>
    </header>

    <div class="stage">
      <!-- 桌面侧栏 -->
      <aside class="panel side">
        <div class="side-section">
          <h4>房间</h4>
          <div class="kv"><span>房间号</span><b class="mono">{{ state.room?.id }}</b></div>
          <div class="kv"><span>消息</span><b class="mono">{{ loadedCount }}/{{ state.memory.capacity }}</b></div>
          <div class="kv"><span>附件保留</span><b>{{ state.room?.ttlHours || 24 }} 小时</b></div>
          <div class="kv"><span>加密</span><b>{{ state.room?.enc ? (state.secret ? '已开启 · 本机已解锁' : '已开启 · 待解锁') : '关闭' }}</b></div>
          <button class="btn ghost sm" style="width: 100%; margin-top: 8px" @click="copyJoinLink">
            <AppIcon name="copy" :size="14" /> 复制房间链接
          </button>
        </div>

        <div class="side-section">
          <h4>设备（{{ state.devices.length }}）</h4>
          <div v-for="d in state.devices" :key="d.id" class="device-row" :class="{ me: d.id === myId }">
            <span class="dot" :class="d.online ? 'on' : 'off'" />
            <div class="col grow" style="min-width: 0">
              <div class="truncate" style="font-size: 13.5px; font-weight: 600">{{ d.name }}<span v-if="d.id === myId" class="muted"> · 我</span></div>
              <div class="small muted">{{ d.online ? '在线' : `最后活跃 ${relTime(d.lastSeen)}` }}</div>
            </div>
          </div>
        </div>

        <div class="side-section" style="margin-top: auto">
          <div class="hint-box">
            <AppIcon name="alert" :size="15" />
            <span>消息不落盘，只在本机内存里中转。服务器重启或消息超过 {{ state.memory.capacity }} 条，早期内容就会消失。</span>
          </div>
          <button class="btn ghost sm" style="width: 100%; margin-top: 10px" @click="leave">离开房间</button>
        </div>
      </aside>

      <!-- 消息区 -->
      <main class="col" style="min-height: 0">
        <div v-if="state.room?.enc && !state.secret" class="row gap-3" style="padding: 10px 16px; background: var(--accent-weak); border-bottom: 1px solid var(--border)">
          <AppIcon name="lock" :size="16" />
          <div class="grow small">这个房间开了端到端加密，输入口令才能看到内容</div>
          <input v-model="secretInput" class="input" type="password" style="height: 32px; width: 190px" placeholder="口令" @keydown.enter="doUnlock" />
          <button class="btn primary sm" @click="doUnlock">解锁</button>
        </div>

        <div ref="stream" class="stream" @click="state.lightbox = null">
          <template v-if="visible.length">
            <template v-for="item in grouped" :key="item.key">
              <div v-if="item.type === 'day'" class="date-sep">{{ item.label }}</div>
              <MessageItem
                v-else
                :msg="item.msg"
                :mine="item.msg.deviceId === myId"
                :show-name="item.msg.deviceId !== myId"
                :show-meta="item.showMeta"
                @copy="onCopy"
                @delete="onDelete"
                @open="openAttachment"
              />
            </template>
          </template>
          <div v-else class="empty">
            <AppIcon name="spark" :size="26" />
            <div>{{ state.search ? '没有匹配的消息' : '还没有消息' }}</div>
            <div class="small">{{ state.search ? '换个关键词试试' : '在另一台设备打开这个房间，就能互传了' }}</div>
            <button v-if="!state.search" class="btn ghost sm" @click="copyJoinLink">
              <AppIcon name="copy" :size="14" /> 复制房间链接
            </button>
          </div>
        </div>

        <Composer
          v-model="draft"
          :pending="state.pending"
          :uploads="state.uploads"
          @send="onSend"
          @files="onFiles"
          @remove-pending="removePending"
        />
      </main>
    </div>

    <!-- 设置抽屉 -->
    <div v-if="showSheet" class="overlay" @click.self="showSheet = false">
      <div class="sheet">
        <div class="row" style="justify-content: space-between">
          <h3 style="margin: 0; font-size: 16px">房间设置</h3>
          <button class="btn icon" @click="showSheet = false"><AppIcon name="close" :size="16" /></button>
        </div>

        <div class="card" style="padding: 12px 14px; display: flex; flex-direction: column; gap: 6px">
          <div class="kv"><span>房间号</span><b class="mono">{{ state.room?.id }}</b></div>
          <div class="kv"><span>消息</span><b class="mono">{{ loadedCount }}/{{ state.memory.capacity }}</b></div>
          <div class="kv"><span>附件保留</span><b>{{ state.room?.ttlHours || 24 }} 小时</b></div>
          <div class="kv"><span>加密</span><b>{{ state.room?.enc ? (state.secret ? '已开启 · 已解锁' : '已开启 · 待解锁') : '关闭' }}</b></div>
          <button class="btn ghost sm" style="width: 100%; margin-top: 4px" @click="copyJoinLink">
            <AppIcon name="copy" :size="14" /> 复制房间链接
          </button>
        </div>

        <div class="col gap-2">
          <h4 style="margin: 0; font-size: 12px; letter-spacing: 0.08em; text-transform: uppercase; color: var(--muted)">设备（{{ state.devices.length }}）</h4>
          <div v-for="d in state.devices" :key="d.id" class="device-row" :class="{ me: d.id === myId }">
            <span class="dot" :class="d.online ? 'on' : 'off'" />
            <div class="col grow" style="min-width: 0">
              <div class="truncate" style="font-size: 13.5px; font-weight: 600">{{ d.name }}<span v-if="d.id === myId" class="muted"> · 我</span></div>
              <div class="small muted">{{ d.online ? '在线' : `最后活跃 ${relTime(d.lastSeen)}` }}</div>
            </div>
          </div>
        </div>

        <div class="field">
          <label>房间名</label>
          <input v-model="sheet.name" class="input" maxlength="40" />
        </div>
        <div class="field">
          <label>改 PIN（留空则不改）</label>
          <input v-model="sheet.pin" class="input pin-input" inputmode="numeric" maxlength="4" placeholder="••••" />
        </div>
        <div class="field">
          <label>附件保留（小时）</label>
          <input v-model="sheet.ttl" class="input" inputmode="numeric" />
        </div>
        <label class="row gap-3" style="cursor: pointer; font-size: 13.5px; color: var(--text-2)">
          <input v-model="sheet.enc" type="checkbox" style="width: 16px; height: 16px; accent-color: var(--accent)" />
          端到端加密（开启后服务端只存密文）
        </label>

        <div class="row gap-2" style="margin-top: auto">
          <button class="btn ghost grow" @click="showSheet = false">取消</button>
          <button class="btn primary grow" @click="saveSheet">保存</button>
        </div>
      </div>
    </div>

    <!-- 图片灯箱 -->
    <div v-if="state.lightbox" class="lightbox" @click="state.lightbox = null">
      <img :src="state.lightbox" alt="预览" />
    </div>

    <!-- 提示 -->
    <div class="toasts">
      <div v-for="t in state.toasts" :key="t.id" class="toast" :class="t.kind">{{ t.message }}</div>
    </div>
  </div>
</template>
