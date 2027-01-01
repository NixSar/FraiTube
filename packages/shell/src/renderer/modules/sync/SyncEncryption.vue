<script setup lang="ts">
import { computed, defineAsyncComponent, ref, useTemplateRef, watch } from 'vue'
import { useRoute } from 'vue-router'
import { SYNC_CODE_PREFIX } from '@fraitube/sync/code'
import type { SyncDevice } from '@fraitube/sync/types'
import { timeAgo } from '@fraitube/subscriptions'
import { deviceNote, ENCRYPTION_PART_ID, removalWarning, unreadWarning, waitingText } from '../../../shared/syncEncryption'
import type { SyncStatus } from '../../../shared/syncSettings'
import BusySpinner from '../../components/BusySpinner.vue'
import ConfirmDialog from '../../components/ConfirmDialog.vue'
import { drawQr } from './qrDraw'

/** The encryption part of the Sync settings: turning it on and off, the code, and the other devices. */
const props = defineProps<{ status: SyncStatus; now: number }>()
const CodeScanner = defineAsyncComponent(() => import('./CodeScanner.vue'))

const route = useRoute()
const canScan = window.fraitube.phone === true
const code = ref('')
const codeShown = ref(false)
const copied = ref(false)
const typed = ref('')
const scanning = ref(false)
const working = ref(false)
const error = ref('')
const removing = ref<SyncDevice>()
type Change = 'encryptSync' | 'syncUnencrypted' | 'newSyncCode'
/** What stopped at files that could not be read, to go on without them if the user says so. */
const stopped = ref<{ work: Change; devices: string[] }>()
const onDialog = useTemplateRef<InstanceType<typeof ConfirmDialog>>('onDialog')
const offDialog = useTemplateRef<InstanceType<typeof ConfirmDialog>>('offDialog')
const unreadDialog = useTemplateRef<InstanceType<typeof ConfirmDialog>>('unreadDialog')
const newCodeDialog = useTemplateRef<InstanceType<typeof ConfirmDialog>>('newCodeDialog')
const removeDialog = useTemplateRef<InstanceType<typeof ConfirmDialog>>('removeDialog')

const encryption = computed(() => props.status.encryption)
/** What the last button failed with, or a change that failed after this page was left. */
const shownError = computed(() => error.value || (props.status.changeError ?? ''))
const hasCode = computed(() => encryption.value === 'on' && code.value !== '')
/** Another device's code can be entered while waiting for it, and when two devices ended up with different ones. */
const takesCode = computed(() => encryption.value === 'waiting' ||
  (encryption.value === 'on' && props.status.devices.some((device) => device.state === 'otherCode')))
const qr = computed(() => codeShown.value && code.value ? drawQr(SYNC_CODE_PREFIX + code.value) : undefined)

async function loadCode(): Promise<void> {
  code.value = await window.fraitube.getSyncCode() ?? ''
}

/** Does what a button asks for; the buttons wait meanwhile, and an error shows below them. */
async function act(work: () => Promise<unknown>): Promise<boolean> {
  error.value = ''
  working.value = true
  try {
    await work()
    return true
  } catch (cause) {
    // Electron puts its own words in front of the message of a refused request.
    error.value = (cause instanceof Error ? cause.message : String(cause)).replace(/^Error invoking remote method '[^']*': (?:Error: )?/, '')
    return false
  } finally {
    await loadCode().catch(() => undefined)
    working.value = false
  }
}

/** Turns encryption on, goes on without it, or makes a new code. Files that cannot be read stop each, which is then asked about. */
async function change(work: Change, evenUnread = false): Promise<void> {
  let devices: string[] = []
  const done = await act(async () => {
    devices = (await window.fraitube[work](evenUnread)).stoppedBy
  })
  if (devices.length > 0) {
    stopped.value = { work, devices }
    unreadDialog.value?.open()
  } else if (done) {
    codeShown.value = work !== 'syncUnencrypted'
  }
}

function goOnWithoutUnread(): void {
  if (stopped.value) {
    void change(stopped.value.work, true)
  }
}

async function enter(text: string): Promise<void> {
  if (await act(() => window.fraitube.enterSyncCode(text))) {
    typed.value = ''
  }
}

function onScanned(scanned: string): void {
  scanning.value = false
  void enter(scanned)
}

async function copy(): Promise<void> {
  if (await act(() => navigator.clipboard.writeText(code.value))) {
    copied.value = true
    setTimeout(() => {
      copied.value = false
    }, 2000)
  }
}

function askRemove(device: SyncDevice): void {
  removing.value = device
  removeDialog.value?.open()
}

function remove(): void {
  const device = removing.value
  if (device) {
    void act(() => window.fraitube.removeSyncDevice(device.id, device.unread > 0))
  }
}

function nameOf(device: SyncDevice): string {
  return device.name ?? 'Device without a name'
}

// The code can also be set or changed in another window.
watch(() => [props.status.encryption, props.status.lastSyncAt], () => {
  loadCode().catch(() => undefined)
}, { immediate: true })

// The banner leads here with the code open.
watch(() => route.query.part, (part) => {
  codeShown.value ||= part === ENCRYPTION_PART_ID
}, { immediate: true })
</script>

<template>
  <div
    :id="ENCRYPTION_PART_ID"
    class="encryption"
  >
    <h3>Encryption</h3>
    <p
      v-if="status.changing"
      class="changing"
      role="status"
    >
      <BusySpinner />
      Setting up encryption
    </p>
    <template v-if="!status.changing && (encryption === 'ask' || encryption === 'off')">
      <p v-if="encryption === 'ask'">
        Encrypt your sync data? Nothing is sent until you choose. Without encryption, the storage provider can read it.
      </p>
      <p v-else>
        The storage provider can read your sync data. Encrypted, only your devices can.
      </p>
      <div class="row">
        <button
          type="button"
          class="main"
          :disabled="working"
          @click="onDialog?.open()"
        >
          {{ encryption === 'ask' ? 'Encrypt' : 'Turn on' }}
        </button>
        <button
          v-if="encryption === 'ask'"
          type="button"
          :disabled="working"
          @click="change('syncUnencrypted')"
        >
          Sync without encryption
        </button>
      </div>
    </template>

    <template v-if="!status.changing && takesCode">
      <p>
        {{ encryption === 'waiting' ? waitingText(status) : 'Two of your devices use different codes. Enter the code of one on the other.' }}
      </p>
      <form
        class="row"
        @submit.prevent="enter(typed)"
      >
        <input
          v-model="typed"
          type="text"
          aria-label="Sync code"
          placeholder="16 letters and digits"
          maxlength="100"
          autocomplete="off"
          autocapitalize="characters"
          spellcheck="false"
        >
        <button
          type="submit"
          class="main"
          :disabled="working || typed.trim() === ''"
        >
          Use this code
        </button>
        <button
          v-if="canScan"
          type="button"
          :disabled="working"
          @click="scanning = true"
        >
          Scan
        </button>
      </form>
    </template>
    <div
      v-if="!status.changing && encryption === 'waiting'"
      class="row"
    >
      <button
        v-if="status.mayContinue"
        type="button"
        :disabled="working"
        @click="change('syncUnencrypted')"
      >
        Continue without encryption
      </button>
      <button
        type="button"
        :disabled="working"
        @click="newCodeDialog?.open()"
      >
        Make a new code
      </button>
    </div>

    <template v-if="!status.changing && hasCode">
      <p>
        Your sync data is encrypted. Enter this code on your other devices, or scan it with FraiTube on your phone.
      </p>
      <output
        v-if="codeShown"
        class="code"
        aria-label="Sync code"
      >{{ code }}</output>
      <svg
        v-if="qr"
        class="qr"
        role="img"
        aria-label="QR code of the sync code"
        :viewBox="`0 0 ${qr.size} ${qr.size}`"
        shape-rendering="crispEdges"
      >
        <rect
          width="100%"
          height="100%"
          fill="#ffffff"
        />
        <path
          :d="qr.path"
          fill="#000000"
        />
      </svg>
      <div class="row">
        <button
          type="button"
          :aria-expanded="codeShown"
          @click="codeShown = !codeShown"
        >
          {{ codeShown ? 'Hide the code' : 'Show the code' }}
        </button>
        <button
          v-if="codeShown"
          type="button"
          @click="copy"
        >
          {{ copied ? 'Copied' : 'Copy' }}
        </button>
        <button
          type="button"
          :disabled="working"
          @click="newCodeDialog?.open()"
        >
          Make a new code
        </button>
        <button
          type="button"
          :disabled="working"
          @click="offDialog?.open()"
        >
          Turn off
        </button>
      </div>
    </template>
    <p
      v-if="shownError"
      class="error"
      role="alert"
    >
      {{ shownError }}
    </p>

    <template v-if="status.devices.length > 0">
      <h3>Other devices</h3>
      <ul>
        <li
          v-for="device in status.devices"
          :key="device.id"
        >
          <span class="device">
            <span class="name">{{ nameOf(device) }}</span>
            <span class="hint">Last sent {{ timeAgo(device.lastAt, now) }}</span>
            <span
              v-if="deviceNote(device, encryption)"
              class="warning"
            >{{ deviceNote(device, encryption) }}</span>
          </span>
          <button
            v-if="encryption === 'on' || encryption === 'off'"
            type="button"
            :aria-label="`Remove ${nameOf(device)}`"
            :disabled="working || status.running"
            @click="askRemove(device)"
          >
            Remove
          </button>
        </li>
      </ul>
    </template>

    <CodeScanner
      v-if="scanning"
      @code="onScanned"
      @close="scanning = false"
    />
    <ConfirmDialog
      ref="onDialog"
      title="Encrypt the sync data?"
      text="Your other devices stop syncing until you enter the code there. On a device with FraiTube 1.4.0 or older, update FraiTube first. Until then, its changes stay on it."
      confirm-label="Encrypt"
      @confirm="change('encryptSync')"
    />
    <ConfirmDialog
      ref="offDialog"
      title="Turn encryption off?"
      text="The storage provider can then read your sync data. Your other devices stop syncing until you confirm there that they continue without encryption."
      confirm-label="Turn off"
      @confirm="change('syncUnencrypted')"
    />
    <ConfirmDialog
      ref="unreadDialog"
      title="Continue without these files?"
      :text="unreadWarning(stopped?.devices ?? [])"
      confirm-label="Continue without them"
      @confirm="goOnWithoutUnread"
    />
    <ConfirmDialog
      ref="newCodeDialog"
      title="Make a new code?"
      :text="encryption === 'waiting'
        ? 'Do this only when none of your devices shows the code any more. This device then starts again with its own data. Files with the old code stay until you remove their devices from the list.'
        : 'Your other devices stop syncing until you enter the new code on them. If you lost a device, also change the password of your sync place, because the lost device has it too.'"
      confirm-label="Make a new code"
      @confirm="change('newSyncCode')"
    />
    <ConfirmDialog
      ref="removeDialog"
      :title="`Remove ${removing ? nameOf(removing) : 'this device'}?`"
      :text="removing ? removalWarning(removing) : ''"
      confirm-label="Remove"
      @confirm="remove"
    />
  </div>
</template>

<style scoped>
.encryption {
  margin-block: 16px 8px;
  padding-block-start: 8px;
  border-block-start: 1px solid var(--color-border);
}

h3 {
  margin: 8px 0;
  font-size: 1rem;
}

p {
  margin: 0 0 8px;
}

.changing {
  display: flex;
  align-items: center;
  gap: 8px;
}

.row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-block: 8px;
}

input {
  flex: 1 1 220px;
  min-inline-size: 0;
  max-inline-size: 300px;
  font-family: monospace;
}

button,
input {
  padding: 6px 12px;
  border: 1px solid var(--color-border);
  border-radius: 6px;
  background: var(--color-background);
  color: var(--color-text);
  font-size: inherit;
}

button {
  font-family: inherit;
  white-space: nowrap;
  cursor: pointer;
}

button.main {
  border-color: var(--color-accent);
  background: var(--color-accent);
  color: var(--color-on-accent);
}

button:disabled {
  opacity: 0.6;
  cursor: default;
}

.code {
  display: block;
  margin-block: 8px;
  font-family: monospace;
  font-size: 1.3rem;
  user-select: all;
}

.qr {
  display: block;
  inline-size: 200px;
  max-inline-size: 100%;
  border-radius: 6px;
}

ul {
  margin: 0;
  padding: 0;
  list-style: none;
}

li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding-block: 8px;
}

.device {
  display: flex;
  flex-direction: column;
  min-inline-size: 0;
}

.name {
  overflow-wrap: anywhere;
}

.hint {
  opacity: 0.75;
  font-size: 0.9rem;
}

.warning {
  font-size: 0.9rem;
  font-weight: bold;
}

.error {
  color: #ff6b6b;
}
</style>
