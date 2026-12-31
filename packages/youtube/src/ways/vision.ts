import { captionFetcher, loadOpenCaptions, readCaptionTracks } from '../captions'
import { createVisitorClient } from '../innertube'
import type { YtConfig } from '../page'
import { PageRefused } from '../pageLoader'
import { readDetails, readPlayback, requestWatchData, type RawPlayerResponse } from '../playerResponse'
import type { RawFormat } from '../types'
import { VISION_CLIENT, VISION_HEADERS } from '../visionPro'
import { createVisitor, visitorHeader } from '../visitor'
import { createVisitorKeeper, type VisitorOptions } from '../visitorRule'
import type { Connection, LoadedVideo, VideoEvents, Way } from '../way'

const API = 'https://www.youtube.com/youtubei/v1'
/** The status a video server refuses a visitor's files with. */
const FORBIDDEN = 403

interface VisitorAnswer {
  responseContext?: { visitorData?: string }
}

/** The formats that can be read: whole files with a list of their pieces, or a live stream's. */
function readableFormats(formats: readonly RawFormat[], isLive: boolean): RawFormat[] {
  return formats.filter((format) => typeof format['url'] === 'string' && (isLive || format['initRange'] && format['indexRange']))
}

function noToken(): never {
  throw new Error('Videos come without a playback token this way')
}

/**
 * Videos as YouTube's app on an Apple Vision Pro gets them: as plain files, without a web page or a
 * playback token. Everything else comes from www.youtube.com, as the same visitor.
 */
export function createVisionWay(connection: Connection, numbers: VisitorOptions): Way {
  const { userAgent } = connection
  /** True once the video servers gave the visitor in use the middle of a file. */
  let served = false

  async function ask<Answer extends VisitorAnswer>(path: string, body: Record<string, unknown>): Promise<Answer> {
    const { number } = visitor
    const response = await connection.fetch(`${API}/${path}?prettyPrint=false`, {
      method: 'POST',
      headers: { ...VISION_HEADERS, 'user-agent': userAgent, ...visitorHeader(number) },
      body: JSON.stringify({ context: { client: { ...VISION_CLIENT, ...(number && { visitorData: number }) } }, ...body })
    })
    if (!response.ok) {
      const message = `The ${path} request failed with status ${response.status}`
      throw response.status < 500 ? new PageRefused(message) : new Error(message)
    }
    return response.json() as Promise<Answer>
  }

  /** The visitor number an answer names, as a page's settings name it. */
  function settingsOf(answer: VisitorAnswer): YtConfig {
    return { INNERTUBE_CONTEXT: { client: { visitorData: answer.responseContext?.visitorData } } }
  }

  const visitor = createVisitor(async () => settingsOf(await ask('visitor_id', {})), true)
  const keeper = createVisitorKeeper(numbers, () => {
    visitor.forget()
    served = false
  })
  const innertube = createVisitorClient(connection.fetch, userAgent, visitor)

  /**
   * The video servers refuse some visitors everything past a file's first minute. It shows at once in
   * the middle of a file, so a new visitor's first video asks there before it plays.
   */
  async function checkServed(formats: readonly RawFormat[]): Promise<void> {
    const smallest = formats.filter((format) => Number(format['contentLength']) > 0)
      .sort((a, b) => Number(a['contentLength']) - Number(b['contentLength']))[0]
    if (served || !smallest) {
      return
    }
    const middle = Math.floor(Number(smallest['contentLength']) / 2)
    const url = new URL(String(smallest['url']))
    url.searchParams.set('range', `${middle}-${middle}`)
    const response = await connection.fetch(url.toString())
    await response.body?.cancel()
    if (response.status === FORBIDDEN) {
      throw new PageRefused('its video files')
    }
    served = response.ok
  }

  async function loadVideo(videoId: string, events: VideoEvents): Promise<LoadedVideo> {
    keeper.videoStarts()
    const { session } = await innertube()
    const [response, watchData] = await Promise.all([
      ask<RawPlayerResponse & VisitorAnswer>('player', { videoId, contentCheckOk: true, racyCheckOk: true }),
      requestWatchData(session, videoId)
    ])
    if (visitor.number === undefined) {
      visitor.meet(settingsOf(response))
    }
    events.onWatchData(session, watchData)
    if (response.videoDetails) {
      events.onDetails?.(readDetails(videoId, response, watchData))
    }

    const tracks = readCaptionTracks(response.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? [], VISION_CLIENT.clientName)
    const playback = readPlayback(videoId, response, watchData, tracks)
    const formats = readableFormats(response.streamingData?.adaptiveFormats ?? [], playback.isLive)
    if (playback.status === 'OK' && formats.length > 0) {
      await checkServed(formats)
      playback.files = { formats }
    }

    return {
      playback,
      refreshPoToken: async () => noToken(),
      reloadStreaming: async () => noToken(),
      async getCaptions(trackId) {
        const track = tracks.find((caption) => caption.id === trackId)
        if (!track) {
          throw new Error('This subtitle track is not available')
        }
        return loadOpenCaptions(captionFetcher(connection.fetch, userAgent), track.url)
      }
    }
  }

  return { innertube, loadVideo, visitorRefused: () => keeper.refused() }
}
