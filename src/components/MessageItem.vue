<script setup>
import { computed } from 'vue';
import AppIcon from './AppIcon.vue';
import { bytes, colorFor, ext, hhmm, initials, isImageMime } from '../lib/format.js';

const props = defineProps({
  msg: { type: Object, required: true },
  mine: { type: Boolean, default: false },
  showName: { type: Boolean, default: true },
  showMeta: { type: Boolean, default: true },
});
const emit = defineEmits(['copy', 'delete', 'open']);

const isText = computed(() => props.msg.kind === 'text');
const meta = computed(() => props.msg.meta || {});
const isImage = computed(() => props.msg.kind === 'image' || isImageMime(meta.value.mime));
const deleted = computed(() => !!props.msg.deletedAt);
const text = computed(() => {
  if (deleted.value) return '消息已删除';
  if (props.msg.kind !== 'text') return '';
  if (props.msg.secretNeeded) return '🔒 需要房间口令才能显示';
  if (props.msg.decryptFailed) return '🔒 口令不对，无法解密';
  return props.msg.text || '';
});
const avatarColor = computed(() => colorFor(props.msg.deviceName || ''));
const dl = computed(() => props.msg.downloading || null);
const dlPct = computed(() => {
  const d = dl.value;
  if (!d) return null;
  return d.indeterminate ? null : Math.round((d.pct || 0) * 100);
});
const dlWidth = computed(() => `${dl.value?.indeterminate ? 100 : (dlPct.value || 0)}%`);
</script>

<template>
  <div class="msg" :class="{ mine, deleted }">
    <div v-if="showName" class="avatar" :style="{ background: avatarColor }">{{ initials(msg.deviceName) }}</div>

    <div class="col" style="min-width: 0">
      <a v-if="isImage && !deleted" class="media" @click="$emit('open', msg)">
        <img
          v-if="meta.attachmentId && msg.thumb"
          :src="msg.thumb"
          :alt="meta.filename || '图片'"
          loading="lazy"
        />
        <div v-else class="row gap-2" style="padding: 14px 16px; color: var(--muted); font-size: 13px">
          <AppIcon name="image" :size="16" /> {{ dl ? (dlPct === null ? '正在下载图片…' : `正在下载图片 ${dlPct}%`) : (meta.attachmentId ? '正在加载图片…' : '图片（点击打开）') }}
        </div>
        <div v-if="dl" class="dl-bar" :class="{ ind: dl.indeterminate }" style="border-radius: 0"><i :style="{ width: dlWidth }" /></div>
      </a>

      <div v-else-if="msg.kind === 'image' && deleted" class="bubble muted">图片已删除</div>

      <div v-else-if="msg.kind === 'file' && !deleted" class="file-card" @click="$emit('open', msg)">
        <div class="file-ext">{{ ext(meta.filename) }}</div>
        <div class="col grow" style="min-width: 0">
          <div class="truncate" style="font-weight: 600; font-size: 13.5px">{{ meta.filename || '文件' }}</div>
          <div class="small muted">
            {{ bytes(meta.size) }}{{ meta.encrypted ? ' · 加密' : '' }}
            <span v-if="dl" style="color: var(--accent-text)">· 下载中</span>
          </div>
        </div>
        <AppIcon v-if="!dl" name="download" :size="16" />
        <span v-else class="mono small" style="color: var(--accent-text)">{{ dlPct === null ? '…' : `${dlPct}%` }}</span>
        <div v-if="dl" class="dl-bar" :class="{ ind: dl.indeterminate }"><i :style="{ width: dlWidth }" /></div>
      </div>

      <div v-else class="bubble" :class="{ muted: deleted }" :style="deleted ? 'font-style: italic' : ''">
        {{ text }}
      </div>

      <div v-if="showMeta || msg.pending || msg.failed" class="msg-meta">
        <span v-if="showName && !mine">{{ msg.deviceName || '设备' }}</span>
        <span class="mono">{{ hhmm(msg.createdAt) }}</span>
        <span v-if="msg.pending" class="row gap-2" style="color: var(--accent-text)">发送中…</span>
        <span v-if="msg.failed" style="color: var(--danger)">发送失败</span>
      </div>
    </div>

    <div v-if="!deleted && !msg.pending" class="msg-tools">
      <button class="btn icon" title="复制" @click="$emit('copy', msg)"><AppIcon name="copy" :size="15" /></button>
      <button v-if="mine" class="btn icon" title="删除" @click="$emit('delete', msg)"><AppIcon name="trash" :size="15" /></button>
    </div>
  </div>
</template>
