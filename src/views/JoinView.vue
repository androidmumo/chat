<script setup>
import { computed, ref } from 'vue';
import AppIcon from '../components/AppIcon.vue';
import { createRoom, joinRoom, savedDeviceName, state } from '../store.js';

const url = new URL(window.location.href);
const presetRoom = url.searchParams.get('room') || '';
const mode = ref(presetRoom ? 'join' : 'create');

const roomName = ref('我的设备');
const pin = ref('');
const deviceName = ref(savedDeviceName());
const roomId = ref(presetRoom);
const useCrypto = ref(false);
const secret = ref('');
const localError = ref('');

const pinOk = computed(() => /^\d{4}$/.test(pin.value.trim()));
const busy = computed(() => state.busy);

async function submit() {
  localError.value = '';
  if (!pinOk.value) { localError.value = 'PIN 需要是 4 位数字'; return; }
  if (!deviceName.value.trim()) { localError.value = '给这台设备起个名字'; return; }
  if (useCrypto.value && secret.value.trim().length < 6) { localError.value = '口令至少 6 位字符'; return; }

  if (mode.value === 'create') {
    await createRoom({
      name: roomName.value.trim() || '我的设备',
      pin: pin.value.trim(),
      enc: useCrypto.value,
      deviceName: deviceName.value.trim(),
      secret: secret.value.trim(),
    });
  } else {
    if (!roomId.value.trim()) { localError.value = '填一下房间号'; return; }
    await joinRoom({
      roomId: roomId.value.trim(),
      pin: pin.value.trim(),
      deviceName: deviceName.value.trim(),
      secret: secret.value.trim(),
    });
  }
  if (state.authed) {
    pin.value = '';
    secret.value = '';
  }
}
</script>

<template>
  <div class="welcome">
    <div class="welcome-card">
      <div class="brand">
        <div class="brand-mark"><AppIcon name="spark" :size="18" /></div>
        <div>
          <h1>chat</h1>
          <p>在自己两台设备之间传文字、图片和文件</p>
        </div>
      </div>

      <div class="segmented">
        <button :class="{ active: mode === 'create' }" @click="mode = 'create'">新建房间</button>
        <button :class="{ active: mode === 'join' }" @click="mode = 'join'">加入房间</button>
      </div>

      <div v-if="mode === 'create'" class="field">
        <label>房间名</label>
        <input v-model="roomName" class="input" maxlength="40" placeholder="给这个房间起个名字" />
      </div>

      <div v-else class="field">
        <label>房间号</label>
        <input v-model="roomId" class="input mono" maxlength="20" placeholder="8 位房间号，例如 4kq9m2xv" />
      </div>

      <div class="field">
        <label>4 位 PIN</label>
        <input
          v-model="pin"
          class="input pin-input"
          inputmode="numeric"
          maxlength="4"
          placeholder="••••"
          @keydown.enter.prevent="submit"
        />
      </div>

      <div class="field">
        <label>这台设备的名字</label>
        <input v-model="deviceName" class="input" maxlength="40" placeholder="例如：书房 PC / 主力 Mac" />
      </div>

      <div v-if="mode === 'create'" class="col gap-2">
        <label class="row gap-3" style="cursor: pointer; font-size: 13.5px; color: var(--text-2)">
          <input v-model="useCrypto" type="checkbox" style="width: 16px; height: 16px; accent-color: var(--accent)" />
          开启端到端加密（两台设备都要输同一口令；服务端只存密文）
        </label>
        <input v-if="useCrypto" v-model="secret" class="input" type="password" placeholder="加密口令（至少 6 位）" />
      </div>
      <input v-else-if="state.room?.enc || roomId" v-model="secret" class="input" type="password" placeholder="若房间开了加密，填入口令（可留空）" />

      <div class="hint-box">
        <AppIcon name="lock" :size="15" />
        <span>消息与图片<strong>不保存在服务器</strong>，只在内存里中转；进程重启即清空，附件默认 24 小时过期。房间和设备名这类元数据会保留，方便你下次直接回来。</span>
      </div>

      <div v-if="localError || state.error" class="error-text">{{ localError || state.error }}</div>

      <button class="btn primary" style="height: 46px; border-radius: var(--radius-lg)" :disabled="busy" @click="submit">
        <AppIcon :name="mode === 'create' ? 'plus' : 'chevron'" :size="17" />
        {{ busy ? '处理中…' : mode === 'create' ? '创建房间' : '进入房间' }}
      </button>
    </div>
  </div>
</template>
