<script setup lang="ts">
import { computed, nextTick, ref, useId, useTemplateRef } from 'vue'
import { isPlaylistName, MAX_PLAYLIST_NAME_LENGTH } from '../../../shared/playlists'

/** Asks for a playlist's name, for a new playlist or a rename. Escape and Cancel close it without a change. */
const props = defineProps<{ title: string; saveLabel: string }>()
const emit = defineEmits<{ save: [name: string] }>()
const titleId = useId()

const dialog = useTemplateRef<HTMLDialogElement>('dialog')
const input = useTemplateRef<HTMLInputElement>('input')
const name = ref('')
const allowed = computed(() => isPlaylistName(name.value))

function open(current = ''): void {
  name.value = current
  dialog.value?.showModal()
  void nextTick(() => input.value?.select())
}

function save(): void {
  if (!allowed.value) {
    return
  }
  dialog.value?.close()
  emit('save', name.value.trim())
}

defineExpose({ open })
</script>

<template>
  <dialog
    ref="dialog"
    class="playlist-dialog"
    :aria-labelledby="titleId"
  >
    <form @submit.prevent="save">
      <h2 :id="titleId">
        {{ props.title }}
      </h2>
      <input
        ref="input"
        v-model="name"
        class="field"
        type="text"
        aria-label="Playlist name"
        placeholder="Playlist name"
        autocomplete="off"
        :maxlength="MAX_PLAYLIST_NAME_LENGTH"
      >
      <div class="buttons">
        <button
          type="button"
          class="cancel"
          @click="dialog?.close()"
        >
          Cancel
        </button>
        <button
          type="submit"
          class="confirm"
          :disabled="!allowed"
        >
          {{ props.saveLabel }}
        </button>
      </div>
    </form>
  </dialog>
</template>

<style scoped src="./dialog.css"></style>

<style scoped>
h2 {
  margin: 0 0 12px;
}

.field {
  inline-size: 100%;
}

.buttons {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-block-start: 20px;
}
</style>
