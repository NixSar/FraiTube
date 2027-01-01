import { onBeforeUnmount, ref, type Ref } from 'vue'
import type { SyncStatus } from '../../../shared/syncSettings'

/** The sync status, kept in step while the component shows. Undefined until it is known. */
export function useSyncStatus(): Ref<SyncStatus | undefined> {
  const status = ref<SyncStatus>()
  onBeforeUnmount(window.fraitube.onSyncStatusChanged((next) => {
    status.value = next
  }))
  window.fraitube.getSyncStatus().then((first) => {
    status.value ??= first
  }, () => undefined)
  return status
}
