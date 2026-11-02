<script setup lang="ts">
/** Shows a background export on any screen, whenever the export dialog is closed. */
import { computed } from 'vue';
import { CheckCircle2, Download, Loader2, TriangleAlert, X } from '@lucide/vue';
import { cancelExport, dismissExport, downloadResult, exportDialogOpen, exportJob } from '../exportJob';

const job = computed(() => (exportDialogOpen.value ? null : exportJob.value));
</script>

<template>
  <div v-if="job" class="banner" :class="job.state" role="status" data-testid="export-banner">
    <template v-if="job.state === 'running'">
      <Loader2 :size="15" class="spin" />
      <div class="text">
        <b>Exporting {{ job.projectName }}</b>
        <div class="bar"><div class="fill" :style="{ width: job.progress * 100 + '%' }" /></div>
      </div>
      <span class="pct">{{ Math.round(job.progress * 100) }}%</span>
      <button class="btn" data-testid="export-banner-cancel" @click="cancelExport">Cancel</button>
    </template>
    <template v-else-if="job.state === 'done'">
      <CheckCircle2 :size="15" class="ok" />
      <div class="text"><b>{{ job.projectName }} exported</b></div>
      <button v-if="job.result?.blob" class="btn" title="Download again" @click="downloadResult"><Download :size="14" /></button>
      <button class="icon-btn sm" aria-label="Dismiss" data-testid="export-banner-dismiss" @click="dismissExport"><X :size="14" /></button>
    </template>
    <template v-else>
      <TriangleAlert :size="15" class="err" />
      <div class="text"><b>Export failed</b><div class="small">{{ job.error }}</div></div>
      <button class="icon-btn sm" aria-label="Dismiss" @click="dismissExport"><X :size="14" /></button>
    </template>
  </div>
</template>

<style scoped>
.banner {
  position: fixed;
  right: 16px;
  bottom: 16px;
  z-index: 90;
  display: flex;
  align-items: center;
  gap: 10px;
  width: min(360px, calc(100vw - 32px));
  padding: 10px 12px;
  border-radius: 8px;
  border: 1px solid var(--line-strong);
  background: var(--bg-1);
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.5);
  font-size: 13px;
}
.text {
  flex: 1;
  min-width: 0;
}
.text b {
  display: block;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  font-weight: 600;
}
.small {
  font-size: 12px;
  color: var(--text-1);
}
.bar {
  height: 4px;
  margin-top: 5px;
  border-radius: 2px;
  background: var(--bg-0);
  overflow: hidden;
}
.fill {
  height: 100%;
  background: var(--accent);
  transition: width 0.15s linear;
}
.pct {
  color: var(--text-1);
  font-variant-numeric: tabular-nums;
}
.ok {
  color: var(--ok);
}
.err {
  color: var(--danger);
}
.spin {
  animation: spin 1s linear infinite;
}
@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
