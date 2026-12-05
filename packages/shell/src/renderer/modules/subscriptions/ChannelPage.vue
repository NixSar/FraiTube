<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { normalizeAvatar } from '@fraitube/subscriptions'
import type { ChannelInfo, ChannelTab, PlaylistInfo, VideoResult } from '@fraitube/youtube/types'
import { MAX_QUERY_LENGTH } from '../../../shared/bridge'
import { SettingKey, shortsShown } from '../../../shared/settings'
import { settings } from '../../settings'
import VideoCard from '../../components/VideoCard.vue'
import VideoGrid from '../../components/VideoGrid.vue'
import { cardBadge, cardDetails } from '../../components/videoCard'
import { usePaging } from '../../components/paging'
import { playInNewWindowItem, type VideoMenuItem } from '../../components/videoMenu'
import { useFavoriteMenuItem } from '../favorites/store'
import PlaylistCard from '../playlists/PlaylistCard.vue'
import { addToPlaylistItem } from '../playlists/store'
import { useWatchedMenuItem, useWatchProgress } from '../history/progress'
import ChannelAvatar from './ChannelAvatar.vue'
import SubscribeButton from './SubscribeButton.vue'
import { useSubscriptions } from './store'

const route = useRoute()
const router = useRouter()
const { avatarOf } = useSubscriptions()
const channel = ref<ChannelInfo>()
const videos = ref<VideoResult[]>([])
const continuation = ref<string>()
const loading = ref(false)
const error = ref('')
const loadId = ref(0)
const { progressOf } = useWatchProgress()
const { watchedItem } = useWatchedMenuItem()
const { favoriteItem } = useFavoriteMenuItem()
const showShorts = computed(() => shortsShown(settings[SettingKey.showShorts]))
/** The videos shown: shorts only while Show Shorts is on. */
const shownVideos = computed(() => (showShorts.value ? videos.value : videos.value.filter((video) => !video.isShort)))
const { shown, hasMore, showMore } = usePaging(() => shownVideos.value, () => loadId.value)

const TABS: { value: ChannelTab; label: string }[] = [
  { value: 'videos', label: 'Videos' },
  { value: 'shorts', label: 'Shorts' },
  { value: 'playlists', label: 'Playlists' }
]
/** The tabs offered: Shorts only while Show Shorts is on. */
const tabs = computed(() => TABS.filter((tab) => tab.value !== 'shorts' || showShorts.value))
/** The channel's playlists, on the Playlists tab. */
const playlists = ref<PlaylistInfo[]>([])

/** The tab shown, kept in the address: Videos while the channel is searched or the address names no tab offered. */
function currentTab(): ChannelTab {
  const tab = route.query['tab']
  return !currentQuery() && tabs.value.some((offered) => offered.value === tab) ? (tab as ChannelTab) : 'videos'
}

/** A channel video's menu; its length is not read here, so it is saved as 0. */
function menuItems(video: VideoResult): VideoMenuItem[] {
  const details = {
    videoId: video.id,
    title: video.title,
    channelId: video.channelId,
    channelName: video.channelName,
    durationSeconds: 0,
    ...(video.isShort ? { short: true } : {})
  }
  return [playInNewWindowItem(video.id, video.isShort), watchedItem(details), favoriteItem(details), addToPlaylistItem(details)]
}

function currentChannelId(): string {
  const id = route.params['channelId']
  return typeof id === 'string' ? id : ''
}

/** The search inside the channel, kept in the address so it is still there after going back. */
function currentQuery(): string {
  const q = route.query['q']
  return typeof q === 'string' ? q.trim() : ''
}

/** What the page says when the channel has nothing to list. */
function emptyText(): string {
  if (currentQuery()) {
    return 'No videos on this channel match the search.'
  }
  const tab = currentTab()
  return tab === 'shorts' ? 'This channel has no shorts.' : tab === 'playlists' ? 'This channel has no playlists.' : 'This channel has no videos.'
}

const searchText = ref(currentQuery())

/** Searches the channel for the typed text; an empty field goes back to the newest videos. */
function search(): void {
  const q = searchText.value.trim().slice(0, MAX_QUERY_LENGTH)
  void router.replace({ query: q ? { q } : {} })
}

async function load(more: boolean): Promise<void> {
  const channelId = currentChannelId()
  if (!channelId) {
    return
  }
  const query = currentQuery()
  const tab = currentTab()
  const id = more ? loadId.value : ++loadId.value
  if (!more) {
    if (channel.value?.id !== channelId) {
      channel.value = undefined
    }
    videos.value = []
    playlists.value = []
    continuation.value = undefined
  }
  loading.value = true
  error.value = ''
  try {
    const page = await window.fraitube.getChannelVideos({
      channelId,
      ...(query && { query }),
      ...(tab !== 'videos' && { tab }),
      continuation: more ? continuation.value : undefined
    })
    if (id !== loadId.value) {
      return
    }
    if (page.channel) {
      channel.value = { ...page.channel, avatar: normalizeAvatar(page.channel.avatar) }
      document.title = `${page.channel.name || channelId} - FraiTube`
    }
    const seen = new Set(videos.value.map((video) => video.id))
    videos.value.push(...page.videos.filter((video) => !seen.has(video.id)))
    const seenPlaylists = new Set(playlists.value.map((playlist) => playlist.id))
    playlists.value.push(...(page.playlists ?? []).filter((playlist) => !seenPlaylists.has(playlist.id)))
    continuation.value = page.continuation
  } catch (cause) {
    if (id === loadId.value) {
      error.value = cause instanceof Error ? cause.message : String(cause)
    }
  } finally {
    if (id === loadId.value) {
      loading.value = false
    }
  }
}

watch(() => [route.params['channelId'], route.query['q'], currentTab()], () => {
  searchText.value = currentQuery()
  void load(false)
}, { immediate: true })
</script>

<template>
  <div class="channel-page">
    <header
      v-if="channel"
      class="header"
    >
      <ChannelAvatar
        :name="channel.name || channel.id"
        :avatar="channel.avatar || avatarOf(channel.id)"
        :size="80"
      />
      <div class="channel-text">
        <h1>{{ channel.name }}</h1>
        <div
          v-if="channel.handle || channel.subscribersText"
          class="meta"
        >
          {{ cardDetails([channel.handle, channel.subscribersText]) }}
        </div>
      </div>
      <SubscribeButton :channel="{ id: channel.id, name: channel.name || channel.id, avatar: channel.avatar }" />
      <form
        class="channel-search"
        role="search"
        @submit.prevent="search"
      >
        <input
          v-model="searchText"
          type="search"
          :maxlength="MAX_QUERY_LENGTH"
          placeholder="Search this channel"
          aria-label="Search this channel"
          @search="search"
        >
      </form>
    </header>

    <nav
      v-if="channel && !currentQuery()"
      class="tabs"
    >
      <RouterLink
        v-for="tab in tabs"
        :key="tab.value"
        :to="{ query: tab.value === 'videos' ? {} : { tab: tab.value } }"
        replace
        class="tab"
        :class="{ active: currentTab() === tab.value }"
      >
        {{ tab.label }}
      </RouterLink>
    </nav>

    <p
      v-if="error"
      class="error"
    >
      {{ error }}
    </p>

    <VideoGrid
      v-if="shownVideos.length > 0"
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
          :faded="progressOf(video.id) !== undefined"
          :channel-id="video.channelId"
          :channel-name="video.channelName"
          :channel-avatar="channel?.avatar"
          :details="[video.viewsText, video.publishedText]"
          :menu-items="menuItems(video)"
          :short="video.isShort"
        />
      </li>
    </VideoGrid>

    <VideoGrid v-if="currentTab() === 'playlists' && playlists.length > 0">
      <li
        v-for="playlist in playlists"
        :key="playlist.id"
      >
        <PlaylistCard
          :playlist-id="playlist.id"
          :title="playlist.title"
          :thumbnail="playlist.thumbnail"
          :details="[playlist.videoCountText]"
        />
      </li>
    </VideoGrid>

    <p
      v-if="!loading && !error && !continuation && channel && shownVideos.length === 0 && playlists.length === 0"
      class="meta"
    >
      {{ emptyText() }}
    </p>
    <p
      v-if="loading"
      class="meta"
    >
      Loading
    </p>
    <button
      v-if="continuation && !loading && !hasMore"
      type="button"
      class="more"
      @click="load(true)"
    >
      {{ currentTab() === 'playlists' ? 'More playlists' : 'More videos' }}
    </button>
  </div>
</template>

<style scoped>
.header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 16px;
  margin-block-end: 16px;
}

.channel-text {
  flex: 1;
  min-inline-size: 0;
}

.channel-search input {
  inline-size: 200px;
  max-inline-size: 100%;
  padding: 6px 12px;
  border: 1px solid var(--color-border);
  border-radius: 16px;
  background: var(--color-surface);
  color: var(--color-text);
  font: inherit;
}

.tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-block-end: 16px;
}

.tab {
  padding: 6px 14px;
  border: 1px solid var(--color-border);
  border-radius: 16px;
  background: var(--color-surface);
  color: var(--color-text);
  text-decoration: none;
}

.tab.active {
  border-color: var(--color-accent);
  background: var(--color-accent);
  color: var(--color-on-accent);
}

.channel-text h1 {
  margin: 0;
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
