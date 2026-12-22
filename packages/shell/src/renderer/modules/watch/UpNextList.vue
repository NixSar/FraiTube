<script setup lang="ts">
import { normalizeAvatar } from '@fraitube/subscriptions'
import type { VideoResult } from '@fraitube/youtube/types'
import VideoCard from '../../components/VideoCard.vue'
import { cardBadge } from '../../components/videoCard'
import { useVideoMenu } from '../../components/videoMenuItems'
import { useWatchProgress } from '../history/progress'
import { savedVideo } from '../playlists/videos'

/**
 * The watch page's "Perhaps This Next" section: the videos YouTube lists beside the playing one,
 * the one it plays next first. The list scrolls on its own when the section is held to a height.
 */
defineProps<{ videos: VideoResult[] }>()

const { progressOf } = useWatchProgress()
const { menuItems } = useVideoMenu()
</script>

<template>
  <section
    class="up-next"
    aria-labelledby="up-next-title"
  >
    <h2 id="up-next-title">
      Perhaps This Next
    </h2>
    <ul class="list">
      <li
        v-for="video in videos"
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
          :menu-items="menuItems(savedVideo(video))"
        />
      </li>
    </ul>
  </section>
</template>

<style scoped>
.up-next {
  display: flex;
  flex-direction: column;
  min-inline-size: 0;
  min-block-size: 0;
}

h2 {
  flex: none;
  margin: 12px 0 8px;
  font-size: 1.1rem;
}

/* As many cards side by side as fit; one per row in the narrow column beside the video. */
.list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
  gap: 12px;
  flex: 1 1 auto;
  min-block-size: 0;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  list-style: none;
}

/* The list's own scroll bar is a thin faint strip with no track or arrows. */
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

.list::-webkit-scrollbar-thumb:hover {
  background: color-mix(in srgb, var(--color-text) 45%, transparent);
}

/* With a mouse the strip shows only while the list is pointed at; touch screens always show it. */
@media (hover: hover) {
  .list:not(:hover)::-webkit-scrollbar-thumb {
    background: transparent;
  }
}
</style>
