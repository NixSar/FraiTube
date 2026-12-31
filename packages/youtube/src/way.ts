import type { Innertube, Session } from 'youtubei.js'
import type { PhoneScreen } from './mobileSite'
import type { CaptionCue, MintPoToken, StreamingReload, VideoDetails, VideoPlayback } from './types'

export type FetchFunction = typeof fetch

/** How a phone's browser visits a site: with cookies, and with the phone's own screen. */
export interface PhoneVisits {
  /** A fetch for one video, which names the phone's browser and shares its cookies with the other videos. */
  openVisit(): FetchFunction
  /** Drops the cookies, so the next video comes as a new visitor. */
  forgetVisitor(): void
  screen: PhoneScreen
}

/** What an app gives a way to reach YouTube with. */
export interface Connection {
  userAgent: string
  /** Makes the way's requests outside a visit, those for the video streams among them. */
  fetch: FetchFunction
  /** For a site, whose videos need a playback token. */
  mintPoToken?: MintPoToken
  /** For a site that is visited as a phone's browser. */
  visits?: PhoneVisits
}

/** What a way tells about a video while it loads. */
export interface VideoEvents {
  /** The video's details, once its watch page is read and before it can play. */
  onDetails?: (details: VideoDetails) => void
  /** The video's watch data and the session its comments are asked with. Undefined data means YouTube gave none. */
  onWatchData: (session: Session, watchData: unknown) => void
}

/** A video as one way loaded it. Whatever it still needs is asked for in the same way. */
export interface LoadedVideo {
  playback: VideoPlayback
  /** Mints a fresh token in place of a rejected one. */
  refreshPoToken(): Promise<string>
  /** Fresh streaming data, when the SABR server asks for it. */
  reloadStreaming(reloadToken?: string): Promise<StreamingReload>
  getCaptions(trackId: string): Promise<CaptionCue[]>
}

/** One way of reaching YouTube. Every way has the same functions, so the apps can change between them. */
export interface Way {
  /** The client that searches, channels and playlists are asked with. */
  innertube(): Promise<Innertube>
  loadVideo(videoId: string, events: VideoEvents): Promise<LoadedVideo>
  /** YouTube refused the visitor: the next video comes as a new one. */
  visitorRefused(): void
}
