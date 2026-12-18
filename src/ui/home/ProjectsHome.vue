<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { Archive, ArchiveRestore, Clapperboard, Copy, MessageSquareHeart, MoreHorizontal, Pencil, Plus, Trash2, Upload } from '@lucide/vue';
import Modal from '../components/Modal.vue';
import { vFocus } from '../components/vFocus';
import { repository } from '../repository';
import { navigate } from '../router';
import { setPendingImport } from '../pendingImport';
import { createProject, RESOLUTION_PRESETS } from '../../core/project';
import { TEMPLATES, projectFromTemplate, type Template } from '../../core/templates';
import { formatDuration } from '../../core/timeline';
import { PROJECT_THUMB_EVENT, derivedKeys, storageEstimate, type ProjectSummary } from '../../storage/projectRepository';
import { BACKUP_EXTENSION, createBackup, restoreBackup } from '../../storage/backup';
import { downloadBlob } from '../../engine/export/download';
import { deleteAllData } from '../../storage/wipe';
import { isExporting } from '../exportJob';

const projects = ref<ProjectSummary[]>([]);
const thumbs = ref<Record<string, string>>({});
const loading = ref(true);
const error = ref('');
/** A failed backup or restore: unlike `error`, this leaves the project list on screen. */
const backupError = ref('');
const showNew = ref(false);
const newName = ref('');
const newPreset = ref(0);
const renaming = ref<string | null>(null);
const renameText = ref('');
const confirmDelete = ref<ProjectSummary | null>(null);
const menuFor = ref<string | null>(null);
const usage = ref<{ usage: number; quota: number } | null>(null);
const sizes = ref<Record<string, number>>({});

const FEEDBACK_EMAIL = 'palmtop_shire2b@icloud.com';
const feedbackLink = `mailto:${FEEDBACK_EMAIL}?subject=${encodeURIComponent('Video editor feedback')}`;
/**
 * The total under the list. The browser's own estimate can't be trusted alone: Safari's leaves the media files
 * out (a few KB for projects of many MB), so it never shows less than the projects measured add up to. The
 * estimate still counts what isn't in a project, like downloaded AI models.
 */
const totalUsed = computed(() => {
  const measured = Object.values(sizes.value).reduce((a, b) => a + b, 0);
  const estimated = usage.value?.usage ?? 0;
  return usage.value || measured ? Math.max(measured, estimated) : null;
});

/** "Delete everything": typing the word arms the button, so a stray tap can't wipe every project. */
const confirmWipe = ref(false);
const wipeText = ref('');
const wiping = ref(false);
const wipeBlocked = ref(false);
const wipeArmed = computed(() => wipeText.value.trim().toLowerCase() === 'delete' && !wiping.value);
function askWipe() {
  wipeText.value = '';
  confirmWipe.value = true;
}
async function wipeEverything() {
  if (!wipeArmed.value) return;
  if (isExporting()) {
    confirmWipe.value = false;
    error.value = 'An export is still running. Let it finish, or cancel it, before deleting everything.';
    return;
  }
  wiping.value = true;
  wipeBlocked.value = false;
  try {
    await deleteAllData(() => repository.close(), { onBlocked: () => (wipeBlocked.value = true) });
    // Start afresh: every list, picture and setting on screen came from what was just deleted.
    location.reload();
  } catch (e) {
    wiping.value = false;
    confirmWipe.value = false;
    error.value = 'Could not delete everything: ' + ((e as Error)?.message || String(e));
  }
}
const dragging = ref(false);

async function refresh() {
  try {
    projects.value = await repository.listProjects();
    // Measured after the list shows, since it walks every stored file.
    void repository.projectSizes().then(
      (s) => (sizes.value = s),
      () => {},
    );
    for (const p of projects.value) {
      if (thumbs.value[p.id]) continue;
      void repository.getDerived<Blob>(derivedKeys.projectThumb(p.id)).then((b) => {
        if (b) thumbs.value = { ...thumbs.value, [p.id]: URL.createObjectURL(b) };
      });
    }
    usage.value = await storageEstimate();
  } catch (e) {
    error.value = 'Could not open local storage: ' + ((e as Error).message || e);
  } finally {
    loading.value = false;
  }
}

/** Runs a change to the stored projects, showing what went wrong instead of failing silently. */
async function attempt(what: string, run: () => Promise<unknown>): Promise<boolean> {
  try {
    await run();
    backupError.value = '';
    return true;
  } catch (e) {
    console.error(e);
    const err = e as { name?: string; message?: string };
    const why = err?.name === 'QuotaExceededError' ? 'Browser storage is full. Delete projects you no longer need, or free up disk space.' : err?.message || String(e);
    backupError.value = `Could not ${what}. ${why}`;
    return false;
  }
}

async function createFromTemplate(t: Template) {
  const p = projectFromTemplate(t, newName.value.trim() || t.name);
  if (!(await attempt('create the project', () => repository.saveProject(p)))) return;
  showNew.value = false;
  navigate({ name: 'editor', projectId: p.id });
}

async function create(files?: File[]) {
  const preset = RESOLUTION_PRESETS[newPreset.value];
  const p = createProject(newName.value.trim() || 'Untitled project', { width: preset.width, height: preset.height });
  if (!(await attempt('create the project', () => repository.saveProject(p)))) return;
  if (files?.length) setPendingImport(files);
  showNew.value = false;
  navigate({ name: 'editor', projectId: p.id });
}

function openNew() {
  newName.value = '';
  showNew.value = true;
}

async function backup(p: ProjectSummary) {
  menuFor.value = null;
  try {
    downloadBlob(await createBackup(repository, p.id), `${p.name.replace(/[\\/:*?"<>|]+/g, '_') || 'project'}${BACKUP_EXTENSION}`);
  } catch (e) {
    backupError.value = (e as Error).message || String(e);
  }
}

async function onRestore(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  // A BackupError explains itself; anything else (storage full, say) gets the general wording.
  await attempt('restore the backup', () => restoreBackup(repository, file));
  await refresh();
}

async function duplicate(p: ProjectSummary) {
  menuFor.value = null;
  await attempt(`duplicate "${p.name}"`, () => repository.duplicateProject(p.id));
  await refresh();
}

async function doDelete() {
  const p = confirmDelete.value;
  confirmDelete.value = null;
  if (!p) return;
  if (!(await attempt(`delete "${p.name}"`, () => repository.deleteProject(p.id)))) return;
  if (thumbs.value[p.id]) URL.revokeObjectURL(thumbs.value[p.id]);
  await refresh();
}

function startRename(p: ProjectSummary) {
  menuFor.value = null;
  renaming.value = p.id;
  renameText.value = p.name;
}

async function commitRename(p: ProjectSummary) {
  if (renaming.value !== p.id) return;
  renaming.value = null;
  const name = renameText.value.trim();
  if (!name || name === p.name) return;
  await attempt('rename the project', async () => {
    const full = await repository.getProject(p.id);
    if (full) await repository.saveProject({ ...full, name, updatedAt: Date.now() });
  });
  await refresh();
}

const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
function ago(ts: number) {
  const s = (ts - Date.now()) / 1000;
  const units: [Intl.RelativeTimeFormatUnit, number][] = [['day', 86400], ['hour', 3600], ['minute', 60]];
  for (const [u, n] of units) if (Math.abs(s) >= n) return rtf.format(Math.round(s / n), u);
  return 'just now';
}
function fmtBytes(b: number): string {
  if (b >= 1e9) return (b / 1e9).toFixed(1) + ' GB';
  if (b >= 1e7) return (b / 1e6).toFixed(0) + ' MB';
  if (b >= 1e6) return (b / 1e6).toFixed(1) + ' MB';
  return Math.max(1, Math.round(b / 1e3)) + ' KB';
}

function shapeStyle(pr: { width: number; height: number }) {
  const k = 26 / Math.max(pr.width, pr.height);
  return { width: `${Math.round(pr.width * k)}px`, height: `${Math.round(pr.height * k)}px` };
}

const hasProjects = computed(() => projects.value.length > 0);

function onDrop(e: DragEvent) {
  dragging.value = false;
  const files = [...(e.dataTransfer?.files ?? [])];
  if (files.length) {
    newName.value = files[0].name.replace(/\.[^.]+$/, '');
    void create(files);
  }
}
function onPick(e: Event) {
  const files = [...((e.target as HTMLInputElement).files ?? [])];
  if (files.length) {
    newName.value = files[0].name.replace(/\.[^.]+$/, '');
    void create(files);
  }
}
const closeMenu = () => (menuFor.value = null);
onMounted(() => {
  void refresh();
  window.addEventListener('click', closeMenu);
});
/** The editor that just closed may finish its picture of the project after this list has loaded. */
async function onProjectThumb(e: Event) {
  const id = (e as CustomEvent<string>).detail;
  const blob = await repository.getDerived<Blob>(derivedKeys.projectThumb(id)).catch(() => null);
  if (!blob) return;
  if (thumbs.value[id]) URL.revokeObjectURL(thumbs.value[id]);
  thumbs.value = { ...thumbs.value, [id]: URL.createObjectURL(blob) };
}
window.addEventListener(PROJECT_THUMB_EVENT, onProjectThumb);

onBeforeUnmount(() => {
  window.removeEventListener(PROJECT_THUMB_EVENT, onProjectThumb);
  window.removeEventListener('click', closeMenu);
  for (const u of Object.values(thumbs.value)) URL.revokeObjectURL(u);
});
</script>

<template>
  <div class="home" :class="{ dragging }" @dragover.prevent="dragging = true" @dragleave.self="dragging = false" @drop.prevent="onDrop">
    <header class="top">
      <div class="brand"><Clapperboard :size="20" /> <span>Video Editor</span></div>
      <div class="spacer" />
      <label class="btn" title="Start a project from files">
        <Upload :size="15" /> <span class="label">Start from files</span>
        <input type="file" multiple accept="image/*,video/*,audio/*" class="visually-hidden" aria-label="Start a project from files" @change="onPick" />
      </label>
      <button class="btn primary" data-testid="new-project" aria-label="New project" @click="openNew"><Plus :size="15" /> <span class="label">New project</span></button>
    </header>

    <main>
      <p v-if="backupError" class="error selectable" role="alert">{{ backupError }}</p>
      <p v-if="error" class="error selectable">{{ error }}</p>
      <template v-else-if="!loading">
        <div v-if="!hasProjects" class="empty">
          <div class="drop">
            <Clapperboard :size="40" />
            <h1>Create your first video</h1>
            <p class="muted">Drop videos, images or audio here, or start an empty project.<br />Everything stays on this device.</p>
            <div class="row">
              <button class="btn primary" @click="openNew"><Plus :size="15" /> New project</button>
              <label class="btn">
                <Upload :size="15" /> Choose files
                <input type="file" multiple accept="image/*,video/*,audio/*" class="visually-hidden" @change="onPick" />
              </label>
              <label class="btn">
                <ArchiveRestore :size="15" /> Open backup
                <input type="file" :accept="BACKUP_EXTENSION" class="visually-hidden" @change="onRestore" />
              </label>
            </div>
          </div>
        </div>

        <template v-else>
          <div class="title-row">
            <h1>Projects</h1>
            <span class="muted">{{ projects.length }} project{{ projects.length === 1 ? '' : 's' }}</span>
            <label class="btn restore">
              <ArchiveRestore :size="15" /> Open backup
              <input type="file" :accept="BACKUP_EXTENSION" class="visually-hidden" data-testid="restore-input" @change="onRestore" />
            </label>
          </div>
          <ul class="grid" data-testid="project-list">
            <li class="card new" tabindex="0" role="button" aria-label="New project" @click="openNew" @keydown.enter.self="openNew" @keydown.space.self.prevent="openNew">
              <div class="thumb"><Plus :size="28" /></div>
              <div class="meta"><b>New project</b></div>
            </li>
            <li
              v-for="p in projects"
              :key="p.id"
              class="card"
              data-testid="project-card"
              tabindex="0"
              role="link"
              :aria-label="`Open ${p.name}`"
              @click="navigate({ name: 'editor', projectId: p.id })"
              @keydown.enter.self="navigate({ name: 'editor', projectId: p.id })"
            >
              <div class="thumb">
                <img v-if="thumbs[p.id]" :src="thumbs[p.id]" alt="" :style="{ aspectRatio: `${p.width}/${p.height}` }" />
                <Clapperboard v-else :size="28" class="muted" />
                <span v-if="p.durationMs" class="dur">{{ formatDuration(p.durationMs) }}</span>
              </div>
              <div class="meta">
                <input
                  v-if="renaming === p.id"
                  v-model="renameText"
                  class="input"
                  v-focus
                  @click.stop
                  @keydown.enter="($event.target as HTMLInputElement).blur()"
                  @keydown.esc="renaming = null"
                  @blur="commitRename(p)"
                />
                <b v-else :title="p.name" @dblclick.stop="startRename(p)">{{ p.name }}</b>
                <span class="muted small">
                  {{ p.width }}×{{ p.height }}
                  <template v-if="sizes[p.id] !== undefined">
                    · <span data-testid="project-size" title="Space this project takes in this browser, media included">{{ fmtBytes(sizes[p.id]) }}</span>
                  </template>
                  · edited {{ ago(p.updatedAt) }}
                </span>
              </div>
              <button class="icon-btn sm more" aria-label="Project actions" @click.stop="menuFor = menuFor === p.id ? null : p.id">
                <MoreHorizontal :size="16" />
              </button>
              <div v-if="menuFor === p.id" class="menu" @click.stop>
                <button @click="startRename(p)"><Pencil :size="14" /> Rename</button>
                <button @click="duplicate(p)"><Copy :size="14" /> Duplicate</button>
                <button data-testid="backup-project" @click="backup(p)"><Archive :size="14" /> Back up to a file</button>
                <button class="danger" @click="(confirmDelete = p), (menuFor = null)"><Trash2 :size="14" /> Delete</button>
              </div>
            </li>
          </ul>
        </template>
      </template>
    </main>
    <footer class="foot">
      <p class="feedback" data-testid="feedback">
        <MessageSquareHeart :size="15" aria-hidden="true" />
        <span>
          <b>Got feedback?</b> Bugs, ideas and wishes are all welcome at
          <a class="selectable" :href="feedbackLink">{{ FEEDBACK_EMAIL }}</a>
        </span>
      </p>
      <div class="storage">
        <span v-if="totalUsed != null" data-testid="storage-total">Stored in this browser · {{ fmtBytes(totalUsed) }}</span>
        <button class="btn ghost wipe" data-testid="wipe-all" @click="askWipe"><Trash2 :size="13" /> Delete everything…</button>
      </div>
    </footer>

    <Modal v-if="showNew" title="New project" @close="showNew = false">
      <form class="new-form" @submit.prevent="create()">
        <label class="field">
          <span class="section-title">Name</span>
          <input v-model="newName" class="input" placeholder="Untitled project" autofocus data-testid="new-project-name" />
        </label>
        <span class="section-title">Format</span>
        <div class="presets">
          <button
            v-for="(pr, i) in RESOLUTION_PRESETS"
            :key="pr.label"
            type="button"
            class="preset"
            :class="{ active: newPreset === i }"
            @click="newPreset = i"
          >
            <span class="shape" :style="shapeStyle(pr)" />
            <span>{{ pr.label }}</span>
            <span class="muted small">{{ pr.width }}×{{ pr.height }}</span>
          </button>
        </div>
        <span class="section-title">Or start from a template</span>
        <div class="templates">
          <button v-for="t in TEMPLATES" :key="t.id" type="button" class="template" :title="t.description" :data-testid="`template-${t.id}`" @click="createFromTemplate(t)">
            <b>{{ t.name }}</b>
            <span class="muted small">{{ t.description }}</span>
          </button>
        </div>
      </form>
      <template #footer>
        <button class="btn" @click="showNew = false">Cancel</button>
        <button class="btn primary" data-testid="create-project" @click="create()">Create</button>
      </template>
    </Modal>

    <Modal v-if="confirmWipe" title="Delete everything?" @close="!wiping && (confirmWipe = false)">
      <p>
        Every project<template v-if="projects.length"> ({{ projects.length }})</template>, all imported media, cached previews, downloaded AI models and
        settings will be permanently removed from this browser. Backup files you saved stay where they are.
      </p>
      <label class="wipe-confirm">
        Type <b>delete</b> to confirm
        <input v-model="wipeText" class="input" data-testid="wipe-confirm" autocomplete="off" :disabled="wiping" v-focus @keydown.enter="wipeEverything" />
      </label>
      <p v-if="wipeBlocked" class="wipe-blocked" role="status" data-testid="wipe-blocked">
        Another tab of this app is still using its data, so this is waiting for it. Close or reload the app's other tabs
        and it will finish.
      </p>
      <template #footer>
        <button class="btn" :disabled="wiping" @click="confirmWipe = false">Cancel</button>
        <button class="btn primary" style="background: var(--danger); border-color: var(--danger)" :disabled="!wipeArmed" data-testid="wipe-go" @click="wipeEverything">
          {{ wiping ? 'Deleting…' : 'Delete everything' }}
        </button>
      </template>
    </Modal>

    <Modal v-if="confirmDelete" title="Delete project?" @close="confirmDelete = null">
      <p>
        <b>{{ confirmDelete.name }}</b> and all of its imported media will be permanently removed from this browser.
      </p>
      <template #footer>
        <button class="btn" @click="confirmDelete = null">Cancel</button>
        <button class="btn primary" style="background: var(--danger); border-color: var(--danger)" @click="doDelete">Delete</button>
      </template>
    </Modal>
  </div>
</template>

<style scoped>
.templates {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
}
.template {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 8px;
  border: 1px solid var(--line);
  border-radius: 6px;
  background: var(--bg-0);
  color: var(--text-0);
  text-align: left;
}
.template:hover {
  border-color: var(--accent);
}
.home {
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow: auto;
}
.home.dragging::after {
  content: 'Drop files to start a new project';
  position: fixed;
  inset: 12px;
  border: 2px dashed var(--accent);
  border-radius: 16px;
  background: rgba(79, 140, 255, 0.08);
  display: grid;
  place-items: center;
  font-size: 18px;
  font-weight: 600;
  pointer-events: none;
}
.top {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 14px 28px;
  border-bottom: 1px solid var(--line);
  background: var(--bg-1);
  position: sticky;
  top: 0;
  z-index: 2;
}
.brand {
  display: flex;
  align-items: center;
  gap: 8px;
  font-weight: 700;
  font-size: 15px;
}
.brand svg {
  color: var(--accent);
}
.spacer {
  flex: 1;
}
main {
  flex: 1;
  padding: 28px;
  max-width: 1400px;
  width: 100%;
  margin: 0 auto;
}
.title-row {
  display: flex;
  align-items: baseline;
  gap: 10px;
  margin-bottom: 18px;
}
.restore {
  margin-left: auto;
}
h1 {
  margin: 0;
  font-size: 22px;
}
.grid {
  list-style: none;
  padding: 0;
  margin: 0;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: 18px;
}
.card {
  position: relative;
  border-radius: 10px;
  background: var(--bg-2);
  border: 1px solid var(--line);
  cursor: pointer;
  transition: border-color 0.12s, transform 0.12s;
}
.card:hover {
  border-color: var(--line-strong);
}
@media (hover: hover) {
  .card:hover {
    transform: translateY(-1px);
  }
}
.thumb {
  position: relative;
  aspect-ratio: 16 / 10;
  display: grid;
  place-items: center;
  background: var(--bg-0);
  border-radius: 10px 10px 0 0;
  overflow: hidden;
}
.thumb img {
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
}
.card.new .thumb {
  color: var(--text-2);
  background: repeating-linear-gradient(45deg, var(--bg-1), var(--bg-1) 8px, var(--bg-0) 8px, var(--bg-0) 16px);
}
.card.new:hover .thumb {
  color: var(--accent);
}
.dur {
  position: absolute;
  right: 8px;
  bottom: 8px;
  padding: 1px 6px;
  border-radius: 4px;
  background: rgba(0, 0, 0, 0.7);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.meta {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 10px 40px 12px 12px;
}
.meta b {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.small {
  font-size: 11.5px;
}
.more {
  position: absolute;
  right: 8px;
  bottom: 14px;
}
.menu {
  position: absolute;
  right: 8px;
  bottom: 44px;
  z-index: 5;
  min-width: 150px;
  padding: 4px;
  background: var(--bg-3);
  border: 1px solid var(--line-strong);
  border-radius: 8px;
  box-shadow: var(--shadow);
  display: flex;
  flex-direction: column;
}
.menu button {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 10px;
  border: none;
  border-radius: 5px;
  background: transparent;
  text-align: left;
}
.menu button:hover {
  background: var(--bg-4);
}
.menu .danger {
  color: var(--danger);
}
/* ---- phones ---- */
@media (max-width: 640px) {
  .top {
    gap: 6px;
    padding: 10px max(12px, env(safe-area-inset-right, 0px)) 10px max(12px, env(safe-area-inset-left, 0px));
  }
  .brand span {
    font-size: 14px;
  }
  /* Icons only: the empty state and the cards below say the same in words. */
  .top .btn {
    padding: 0 10px;
  }
  .top .btn .label {
    display: none;
  }
  main {
    padding: 16px max(12px, env(safe-area-inset-right, 0px)) 16px max(12px, env(safe-area-inset-left, 0px));
  }
  .empty {
    min-height: 0;
    padding-top: 8px;
  }
  .drop {
    width: 100%;
    padding: 28px 16px;
  }
  .row {
    flex-wrap: wrap;
    justify-content: center;
  }
  .title-row {
    flex-wrap: wrap;
  }
  .grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
  }
  .presets {
    grid-template-columns: 1fr;
  }
  .foot {
    flex-direction: column;
    width: auto;
    margin: 0 max(12px, env(safe-area-inset-right, 0px)) 0 max(12px, env(safe-area-inset-left, 0px));
    text-align: center;
  }
  .feedback svg {
    display: none;
  }
}
.empty {
  display: grid;
  place-items: center;
  min-height: 60vh;
}
.drop {
  display: grid;
  justify-items: center;
  gap: 10px;
  text-align: center;
  padding: 48px 64px;
  border: 2px dashed var(--line-strong);
  border-radius: 18px;
}
.drop > svg {
  color: var(--accent);
}
.drop p {
  margin: 0 0 8px;
}
.row {
  display: flex;
  gap: 10px;
}
/* One quiet line under the projects, as wide as they are: feedback on the left, storage on the right. */
.foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 24px;
  /* Lined up with the grid above it (main's 1400px less its 28px padding each side). */
  width: calc(100% - 56px);
  max-width: 1344px;
  margin: 0 auto;
  padding: 14px 0 calc(14px + env(safe-area-inset-bottom, 0px));
  border-top: 1px solid var(--line);
  color: var(--text-2);
  font-size: 12px;
}
.feedback {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
}
.feedback svg {
  flex: none;
  color: var(--accent);
}
.feedback b {
  color: var(--text-1);
  font-weight: 600;
}
.feedback a {
  color: var(--accent);
  text-decoration: none;
  overflow-wrap: anywhere;
}
.feedback a:hover {
  text-decoration: underline;
}
.storage {
  display: flex;
  align-items: center;
  gap: 8px;
  white-space: nowrap;
}
/* Destructive, so it doesn't shout: grey until pointed at. */
.wipe {
  height: 26px;
  padding: 0 8px;
  font-size: 12px;
  color: var(--text-2);
}
.wipe:hover:not(:disabled),
.wipe:focus-visible {
  color: var(--danger);
}
.wipe-blocked {
  margin: 12px 0 0;
  color: var(--warning, #f5a524);
}
.wipe-confirm {
  display: grid;
  gap: 6px;
  margin-top: 12px;
}
.error {
  color: var(--danger);
}
.new-form {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.presets {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}
.preset {
  display: grid;
  grid-template-columns: 34px 1fr;
  grid-template-rows: auto auto;
  column-gap: 10px;
  align-items: center;
  text-align: left;
  padding: 10px;
  border-radius: 8px;
  border: 1px solid var(--line);
  background: var(--bg-1);
}
.preset .shape {
  grid-row: span 2;
  justify-self: center;
  border: 2px solid var(--text-2);
  border-radius: 3px;
}
.preset.active {
  border-color: var(--accent);
  background: var(--accent-soft);
}
.preset.active .shape {
  border-color: var(--accent);
}
</style>
