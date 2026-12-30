<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { chapterIndexAt } from '@fraitube/player'
import AboutSection from './AboutSection.vue'
import ChapterList from './ChapterList.vue'
import CommentsSection from './CommentsSection.vue'
import UpNextList from './UpNextList.vue'
import WatchActions from './WatchActions.vue'
import { audioTrackFrom, startSecondsFrom, subtitlesFrom, withoutStart } from '../../../shared/pip'
import { SettingKey } from '../../../shared/settings'
import { settings } from '../../settings'
import { controls, details, inSmallPlayer, loadingVideo, markShort, openVideo, pageSlot, playback, playbackError, reloadVideo } from './nowPlaying'
import { UP_NEXT_BESIDE_QUERY, upNextPlace } from './upNext'
import { playlistIdFrom } from '../../../shared/playlists'
import PlaylistQueue from '../playlists/PlaylistQueue.vue'
import { closeQueue, queue, showQueue } from '../playlists/queue'
import { VIDEO_DETAILS_STATUS } from './playerStatus'
import WaitingMessage from '../../components/WaitingMessage.vue'

const route = useRoute()
const router = useRouter()
const playerSlot = useTemplateRef<HTMLDivElement>('playerSlot')
const currentChapter = computed(() => chapterIndexAt(details.value?.chapters ?? [], controls.value?.currentTime ?? 0))

/** True while the window is wide enough for the "Perhaps This Next" section beside the video. */
const besideQuery = window.matchMedia(UP_NEXT_BESIDE_QUERY)
const roomBeside = ref(besideQuery.matches)

function onBesideChange(event: MediaQueryListEvent): void {
  roomBeside.value = event.matches
}

besideQuery.addEventListener('change', onBesideChange)

/** Where the "Perhaps This Next" section shows: beside the video, under the chapters, or not at all. */
const upNextAt = computed(() =>
  upNextPlace(details.value?.upNext.length ?? 0, settings[SettingKey.upNextHidden] === true, roomBeside.value))

/** Where the panel of the playlist that plays shows: above the "Perhaps This Next" section's place, or not at all. */
const queueAt = computed(() => (queue.value ? (roomBeside.value ? 'beside' : 'below') : 'none'))

// A video opened with "list" plays through that playlist; the address keeps "list" from video to video.
watch(() => [route.query['list'], route.params['videoId']], ([passedList, videoId]) => {
  const list = playlistIdFrom(passedList)
  if (list && typeof videoId === 'string') {
    void showQueue(list, videoId)
  } else {
    closeQueue()
  }
}, { immediate: true })

function seekTo(seconds: number): void {
  controls.value?.seekTo(seconds)
}

// A short's card and a Shorts link open the page with "short", so the history saves the video as a short,
// also when the page already shows it.
watch(() => (route.query['short'] === '1' ? route.params['videoId'] : undefined), (videoId) => {
  if (typeof videoId === 'string') {
    markShort(videoId)
  }
}, { immediate: true })

/** The video whose "t", "cc" and "audio" were read and are being taken out of the address. */
let readStartOf: string | undefined

// "cc" is the subtitle track of a video coming back from the PiP window, empty for off,
// and "audio" the audio track of its language. "t", "cc" and "audio" are read once and then leave
// the address, so going back or forward to this page resumes the video from its saved position.
watch(() => [route.params['videoId'], route.query['t'], route.query['cc'], route.query['audio']], ([videoId, t, cc, audio]) => {
  if (typeof videoId !== 'string') {
    return
  }
  const cleaned = withoutStart(route.query)
  if (!cleaned && readStartOf === videoId) {
    // The address of the video already opened, now without them.
    readStartOf = undefined
    return
  }
  readStartOf = undefined
  void openVideo(videoId, startSecondsFrom(t), subtitlesFrom(cc), audioTrackFrom(audio))
  if (cleaned) {
    readStartOf = videoId
    void router.replace({ params: route.params, query: cleaned })
  }
}, { immediate: true })

// The frame shows the player in this place while the page is open.
onMounted(() => {
  pageSlot.value = playerSlot.value ?? undefined
})

onBeforeUnmount(() => {
  pageSlot.value = undefined
  // A video that goes on in the small player keeps its playlist.
  if (!inSmallPlayer.value) {
    closeQueue()
  }
  besideQuery.removeEventListener('change', onBesideChange)
})
</script>

<template>
  <div
    class="watch"
    :class="{ 'two-columns': upNextAt === 'beside' || queueAt === 'beside' }"
  >
    <div class="main">
      <div class="stage">
        <div
          ref="playerSlot"
          class="slot"
        />
        <p
          v-if="!playback && loadingVideo"
          class="message"
        >
          <WaitingMessage :text="VIDEO_DETAILS_STATUS" />
        </p>
      </div>
      <p
        v-if="playbackError"
        class="error"
      >
        {{ playbackError }}
        <button
          type="button"
          class="try-again"
          @click="reloadVideo"
        >
          Try again
        </button>
      </p>
      <template v-if="details">
        <h1>{{ details.title }}</h1>
        <AboutSection
          :key="details.videoId"
          :about="details.about"
          :channel-id="details.channelId"
          :channel-name="details.author"
          @seek="seekTo"
        >
          <template #actions>
            <WatchActions :video-id="details.videoId" />
          </template>
        </AboutSection>
        <ChapterList
          v-if="details.chapters.length > 0"
          :chapters="details.chapters"
          :current="currentChapter"
          :storyboard="details.storyboard"
          @seek="seekTo"
        />
        <PlaylistQueue
          v-if="queueAt === 'below'"
          class="queue-below"
          :current="details.videoId"
        />
        <UpNextList
          v-if="upNextAt === 'below'"
          :key="details.videoId"
          :videos="details.upNext"
        />
        <CommentsSection
          :key="details.videoId"
          :video-id="details.videoId"
          @seek="seekTo"
        />
      </template>
    </div>
    <div
      v-if="details && (upNextAt === 'beside' || queueAt === 'beside')"
      class="beside"
    >
      <PlaylistQueue
        v-if="queueAt === 'beside'"
        class="queue-beside"
        :class="{ alone: upNextAt !== 'beside' }"
        :current="details.videoId"
      />
      <UpNextList
        v-if="upNextAt === 'beside'"
        :key="details.videoId"
        class="next-beside"
        :videos="details.upNext"
      />
    </div>
  </div>
</template>

<style scoped>
.watch {
  max-inline-size: 1280px;
  min-inline-size: 0;
}

.main {
  min-inline-size: 0;
}

/*
 * The video and what is under it on the left, the "Perhaps This Next" section at the right edge.
 * The page reaches into its edge space there, so the section's scroll bar sits close to the page's.
 */
.watch.two-columns {
  display: grid;
  grid-template-columns: minmax(0, 1280px) 252px;
  gap: 20px;
  align-items: start;
  justify-content: space-between;
  max-inline-size: none;
  margin-inline-end: calc(4px - var(--content-padding, 16px));
}

/* The section stays in view while the page scrolls, as tall as the part that scrolls, and its list scrolls on its own. */
.beside {
  --beside-height: calc(var(--content-height, 100vh) - 2 * var(--content-padding, 16px));

  position: sticky;
  inset-block-start: 0;
  display: flex;
  flex-direction: column;
  min-inline-size: 0;
  max-block-size: var(--beside-height);
}

/*
 * The playlist that plays sits above the "Perhaps This Next" section and takes up to half the column,
 * measured from the column's height, since a share of a height the column only has a limit for is none.
 */
.queue-beside {
  flex: none;
  max-block-size: calc(var(--beside-height) / 2);
}

.queue-beside.alone {
  max-block-size: var(--beside-height);
}

.next-beside {
  flex: 0 1 auto;
  min-block-size: 0;
}

.queue-below {
  max-block-size: 360px;
  margin-block-start: 12px;
}

.stage {
  position: relative;
  aspect-ratio: 16 / 9;
  background: #000000;
  color: #ffffff;
}

.slot {
  position: absolute;
  inset: 0;
}

.message {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  margin: 0;
}

h1 {
  font-size: 1.3rem;
  margin: 12px 0 4px;
  overflow-wrap: anywhere;
}

/* Phones: the player reaches the window edges and the title is smaller. */
@media (width < 600px) {
  .stage {
    margin-inline: -8px;
  }

  h1 {
    font-size: 1.1rem;
  }
}

.error {
  color: #ff6b6b;
}

.try-again {
  margin-inline-start: 8px;
  padding: 4px 12px;
  border: 1px solid var(--color-border);
  border-radius: 16px;
  background: transparent;
  color: var(--color-text);
  font: inherit;
  cursor: pointer;
}

.try-again:hover {
  background: var(--color-hover);
}
</style>
