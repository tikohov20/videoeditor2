<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { X } from '@lucide/vue';

defineProps<{ title: string; width?: number }>();
const emit = defineEmits<{ close: [] }>();
const panel = ref<HTMLElement | null>(null);

/** Where focus was before the dialog opened: it goes back there when the dialog closes. */
let opener: HTMLElement | null = null;
const FOCUSABLE = 'button:not(:disabled), [href], input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    e.stopPropagation();
    emit('close');
    return;
  }
  // Tab cycles within the dialog, never to the page behind it.
  if (e.key === 'Tab' && panel.value) {
    const items = [...panel.value.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null || el.classList.contains('visually-hidden'));
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    const inside = panel.value.contains(document.activeElement);
    if (e.shiftKey && (document.activeElement === first || !inside)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && (document.activeElement === last || !inside)) {
      e.preventDefault();
      first.focus();
    }
  }
}
onMounted(() => {
  opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  window.addEventListener('keydown', onKey, true);
  panel.value?.querySelector<HTMLElement>('[autofocus], input, button.primary')?.focus();
});
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey, true);
  if (opener?.isConnected) opener.focus({ preventScroll: true });
});
</script>

<template>
  <Teleport to="body">
    <div class="backdrop" @mousedown.self="emit('close')">
      <div ref="panel" class="modal" role="dialog" aria-modal="true" :aria-label="title" :style="{ width: (width ?? 420) + 'px' }">
        <header>
          <h2>{{ title }}</h2>
          <button class="icon-btn sm" aria-label="Close" @click="emit('close')"><X :size="16" /></button>
        </header>
        <div class="body"><slot /></div>
        <footer v-if="$slots.footer"><slot name="footer" /></footer>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.backdrop {
  position: fixed;
  inset: 0;
  background: rgba(5, 6, 8, 0.6);
  backdrop-filter: blur(2px);
  display: grid;
  place-items: center;
  z-index: 100;
  animation: fade 0.12s ease-out;
}
.modal {
  max-width: calc(100vw - 32px);
  max-height: calc(100vh - 32px);
  max-height: calc(100dvh - 32px);
  display: flex;
  flex-direction: column;
  background: var(--bg-2);
  border: 1px solid var(--line-strong);
  border-radius: 12px;
  box-shadow: var(--shadow);
  animation: pop 0.14s ease-out;
}
header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 16px 6px;
}
h2 {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
}
.body {
  padding: 8px 16px 16px;
  overflow: auto;
}
footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding: 12px 16px;
  border-top: 1px solid var(--line);
}
@keyframes fade {
  from {
    opacity: 0;
  }
}
@keyframes pop {
  from {
    transform: scale(0.97);
    opacity: 0;
  }
}
</style>
