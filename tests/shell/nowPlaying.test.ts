import { afterEach, describe, expect, it, vi } from 'vitest'
import type { VideoDetails, VideoPlayback } from '../../packages/youtube/src/types'
import { queue } from '../../packages/shell/src/renderer/modules/playlists/queue'
import {
  canGoBackFromPip,
  closeVideo,
  controls,
  details,
  HAND_OFF_LIMIT_MS,
  handingOff,
  handOffToPip,
  handOverNow,
  historyVideoOf,
  inSmallPlayer,
  isMarkedShort,
  takingOver,
  loadingVideo,
  markShort,
  markTroubled,
  openVideo,
  placeAfterLeaving,
  playback,
  playbackError,
  reloadVideo,
  returnFromPip,
  startSeconds,
  startAudioTrack,
  startSubtitles,
  videoSteps
} from '../../packages/shell/src/renderer/modules/watch/nowPlaying'

function video(videoId: string): VideoPlayback {
  return { videoId } as VideoPlayback
}

function stubBridge(
  getPlayback: (videoId: string) => Promise<VideoPlayback>,
  getVideoDetails: (videoId: string) => Promise<VideoDetails> = () => new Promise(() => undefined)
): { closePip: ReturnType<typeof vi.fn> } {
  const closePip = vi.fn()
  vi.stubGlobal('window', { fraitube: { getPlayback, getVideoDetails, closePip } })
  return { closePip }
}

afterEach(() => {
  closeVideo()
  controls.value = undefined
  vi.unstubAllGlobals()
})

describe('a video opened as a short', () => {
  function playing(videoId: string): VideoPlayback {
    return { videoId, title: 'A short', channelId: 'UCabcdefghijklmnopqrstuv', author: 'A channel', about: { channelIcon: '' }, durationSeconds: 42 } as VideoPlayback
  }

  it('is saved with the short mark by the player when it starts', () => {
    expect(historyVideoOf(playing('shortaaaaa1'))?.short).toBeUndefined()
    stubBridge(() => new Promise(() => undefined))
    const recordHistory = vi.fn(() => Promise.resolve())
    Object.assign(window.fraitube, { recordHistory })
    markShort('shortaaaaa1')
    expect(recordHistory).not.toHaveBeenCalled()
    expect(isMarkedShort('shortaaaaa1')).toBe(true)
    expect(historyVideoOf(playing('shortaaaaa1'))).toEqual({
      videoId: 'shortaaaaa1',
      title: 'A short',
      channelId: 'UCabcdefghijklmnopqrstuv',
      channelName: 'A channel',
      channelAvatar: '',
      durationSeconds: 42,
      short: true
    })
  })

  it('is saved again with the mark at once when it is already playing, and only once', async () => {
    stubBridge((videoId) => Promise.resolve(playing(videoId)))
    const recordHistory = vi.fn(() => Promise.resolve())
    Object.assign(window.fraitube, { recordHistory })
    await openVideo('shortaaaaa2')
    expect(playback.value?.videoId).toBe('shortaaaaa2')
    markShort('shortaaaaa2')
    expect(recordHistory).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ videoId: 'shortaaaaa2', short: true }))
    markShort('shortaaaaa2')
    expect(recordHistory).toHaveBeenCalledTimes(1)
  })
})

describe('a video to save', () => {
  const played = { videoId: 'normalaaaa1', status: 'OK', title: 'A video', channelId: 'UCabcdefghijklmnopqrstuv', author: 'A channel', about: { channelIcon: '' }, durationSeconds: 60 } as VideoPlayback

  /** YouTube's bot check: the answer names no title, channel or length. */
  function refused(videoId: string): VideoPlayback {
    return { ...played, videoId, status: 'LOGIN_REQUIRED', title: '', channelId: '', author: '', durationSeconds: 0 }
  }

  it('has its title, channel and length', () => {
    expect(historyVideoOf(played)).toEqual({
      videoId: 'normalaaaa1',
      title: 'A video',
      channelId: 'UCabcdefghijklmnopqrstuv',
      channelName: 'A channel',
      channelAvatar: '',
      durationSeconds: 60
    })
  })

  it('is none while YouTube refuses the video and sends no title', () => {
    expect(historyVideoOf(refused('refusedaaa1'))).toBeUndefined()
  })

  it('is given for a video that cannot play but has a title', () => {
    expect(historyVideoOf({ ...played, status: 'UNPLAYABLE' })).toMatchObject({ title: 'A video', channelName: 'A channel' })
  })

  it('is not written to the history when a refused video is opened as a short', async () => {
    stubBridge((videoId) => Promise.resolve(refused(videoId)))
    const recordHistory = vi.fn(() => Promise.resolve())
    Object.assign(window.fraitube, { recordHistory })
    await openVideo('refusedaaa2')
    markShort('refusedaaa2')
    expect(playback.value?.videoId).toBe('refusedaaa2')
    expect(recordHistory).not.toHaveBeenCalled()
  })
})

describe('leaving the watch page', () => {
  it('sends the video to the PiP window while the PiP setting is on, and closes it while it is off', () => {
    expect(placeAfterLeaving(true, true)).toBe('pip')
    expect(placeAfterLeaving(false, true)).toBe('closed')
  })

  it('closes a video that cannot play or has ended, whatever the PiP setting', () => {
    expect(placeAfterLeaving(true, false)).toBe('closed')
    expect(placeAfterLeaving(false, false)).toBe('closed')
  })
})

describe('leaving the watch page on a phone', () => {
  it('keeps a playing video in the small player and closes a paused one, whatever the PiP setting', () => {
    for (const pipOnLeave of [true, false]) {
      expect(placeAfterLeaving(pipOnLeave, true, { playing: true })).toBe('small')
      expect(placeAfterLeaving(pipOnLeave, true, { playing: false })).toBe('closed')
    }
  })

  it('closes a video that cannot play or has ended', () => {
    expect(placeAfterLeaving(true, false, { playing: true })).toBe('closed')
  })

  it('ends the small player when its video closes or another one opens, and keeps the video for its own page', async () => {
    const getPlayback = vi.fn((videoId: string) => Promise.resolve(video(videoId)))
    stubBridge(getPlayback)
    await openVideo('aaaaaaaaaaa')
    inSmallPlayer.value = true
    await openVideo('aaaaaaaaaaa')
    expect(getPlayback).toHaveBeenCalledTimes(1)
    expect(playback.value?.videoId).toBe('aaaaaaaaaaa')
    await openVideo('bbbbbbbbbbb')
    expect(inSmallPlayer.value).toBe(false)
    inSmallPlayer.value = true
    closeVideo()
    expect(inSmallPlayer.value).toBe(false)
  })
})

describe('the PiP button', () => {
  it('goes back only to a page that is not another video', () => {
    const routeName = (path: string): string => (path.startsWith('/watch/') ? 'watch' : 'subscriptions')
    expect(canGoBackFromPip('/subscriptions', routeName)).toBe(true)
    expect(canGoBackFromPip('/watch/bbbbbbbbbbb', routeName)).toBe(false)
    expect(canGoBackFromPip(null, routeName)).toBe(false)
    expect(canGoBackFromPip(undefined, routeName)).toBe(false)
  })
})

describe('the Previous and Next buttons on a phone\'s video', () => {
  const routeName = (path: string): string => (path.startsWith('/watch/') ? 'watch' : 'subscriptions')

  it('lead back only when the page before is a video', () => {
    expect(videoSteps('/watch/bbbbbbbbbbb', routeName, undefined).previous).toBe(true)
    expect(videoSteps('/subscriptions', routeName, undefined).previous).toBe(false)
    expect(videoSteps(null, routeName, undefined).previous).toBe(false)
    expect(videoSteps(undefined, routeName, undefined).previous).toBe(false)
  })

  it('lead to YouTube\'s next video only when YouTube lists one', () => {
    expect(videoSteps(null, routeName, 'ccccccccccc').next).toBe('ccccccccccc')
    expect(videoSteps(null, routeName, undefined).next).toBeUndefined()
  })
})

describe('handing a video to the PiP window', () => {
  it('opens the PiP window at the exact second with the subtitle track and language, and keeps the video playing here', async () => {
    stubBridge((videoId) => Promise.resolve(video(videoId)))
    const openPip = vi.fn()
    Object.assign(window.fraitube, { openPip })
    await openVideo('aaaaaaaaaaa')
    controls.value = { seekTo: vi.fn(), pause: vi.fn(), isPlaying: () => true, currentTime: 347, playheadSeconds: () => 347.141, takeOver: vi.fn(), hasEnded: () => false, canMoveToPip: () => true, subtitleTrackId: () => 'a.en', audioTrackId: () => 'de.3' }
    expect(handOffToPip()).toBe(true)
    expect(openPip).toHaveBeenCalledExactlyOnceWith('aaaaaaaaaaa', 347.141, 'a.en', undefined, 'de.3')
    expect(handingOff.value).toBe(true)
    expect(playback.value?.videoId).toBe('aaaaaaaaaaa')
  })

  it('passes the playlist the video plays through to the PiP window', async () => {
    stubBridge((videoId) => Promise.resolve(video(videoId)))
    const openPip = vi.fn()
    Object.assign(window.fraitube, { openPip })
    await openVideo('aaaaaaaaaaa')
    controls.value = { seekTo: vi.fn(), pause: vi.fn(), isPlaying: () => true, currentTime: 12, playheadSeconds: () => 12.5, takeOver: vi.fn(), hasEnded: () => false, canMoveToPip: () => true, subtitleTrackId: () => '', audioTrackId: () => '' }
    queue.value = { playlistId: 'PLabcdefghijklmnopqrstuvwxyz012345', title: 'Lectures', videos: [], loading: false, error: '' }
    try {
      expect(handOffToPip()).toBe(true)
      expect(openPip).toHaveBeenCalledExactlyOnceWith('aaaaaaaaaaa', 12.5, '', 'PLabcdefghijklmnopqrstuvwxyz012345', '')
    } finally {
      queue.value = undefined
    }
  })

  it('stops the video here after 15 seconds when the PiP window never takes over', async () => {
    stubBridge((videoId) => Promise.resolve(video(videoId)))
    Object.assign(window.fraitube, { openPip: vi.fn() })
    await openVideo('aaaaaaaaaaa')
    controls.value = { seekTo: vi.fn(), pause: vi.fn(), isPlaying: () => true, currentTime: 10, playheadSeconds: () => 10, takeOver: vi.fn(), hasEnded: () => false, canMoveToPip: () => true, subtitleTrackId: () => '', audioTrackId: () => '' }
    vi.useFakeTimers()
    try {
      handOffToPip()
      vi.advanceTimersByTime(HAND_OFF_LIMIT_MS - 1)
      expect(playback.value).toBeDefined()
      vi.advanceTimersByTime(1)
      expect(playback.value).toBeUndefined()
    } finally {
      vi.useRealTimers()
    }
  })

  it('does nothing without a video', () => {
    expect(handOffToPip()).toBe(false)
    expect(handingOff.value).toBe(false)
  })

  it('stops the video playing on out of sight and gives its exact second once PiP takes over', async () => {
    stubBridge((videoId) => Promise.resolve(video(videoId)))
    await openVideo('aaaaaaaaaaa')
    controls.value = { seekTo: vi.fn(), pause: vi.fn(), isPlaying: () => true, currentTime: 347, playheadSeconds: () => 347.141, takeOver: vi.fn(), hasEnded: () => false, canMoveToPip: () => true, subtitleTrackId: () => '', audioTrackId: () => '' }
    handingOff.value = true
    expect(playback.value).toBeDefined()
    expect(handOverNow()).toEqual({ seconds: 347.141, paused: false })
    expect(playback.value).toBeUndefined()
    expect(handingOff.value).toBe(false)
  })

  it('hands a paused video over as paused', async () => {
    stubBridge((videoId) => Promise.resolve(video(videoId)))
    Object.assign(window.fraitube, { openPip: vi.fn() })
    await openVideo('aaaaaaaaaaa')
    controls.value = { seekTo: vi.fn(), pause: vi.fn(), isPlaying: () => false, currentTime: 720, playheadSeconds: () => 720, takeOver: vi.fn(), hasEnded: () => false, canMoveToPip: () => true, subtitleTrackId: () => '', audioTrackId: () => '' }
    expect(handOffToPip()).toBe(true)
    expect(handOverNow()).toEqual({ seconds: 720, paused: true })
  })

  it('stops the hidden video at once when the PiP window closes before taking over, with no later stop left waiting', async () => {
    stubBridge((videoId) => Promise.resolve(video(videoId)))
    Object.assign(window.fraitube, { openPip: vi.fn() })
    await openVideo('aaaaaaaaaaa')
    controls.value = { seekTo: vi.fn(), pause: vi.fn(), isPlaying: () => true, currentTime: 10, playheadSeconds: () => 10, takeOver: vi.fn(), hasEnded: () => false, canMoveToPip: () => true, subtitleTrackId: () => '', audioTrackId: () => '' }
    vi.useFakeTimers()
    try {
      handOffToPip()
      // The main process asks for the hand-over when the PiP window closes.
      handOverNow()
      expect(playback.value).toBeUndefined()
      await openVideo('bbbbbbbbbbb')
      vi.advanceTimersByTime(HAND_OFF_LIMIT_MS)
      expect(playback.value?.videoId).toBe('bbbbbbbbbbb')
    } finally {
      vi.useRealTimers()
    }
  })

  it('gives nothing when no video is being handed over', async () => {
    stubBridge((videoId) => Promise.resolve(video(videoId)))
    await openVideo('aaaaaaaaaaa')
    controls.value = { seekTo: vi.fn(), pause: vi.fn(), isPlaying: () => true, currentTime: 10, playheadSeconds: () => 10, takeOver: vi.fn(), hasEnded: () => false, canMoveToPip: () => true, subtitleTrackId: () => '', audioTrackId: () => '' }
    expect(handOverNow()).toBeUndefined()
    expect(playback.value?.videoId).toBe('aaaaaaaaaaa')
  })

  it('stops handing over when a watch page opens a video, and stops waiting when the video closes', async () => {
    stubBridge((videoId) => Promise.resolve(video(videoId)))
    handingOff.value = true
    await openVideo('aaaaaaaaaaa')
    expect(handingOff.value).toBe(false)
    takingOver.value = true
    closeVideo()
    expect(takingOver.value).toBe(false)
  })
})

describe('a video coming back from the PiP window', () => {
  it('opens its watch page at the PiP second with its subtitles, and leaves the PiP window playing until it takes over', async () => {
    const { closePip } = stubBridge((videoId) => Promise.resolve(video(videoId)))
    expect(returnFromPip('aaaaaaaaaaa', 347.9, 'a.en')).toEqual({ t: '347', cc: 'a.en' })
    expect(takingOver.value).toBe(true)
    await openVideo('aaaaaaaaaaa', 347, 'a.en')
    expect(closePip).not.toHaveBeenCalled()
    expect(takingOver.value).toBe(true)
    expect(playback.value?.videoId).toBe('aaaaaaaaaaa')
  })

  it('leaves the subtitles to the settings when the PiP window passed none', () => {
    stubBridge((videoId) => Promise.resolve(video(videoId)))
    expect(returnFromPip('aaaaaaaaaaa', 12, undefined)).toEqual({ t: '12' })
    expect(returnFromPip('aaaaaaaaaaa', 12, '')).toEqual({ t: '12', cc: '' })
  })

  it('brings its language back to the watch page', () => {
    stubBridge((videoId) => Promise.resolve(video(videoId)))
    expect(returnFromPip('aaaaaaaaaaa', 12, '', 'de.3')).toEqual({ t: '12', cc: '', audio: 'de.3' })
  })

  it('closes the PiP window and stops waiting when another video opens instead', async () => {
    const { closePip } = stubBridge((videoId) => Promise.resolve(video(videoId)))
    returnFromPip('aaaaaaaaaaa', 347, 'a.en')
    await openVideo('bbbbbbbbbbb')
    expect(closePip).toHaveBeenCalledTimes(1)
    expect(takingOver.value).toBe(false)
  })

  it('carries on where it is when the video is still playing here', async () => {
    const { closePip } = stubBridge((videoId) => Promise.resolve(video(videoId)))
    await openVideo('aaaaaaaaaaa')
    const seekTo = vi.fn()
    controls.value = { seekTo, pause: vi.fn(), isPlaying: () => true, currentTime: 349, playheadSeconds: () => 349, takeOver: vi.fn(), hasEnded: () => false, canMoveToPip: () => true, subtitleTrackId: () => '', audioTrackId: () => '' }
    handingOff.value = true
    expect(returnFromPip('aaaaaaaaaaa', 347, 'a.en')).toEqual({})
    expect(takingOver.value).toBe(false)
    await openVideo('aaaaaaaaaaa')
    expect(seekTo).not.toHaveBeenCalled()
    expect(handingOff.value).toBe(false)
    expect(closePip).toHaveBeenCalledTimes(2)
  })
})

describe('openVideo', () => {
  it('loads the video and closes the PiP window', async () => {
    const { closePip } = stubBridge((videoId) => Promise.resolve(video(videoId)))
    await openVideo('aaaaaaaaaaa')
    expect(playback.value?.videoId).toBe('aaaaaaaaaaa')
    expect(loadingVideo.value).toBe(false)
    expect(closePip).toHaveBeenCalledTimes(1)
  })

  it('starts a video at the given second', async () => {
    stubBridge((videoId) => Promise.resolve(video(videoId)))
    await openVideo('aaaaaaaaaaa', 347)
    expect(startSeconds.value).toBe(347)
    await openVideo('bbbbbbbbbbb')
    expect(startSeconds.value).toBeUndefined()
  })

  it('starts a video back from PiP with its subtitle track, and forgets it when the video closes', async () => {
    stubBridge((videoId) => Promise.resolve(video(videoId)))
    await openVideo('aaaaaaaaaaa', 347, 'a.en')
    expect(startSubtitles.value).toBe('a.en')
    await openVideo('bbbbbbbbbbb', 10, '')
    expect(startSubtitles.value).toBe('')
    closeVideo()
    expect(startSubtitles.value).toBeUndefined()
  })

  it('starts a video back from PiP in its language, and the next video in its own', async () => {
    stubBridge((videoId) => Promise.resolve(video(videoId)))
    await openVideo('aaaaaaaaaaa', 347, 'a.en', 'de.3')
    expect(startAudioTrack.value).toBe('de.3')
    await openVideo('bbbbbbbbbbb')
    expect(startAudioTrack.value).toBeUndefined()
    await openVideo('aaaaaaaaaaa', 347, 'a.en', 'de.3')
    closeVideo()
    expect(startAudioTrack.value).toBeUndefined()
  })

  it('keeps the video playing when its own watch page opens again, moving to a given second', async () => {
    const getPlayback = vi.fn((videoId: string) => Promise.resolve(video(videoId)))
    stubBridge(getPlayback)
    await openVideo('aaaaaaaaaaa')
    const playing = playback.value
    const seekTo = vi.fn()
    controls.value = { seekTo, pause: vi.fn(), isPlaying: () => true, currentTime: 0, playheadSeconds: () => 0, takeOver: vi.fn(), hasEnded: () => false, canMoveToPip: () => true, subtitleTrackId: () => '', audioTrackId: () => '' }
    await openVideo('aaaaaaaaaaa')
    await openVideo('aaaaaaaaaaa', 120)
    expect(playback.value).toBe(playing)
    expect(getPlayback).toHaveBeenCalledTimes(1)
    expect(seekTo).toHaveBeenCalledExactlyOnceWith(120)
  })

  it('replaces the video with another one, closing the old one while the new one loads', async () => {
    let finish: (value: VideoPlayback) => void = () => undefined
    stubBridge((videoId) => (videoId === 'aaaaaaaaaaa' ? Promise.resolve(video(videoId)) : new Promise((resolve) => { finish = resolve })))
    await openVideo('aaaaaaaaaaa')
    const loading = openVideo('bbbbbbbbbbb')
    expect(playback.value).toBeUndefined()
    expect(loadingVideo.value).toBe(true)
    finish(video('bbbbbbbbbbb'))
    await loading
    expect(playback.value?.videoId).toBe('bbbbbbbbbbb')
  })

  it('shows the video\'s details while the video is still loading', async () => {
    let finish: (value: VideoPlayback) => void = () => undefined
    const shown = { videoId: 'aaaaaaaaaaa', title: 'Early' } as VideoDetails
    stubBridge(() => new Promise((resolve) => { finish = resolve }), () => Promise.resolve(shown))
    const loading = openVideo('aaaaaaaaaaa')
    await Promise.resolve()
    expect(details.value).toBe(shown)
    expect(playback.value).toBeUndefined()
    finish({ videoId: 'aaaaaaaaaaa', title: 'Early' } as VideoPlayback)
    await loading
    expect(details.value).toBe(shown)
    expect(playback.value?.videoId).toBe('aaaaaaaaaaa')
  })

  it('takes the details from the playback when they did not come first, and forgets them when the video closes', async () => {
    stubBridge((videoId) => Promise.resolve({ ...video(videoId), title: 'From playback', sabr: {} } as VideoPlayback), () => Promise.reject(new Error('offline')))
    await openVideo('aaaaaaaaaaa')
    expect(details.value?.title).toBe('From playback')
    expect(details.value).not.toHaveProperty('sabr')
    closeVideo()
    expect(details.value).toBeUndefined()
  })

  it('drops details that arrive after another video was opened', async () => {
    let giveOld: (value: VideoDetails) => void = () => undefined
    stubBridge(
      () => new Promise(() => undefined),
      (videoId) => (videoId === 'aaaaaaaaaaa' ? new Promise((resolve) => { giveOld = resolve }) : new Promise(() => undefined))
    )
    void openVideo('aaaaaaaaaaa')
    void openVideo('bbbbbbbbbbb')
    giveOld({ videoId: 'aaaaaaaaaaa' } as VideoDetails)
    await Promise.resolve()
    await Promise.resolve()
    expect(details.value).toBeUndefined()
  })

  it('drops a video that finishes loading after it was closed', async () => {
    let finish: (value: VideoPlayback) => void = () => undefined
    stubBridge(() => new Promise((resolve) => { finish = resolve }))
    const loading = openVideo('aaaaaaaaaaa')
    closeVideo()
    finish(video('aaaaaaaaaaa'))
    await loading
    expect(playback.value).toBeUndefined()
    expect(loadingVideo.value).toBe(false)
  })
})

describe('a video that waited long for data', () => {
  it('opens with fresh playback data the next time, while other videos use the kept data', async () => {
    const getPlayback = vi.fn((videoId: string) => Promise.resolve(video(videoId)))
    stubBridge(getPlayback)
    markTroubled('troubledaa1', true)
    await openVideo('troubledaa1')
    expect(getPlayback).toHaveBeenLastCalledWith('troubledaa1', true)
    await openVideo('bbbbbbbbbbb')
    expect(getPlayback).toHaveBeenLastCalledWith('bbbbbbbbbbb', false)
    markTroubled('troubledaa1', false)
  })

  it('uses the kept data again once it has played', async () => {
    const getPlayback = vi.fn((videoId: string) => Promise.resolve(video(videoId)))
    stubBridge(getPlayback)
    markTroubled('troubledaa2', true)
    markTroubled('troubledaa2', false)
    await openVideo('troubledaa2')
    expect(getPlayback).toHaveBeenLastCalledWith('troubledaa2', false)
  })
})

describe('reloadVideo', () => {
  it('loads the video afresh at the second it reached with its subtitle track and language, keeping its details', async () => {
    const getPlayback = vi.fn((videoId: string) => Promise.resolve(video(videoId)))
    stubBridge(getPlayback)
    await openVideo('aaaaaaaaaaa')
    const shown = details.value
    controls.value = { seekTo: vi.fn(), pause: vi.fn(), isPlaying: () => true, currentTime: 1309, playheadSeconds: () => 1309.4, takeOver: vi.fn(), hasEnded: () => false, canMoveToPip: () => true, subtitleTrackId: () => 'a.en', audioTrackId: () => 'de.3' }
    const first = playback.value
    const reloading = reloadVideo()
    expect(playback.value).toBeUndefined()
    expect(loadingVideo.value).toBe(true)
    expect(details.value).toBe(shown)
    await reloading
    expect(getPlayback).toHaveBeenLastCalledWith('aaaaaaaaaaa', true)
    expect(playback.value?.videoId).toBe('aaaaaaaaaaa')
    expect(playback.value).not.toBe(first)
    expect(startSeconds.value).toBe(1309.4)
    expect(startSubtitles.value).toBe('a.en')
    expect(startAudioTrack.value).toBe('de.3')
    expect(loadingVideo.value).toBe(false)
  })

  it('starts a video that has ended from the beginning', async () => {
    stubBridge((videoId) => Promise.resolve(video(videoId)))
    await openVideo('aaaaaaaaaaa')
    controls.value = { seekTo: vi.fn(), pause: vi.fn(), isPlaying: () => false, currentTime: 600, playheadSeconds: () => 600, takeOver: vi.fn(), hasEnded: () => true, canMoveToPip: () => false, subtitleTrackId: () => '', audioTrackId: () => '' }
    await reloadVideo()
    expect(startSeconds.value).toBe(0)
  })

  it('loads a video on a later try when its data request failed at first', async () => {
    vi.useFakeTimers()
    try {
      const getPlayback = vi.fn((videoId: string) => Promise.resolve(video(videoId)))
      getPlayback.mockRejectedValueOnce(new Error('net::ERR_CONNECTION_CLOSED'))
      stubBridge(getPlayback)
      const opened = openVideo('aaaaaaaaaaa')
      await vi.advanceTimersByTimeAsync(1000)
      await opened
      expect(getPlayback).toHaveBeenCalledTimes(2)
      expect(playback.value?.videoId).toBe('aaaaaaaaaaa')
      expect(playbackError.value).toBe('')
    } finally {
      vi.useRealTimers()
    }
  })

  /** Opens a video whose data request fails every time, and waits until its three tries are over. */
  async function openFailing(getPlayback: (videoId: string) => Promise<VideoPlayback>, getVideoDetails?: (videoId: string) => Promise<VideoDetails>): Promise<void> {
    vi.useFakeTimers()
    try {
      stubBridge(getPlayback, getVideoDetails)
      const opened = openVideo('aaaaaaaaaaa', 30)
      await vi.advanceTimersByTimeAsync(3000)
      await opened
    } finally {
      vi.useRealTimers()
    }
  }

  it('says that a video could not be loaded after three failed tries, and keeps the loading sign until then', async () => {
    const getPlayback = vi.fn((): Promise<VideoPlayback> => Promise.reject(new Error("Error invoking remote method 'youtube:playback': Error: net::ERR_CONNECTION_CLOSED")))
    await openFailing(getPlayback)
    expect(getPlayback).toHaveBeenCalledTimes(3)
    expect(playback.value).toBeUndefined()
    expect(playbackError.value).toBe('The video could not be loaded')
    expect(loadingVideo.value).toBe(false)
  })

  it('tries again a video that could not be loaded, also one whose details never came', async () => {
    const getPlayback = vi.fn((videoId: string): Promise<VideoPlayback> => Promise.reject(new Error(`${videoId} unavailable`)))
    await openFailing(getPlayback, () => Promise.reject(new Error('closed')))
    expect(details.value).toBeUndefined()
    getPlayback.mockImplementation((videoId: string) => Promise.resolve(video(videoId)))
    await reloadVideo()
    expect(getPlayback).toHaveBeenLastCalledWith('aaaaaaaaaaa', true)
    expect(playback.value?.videoId).toBe('aaaaaaaaaaa')
    expect(playbackError.value).toBe('')
    expect(startSeconds.value).toBe(30)
  })

  it('does nothing while no video is shown', async () => {
    const getPlayback = vi.fn((videoId: string) => Promise.resolve(video(videoId)))
    stubBridge(getPlayback)
    await reloadVideo()
    expect(getPlayback).not.toHaveBeenCalled()
    expect(loadingVideo.value).toBe(false)
  })
})
