<script lang="ts">
import { reactive } from 'vue';

const STORAGE_KEY = 've:inspector-collapsed';

function load(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((s) => typeof s === 'string') : [];
  } catch {
    return [];
  }
}

/** Sections the user folded, remembered across clips and visits. */
const collapsed = reactive(new Set<string>(load()));

function toggle(id: string) {
  if (collapsed.has(id)) collapsed.delete(id);
  else collapsed.add(id);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...collapsed]));
  } catch {
    // Private mode or full storage: folding still works for this visit.
  }
}
</script>

<script setup lang="ts">
import { computed } from 'vue';
import { ChevronRight } from '@lucide/vue';

/** One foldable section of the inspector: a title row with optional actions (keyframe, reset) and its controls. */
const props = defineProps<{ id: string; title: string }>();
const open = computed(() => !collapsed.has(props.id));
</script>

<template>
  <section class="panel" :class="{ open }" :data-testid="`panel-${id}`">
    <div class="panel-head">
      <!-- Not a <button>: a locked clip's fieldset disables buttons, but folding should still work. -->
      <div
        class="toggle"
        role="button"
        tabindex="0"
        :aria-expanded="open"
        :data-testid="`panel-toggle-${id}`"
        @click="toggle(id)"
        @keydown.enter.prevent="toggle(id)"
        @keydown.space.prevent="toggle(id)"
      >
        <ChevronRight :size="13" class="chev" aria-hidden="true" />
        <span class="section-title">{{ title }}</span>
      </div>
      <div v-if="$slots.actions" class="actions"><slot name="actions" /></div>
    </div>
    <div v-if="open" class="panel-body"><slot /></div>
  </section>
</template>

<style scoped>
.panel {
  border-bottom: 1px solid var(--line);
}
.panel-head {
  display: flex;
  align-items: center;
  gap: 4px;
  height: 36px;
  padding: 0 8px 0 6px;
}
.toggle {
  flex: 1;
  display: flex;
  align-items: center;
  gap: 4px;
  height: 100%;
  min-width: 0;
  cursor: pointer;
  border-radius: var(--radius-sm);
}
.toggle:hover .section-title,
.toggle:focus-visible .section-title {
  color: var(--text-0);
}
.toggle:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
.chev {
  flex: none;
  color: var(--text-2);
  transition: transform 0.12s;
}
.open .chev {
  transform: rotate(90deg);
}
.actions {
  display: flex;
  align-items: center;
  gap: 2px;
}
.panel-body {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 0 12px 14px;
}
</style>
