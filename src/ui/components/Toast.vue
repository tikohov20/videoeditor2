<script setup lang="ts">
import { ref, watch } from 'vue';

const props = defineProps<{ notice: { id: number; text: string; kind: 'info' | 'warning' | 'error' } | null }>();
/** Long enough to read the explanation in an error or warning. */
const duration = (n: { kind: string; text: string }) => (n.kind === 'info' ? 1800 : Math.max(6000, n.text.length * 60));
const visible = ref<typeof props.notice>(null);
let timer: ReturnType<typeof setTimeout> | undefined;

watch(
  () => props.notice,
  (n) => {
    if (!n) return;
    visible.value = n;
    clearTimeout(timer);
    timer = setTimeout(() => (visible.value = null), duration(n));
  },
);
</script>

<template>
  <Transition name="toast">
    <div v-if="visible" :key="visible.id" class="toast selectable" data-testid="toast" :class="visible.kind" :role="visible.kind === 'error' ? 'alert' : 'status'" @click="visible = null">
      {{ visible.text }}
    </div>
  </Transition>
</template>

<style scoped>
.toast {
  position: fixed;
  left: 50%;
  bottom: calc(24px + env(safe-area-inset-bottom, 0px));
  transform: translateX(-50%);
  max-width: min(560px, calc(100vw - 32px));
  padding: 9px 14px;
  border-radius: 8px;
  background: var(--bg-4);
  border: 1px solid var(--line-strong);
  box-shadow: var(--shadow);
  z-index: 200;
  cursor: pointer;
}
.toast.error {
  border-color: rgba(240, 82, 82, 0.6);
  background: #3a1d22;
}
.toast-enter-active,
.toast-leave-active {
  transition: opacity 0.15s, transform 0.15s;
}
.toast-enter-from,
.toast-leave-to {
  opacity: 0;
  transform: translate(-50%, 8px);
}
</style>
