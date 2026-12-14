<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { DEBUG_SECTION_ID, loggingBanner } from '../../shared/debugSettings'
import { loggingOn } from '../log'

/** The banner above the top bar while Verbose logging is on. It goes away only when logging is turned off. */
const folder = ref('')
const note = ref('')
const links = computed(() => loggingBanner(loggingOn(), {
  folder: folder.value,
  canOpenFolder: window.fraitube.openLogFolder !== undefined,
  canSave: window.fraitube.saveLog !== undefined
}))

watch(loggingOn, (on) => {
  note.value = ''
  if (on) {
    window.fraitube.getLogInfo().then((info) => {
      folder.value = info.folder
    }, () => undefined)
  }
}, { immediate: true })

function openFolder(): void {
  window.fraitube.openLogFolder?.()
}

function saveCopy(): void {
  note.value = ''
  window.fraitube.saveLog?.().then((name) => {
    note.value = name ? `Saved as ${name}` : ''
  }, (cause: unknown) => {
    note.value = cause instanceof Error ? cause.message : String(cause)
  })
}

/** The link leads to the Settings page; when that page already shows, it scrolls to the section. */
function showSection(): void {
  document.getElementById(DEBUG_SECTION_ID)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}
</script>

<template>
  <div
    v-if="links"
    class="logging-banner"
    role="status"
  >
    <span class="text">Verbose logging is on.</span>
    <button
      v-if="links.folder"
      type="button"
      class="link folder"
      title="Open the log folder"
      @click="openFolder"
    >
      {{ links.folder }}
    </button>
    <button
      v-if="links.save"
      type="button"
      class="link"
      @click="saveCopy"
    >
      Save a copy of the log
    </button>
    <RouterLink
      :to="{ name: 'settings', query: { section: DEBUG_SECTION_ID } }"
      @click="showSection"
    >
      Settings
    </RouterLink>
    <span
      v-if="note"
      class="note"
    >{{ note }}</span>
  </div>
</template>

<style scoped>
.logging-banner {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 16px;
  padding: 6px 16px;
  background: #d9a13d;
  color: #1c1c1c;
}

.text {
  font-weight: bold;
}

a,
.link {
  color: inherit;
  text-decoration: underline;
}

.link {
  padding: 0;
  border: 0;
  background: transparent;
  font: inherit;
  text-align: start;
  cursor: pointer;
}

.folder {
  overflow-wrap: anywhere;
}

.note {
  font-style: italic;
}

@media (width < 600px) {
  .logging-banner {
    padding: 4px 8px;
    font-size: 14px;
  }
}
</style>
