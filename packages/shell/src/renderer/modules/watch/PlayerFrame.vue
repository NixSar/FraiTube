<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, useTemplateRef, watch } from 'vue'
import { useRouter } from 'vue-router'
import VideoPlayer from './VideoPlayer.vue'
import {
  canGoBackFromPip,
  closeVideo,
  controls,
  handingOff,
  handOffToPip,
  handOverNow,
  pageSlot,
  placeAfterLeaving,
  playback,
  returnFromPip,
  startSeconds,
  startSubtitles,
  takingOver,
  videoSteps
} from './nowPlaying'
import { subtitlesFrom } from '../../../shared/pip'
import { PlayerSettingKey, videoAfterEnd } from '../../../shared/playerSettings'
import { settings } from '../../settings'

const router = useRouter()
const player = useTemplateRef<InstanceType<typeof VideoPlayer>>('player')

watch(player, (instance) => {
  controls.value = instance ?? undefined
})

/** Off the watch page, the player stays mounted out of sight, playing on until the PiP window takes over. */
const offPage = computed(() => !pageSlot.value)

// Decided before the watch page goes: with the PiP setting on, the video carries on out of sight,
// playing or paused, while the PiP window loads it, and stops once the PiP window takes over at the
// second it reached, paused when it was. With the setting off, or when the video cannot play or
// has ended, the video closes.
const removeGuard = router.beforeEach(async (to, from) => {
  if (from.name !== 'watch' || to.name === 'watch' || handingOff.value) {
    return
  }
  const canMove = controls.value?.canMoveToPip() === true
  if (placeAfterLeaving(settings[PlayerSettingKey.pipOnLeave] !== false, canMove) === 'pip' && handOffToPip()) {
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
 * The video on the watch page played to its end: with the "play next" setting on, YouTube's next
 * video opens at once as a new page, so Back returns to this one.
 */
function onEnded(): void {
  const next = videoAfterEnd(settings[PlayerSettingKey.playNext], playback.value?.nextVideoId, offPage.value)
  if (next) {
    void router.push({ name: 'watch', params: { videoId: next } })
  }
}

/**
 * On a phone, where the Previous and Next buttons in the middle of the video lead. The page before is
 * read again on every move, since the router has updated the history entry by then.
 */
const steps = computed(() => {
  if (window.fraitube.phone !== true) {
    return undefined
  }
  void router.currentRoute.value
  return videoSteps(pageBefore(), (path) => router.resolve(path).name, playback.value?.nextVideoId)
})

function previousVideo(): void {
  if (steps.value?.previous) {
    router.back()
  }
}

function nextVideo(): void {
  const next = steps.value?.next
  if (next) {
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
// Its subtitle track comes along, so subtitles stay as they were in PiP.
const stopReturnListening = window.fraitube.onPipReturned((videoId, seconds, subtitles) => {
  void router.push({ name: 'watch', params: { videoId }, query: returnFromPip(videoId, seconds, subtitlesFrom(subtitles)) })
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
    v-if="playback && (pageSlot || handingOff)"
    class="holder"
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
        :off-page="offPage"
        :wait-for-hand-over="takingOver"
        :steps="steps"
        @pip="toPip"
        @previous="previousVideo"
        @next="nextVideo"
        @ready-to-take-over="onReadyToTakeOver"
        @ended="onEnded"
      />
    </Teleport>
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
</style>
