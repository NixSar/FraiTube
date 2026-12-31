const REMEMBERED_VIDEOS = 20

/** Keeps a video's entry as the newest one, and drops the oldest beyond REMEMBERED_VIDEOS. */
export function remember<T>(videos: Map<string, T>, videoId: string, entry: T): void {
  videos.delete(videoId)
  videos.set(videoId, entry)
  for (const oldest of videos.keys()) {
    if (videos.size <= REMEMBERED_VIDEOS) break
    videos.delete(oldest)
  }
}
