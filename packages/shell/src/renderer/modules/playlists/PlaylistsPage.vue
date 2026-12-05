<script setup lang="ts">
import { ref, useTemplateRef } from 'vue'
import { videoThumbnail } from '../../../shared/history'
import type { PlaylistSummary } from '../../../shared/playlists'
import { clearWarning } from '../../components/confirmClear'
import ConfirmClearDialog from '../../components/ConfirmClearDialog.vue'
import VideoGrid from '../../components/VideoGrid.vue'
import NameDialog from './NameDialog.vue'
import PlaylistCard from './PlaylistCard.vue'
import { playlistDetails, useChange, usePlaylists } from './store'

/** The stored playlists by name: the user's own, and the YouTube playlists they saved. */
const { playlists, loaded } = usePlaylists()
const newDialog = useTemplateRef<InstanceType<typeof NameDialog>>('newDialog')
const renameDialog = useTemplateRef<InstanceType<typeof NameDialog>>('renameDialog')
const deleteDialog = useTemplateRef<InstanceType<typeof ConfirmClearDialog>>('deleteDialog')
/** The playlist the rename or delete dialog is open for. */
const chosen = ref<PlaylistSummary>()
/** When a change fails, the page says why and the list stays as it is. */
const { error, run } = useChange()

function thumbnailOf(playlist: PlaylistSummary): string {
  return playlist.youtube?.thumbnail ?? (playlist.firstVideoId ? videoThumbnail(playlist.firstVideoId) : '')
}

function create(name: string): void {
  void run(() => window.fraitube.createPlaylist(name))
}

function askRename(playlist: PlaylistSummary): void {
  chosen.value = playlist
  renameDialog.value?.open(playlist.name)
}

function askDelete(playlist: PlaylistSummary): void {
  chosen.value = playlist
  deleteDialog.value?.open()
}

function rename(name: string): void {
  const playlist = chosen.value
  if (playlist) {
    void run(() => window.fraitube.renamePlaylist(playlist.id, name))
  }
}

function remove(playlist: PlaylistSummary | undefined): void {
  if (playlist) {
    void run(() => window.fraitube.removePlaylist(playlist.id))
  }
}
</script>

<template>
  <div class="playlists-page">
    <header class="header">
      <h1>Playlists</h1>
      <button
        type="button"
        class="new"
        @click="newDialog?.open()"
      >
        New playlist
      </button>
    </header>
    <p
      v-if="error"
      class="error"
    >
      {{ error }}
    </p>
    <p
      v-if="loaded && playlists.length === 0"
      class="meta"
    >
      No playlists yet. Make one here, add videos from their ⋮ menu, or save a YouTube playlist from its page.
    </p>
    <VideoGrid>
      <li
        v-for="playlist in playlists"
        :key="playlist.id"
      >
        <PlaylistCard
          :playlist-id="playlist.id"
          :title="playlist.name"
          :thumbnail="thumbnailOf(playlist)"
          :details="playlistDetails(playlist)"
        >
          <template #actions>
            <template v-if="!playlist.youtube">
              <button
                type="button"
                class="small"
                @click="askRename(playlist)"
              >
                Rename
              </button>
              <button
                type="button"
                class="small"
                @click="askDelete(playlist)"
              >
                Delete
              </button>
            </template>
            <button
              v-else
              type="button"
              class="small"
              @click="remove(playlist)"
            >
              Remove
            </button>
          </template>
        </PlaylistCard>
      </li>
    </VideoGrid>
    <NameDialog
      ref="newDialog"
      title="New playlist"
      save-label="Create"
      @save="create"
    />
    <NameDialog
      ref="renameDialog"
      title="Rename playlist"
      save-label="Rename"
      @save="rename"
    />
    <ConfirmClearDialog
      ref="deleteDialog"
      :title="`Delete the playlist &quot;${chosen?.name ?? ''}&quot;?`"
      :warning="clearWarning('The playlist and its list of videos are deleted')"
      clear-label="Delete playlist"
      @clear="remove(chosen)"
    />
  </div>
</template>

<style scoped>
.header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 16px;
}

.new {
  padding: 8px 16px;
  border: 0;
  border-radius: 6px;
  background: var(--color-accent);
  color: var(--color-on-accent);
  font: inherit;
  cursor: pointer;
}

.small {
  padding: 2px 8px;
  border: 1px solid var(--color-border);
  border-radius: 4px;
  background: transparent;
  color: var(--color-text);
  font: inherit;
  font-size: 0.85rem;
  cursor: pointer;
}

.small:hover {
  background: var(--color-hover);
}

.meta {
  opacity: 0.75;
  font-size: 0.9rem;
}

.error {
  color: #ff6b6b;
}
</style>
