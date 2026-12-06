<script setup>
const props = defineProps({ name: { type: String, required: true }, size: { type: [Number, String], default: 18 } });
const paths = {
  send: 'M4 12 20 4l-6 16-3-6-7-2Z',
  image: 'M4 5h16v14H4z M4 15l4-4 4 4 3-3 5 5',
  paperclip: 'M8 12.5 14 6.5a3 3 0 0 1 4.2 4.2L10 19a5 5 0 0 1-7-7l7.5-7.5',
  copy: 'M9 9h9v9H9zM6 15V6h9',
  trash: 'M4 7h16M9 7V5h6v2M7 7l1 13h8l1-13',
  download: 'M12 4v11m0 0-4-4m4 4 4-4M5 20h14',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM12 4v2m0 12v2M4 12h2m12 0h2M6.3 6.3 7.8 7.8m8.4 8.4 1.5 1.5M17.7 6.3 16.2 7.8M7.8 16.2 6.3 17.7',
  close: 'M6 6l12 12M18 6 6 18',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14Zm5-2 4 4',
  users: 'M8 12a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm8 0a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5ZM3 20c0-3 2.5-5 5-5s5 2 5 5m2-5c2.5 0 5 1.5 5 4.5',
  lock: 'M7 11h10v9H7zM9 11V8a3 3 0 0 1 6 0v3',
  unlock: 'M7 11h10v9H7zM9 11V8a3 3 0 0 1 6 0',
  plus: 'M12 5v14M5 12h14',
  check: 'M5 13l4 4L19 7',
  chevron: 'M9 6l6 6-6 6',
  alert: 'M12 8v5m0 3.5v.5M12 3 2 20h20L12 3Z',
  spark: 'M12 3v4m0 10v4M5 12h-2m18 0h-2M7 7l-1.5-1.5m13 13L17 17M17 7l1.5-1.5M7 17 5.5 18.5',
};
</script>

<template>
  <svg
    :width="size"
    :height="size"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.7"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    <path v-for="(d, i) in (paths[name] || '').split(' M').map((s, idx) => (idx === 0 ? s : 'M' + s))" :key="i" :d="d" />
  </svg>
</template>
