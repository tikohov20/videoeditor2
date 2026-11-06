<script setup lang="ts">
import { computed } from 'vue';
import Modal from '../components/Modal.vue';
import { formatKey, listShortcuts } from '../../editor/shortcuts';

const emit = defineEmits<{ close: [] }>();
const groups = computed(() => {
  const m = new Map<string, ReturnType<typeof listShortcuts>[number][]>();
  for (const s of listShortcuts()) {
    if (!m.has(s.group)) m.set(s.group, []);
    m.get(s.group)!.push(s);
  }
  return [...m.entries()];
});
</script>

<template>
  <Modal title="Keyboard shortcuts" :width="620" @close="emit('close')">
    <div class="cols">
      <section v-for="[g, items] in groups" :key="g">
        <h3 class="section-title">{{ g }}</h3>
        <div v-for="s in items" :key="s.id" class="row">
          <span>{{ s.description }}</span>
          <span class="keys"><span v-for="k in s.keys" :key="k" class="kbd">{{ formatKey(k) }}</span></span>
        </div>
      </section>
      <section>
        <h3 class="section-title">Mouse</h3>
        <div class="row"><span>Zoom timeline</span><span class="kbd">{{ formatKey('mod') }} + wheel</span></div>
        <div class="row"><span>Disable snapping while dragging</span><span class="kbd">Alt</span></div>
        <div class="row"><span>Free resize / constrain move</span><span class="kbd">Shift</span></div>
        <div class="row"><span>Resize from center</span><span class="kbd">Alt</span></div>
        <div class="row"><span>Disable snapping in the preview</span><span class="kbd">{{ formatKey('mod') }}</span></div>
        <div class="row"><span>Rotate in 15° steps</span><span class="kbd">Shift</span></div>
        <div class="row"><span>Scrub a number</span><span class="muted">drag its label</span></div>
      </section>
    </div>
  </Modal>
</template>

<style scoped>
.cols {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 18px 28px;
}
h3 {
  margin: 0 0 8px;
}
.row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  padding: 3px 0;
}
.keys {
  display: flex;
  gap: 4px;
}
</style>
