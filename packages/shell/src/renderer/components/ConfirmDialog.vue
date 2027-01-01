<script setup lang="ts">
import { nextTick, useId, useTemplateRef } from 'vue'

/** A question before something that cannot be undone. It opens with Cancel focused, and Escape cancels. */
const props = defineProps<{ title: string; text: string; confirmLabel: string }>()
const emit = defineEmits<{ confirm: [] }>()
const titleId = useId()
const dialog = useTemplateRef<HTMLDialogElement>('dialog')
const cancelButton = useTemplateRef<HTMLButtonElement>('cancelButton')

function open(): void {
  dialog.value?.showModal()
  void nextTick(() => cancelButton.value?.focus())
}

function confirm(): void {
  dialog.value?.close()
  emit('confirm')
}

defineExpose({ open })
</script>

<template>
  <dialog
    ref="dialog"
    class="confirm-dialog"
    :aria-labelledby="titleId"
  >
    <h2 :id="titleId">
      {{ props.title }}
    </h2>
    <p>{{ props.text }}</p>
    <div class="buttons">
      <button
        ref="cancelButton"
        type="button"
        @click="dialog?.close()"
      >
        Cancel
      </button>
      <button
        type="button"
        class="confirm"
        @click="confirm"
      >
        {{ props.confirmLabel }}
      </button>
    </div>
  </dialog>
</template>

<style scoped>
.confirm-dialog {
  box-sizing: border-box;
  inline-size: min(440px, calc(100vw - 32px));
  padding: 20px;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  background: var(--color-surface);
  color: var(--color-text);
}

.confirm-dialog::backdrop {
  background: rgb(0 0 0 / 60%);
}

h2 {
  margin: 0 0 12px;
  font-size: 1.2rem;
}

p {
  margin: 0;
  line-height: 1.4;
}

.buttons {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-block-start: 20px;
}

button {
  padding: 8px 16px;
  border: 1px solid var(--color-border);
  border-radius: 6px;
  background: transparent;
  color: var(--color-text);
  font: inherit;
  cursor: pointer;
}

.confirm {
  border-color: var(--color-accent);
  background: var(--color-accent);
  color: var(--color-on-accent);
}
</style>
