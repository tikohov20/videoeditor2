<script setup lang="ts">
import InspectorPanel from './InspectorPanel.vue';
import { onBeforeUnmount } from 'vue';
import { AlignCenter, AlignLeft, AlignRight, Bold, Italic } from '@lucide/vue';
import NumberField from '../../components/NumberField.vue';
import { useEditor } from '../context';
import type { TextClip, TextStyle } from '../../../core/types';

const props = defineProps<{ clip: TextClip }>();
const editor = useEditor();

const FONTS = [
  { label: 'Inter / System', value: 'Inter, system-ui, sans-serif' },
  { label: 'Serif', value: 'Georgia, "Times New Roman", serif' },
  { label: 'Mono', value: 'ui-monospace, Menlo, monospace' },
  { label: 'Impact', value: 'Impact, Haettenschweiler, sans-serif' },
  { label: 'Rounded', value: '"Arial Rounded MT Bold", "Trebuchet MS", sans-serif' },
  { label: 'Handwriting', value: '"Comic Sans MS", "Marker Felt", cursive' },
];

/** Colour pickers preview live; the whole pick is one undo step (closed by `change`). */
function liveStyle(patch: Partial<TextStyle>) {
  if (!editor.inTransaction) editor.begin('Text color');
  style(patch);
}
function style(patch: Partial<TextStyle>, label = 'Text style') {
  editor.updateClipField(props.clip.id, 'style', patch, label);
}

let typingTimer: ReturnType<typeof setTimeout> | undefined;
function onText(v: string) {
  // Group a burst of typing into one undo step.
  if (!editor.inTransaction) editor.begin('Edit text');
  editor.updateClip(props.clip.id, { text: v, name: v.split('\n')[0].slice(0, 32) || 'Text' });
  clearTimeout(typingTimer);
  typingTimer = setTimeout(() => editor.commit(), 800);
}
function onBlur() {
  clearTimeout(typingTimer);
  if (editor.inTransaction) editor.commit();
}

onBeforeUnmount(() => {
  onBlur();
});
</script>

<template>
  <InspectorPanel id="text" title="Text">
    <textarea class="input" rows="3" :value="clip.text" data-testid="text-input" @input="onText(($event.target as HTMLTextAreaElement).value)" @blur="onBlur" />
    <select class="input" :value="clip.style.fontFamily" @change="style({ fontFamily: ($event.target as HTMLSelectElement).value })">
      <option v-for="f in FONTS" :key="f.value" :value="f.value">{{ f.label }}</option>
      <option v-if="!FONTS.some((f) => f.value === clip.style.fontFamily)" :value="clip.style.fontFamily">{{ clip.style.fontFamily }}</option>
    </select>
    <div class="row">
      <NumberField :model-value="clip.style.fontSize" label="Size" suffix="px" :min="4" :max="1000" @scrubstart="editor.begin('Font size')" @scrubend="editor.commit()" @update:model-value="(v: number) => style({ fontSize: Math.round(v) })" />
      <div class="toggles">
        <button class="icon-btn sm" :class="{ active: clip.style.fontWeight >= 700 }" title="Bold" @click="style({ fontWeight: clip.style.fontWeight >= 700 ? 400 : 700 })"><Bold :size="14" /></button>
        <button class="icon-btn sm" :class="{ active: clip.style.italic }" title="Italic" @click="style({ italic: !clip.style.italic })"><Italic :size="14" /></button>
        <button class="icon-btn sm" :class="{ active: clip.style.align === 'left' }" title="Align left" @click="style({ align: 'left' })"><AlignLeft :size="14" /></button>
        <button class="icon-btn sm" :class="{ active: clip.style.align === 'center' }" title="Align center" @click="style({ align: 'center' })"><AlignCenter :size="14" /></button>
        <button class="icon-btn sm" :class="{ active: clip.style.align === 'right' }" title="Align right" @click="style({ align: 'right' })"><AlignRight :size="14" /></button>
      </div>
    </div>
    <div class="colors">
      <label><input type="color" class="swatch" :value="clip.style.color" @input="liveStyle({ color: ($event.target as HTMLInputElement).value })" @change="editor.commit()" /> Fill</label>
      <label><input type="color" class="swatch" :value="clip.style.strokeColor" @input="liveStyle({ strokeColor: ($event.target as HTMLInputElement).value })" @change="editor.commit()" /> Outline</label>
      <NumberField :model-value="clip.style.strokeWidth" label="W" :min="0" :max="50" @update:model-value="(v: number) => style({ strokeWidth: Math.round(v) })" />
    </div>
    <div class="colors">
      <label>
        <input type="checkbox" :checked="!!clip.style.background" @change="style({ background: ($event.target as HTMLInputElement).checked ? 'rgba(0,0,0,0.6)' : '' })" />
        Background box
      </label>
      <input v-if="clip.style.background" type="color" class="swatch" :value="clip.style.background.startsWith('#') ? clip.style.background : '#000000'" @input="liveStyle({ background: ($event.target as HTMLInputElement).value })" @change="editor.commit()" />
    </div>
    <div class="colors">
      <label>
        <input type="checkbox" :checked="!!clip.style.shadowColor" data-testid="text-shadow" @change="style(($event.target as HTMLInputElement).checked ? { shadowColor: '#000000', shadowBlur: clip.style.shadowBlur || 12 } : { shadowColor: '' })" />
        Shadow
      </label>
      <template v-if="clip.style.shadowColor">
        <input type="color" class="swatch" :value="clip.style.shadowColor" @input="liveStyle({ shadowColor: ($event.target as HTMLInputElement).value })" @change="editor.commit()" />
        <NumberField :model-value="clip.style.shadowBlur ?? 0" label="Blur" :min="0" :max="200" @update:model-value="(v: number) => style({ shadowBlur: Math.round(v) })" />
      </template>
    </div>
  </InspectorPanel>
</template>

<style scoped>
.section {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.row {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 6px;
  align-items: center;
}
.toggles {
  display: flex;
  gap: 1px;
}
.colors {
  display: flex;
  align-items: center;
  gap: 12px;
}
.colors label {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--text-1);
}
.colors :deep(.nf) {
  width: 70px;
}
</style>
