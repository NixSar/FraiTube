<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { UNTITLED_PLAYLIST } from '../../../shared/playlists'
import { queue, queueQuery, queueVideos } from './queue'

/**
 * The watch page's playlist panel: the videos of the playlist that plays, in order, with the playing
 * one marked. The list scrolls on its own and shows the playing video when it changes. It holds the
 * rows around the playing video and takes more as it is scrolled toward either end.
 */
const props = defineProps<{ current: string }>()

/** How many rows the list takes at a time. */
const ROWS = 100
/** How close to an end of the list, in pixels, a scroll takes more rows. */
const NEAR_END = 300

const list = useTemplateRef<HTMLOListElement>('list')
const currentIndex = computed(() => queueVideos.value.findIndex((video) => video.videoId === props.current))
/** The playing video's place among the loaded ones; a plus says YouTube has more to load. */
const place = computed(() => {
  const total = `${queueVideos.value.length}${queue.value?.continuation ? '+' : ''}`
  return currentIndex.value < 0 ? total : `${currentIndex.value + 1} / ${total}`
})

/** The rows the list holds: from `first` up to, not including, `end`. */
const first = ref(0)
const end = ref(ROWS)
const rows = computed(() => queueVideos.value.slice(first.value, end.value).map((video, index) => ({ video, number: first.value + index + 1 })))

// The playing video changed, or has just been found among the loaded ones: the list holds the rows
// around it and shows it. Pages that load meanwhile leave the list where the user scrolled it.
watch(() => [props.current, currentIndex.value >= 0, queue.value?.playlistId], async () => {
  first.value = Math.max(0, currentIndex.value - ROWS / 2)
  end.value = first.value + ROWS
  await nextTick()
  const playing = list.value?.querySelector<HTMLElement>('.current')
  if (list.value && playing) {
    list.value.scrollTop = Math.max(0, playing.offsetTop - 8)
  }
}, { immediate: true })

async function onScroll(): Promise<void> {
  const element = list.value
  if (!element) {
    return
  }
  if (element.scrollTop + element.clientHeight > element.scrollHeight - NEAR_END && end.value < queueVideos.value.length) {
    end.value += ROWS
  }
  if (element.scrollTop < NEAR_END && first.value > 0) {
    // The rows that come in above push the list down by their height, so the same rows stay in view.
    const { scrollTop, scrollHeight } = element
    first.value = Math.max(0, first.value - ROWS)
    await nextTick()
    element.scrollTop = scrollTop + element.scrollHeight - scrollHeight
  }
}
</script>

<template>
  <section
    v-if="queue"
    class="queue"
    aria-labelledby="queue-title"
  >
    <header class="head">
      <h2 id="queue-title">
        <RouterLink :to="{ name: 'playlist', params: { playlistId: queue.playlistId } }">
          {{ queue.title || UNTITLED_PLAYLIST }}
        </RouterLink>
      </h2>
      <span
        v-if="queueVideos.length > 0"
        class="place"
      >{{ place }}</span>
    </header>
    <p
      v-if="queue.error"
      class="error"
    >
      {{ queue.error }}
    </p>
    <p
      v-else-if="queue.loading"
      class="meta"
    >
      Loading
    </p>
    <ol
      ref="list"
      class="list"
      @scroll.passive="onScroll"
    >
      <li
        v-for="{ video, number } in rows"
        :key="video.videoId"
        :class="{ current: video.videoId === current }"
      >
        <RouterLink
          class="row"
          :to="{ name: 'watch', params: { videoId: video.videoId }, query: queueQuery(video.videoId) }"
          :aria-current="video.videoId === current ? 'true' : undefined"
        >
          <span class="number">{{ number }}</span>
          <span class="thumbnail">
            <img
              v-if="video.thumbnail"
              :src="video.thumbnail"
              alt=""
              loading="lazy"
              decoding="async"
            >
            <span
              v-if="video.badge"
              class="badge"
            >{{ video.badge }}</span>
          </span>
          <span class="text">
            <span
              class="title"
              :title="video.title"
            >{{ video.title || video.videoId }}</span>
            <span class="channel">{{ video.channelName }}</span>
          </span>
        </RouterLink>
      </li>
    </ol>
  </section>
</template>

<style scoped>
.queue {
  display: flex;
  flex-direction: column;
  min-inline-size: 0;
  min-block-size: 0;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  background: var(--color-surface);
}

.head {
  display: flex;
  flex: none;
  gap: 8px;
  align-items: baseline;
  padding: 8px 10px;
}

h2 {
  flex: 1;
  min-inline-size: 0;
  margin: 0;
  overflow: hidden;
  font-size: 1rem;
  text-overflow: ellipsis;
  white-space: nowrap;
}

h2 a {
  color: inherit;
  text-decoration: none;
}

h2 a:hover {
  text-decoration: underline;
}

.place,
.meta {
  opacity: 0.75;
  font-size: 0.85rem;
}

.meta,
.error {
  margin: 0;
  padding: 0 10px 8px;
}

.error {
  color: #ff6b6b;
}

.list {
  position: relative;
  flex: 1 1 auto;
  min-block-size: 0;
  margin: 0;
  padding: 0 0 4px;
  overflow-y: auto;
  overflow-anchor: none;
  list-style: none;
}

.list::-webkit-scrollbar {
  width: 6px;
}

.list::-webkit-scrollbar-track {
  background: transparent;
}

.list::-webkit-scrollbar-thumb {
  border-radius: 3px;
  background: color-mix(in srgb, var(--color-text) 22%, transparent);
}

.row {
  display: flex;
  gap: 8px;
  align-items: center;
  padding: 4px 8px 4px 4px;
  color: var(--color-text);
  text-decoration: none;
}

.row:hover {
  background: var(--color-hover);
}

.current .row {
  background: color-mix(in srgb, var(--color-accent) 22%, transparent);
}

.number {
  flex: none;
  inline-size: 26px;
  opacity: 0.75;
  font-size: 0.8rem;
  text-align: center;
}

.thumbnail {
  position: relative;
  flex: none;
  inline-size: 88px;
  aspect-ratio: 16 / 9;
  overflow: hidden;
  border-radius: 4px;
  background: #000000;
}

.thumbnail img {
  inline-size: 100%;
  block-size: 100%;
  object-fit: cover;
}

.badge {
  position: absolute;
  inset-block-end: 2px;
  inset-inline-end: 2px;
  padding: 0 4px;
  border-radius: 3px;
  background: rgb(0 0 0 / 80%);
  color: #ffffff;
  font-size: 0.7rem;
}

.text {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-inline-size: 0;
}

.title {
  display: -webkit-box;
  overflow: hidden;
  font-size: 0.85rem;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  overflow-wrap: anywhere;
}

.channel {
  overflow: hidden;
  opacity: 0.75;
  font-size: 0.8rem;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
