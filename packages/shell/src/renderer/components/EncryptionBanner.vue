<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { encryptionBanner, ENCRYPTION_PART_ID, SYNC_SECTION_ID } from '../../shared/syncEncryption'
import { SyncSettingKey } from '../../shared/syncSettings'
import { useSyncStatus } from '../modules/sync/status'
import { setSetting, settings } from '../settings'

/**
 * The banner above the top bar that asks about the encryption of the sync data: whether to encrypt, for
 * the code of the user's other devices, or whether to go on without encryption. It leads to the Sync
 * settings, where it is explained and done. It also tells when a change was cut off.
 */
const TEXTS = {
  code: 'Your sync data is encrypted. Enter the code to keep syncing.',
  continue: 'Encryption was turned off on another device. Continue without encryption?',
  choose: 'Encrypt your sync data? Nothing is sent until you choose.',
  offer: 'Encrypt your sync data, so the storage provider can no longer read it?',
  unfinished: 'Encryption is not finished yet. FraiTube continues with the next sync.'
}

const router = useRouter()
const status = useSyncStatus()
const error = ref('')
const shown = computed(() => encryptionBanner(
  status.value,
  (settings[SyncSettingKey.mode] ?? 'off') !== 'off',
  settings[SyncSettingKey.encryptAsked] === true
))

async function showSettings(): Promise<void> {
  await router.push({ name: 'settings', query: { section: SYNC_SECTION_ID, part: ENCRYPTION_PART_ID } })
  // For a second press, which changes no address.
  document.getElementById(ENCRYPTION_PART_ID)?.scrollIntoView({ block: 'start' })
}

function notNow(): void {
  setSetting(SyncSettingKey.encryptAsked, true).catch((cause: unknown) => {
    error.value = cause instanceof Error ? cause.message : String(cause)
  })
}
</script>

<template>
  <div
    v-if="shown"
    class="encryption-banner"
    role="status"
  >
    <span class="text">{{ TEXTS[shown] }}</span>
    <button
      v-if="shown !== 'unfinished'"
      type="button"
      class="main"
      @click="showSettings"
    >
      {{ shown === 'code' ? 'Enter the code' : 'Choose' }}
    </button>
    <button
      v-if="shown === 'offer'"
      type="button"
      @click="notNow"
    >
      Not now
    </button>
    <span
      v-if="error"
      class="note"
    >{{ error }}</span>
  </div>
</template>

<style scoped>
.encryption-banner {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 16px;
  padding: 6px 16px;
  background: var(--color-accent);
  color: var(--color-on-accent);
}

.text {
  font-weight: bold;
}

button {
  padding: 4px 12px;
  border: 1px solid var(--color-on-accent);
  border-radius: 6px;
  background: transparent;
  color: inherit;
  font: inherit;
  cursor: pointer;
}

.main {
  background: var(--color-on-accent);
  color: var(--color-accent);
}

.note {
  font-style: italic;
}

@media (width < 600px) {
  .encryption-banner {
    padding: 6px 8px;
    font-size: 14px;
  }
}
</style>
