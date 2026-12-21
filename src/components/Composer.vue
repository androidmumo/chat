<script setup>
import { computed, nextTick, ref } from 'vue';
import AppIcon from './AppIcon.vue';
import { bytes } from '../lib/format.js';

const props = defineProps({
  modelValue: { type: String, default: '' },
  pending: { type: Array, default: () => [] },
  uploads: { type: Array, default: () => [] },
  disabled: { type: Boolean, default: false },
});
const emit = defineEmits(['update:modelValue', 'send', 'files', 'remove-pending']);

const box = ref(null);
const fileInput = ref(null);
const focused = ref(false);

const canSend = computed(() => !props.disabled && (props.modelValue.trim().length > 0 || props.pending.length > 0));

function resize() {
  const el = box.value;
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = `${Math.min(160, el.scrollHeight)}px`;
}

function onInput(e) {
  emit('update:modelValue', e.target.value);
  nextTick(resize);
}

function onKeydown(e) {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    send();
  }
}

function send() {
  if (!canSend.value) return;
  emit('send');
  nextTick(() => { if (box.value) { box.value.value = ''; resize(); } });
}

function pick() { fileInput.value?.click(); }

function onPick(e) {
  const files = e.target.files;
  if (files?.length) emit('files', files);
  e.target.value = '';
}

function onPaste(e) {
  const items = e.clipboardData?.items || [];
  const files = [];
  for (const item of items) {
    if (item.kind === 'file') {
      const f = item.getAsFile();
      if (f) files.push(f);
    }
  }
  if (files.length) {
    e.preventDefault();
    emit('files', files);
  }
}
</script>

<template>
  <div class="composer-wrap">
    <div v-if="uploads.length" class="pending">
      <div v-for="u in uploads" :key="u.id" class="chip up">
        <AppIcon name="paperclip" :size="13" />
        <span class="truncate">{{ u.name }}</span>
        <span class="mono pct">{{ u.indeterminate ? '上传中' : `${Math.round((u.pct || 0) * 100)}%` }}</span>
        <span class="bar" :class="{ ind: u.indeterminate }"><i :style="{ width: `${u.indeterminate ? 100 : Math.round((u.pct || 0) * 100)}%` }" /></span>
      </div>
    </div>

    <div v-if="pending.length" class="pending">
      <div v-for="(item, i) in pending" :key="i" class="chip">
        <img v-if="item.url" :src="item.url" alt="" style="width: 20px; height: 20px; border-radius: 5px; object-fit: cover" />
        <AppIcon v-else name="paperclip" :size="13" />
        <span class="truncate">{{ item.file.name }}</span>
        <span class="muted">{{ bytes(item.file.size) }}</span>
        <span class="x" @click="$emit('remove-pending', i)"><AppIcon name="close" :size="12" /></span>
      </div>
    </div>

    <div class="composer" @dragover.prevent @drop.prevent="$emit('files', $event.dataTransfer.files)">
      <button class="btn icon" title="添加图片或文件" @click="pick"><AppIcon name="paperclip" :size="17" /></button>
      <input ref="fileInput" type="file" multiple hidden @change="onPick" />
      <textarea
        ref="box"
        :value="modelValue"
        rows="1"
        placeholder="输入消息，或粘贴/拖入图片和文件…"
        @input="onInput"
        @keydown="onKeydown"
        @paste="onPaste"
        @focus="focused = true"
        @blur="focused = false"
      />
      <button class="send-btn" :disabled="!canSend" title="发送（Enter）" @click="send">
        <AppIcon name="send" :size="17" />
      </button>
    </div>

    <div class="composer-hint">
      <span>Enter 发送 · Shift+Enter 换行</span>
      <span>消息不落盘，只在内存中</span>
    </div>
  </div>
</template>
