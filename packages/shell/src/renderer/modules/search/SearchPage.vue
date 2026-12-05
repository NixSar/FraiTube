<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { normalizeAvatar } from '@fraitube/subscriptions'
import type { ChannelResult, PlaylistInfo, SearchFilter, VideoResult } from '@fraitube/youtube/types'
import { SettingKey, shortsShown } from '../../../shared/settings'
import { settings } from '../../settings'
import ChannelAvatar from '../subscriptions/ChannelAvatar.vue'
import VideoCard from '../../components/VideoCard.vue'
import VideoGrid from '../../components/VideoGrid.vue'
import { cardBadge, cardDetails } from '../../components/videoCard'
import { usePaging } from '../../components/paging'
import type { VideoMenuItem } from '../../components/videoMenu'
import { useWatchProgress } from '../history/progress'
import PlaylistCard from '../playlists/PlaylistCard.vue'
import { addToPlaylistItem } from '../playlists/store'
import { savedVideo } from '../playlists/videos'
import SubscribeButton from '../subscriptions/SubscribeButton.vue'
import { useSubscriptions } from '../subscriptions/store'
import { addPage, isExpiredSearch, searchMemory, searchRuns, type KeptSearch } from './searchMemory'

const FILTERS: { value: SearchFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'videos', label: 'Videos' },
  { value: 'live', label: 'Live' },
  { value: 'shorts', label: 'Shorts' },
  { value: 'channels', label: 'Channels' },
  { value: 'playlists', label: 'Playlists' }
]

const route = useRoute()
const { avatarOf } = useSubscriptions()
const showShorts = computed(() => shortsShown(settings[SettingKey.showShorts]))
/** The filters offered: Shorts only while Show Shorts is on. */
const filters = computed(() => FILTERS.filter((filter) => filter.value !== 'shorts' || showShorts.value))
const videos = ref<VideoResult[]>([])
const channels = ref<ChannelResult[]>([])
/** The search's shorts, kept with its results and shown in a row of their own while Show Shorts is on. */
const shorts = ref<VideoResult[]>([])
/** The search's playlists, shown in a row of their own. */
const playlists = ref<PlaylistInfo[]>([])
const continuation = ref<string>()
const loading = ref(false)
const error = ref('')
const { progressOf } = useWatchProgress()
const { shown, hasMore, showMore } = usePaging(() => videos.value)
let searchId = 0

/** A found video's menu; a card of the Shorts row is saved as a short. */
function menuItems(video: VideoResult, short = false): VideoMenuItem[] {
  return [addToPlaylistItem(savedVideo(video, short))]
}

function currentQuery(): string {
  const q = route.query['q']
  return typeof q === 'string' ? q.trim() : ''
}

function currentFilter(): SearchFilter {
  const type = route.query['type']
  return filters.value.some((filter) => filter.value === type) ? (type as SearchFilter) : 'all'
}

async function load(more: boolean): Promise<void> {
  const query = currentQuery()
  if (!query) {
    return
  }
  const filter = currentFilter()
  const withShorts = showShorts.value
  const id = more ? searchId : ++searchId
  if (!more) {
    const kept = searchMemory.get(query, filter, withShorts)
    videos.value = kept?.videos ?? []
    channels.value = kept?.channels ?? []
    shorts.value = kept?.shorts ?? []
    playlists.value = kept?.playlists ?? []
    continuation.value = kept?.continuation
    error.value = ''
    if (kept) {
      loading.value = false
      return
    }
  }
  loading.value = true
  error.value = ''

  const token = more ? continuation.value : undefined
  try {
    const page = await window.fraitube.search({ query, filter, continuation: token })
    // A next page still belongs here when its search shows again with the token the page was asked with.
    if (id !== searchId && (token === undefined || continuation.value !== token)) {
      // The next page of a search that no longer shows joins what is kept for it.
      if (token !== undefined) {
        searchMemory.addLatePage(query, filter, token, page, withShorts)
      }
      return
    }
    const search: KeptSearch = { videos: videos.value, channels: channels.value, shorts: shorts.value, playlists: playlists.value }
    addPage(search, page)
    continuation.value = search.continuation
    searchMemory.keep(query, filter, search, withShorts)
  } catch (cause) {
    if (token !== undefined && isExpiredSearch(cause)) {
      // The next page is gone, so the search runs again from its first page, unless what is kept for it
      // has moved on to a later page.
      if (searchMemory.get(query, filter, withShorts)?.continuation === token) {
        searchMemory.drop(query, filter, withShorts)
      }
      if (id === searchId || continuation.value === token) {
        void load(false)
      }
      return
    }
    if (id === searchId) {
      error.value = cause instanceof Error ? cause.message : String(cause)
    }
  } finally {
    if (id === searchId) {
      loading.value = false
    }
  }
}

watch(() => [route.query['q'], route.query['type'], showShorts.value], () => {
  void load(false)
}, { immediate: true })

// The search shown here was searched again from the search box, which forgot what was kept for it.
watch(searchRuns, () => {
  void load(false)
})
</script>

<template>
  <div class="search-page">
    <nav class="filters">
      <RouterLink
        v-for="filter in filters"
        :key="filter.value"
        :to="{ name: 'search', query: { q: currentQuery(), type: filter.value === 'all' ? undefined : filter.value } }"
        class="filter"
        :class="{ active: currentFilter() === filter.value }"
      >
        {{ filter.label }}
      </RouterLink>
    </nav>

    <p
      v-if="error"
      class="error"
    >
      {{ error }}
    </p>

    <section
      v-if="channels.length > 0"
      class="group"
    >
      <h2>Channels</h2>
      <ul class="channels">
        <li
          v-for="channel in channels"
          :key="channel.id"
          class="channel"
        >
          <RouterLink
            class="channel-link"
            :to="{ name: 'channel', params: { channelId: channel.id } }"
          >
            <ChannelAvatar
              :name="channel.name || channel.id"
              :avatar="normalizeAvatar(channel.avatar) || avatarOf(channel.id)"
              :size="64"
            />
            <div class="channel-text">
              <div class="name">
                {{ channel.name }}
              </div>
              <div class="meta">
                {{ cardDetails([channel.handle, channel.subscribersText]) }}
              </div>
            </div>
          </RouterLink>
          <SubscribeButton :channel="{ id: channel.id, name: channel.name || channel.id, avatar: normalizeAvatar(channel.avatar) }" />
        </li>
      </ul>
    </section>

    <section
      v-if="playlists.length > 0"
      class="group"
    >
      <h2>Playlists</h2>
      <VideoGrid :has-more="false">
        <li
          v-for="playlist in playlists"
          :key="playlist.id"
        >
          <PlaylistCard
            :playlist-id="playlist.id"
            :title="playlist.title"
            :thumbnail="playlist.thumbnail"
            :details="[playlist.channelName, playlist.videoCountText]"
          />
        </li>
      </VideoGrid>
    </section>

    <section
      v-if="showShorts && shorts.length > 0"
      class="group"
    >
      <h2>Shorts</h2>
      <VideoGrid :has-more="false">
        <li
          v-for="video in shorts"
          :key="video.id"
        >
          <VideoCard
            :video-id="video.id"
            :title="video.title"
            :thumbnail="video.thumbnail"
            :progress="progressOf(video.id)"
            :channel-id="video.channelId"
            :channel-name="video.channelName"
            :channel-avatar="normalizeAvatar(video.channelAvatar)"
            :details="[video.viewsText, video.publishedText]"
            :menu-items="menuItems(video, true)"
            short
          />
        </li>
      </VideoGrid>
    </section>

    <section
      v-if="videos.length > 0"
      class="group"
    >
      <h2>Videos</h2>
      <VideoGrid
        :has-more="hasMore"
        @more="showMore"
      >
        <li
          v-for="video in shown"
          :key="video.id"
        >
          <VideoCard
            :video-id="video.id"
            :title="video.title"
            :thumbnail="video.thumbnail"
            :badge="cardBadge(video)"
            :progress="progressOf(video.id)"
            :channel-id="video.channelId"
            :channel-name="video.channelName"
            :channel-avatar="normalizeAvatar(video.channelAvatar)"
            :details="[video.viewsText, video.publishedText]"
            :menu-items="menuItems(video)"
          />
        </li>
      </VideoGrid>
    </section>

    <p
      v-if="!loading && !error && !continuation && videos.length === 0 && channels.length === 0 && playlists.length === 0 && !(showShorts && shorts.length > 0) && currentQuery()"
      class="meta"
    >
      No results.
    </p>
    <p
      v-if="loading"
      class="meta"
    >
      Searching
    </p>
    <button
      v-if="continuation && !loading"
      type="button"
      class="more"
      @click="load(true)"
    >
      More results
    </button>
  </div>
</template>

<style scoped>
.filters {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-block-end: 16px;
}

.filter {
  padding: 6px 14px;
  border-radius: 16px;
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  color: var(--color-text);
  text-decoration: none;
}

.filter.active {
  background: var(--color-accent);
  border-color: var(--color-accent);
  color: var(--color-on-accent);
}

h2 {
  font-size: 1.1rem;
}

ul {
  list-style: none;
  margin: 0;
  padding: 0;
}

.channels {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.channel {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 16px;
}

.channel-link {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 8px 16px;
  min-inline-size: 0;
  color: var(--color-text);
  text-decoration: none;
}

.channel-link:hover .name {
  text-decoration: underline;
}

.channel-text {
  flex: 1;
  min-inline-size: 0;
}

.name {
  font-weight: 600;
  overflow-wrap: anywhere;
}

.meta {
  opacity: 0.75;
  font-size: 0.9rem;
}

.more {
  margin-block: 16px;
  padding: 8px 16px;
  border: 0;
  border-radius: 6px;
  background: var(--color-accent);
  color: var(--color-on-accent);
  font: inherit;
  cursor: pointer;
}

.error {
  color: #ff6b6b;
}
</style>
