<script setup lang="ts">
import { defineAsyncComponent } from 'vue';
import ProjectsHome from './home/ProjectsHome.vue';
import { route } from './router';
import ExportBanner from './components/ExportBanner.vue';

// The editor (and the media libraries it pulls in) loads only when a project is opened.
const EditorView = defineAsyncComponent(() => import('./editor/EditorView.vue'));
</script>

<template>
  <ProjectsHome v-if="route.name === 'home'" />
  <EditorView v-else :key="route.projectId" :project-id="route.projectId" />
  <ExportBanner />
</template>
