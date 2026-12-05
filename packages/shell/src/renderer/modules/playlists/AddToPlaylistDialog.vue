<script setup lang="ts">
import { computed, ref, useId, useTemplateRef, watch } from 'vue'
import type { HistoryVideo } from '../../../shared/history'
import { isPlaylistName, MAX_PLAYLIST_NAME_LENGTH } from '../../../shared/playlists'
import { errorMessage, ownPlaylists, playlistDetails, usePlaylists, videoToAdd } from './store'

/**
 * The dialog a video's "Add to playlist" opens: the user's own playlists, each adding the video with
 * one press, and a line that makes a new playlist with the video in it. It lives in the app frame,
 * so every page's menus open the same one.
 */
const { playlists } = usePlaylists()
const own = computed(() => ownPlaylists(playlists.value))
const dialog = useTemplateRef<HTMLDialogElement>('dialog')
const titleId = useId()
const newName = ref('')
const error = ref('')
/** True while a request runs: a second press or Enter then does nothing. */
const busy = ref(false)
/** The playlist this opening of the dialog made, so that a second try adds to it instead of making another. */
let made: { name: string; id: string } | undefined

watch(videoToAdd, (video) => {
  if (video) {
    newName.value = ''
    error.value = ''
    made = undefined
    dialog.value?.showModal()
  } else if (dialog.value?.open) {
    dialog.value.close()
  }
})

function close(): void {
  videoToAdd.value = undefined
}

/** Runs one request at a time; the dialog closes when it worked and says why when it failed. */
async function request(add: (video: HistoryVideo) => Promise<void>): Promise<void> {
  const video = videoToAdd.value
  if (!video || busy.value) {
    return
  }
  busy.value = true
  error.value = ''
  try {
    await add(video)
    close()
  } catch (cause) {
    error.value = errorMessage(cause)
  } finally {
    busy.value = false
  }
}

function addTo(playlistId: string): void {
  void request((video) => window.fraitube.addToPlaylist(playlistId, video))
}

function addToNew(): void {
  const name = newName.value.trim()
  if (!isPlaylistName(name)) {
    return
  }
  void request(async (video) => {
    if (made?.name !== name) {
      made = { name, id: (await window.fraitube.createPlaylist(name)).id }
    }
    await window.fraitube.addToPlaylist(made.id, video)
  })
}
</script>

<template>
  <dialog
    ref="dialog"
    class="playlist-dialog"
    :aria-labelledby="titleId"
    @close="close"
  >
    <h2 :id="titleId">
      Add to playlist
    </h2>
    <p
      v-if="videoToAdd"
      class="video"
    >
      {{ videoToAdd.title || videoToAdd.videoId }}
    </p>
    <ul
      v-if="own.length > 0"
      class="list"
    >
      <li
        v-for="playlist in own"
        :key="playlist.id"
      >
        <button
          type="button"
          class="choice"
          @click="addTo(playlist.id)"
        >
          <span class="name">{{ playlist.name }}</span>
          <span class="meta">{{ playlistDetails(playlist).join(' ') }}</span>
        </button>
      </li>
    </ul>
    <form
      class="new"
      @submit.prevent="addToNew"
    >
      <input
        v-model="newName"
        class="field"
        type="text"
        aria-label="New playlist"
        placeholder="New playlist"
        autocomplete="off"
        :maxlength="MAX_PLAYLIST_NAME_LENGTH"
      >
      <button
        type="submit"
        class="confirm"
        :disabled="busy || !isPlaylistName(newName)"
      >
        Create and add
      </button>
    </form>
    <p
      v-if="error"
      class="error"
    >
      {{ error }}
    </p>
    <div class="buttons">
      <button
        type="button"
        class="cancel"
        @click="close"
      >
        Cancel
      </button>
    </div>
  </dialog>
</template>

<style scoped src="./dialog.css"></style>

<style scoped>
.playlist-dialog {
  max-block-size: calc(100vh - 32px);
}

.playlist-dialog[open] {
  display: flex;
  flex-direction: column;
}

h2 {
  margin: 0 0 4px;
}

.video {
  margin: 0 0 12px;
  opacity: 0.75;
  font-size: 0.9rem;
  overflow-wrap: anywhere;
}

.list {
  flex: 1 1 auto;
  min-block-size: 0;
  margin: 0 0 12px;
  padding: 0;
  overflow-y: auto;
  list-style: none;
}

.choice {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  inline-size: 100%;
  padding: 8px 10px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--color-text);
  font: inherit;
  text-align: start;
  cursor: pointer;
}

.choice:hover,
.choice:focus-visible {
  background: var(--color-hover);
}

.name {
  overflow-wrap: anywhere;
}

.meta {
  flex: none;
  opacity: 0.75;
  font-size: 0.9rem;
}

.new {
  display: flex;
  gap: 8px;
}

.new .field {
  flex: 1;
  min-inline-size: 0;
}

.error {
  margin: 12px 0 0;
  color: #ff6b6b;
}

.buttons {
  display: flex;
  justify-content: flex-end;
  margin-block-start: 16px;
}
</style>
