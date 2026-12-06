<script setup>
import { onMounted } from 'vue';
import JoinView from './views/JoinView.vue';
import ChatView from './views/ChatView.vue';
import { boot, state } from './store.js';

onMounted(boot);
</script>

<template>
  <div v-if="!state.booted" class="welcome">
    <div class="empty">
      <div class="brand-mark"><span /></div>
      <div>正在连接…</div>
    </div>
  </div>
  <ChatView v-else-if="state.authed" />
  <JoinView v-else />
</template>
