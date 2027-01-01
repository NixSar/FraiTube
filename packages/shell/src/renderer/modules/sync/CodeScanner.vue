<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, useId, useTemplateRef } from 'vue'
import { readSyncCode } from '@fraitube/sync/code'

/**
 * Reads a sync code from another device's QR code with the camera. The picture is looked at in the
 * page and goes nowhere else; the camera is off again as soon as this closes.
 */
const emit = defineEmits<{ code: [code: string]; close: [] }>()

/** How often the picture is searched for a code. */
const LOOK_MS = 200
/** The picture's longer side while it is searched, which is enough for a code held to the camera. */
const LOOK_SIZE = 640

const titleId = useId()
const dialog = useTemplateRef<HTMLDialogElement>('dialog')
const video = useTemplateRef<HTMLVideoElement>('video')
const note = ref('Point the camera at the QR code in the Sync settings of your other device.')
let camera: MediaStream | undefined
let timer: ReturnType<typeof setTimeout> | undefined
let closed = false

function stop(): void {
  closed = true
  clearTimeout(timer)
  camera?.getTracks().forEach((track) => track.stop())
  camera = undefined
}

async function start(): Promise<void> {
  const [{ readQr }, stream] = await Promise.all([
    import('./qrRead'),
    navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'environment' } })
  ])
  camera = stream
  const element = video.value
  // The dialog may have been closed while Android asked for the camera.
  if (closed || !element) {
    stop()
    return
  }
  element.srcObject = stream
  await element.play()

  const canvas = document.createElement('canvas')
  const context = canvas.getContext('2d', { willReadFrequently: true })
  const look = (): void => {
    if (closed || !context) {
      return
    }
    const scale = Math.min(1, LOOK_SIZE / Math.max(element.videoWidth, element.videoHeight, 1))
    canvas.width = Math.round(element.videoWidth * scale)
    canvas.height = Math.round(element.videoHeight * scale)
    if (canvas.width > 0 && canvas.height > 0) {
      context.drawImage(element, 0, 0, canvas.width, canvas.height)
      const text = readQr(context.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height)
      const code = readSyncCode(text)
      if (code) {
        stop()
        emit('code', code)
        return
      }
      if (text) {
        note.value = 'That QR code is not a sync code.'
      }
    }
    timer = setTimeout(look, LOOK_MS)
  }
  look()
}

onMounted(() => {
  dialog.value?.showModal()
  void nextTick(() => start().catch((cause: unknown) => {
    stop()
    const name = cause instanceof Error ? cause.name : ''
    note.value = name === 'NotAllowedError'
      ? 'FraiTube may not use the camera. Allow it in Android\'s settings, or type the code.'
      : 'The camera could not be opened. Type the code instead.'
  }))
})
onBeforeUnmount(stop)
</script>

<template>
  <dialog
    ref="dialog"
    class="scanner"
    :aria-labelledby="titleId"
    @close="emit('close')"
  >
    <h2 :id="titleId">
      Scan the sync code
    </h2>
    <video
      ref="video"
      muted
      playsinline
    />
    <p role="status">
      {{ note }}
    </p>
    <button
      type="button"
      @click="dialog?.close()"
    >
      Cancel
    </button>
  </dialog>
</template>

<style scoped>
.scanner {
  box-sizing: border-box;
  inline-size: min(440px, calc(100vw - 32px));
  padding: 16px;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  background: var(--color-surface);
  color: var(--color-text);
}

.scanner::backdrop {
  background: rgb(0 0 0 / 60%);
}

h2 {
  margin: 0 0 12px;
  font-size: 1.2rem;
}

video {
  display: block;
  inline-size: 100%;
  aspect-ratio: 1;
  border-radius: 6px;
  background: #000000;
  object-fit: cover;
}

button {
  display: block;
  margin-inline-start: auto;
  padding: 8px 16px;
  border: 1px solid var(--color-border);
  border-radius: 6px;
  background: transparent;
  color: var(--color-text);
  font: inherit;
  cursor: pointer;
}
</style>
