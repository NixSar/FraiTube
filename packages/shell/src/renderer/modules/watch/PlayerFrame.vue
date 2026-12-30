<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, useTemplateRef, watch } from 'vue'
import { useRouter } from 'vue-router'
import AppIcon from '../../components/AppIcon.vue'
import VideoPlayer from './VideoPlayer.vue'
import {
  canGoBackFromPip,
  closeVideo,
  controls,
  handingOff,
  handOffToPip,
  handOverNow,
  inSmallPlayer,
  pageSlot,
  placeAfterLeaving,
  playback,
  returnFromPip,
  startAudioTrack,
  startSeconds,
  startSubtitles,
  takingOver,
  videoSteps
} from './nowPlaying'
import { audioTrackFrom, subtitlesFrom } from '../../../shared/pip'
import { playlistIdFrom } from '../../../shared/playlists'
import { closeQueue, queue, queueQuery, queueReady, queueSteps } from '../playlists/queue'
import { PlayerSettingKey, videoAfterEnd } from '../../../shared/playerSettings'
import { settings } from '../../settings'

const router = useRouter()
const player = useTemplateRef<InstanceType<typeof VideoPlayer>>('player')

watch(player, (instance) => {
  controls.value = instance ?? undefined
})

const onPhone = window.fraitube.phone === true

/**
 * Off the watch page, the player stays mounted: out of sight, playing on until the PiP window takes
 * over, or on a phone in the small player over the tabs.
 */
const offPage = computed(() => !pageSlot.value)
const small = computed(() => offPage.value && inSmallPlayer.value)

// The small player ends once the video's own watch page shows it again.
watch(pageSlot, (slot) => {
  if (slot) {
    inSmallPlayer.value = false
  }
})

/** A tap on the small player opens the video's watch page, where it plays on. */
function openPage(): void {
  const videoId = playback.value?.videoId
  if (videoId) {
    void router.push({ name: 'watch', params: { videoId }, query: queueQuery(videoId) ?? {} })
  }
}

/** Ends the video in the small player, and the playlist it plays through. */
function closeSmall(): void {
  closeVideo()
  closeQueue()
}

// Decided before the watch page goes: with the PiP setting on, the video carries on out of sight,
// playing or paused, while the PiP window loads it, and stops once the PiP window takes over at the
// second it reached, paused when it was. With the setting off, or when the video cannot play or
// has ended, the video closes. On a phone a playing video goes on in the small player instead.
const removeGuard = router.beforeEach(async (to, from) => {
  if (from.name !== 'watch' || to.name === 'watch' || handingOff.value) {
    return
  }
  const canMove = controls.value?.canMoveToPip() === true
  const place = placeAfterLeaving(
    settings[PlayerSettingKey.pipOnLeave] !== false,
    canMove,
    onPhone ? { playing: controls.value?.isPlaying() === true } : undefined
  )
  if (place === 'small') {
    inSmallPlayer.value = true
    return
  }
  if (place === 'pip' && handOffToPip()) {
    return
  }
  closeVideo()
  await nextTick()
})

/** The address of the page before this one, as the router keeps it in the history entry. */
function pageBefore(): unknown {
  return (window.history.state as { back?: unknown } | null)?.back
}

/** The player's PiP button: the video moves to the PiP window and this window leaves the watch page. */
function toPip(): void {
  if (!handOffToPip()) {
    return
  }
  if (canGoBackFromPip(pageBefore(), (path) => router.resolve(path).name)) {
    router.back()
  } else {
    void router.push('/')
  }
}

/**
 * The video on the watch page played to its end: the next video of the playlist that plays, or else,
 * with the "play next" setting on, YouTube's next video opens at once as a new page, so Back returns
 * to this one.
 */
async function onEnded(): Promise<void> {
  if (small.value) {
    closeSmall()
    return
  }
  const ended = playback.value?.videoId
  if (queue.value && !offPage.value) {
    // A video of the playlist that plays is followed by the playlist's next one, whatever the
    // "play next" setting says, and playback stops after the last one.
    await queueReady()
    if (playback.value?.videoId !== ended) {
      return
    }
    const inList = queueSteps(ended)
    if (inList) {
      if (inList.next) {
        openInQueue(inList.next)
      }
      return
    }
  }
  const next = videoAfterEnd(settings[PlayerSettingKey.playNext], playback.value?.nextVideoId, offPage.value)
  if (next) {
    void router.push({ name: 'watch', params: { videoId: next } })
  }
}

/** Opens a video of the playlist that plays as a new page, which plays on through the playlist. */
function openInQueue(videoId: string): void {
  void router.push({ name: 'watch', params: { videoId }, query: queueQuery(videoId) ?? {} })
}

/** The videos before and after the playing one in the playlist that plays, while its video shows here. */
const listSteps = computed(() => (offPage.value && !small.value ? undefined : queueSteps(playback.value?.videoId)))

/**
 * Where the Previous and Next buttons lead: through the playlist that plays, and otherwise, on a
 * phone, back to the video watched before and on to YouTube's next video. The page before is read
 * again on every move, since the router has updated the history entry by then.
 */
const steps = computed(() => {
  const inList = listSteps.value
  if (inList) {
    return { previous: inList.previous !== undefined, ...(inList.next !== undefined && { next: inList.next }) }
  }
  if (!onPhone) {
    return undefined
  }
  void router.currentRoute.value
  if (small.value) {
    // The page before is none of this video's here.
    return { previous: false, ...(playback.value?.nextVideoId !== undefined && { next: playback.value.nextVideoId }) }
  }
  return videoSteps(pageBefore(), (path) => router.resolve(path).name, playback.value?.nextVideoId)
})

function previousVideo(): void {
  const inList = listSteps.value
  if (inList) {
    if (inList.previous) {
      openInQueue(inList.previous)
    }
  } else if (steps.value?.previous) {
    router.back()
  }
}

function nextVideo(): void {
  const next = steps.value?.next
  if (!next) {
    return
  }
  if (listSteps.value) {
    openInQueue(next)
  } else {
    void router.push({ name: 'watch', params: { videoId: next } })
  }
}

const stopHandOverListening = window.fraitube.onHandOverRequested(handOverNow)

/** A video back from the PiP window has buffered here: it carries on from the second PiP reached, paused when PiP was. */
async function onReadyToTakeOver(): Promise<void> {
  const given = await window.fraitube.takeOverPlayback()
  takingOver.value = false
  controls.value?.takeOver(given?.seconds, given?.paused)
}

const stopPauseListening = window.fraitube.onPauseRequested(() => {
  controls.value?.pause()
})

// The PiP window's Back button: its video loads on its watch page here, and takes over from the PiP
// window once buffered. The same video still playing here simply carries on where it is.
// Its subtitle track and language come along, so both stay as they were in PiP.
// The playlist it plays through comes along too.
const stopReturnListening = window.fraitube.onPipReturned((videoId, seconds, subtitles, passedList, passedAudio) => {
  const list = playlistIdFrom(passedList)
  void router.push({ name: 'watch', params: { videoId }, query: { ...returnFromPip(videoId, seconds, subtitlesFrom(subtitles), audioTrackFrom(passedAudio)), ...(list && { list }) } })
})

onBeforeUnmount(() => {
  removeGuard()
  stopHandOverListening()
  stopPauseListening()
  stopReturnListening()
})
</script>

<template>
  <div
    v-if="playback && (pageSlot || handingOff || inSmallPlayer)"
    :class="small ? 'small-player' : 'holder'"
  >
    <Teleport
      :to="pageSlot ?? 'body'"
      :disabled="offPage"
    >
      <VideoPlayer
        ref="player"
        :playback="playback"
        :start-seconds="startSeconds"
        :start-subtitles="startSubtitles"
        :start-audio-track="startAudioTrack"
        :off-page="offPage"
        :wait-for-hand-over="takingOver"
        :steps="steps"
        :steps-in-bar="!onPhone"
        @pip="toPip"
        @previous="previousVideo"
        @next="nextVideo"
        @ready-to-take-over="onReadyToTakeOver"
        @ended="onEnded"
      />
    </Teleport>
    <template v-if="small">
      <button
        type="button"
        class="small-open"
        :aria-label="`Open ${playback.title}`"
        @click="openPage"
      >
        <span class="small-title">{{ playback.title }}</span>
      </button>
      <button
        type="button"
        class="small-button"
        :title="player?.paused ? 'Play' : 'Pause'"
        :aria-label="player?.paused ? 'Play' : 'Pause'"
        @click="player?.togglePlay()"
      >
        <AppIcon :name="player?.paused ? 'play' : 'pause'" />
      </button>
      <button
        type="button"
        class="small-button"
        title="Close the video"
        aria-label="Close the video"
        @click="closeSmall"
      >
        <AppIcon name="close" />
      </button>
    </template>
  </div>
</template>

<style scoped>
/* Out of sight but full size, so the video keeps playing and picks its quality as usual. */
.holder {
  position: fixed;
  inset-block-start: 0;
  inset-inline-start: -10000px;
  inline-size: 960px;
  opacity: 0;
  pointer-events: none;
}

/* A phone's small player: a row of the app's frame over the tabs, with the picture at its start. */
.small-player {
  position: relative;
  grid-area: small;
  display: flex;
  align-items: center;
  gap: 4px;
  min-inline-size: 0;
  padding-inline-end: 4px;
  background: var(--color-surface);
  border-block-start: 1px solid var(--color-border);
}

/* The picture takes no taps of its own: the button over it opens the video's page. */
.small-player > :deep(.player) {
  flex: none;
  inline-size: 100px;
  pointer-events: none;
}

.small-player > :deep(.player) > :not(video) {
  display: none;
}

/* The title's button reaches over the picture before it. */
.small-open {
  flex: 1;
  align-self: stretch;
  min-inline-size: 0;
  margin-inline-start: -104px;
  padding: 0 4px 0 112px;
  border: 0;
  background: transparent;
  color: var(--color-text);
  font: inherit;
  font-size: 0.9rem;
  text-align: start;
  z-index: 1;
  cursor: pointer;
}

.small-title {
  display: -webkit-box;
  overflow: hidden;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  line-clamp: 2;
}

.small-button {
  display: grid;
  flex: none;
  place-items: center;
  inline-size: 48px;
  block-size: 48px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--color-text);
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

.small-button:active {
  background: var(--color-hover);
}
</style>
