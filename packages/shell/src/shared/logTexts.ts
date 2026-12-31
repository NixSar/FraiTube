import { streamsOf, type VideoPlayback } from '@fraitube/youtube/types'
import type { SyncStatus } from './syncSettings'

/** What YouTube answered for a video, as the verbose log tells it. */
export function playbackOutcome(playback: VideoPlayback): string {
  const reason = playback.reason ? ` (${playback.reason})` : ''
  return `status ${playback.status}${reason}, ${streamsOf(playback) ? 'streams given' : 'no streams'}${playback.isLive ? ', live' : ''}`
}

/** How a sync ended, as the verbose log tells it. */
export function syncOutcome(status: SyncStatus): string {
  const counts = `sent ${status.sent}, received ${status.received}, ${status.computers} computers, ${status.unreadable} unreadable files`
  return status.lastError ? `Sync through ${status.mode} failed: ${status.lastError}` : `Sync through ${status.mode} done: ${counts}`
}
