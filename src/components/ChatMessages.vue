<template>
  <div class="chat-messages" ref="messagesEl">
    <div
      v-for="(m, idx) in messages"
      :key="m.id"
      class="message"
      :class="{ mine: m.userId === myId, others: m.userId !== myId }"
    >
      <div
        class="avatar"
        :style="{ backgroundColor: m.color || getColorForUser(m.userId) }"
      >
        {{ getAvatarText(m) }}
      </div>
      <div class="message-body">
        <div v-if="m.nickname || formatTime(m.timestamp)" class="message-meta">
          <span v-if="m.nickname" class="message-nickname">{{ m.nickname }}</span>
          <span v-if="formatTime(m.timestamp)" class="message-time">{{ formatTime(m.timestamp) }}</span>
        </div>
        <div class="message-row">
          <div class="message-content" :style="bubbleStyle(m)">
            <template v-if="m.decryptedContent">
              <img
                v-if="m.type === 'image' || (m.type === 'attachment' && m.mimeType && m.mimeType.startsWith('image/'))"
                class="message-image"
                :src="m.decryptedContent"
              />
              <div v-else-if="m.type === 'attachment'" class="message-text">
                <a
                  class="attachment-link"
                  :href="m.decryptedContent"
                  :download="m.attachmentFilename || 'attachment'"
                >
                  <fa icon="paperclip" />
                  <span class="attachment-name">{{ m.attachmentFilename || '附件' }}</span>
                </a>
              </div>
              <div v-else class="message-text">{{ m.decryptedContent }}</div>
            </template>
            <div v-else class="message-text encrypted">(Encrypted message)</div>
          </div>
          <button
            v-if="canCopy(m)"
            class="copy-btn"
            :title="copiedId === m.id ? copiedLabel : copyLabel"
            @click="copyMessage(m)"
          >
            <fa :icon="copiedId === m.id ? 'check' : 'copy'" />
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { nextTick, ref } from 'vue';

const props = defineProps({
  messages: { type: Array, required: true },
  myId: { type: String, required: true },
  getAvatarText: { type: Function, required: true },
  bubbleStyle: { type: Function, required: true },
  getColorForUser: { type: Function, required: true },
  copiedLabel: { type: String, default: '已复制' },
  copyLabel: { type: String, default: '复制' },
});

const copiedId = ref(null);
let copiedTimer = null;

const messagesEl = ref(null);

function formatTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const sameDay = d.toDateString() === now.toDateString();
  if (sameDay) return `${hh}:${mm}`;
  const y = d.getFullYear();
  const M = String(d.getMonth() + 1).padStart(2, '0');
  const D = String(d.getDate()).padStart(2, '0');
  return `${y}-${M}-${D} ${hh}:${mm}`;
}

function canCopy(m) {
  return !!(m.decryptedContent && m.type !== 'image' &&
    !(m.type === 'attachment' && m.mimeType && m.mimeType.startsWith('image/')));
}

async function copyMessage(m) {
  const text = m.type === 'attachment' ? (m.attachmentFilename || '') : m.decryptedContent;
  if (!text) return;
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
    } else {
      // http 环境降级:textarea + execCommand
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    copiedId.value = m.id;
    if (copiedTimer) clearTimeout(copiedTimer);
    copiedTimer = setTimeout(() => { copiedId.value = null; }, 1600);
  } catch (e) {
    // 静默失败
  }
}

defineExpose({ scrollToBottom });

function scrollToBottom() {
  nextTick(() => {
    if (messagesEl.value) {
      messagesEl.value.scrollTop = messagesEl.value.scrollHeight;
    }
  });
}
</script>
