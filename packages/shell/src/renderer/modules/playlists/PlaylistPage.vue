<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { isPlaylistId } from '@fraitube/youtube/ids'
import { PLAYLIST_EXPIRED_MESSAGE, type PlaylistInfo } from '@fraitube/youtube/types'
import { isOwnPlaylistId, playlistTitle, savedPlaylistInfo, type MoveDirection } from '../../../shared/playlists'
import { SettingKey, shortsShown } from '../../../shared/settings'
import { settings } from '../../settings'
import { clearWarning } from '../../components/confirmClear'
import ConfirmClearDialog from '../../components/ConfirmClearDialog.vue'
import { usePaging } from '../../components/paging'
import VideoCard from '../../components/VideoCard.vue'
import VideoGrid from '../../components/VideoGrid.vue'
import { playInNewWindowItem, type VideoMenuItem } from '../../components/videoMenu'
import { useFavoriteMenuItem } from '../favorites/store'
import { useWatchedMenuItem, useWatchProgress } from '../history/progress'
import NameDialog from './NameDialog.vue'
import { addToPlaylistItem, errorMessage, playlistDetails, useChange, usePlaylists } from './store'
import { historyVideoOf, listedOwn, listedYoutube, type ListedVideo } from './videos'

/**
 * A playlist's page: one of the user's own, whose videos can be removed and moved, or a YouTube
 * playlist, read from YouTube as it is now, which can be saved to the Playlists page.
 */

/** How many pages in a row one load takes while none of their videos shows, such as pages of hidden shorts. */
const MAX_HIDDEN_PAGES = 10

const route = useRoute()
const router = useRouter()
const { playlists, loaded: playlistsLoaded, changes, savedIds } = usePlaylists()
const { progressOf } = useWatchProgress()
const { watchedItem } = useWatchedMenuItem()
const { favoriteItem } = useFavoriteMenuItem()
const renameDialog = useTemplateRef<InstanceType<typeof NameDialog>>('renameDialog')
const deleteDialog = useTemplateRef<InstanceType<typeof ConfirmClearDialog>>('deleteDialog')

const playlistId = computed(() => {
  const id = route.params['playlistId']
  return typeof id === 'string' ? id : ''
})
const isOwn = computed(() => isOwnPlaylistId(playlistId.value))
/** The stored playlist shown, when it is one of the user's own. */
const own = computed(() => (isOwn.value ? playlists.value.find((playlist) => playlist.id === playlistId.value) : undefined))
/** The YouTube playlist shown, as YouTube gives it. */
const youtube = ref<PlaylistInfo>()
const videos = ref<ListedVideo[]>([])
const continuation = ref<string>()
const loading = ref(false)
/** Why the playlist did not load or a change to it failed. */
const { error, run } = useChange()
const loadId = ref(0)
const showShorts = computed(() => shortsShown(settings[SettingKey.showShorts]))
/** The videos shown: shorts only while Show Shorts is on. */
const shownVideos = computed(() => (showShorts.value ? videos.value : videos.value.filter((video) => !video.short)))
const { shown, hasMore, showMore } = usePaging(() => shownVideos.value, () => loadId.value)

const title = computed(() => own.value?.name ?? (youtube.value ? playlistTitle(youtube.value.title) : ''))
const saved = computed(() => savedIds.value.has(playlistId.value))
const firstVideo = computed(() => shownVideos.value[0])

watch(title, (name) => {
  if (name) {
    document.title = `${name} - FraiTube`
  }
}, { immediate: true })

/** Each loader drops its result when another load began while it waited. */
async function loadOwn(id: number): Promise<void> {
  const found = await window.fraitube.listPlaylistVideos(playlistId.value)
  if (id !== loadId.value) {
    return
  }
  videos.value = found.map(listedOwn)
}

async function loadYoutube(id: number, more: boolean): Promise<void> {
  const page = await window.fraitube.getPlaylist({ playlistId: playlistId.value, continuation: more ? continuation.value : undefined })
  if (id !== loadId.value) {
    return
  }
  if (page.playlist) {
    youtube.value = page.playlist
  }
  const seen = new Set(videos.value.map((video) => video.videoId))
  videos.value = [...videos.value, ...page.videos.filter((video) => !seen.has(video.id)).map(listedYoutube)]
  continuation.value = page.continuation
}

/** A YouTube playlist's first or next page, and the pages after it while none of the loaded videos shows. */
async function loadYoutubePages(id: number, more: boolean): Promise<void> {
  for (let pages = 0; pages < MAX_HIDDEN_PAGES; pages++) {
    await loadYoutube(id, more || pages > 0)
    if (id !== loadId.value || shownVideos.value.length > 0 || continuation.value === undefined) {
      return
    }
  }
}

/** Loads the playlist, or with `more` a YouTube playlist's next page; a reload of the user's own keeps what shows until the new list is in. */
async function load(more: boolean, quiet = false): Promise<void> {
  const id = more || quiet ? loadId.value : ++loadId.value
  if (!more && !quiet) {
    youtube.value = undefined
    videos.value = []
    continuation.value = undefined
  }
  if (!isOwn.value && !isPlaylistId(playlistId.value)) {
    loading.value = false
    error.value = 'This is not a playlist the app can open.'
    return
  }
  loading.value = true
  error.value = ''
  try {
    await (isOwn.value ? loadOwn(id) : loadYoutubePages(id, more))
  } catch (cause) {
    if (id === loadId.value) {
      error.value = errorMessage(cause)
      // A next page the main process no longer keeps cannot load; the playlist loads again from its page's address.
      if (more && error.value.includes(PLAYLIST_EXPIRED_MESSAGE)) {
        continuation.value = undefined
      }
    }
  } finally {
    if (id === loadId.value) {
      loading.value = false
    }
  }
}

watch(playlistId, () => void load(false), { immediate: true })
// The user's own playlist shows every change to it, made here, in another window or through sync.
watch(changes, () => {
  if (isOwn.value) {
    void load(false, true)
  }
})

/** More cards of what is loaded, then a YouTube playlist's next page. */
function more(): void {
  if (hasMore.value) {
    showMore()
  } else if (continuation.value && !loading.value) {
    void load(true)
  }
}

function menuItems(video: ListedVideo): VideoMenuItem[] {
  const details = historyVideoOf(video)
  return [playInNewWindowItem(video.videoId, video.short, undefined, playlistId.value), watchedItem(details), favoriteItem(details), addToPlaylistItem(details)]
}

/** A move steps over the videos the page hides, so the video changes places with the next one that shows. */
function move(video: ListedVideo, direction: MoveDirection): void {
  const hidden = showShorts.value ? [] : videos.value.filter((other) => other.short).map((other) => other.videoId)
  void run(() => window.fraitube.movePlaylistVideo(playlistId.value, video.videoId, direction, hidden))
}

function removeVideo(video: ListedVideo): void {
  void run(() => window.fraitube.removeFromPlaylist(playlistId.value, video.videoId))
}

function rename(name: string): void {
  void run(() => window.fraitube.renamePlaylist(playlistId.value, name))
}

async function deletePlaylist(): Promise<void> {
  await run(() => window.fraitube.removePlaylist(playlistId.value))
  if (!error.value) {
    void router.replace({ name: 'playlists' })
  }
}

function toggleSaved(): void {
  const info = youtube.value
  if (saved.value) {
    void run(() => window.fraitube.removePlaylist(playlistId.value))
  } else if (info) {
    void run(() => window.fraitube.savePlaylist(savedPlaylistInfo({ ...info, thumbnail: info.thumbnail || firstVideo.value?.thumbnail || '' })))
  }
}
</script>

<template>
  <div class="playlist-page">
    <header
      v-if="title"
      class="header"
    >
      <div class="playlist-text">
        <h1>{{ title }}</h1>
        <div class="meta">
          <template v-if="own">
            {{ playlistDetails(own).join(' ') }}
          </template>
          <template v-else-if="youtube">
            <RouterLink
              v-if="youtube.channelId"
              class="channel"
              :to="{ name: 'channel', params: { channelId: youtube.channelId } }"
            >
              {{ youtube.channelName }}
            </RouterLink>
            <span v-else>{{ youtube.channelName }}</span>
            <span v-if="youtube.videoCountText"> {{ youtube.videoCountText }}</span>
          </template>
        </div>
      </div>
      <RouterLink
        v-if="firstVideo"
        class="button primary"
        :to="{ name: 'watch', params: { videoId: firstVideo.videoId }, query: { ...(firstVideo.short && { short: '1' }), list: playlistId } }"
      >
        Play all
      </RouterLink>
      <template v-if="own">
        <button
          type="button"
          class="button"
          @click="renameDialog?.open(own.name)"
        >
          Rename
        </button>
        <button
          type="button"
          class="button"
          @click="deleteDialog?.open()"
        >
          Delete
        </button>
      </template>
      <button
        v-else-if="youtube"
        type="button"
        class="button"
        @click="toggleSaved"
      >
        {{ saved ? 'Remove from Playlists' : 'Save to Playlists' }}
      </button>
    </header>

    <p
      v-if="error"
      class="error"
    >
      {{ error }}
    </p>
    <p
      v-if="isOwn && playlistsLoaded && !own"
      class="meta"
    >
      This playlist does not exist.
    </p>

    <VideoGrid
      v-if="shownVideos.length > 0"
      :has-more="hasMore || continuation !== undefined"
      @more="more"
    >
      <li
        v-for="(video, index) in shown"
        :key="video.videoId"
      >
        <VideoCard
          :video-id="video.videoId"
          :title="video.title || video.videoId"
          :thumbnail="video.thumbnail"
          :badge="video.badge"
          :progress="progressOf(video.videoId)"
          :faded="progressOf(video.videoId) !== undefined"
          :channel-id="video.channelId"
          :channel-name="video.channelName"
          :channel-avatar="video.channelAvatar"
          :details="[`${index + 1}`, ...video.details]"
          :menu-items="menuItems(video)"
          :short="video.short"
          :list="playlistId"
        >
          <template
            v-if="own"
            #actions
          >
            <button
              type="button"
              class="small"
              :disabled="index === 0"
              :aria-label="`Move ${video.title} up`"
              @click="move(video, -1)"
            >
              Move up
            </button>
            <button
              type="button"
              class="small"
              :disabled="index === shownVideos.length - 1"
              :aria-label="`Move ${video.title} down`"
              @click="move(video, 1)"
            >
              Move down
            </button>
            <button
              type="button"
              class="small"
              :aria-label="`Remove ${video.title} from the playlist`"
              @click="removeVideo(video)"
            >
              Remove
            </button>
          </template>
        </VideoCard>
      </li>
    </VideoGrid>

    <p
      v-if="!loading && !error && title && shownVideos.length === 0"
      class="meta"
    >
      {{ own ? 'This playlist has no videos yet. Add videos from their ⋮ menu.' : 'This playlist has no videos that can play.' }}
    </p>
    <p
      v-if="loading && videos.length === 0"
      class="meta"
    >
      Loading
    </p>

    <NameDialog
      ref="renameDialog"
      title="Rename playlist"
      save-label="Rename"
      @save="rename"
    />
    <ConfirmClearDialog
      ref="deleteDialog"
      :title="`Delete the playlist &quot;${title}&quot;?`"
      :warning="clearWarning('The playlist and its list of videos are deleted')"
      clear-label="Delete playlist"
      @clear="deletePlaylist"
    />
  </div>
</template>

<style scoped>
.header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  margin-block-end: 16px;
}

.playlist-text {
  flex: 1;
  min-inline-size: 0;
}

.playlist-text h1 {
  margin: 0;
  overflow-wrap: anywhere;
}

.channel {
  color: inherit;
}

.button {
  padding: 8px 16px;
  border: 1px solid var(--color-border);
  border-radius: 6px;
  background: transparent;
  color: var(--color-text);
  font: inherit;
  text-decoration: none;
  white-space: nowrap;
  cursor: pointer;
}

.button:hover {
  background: var(--color-hover);
}

.button.primary {
  border-color: var(--color-accent);
  background: var(--color-accent);
  color: var(--color-on-accent);
}

.small {
  margin-inline-start: 4px;
  padding: 2px 8px;
  border: 1px solid var(--color-border);
  border-radius: 4px;
  background: transparent;
  color: var(--color-text);
  font: inherit;
  font-size: 0.85rem;
  cursor: pointer;
}

.small:hover:not(:disabled) {
  background: var(--color-hover);
}

.small:disabled {
  opacity: 0.4;
  cursor: default;
}

.meta {
  opacity: 0.75;
  font-size: 0.9rem;
}

.error {
  color: #ff6b6b;
}
</style>
