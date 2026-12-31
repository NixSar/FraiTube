import type { WayName } from './wayList'

/** How often a way is tried for a video unless the app says otherwise: once, and once more with a new visitor number. */
export const TRIES_PER_WAY = 2
/** Videos whose refusals are remembered, for a stream refused while it plays. */
const REMEMBERED_VIDEOS = 20

/** Decides which way a video is loaded through, from what YouTube refused so far. */
export interface Failover {
  /** The way requests start with: the one that worked last, or the chosen one. */
  current(): WayName
  /** The way to load this video through now, or undefined once every way has refused it. */
  wayFor(videoId: string): WayName | undefined
  /** YouTube refused the video through this way. */
  refused(videoId: string, way: WayName): void
  /** The video plays through this way, so the next videos start with it. */
  worked(way: WayName): void
  /** Forgets what YouTube refused of a video, which is opened anew. */
  startOver(videoId: string): void
}

/**
 * `chosen` is read at every request; a changed choice is followed at once. `offered` are the ways this app
 * has, in the order they are tried after the chosen one. `tries` names the ways with a number of tries of their own.
 */
export function createFailover(chosen: () => WayName, offered: readonly WayName[], tries: Partial<Record<WayName, number>> = {}): Failover {
  const refusals = new Map<string, Map<WayName, number>>()
  let working: { way: WayName, chosen: WayName } | undefined

  function current(): WayName {
    const choice = chosen()
    if (working?.chosen !== choice) {
      working = undefined
    }
    const way = working?.way ?? choice
    const first = offered[0]
    if (offered.includes(way) || first === undefined) {
      return way
    }
    return first
  }

  return {
    current,
    wayFor(videoId) {
      const counts = refusals.get(videoId)
      const start = current()
      return [start, ...offered.filter((way) => way !== start)].find((way) => (counts?.get(way) ?? 0) < (tries[way] ?? TRIES_PER_WAY))
    },
    refused(videoId, way) {
      const counts = refusals.get(videoId) ?? new Map<WayName, number>()
      counts.set(way, (counts.get(way) ?? 0) + 1)
      refusals.delete(videoId)
      refusals.set(videoId, counts)
      for (const oldest of refusals.keys()) {
        if (refusals.size <= REMEMBERED_VIDEOS) break
        refusals.delete(oldest)
      }
    },
    worked(way) {
      working = { way, chosen: chosen() }
    },
    startOver(videoId) {
      refusals.delete(videoId)
    }
  }
}
