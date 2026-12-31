<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, useId, useTemplateRef } from 'vue'
import { DebugSettingKey, loggingAfterWarning, loggingSwitchStep, LOGGING_WARNING, sizeText } from '../../../shared/debugSettings'
import type { LogInfo } from '../../../shared/log'
import { waySettings } from '../../../shared/waySettings'
import { setSetting, settings } from '../../settings'

/** How often the shown size of the log is read again while the section shows. */
const REFRESH_MS = 5000

const on = computed(() => settings[DebugSettingKey.verboseLogging] === true)
const info = ref<LogInfo>()
const error = ref('')
const saved = ref('')
const titleId = useId()
const dialog = useTemplateRef<HTMLDialogElement>('dialog')
const cancelButton = useTemplateRef<HTMLButtonElement>('cancelButton')
const canOpenFolder = window.fraitube.openLogFolder !== undefined
const canSave = window.fraitube.saveLog !== undefined

function reportError(cause: unknown): void {
  error.value = cause instanceof Error ? cause.message : String(cause)
}

function refresh(): void {
  window.fraitube.getLogInfo().then((result) => {
    info.value = result
  }, reportError)
}

async function setLogging(value: boolean): Promise<void> {
  error.value = ''
  try {
    await setSetting(DebugSettingKey.verboseLogging, value)
  } catch (cause) {
    reportError(cause)
  }
  refresh()
}

/** The switch: turning logging on asks first, and the box stays as it is until the answer. */
function onSwitch(event: Event): void {
  const box = event.target as HTMLInputElement
  const step = loggingSwitchStep(on.value, box.checked)
  box.checked = on.value
  if (step === 'ask') {
    dialog.value?.showModal()
    void nextTick(() => cancelButton.value?.focus())
  } else if (step === 'turnOff') {
    void setLogging(false)
  }
}

function answerWarning(confirmed: boolean): void {
  dialog.value?.close()
  if (loggingAfterWarning(confirmed)) {
    void setLogging(true)
  }
}

/** Saves a choice about reaching YouTube at once. */
async function choose(key: string, event: Event): Promise<void> {
  error.value = ''
  try {
    await setSetting(key, (event.target as HTMLSelectElement).value)
  } catch (cause) {
    reportError(cause)
  }
}

function openFolder(): void {
  window.fraitube.openLogFolder?.()
}

function saveCopy(): void {
  error.value = ''
  saved.value = ''
  window.fraitube.saveLog?.().then((name) => {
    saved.value = name ? `Saved as ${name}` : ''
  }, reportError)
}

function deleteLog(): void {
  error.value = ''
  saved.value = ''
  window.fraitube.deleteLog().then(refresh, reportError)
}

const clock = setInterval(refresh, REFRESH_MS)
onBeforeUnmount(() => clearInterval(clock))
refresh()
</script>

<template>
  <div class="panel">
    <template
      v-for="setting in waySettings"
      :key="setting.key"
    >
      <label
        v-if="setting.type === 'choice'"
        class="row"
      >
        <span>{{ setting.label }}</span>
        <select
          :value="settings[setting.key]"
          @change="choose(setting.key, $event)"
        >
          <option
            v-for="option in setting.options"
            :key="option.value"
            :value="option.value"
          >
            {{ option.label }}
          </option>
        </select>
      </label>
    </template>
    <p class="hint">
      Choose how FraiTube loads videos from YouTube. If YouTube blocks one connection, FraiTube tries the others. YouTube recognizes you by your visitor number. FraiTube can keep the same number until YouTube blocks it, or get a new one for every video. Changes apply to the next video you open.
    </p>
    <label class="row">
      <span>Verbose logging</span>
      <input
        type="checkbox"
        :checked="on"
        @change="onSwitch"
      >
    </label>
    <p class="hint">
      Records everything FraiTube does in a log file on this device, to help find the cause of a problem. Leave it off when you don't need it.
    </p>
    <p
      v-if="on"
      class="notice"
      role="status"
    >
      Verbose logging is on. Turn it off here when you are done.
    </p>
    <dl
      v-if="info && (canOpenFolder || on || info.bytes > 0)"
      class="status"
    >
      <template v-if="canOpenFolder && info.folder">
        <dt>Log folder</dt>
        <dd class="path">
          <button
            type="button"
            class="folder-link"
            title="Open the log folder"
            @click="openFolder"
          >
            {{ info.folder }}
          </button>
        </dd>
      </template>
      <template v-if="on || info.bytes > 0">
        <dt>Log file</dt>
        <dd class="path">
          <template v-if="info.folder">
            {{ info.file }}
          </template>
          <template v-else>
            {{ info.file }}, in FraiTube's own storage on this phone, which other apps cannot open. Save a copy to read or share it.
          </template>
        </dd>
        <dt>Size</dt>
        <dd>{{ sizeText(info.bytes) }}</dd>
      </template>
    </dl>
    <div
      v-if="info && (on || info.bytes > 0)"
      class="buttons"
    >
      <button
        v-if="canSave"
        type="button"
        :disabled="info.bytes === 0"
        @click="saveCopy"
      >
        Save a copy of the log
      </button>
      <button
        type="button"
        :disabled="info.bytes === 0"
        @click="deleteLog"
      >
        Delete log
      </button>
    </div>
    <p
      v-if="saved"
      class="hint"
    >
      {{ saved }}
    </p>
    <p
      v-if="error"
      class="error"
    >
      {{ error }}
    </p>
    <dialog
      ref="dialog"
      class="warning-dialog"
      :aria-labelledby="titleId"
    >
      <h2 :id="titleId">
        Turn on verbose logging?
      </h2>
      <p
        v-for="line in LOGGING_WARNING"
        :key="line"
      >
        {{ line }}
      </p>
      <div class="dialog-buttons">
        <button
          ref="cancelButton"
          type="button"
          @click="answerWarning(false)"
        >
          Cancel
        </button>
        <button
          type="button"
          class="confirm"
          @click="answerWarning(true)"
        >
          Turn on logging
        </button>
      </div>
    </dialog>
  </div>
</template>

<style scoped>
.panel {
  padding-block-end: 8px;
}

.row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding-block: 8px;
}

.buttons,
.dialog-buttons {
  display: flex;
  gap: 8px;
  margin-block: 8px;
}

.dialog-buttons {
  justify-content: flex-end;
  margin-block: 20px 0;
}

button {
  padding: 6px 12px;
  border: 1px solid var(--color-border);
  border-radius: 6px;
  background: var(--color-background);
  color: var(--color-text);
  font: inherit;
  cursor: pointer;
  white-space: nowrap;
}

button.folder-link {
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--color-accent);
  text-align: start;
  text-decoration: underline;
  white-space: normal;
  overflow-wrap: anywhere;
}

select {
  padding: 6px 12px;
  border: 1px solid var(--color-border);
  border-radius: 6px;
  background: var(--color-background);
  color: var(--color-text);
  font: inherit;
}

button:disabled {
  opacity: 0.6;
  cursor: default;
}

button.confirm {
  border-color: var(--color-accent);
  background: var(--color-accent);
  color: var(--color-on-accent);
}

.status {
  display: grid;
  grid-template-columns: max-content 1fr;
  gap: 4px 16px;
  margin: 8px 0 0;
}

dt {
  opacity: 0.75;
}

dd {
  margin: 0;
}

.path {
  overflow-wrap: anywhere;
  opacity: 0.85;
}

.hint {
  margin: 0;
  opacity: 0.75;
  font-size: 0.9rem;
}

.notice {
  margin: 8px 0 0;
  padding: 6px 10px;
  border: 1px solid #d9a13d;
  border-radius: 6px;
}

.error {
  color: #ff6b6b;
}

.warning-dialog {
  box-sizing: border-box;
  inline-size: min(480px, calc(100vw - 32px));
  padding: 20px;
  border: 2px solid #d9a13d;
  border-radius: 8px;
  background: var(--color-surface);
  color: var(--color-text);
}

.warning-dialog::backdrop {
  background: rgb(0 0 0 / 60%);
}

.warning-dialog h2 {
  margin: 0 0 12px;
  font-size: 1.2rem;
}

.warning-dialog p {
  margin: 0 0 12px;
  line-height: 1.4;
}

/* Phones: buttons wrap and the status list is one column. */
@media (width < 600px) {
  .buttons {
    flex-wrap: wrap;
  }

  .status {
    grid-template-columns: 1fr;
    gap: 0;
  }

  dd {
    margin-block-end: 6px;
  }
}
</style>
