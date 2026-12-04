import { describe, expect, it } from 'vitest'
import { readNext, readUpNext } from '../../packages/youtube/src/next'
import { videoDetailsOf, type VideoPlayback, type VideoResult } from '../../packages/youtube/src/types'

function autoplaySet(videoId: unknown): unknown {
  return { mode: 'NORMAL', autoplayVideo: { watchEndpoint: { videoId, playerParams: 'QAFIAQ%3D%3D' } } }
}

/** Watch page data with the given autoplay sets and related list, in the shape YouTube sends. */
function watchDataWith(sets: unknown[], related?: unknown[]): unknown {
  return {
    contents: {
      twoColumnWatchNextResults: {
        autoplay: { autoplay: { sets, countDownSecs: 5 } },
        ...(related ? { secondaryResults: { secondaryResults: { results: related } } } : {})
      }
    }
  }
}

/** A card of the related list, as YouTube sends it. */
function lockup(contentId: string, contentType = 'LOCKUP_CONTENT_TYPE_VIDEO'): Record<string, unknown> {
  return {
    lockupViewModel: {
      contentId,
      contentType,
      contentImage: {
        thumbnailViewModel: {
          image: { sources: [{ url: `https://i.ytimg.com/vi/${contentId}/hqdefault.jpg`, width: 480, height: 270 }] },
          overlays: [{ thumbnailBottomOverlayViewModel: { badges: [{ thumbnailBadgeViewModel: { text: '12:34', badgeStyle: 'THUMBNAIL_OVERLAY_BADGE_STYLE_DEFAULT' } }] } }]
        }
      },
      metadata: {
        lockupMetadataViewModel: {
          title: { content: `Card ${contentId}` },
          image: {
            decoratedAvatarViewModel: {
              avatar: { avatarViewModel: { image: { sources: [{ url: 'https://yt3.ggpht.com/card=s68', width: 68, height: 68 }] } } },
              rendererContext: { commandContext: { onTap: { innertubeCommand: { browseEndpoint: { browseId: 'UCcardchannel00000000001' } } } } }
            }
          },
          metadata: {
            contentMetadataViewModel: {
              metadataRows: [
                { metadataParts: [{ text: { content: 'Card channel' } }] },
                { metadataParts: [{ text: { content: '5.6K views' } }, { text: { content: '3 days ago' } }] }
              ]
            }
          }
        }
      },
      rendererContext: {}
    }
  }
}

function ids(videos: VideoResult[]): string[] {
  return videos.map((video) => video.id)
}

describe('readNext', () => {
  it('gives the video YouTube plays next', () => {
    expect(readNext(watchDataWith([autoplaySet('UNg5CAfpDPE')]))).toBe('UNg5CAfpDPE')
  })

  it('takes the first set that names a video', () => {
    expect(readNext(watchDataWith([{ mode: 'NORMAL' }, autoplaySet('yPYZpwSpKmA'), autoplaySet('UNg5CAfpDPE')]))).toBe('yPYZpwSpKmA')
  })

  it('gives nothing when YouTube names no next video', () => {
    expect(readNext(undefined)).toBeUndefined()
    expect(readNext({ contents: { twoColumnWatchNextResults: {} } })).toBeUndefined()
    expect(readNext(watchDataWith([]))).toBeUndefined()
  })

  it('gives nothing for a value that is no video ID', () => {
    expect(readNext(watchDataWith([autoplaySet('not a video')]))).toBeUndefined()
    expect(readNext(watchDataWith([autoplaySet(42)]))).toBeUndefined()
  })
})

describe('readUpNext', () => {
  it('gives the related videos as cards, in YouTube\'s order', () => {
    const videos = readUpNext(watchDataWith([], [lockup('relatedaaa1'), lockup('relatedaaa2')]))
    expect(videos).toEqual([
      {
        id: 'relatedaaa1',
        title: 'Card relatedaaa1',
        channelId: 'UCcardchannel00000000001',
        channelName: 'Card channel',
        channelAvatar: 'https://yt3.ggpht.com/card=s68',
        durationText: '12:34',
        viewsText: '5.6K views',
        publishedText: '3 days ago',
        thumbnail: 'https://i.ytimg.com/vi/relatedaaa1/hqdefault.jpg',
        isLive: false
      },
      expect.objectContaining({ id: 'relatedaaa2' })
    ])
  })

  it('reads the cards of a section inside the list', () => {
    const related = [{ itemSectionRenderer: { contents: [lockup('relatedaaa1'), lockup('relatedaaa2')] } }, lockup('relatedaaa3')]
    expect(ids(readUpNext(watchDataWith([], related)))).toEqual(['relatedaaa1', 'relatedaaa2', 'relatedaaa3'])
  })

  it('moves the video YouTube plays next to the first place', () => {
    const related = [lockup('relatedaaa1'), lockup('relatedaaa2'), lockup('relatedaaa3')]
    expect(ids(readUpNext(watchDataWith([autoplaySet('relatedaaa3')], related)))).toEqual(['relatedaaa3', 'relatedaaa1', 'relatedaaa2'])
    expect(ids(readUpNext(watchDataWith([autoplaySet('relatedaaa1')], related)))).toEqual(['relatedaaa1', 'relatedaaa2', 'relatedaaa3'])
  })

  it('keeps the order when the next video is not in the list', () => {
    const related = [lockup('relatedaaa1'), lockup('relatedaaa2')]
    expect(ids(readUpNext(watchDataWith([autoplaySet('UNg5CAfpDPE')], related)))).toEqual(['relatedaaa1', 'relatedaaa2'])
  })

  it('leaves out shorts rows, playlists and mixes', () => {
    const related = [
      lockup('RDmix0000001', 'LOCKUP_CONTENT_TYPE_PLAYLIST'),
      { reelShelfRenderer: { title: { simpleText: 'Shorts' }, items: [] } },
      lockup('relatedaaa1'),
      lockup('PLplaylist01', 'LOCKUP_CONTENT_TYPE_PLAYLIST'),
      { continuationItemRenderer: { trigger: 'CONTINUATION_TRIGGER_ON_ITEM_SHOWN' } }
    ]
    expect(ids(readUpNext(watchDataWith([], related)))).toEqual(['relatedaaa1'])
  })

  it('gives an empty list when YouTube lists no videos', () => {
    expect(readUpNext(undefined)).toEqual([])
    expect(readUpNext(watchDataWith([autoplaySet('UNg5CAfpDPE')]))).toEqual([])
    expect(readUpNext(watchDataWith([], []))).toEqual([])
  })
})

describe('videoDetailsOf', () => {
  const playback = {
    videoId: 'jNQXAC9IVRw',
    title: 'A video',
    author: 'A channel',
    channelId: 'UCabcdefghijklmnopqrstuv',
    durationSeconds: 19,
    isLive: false,
    chapters: [],
    about: { channelIcon: '' },
    upNext: [],
    status: 'OK',
    captions: []
  } as unknown as VideoPlayback

  it('keeps the next video', () => {
    expect(videoDetailsOf({ ...playback, nextVideoId: 'UNg5CAfpDPE' }).nextVideoId).toBe('UNg5CAfpDPE')
  })

  it('has no next video when the playback has none', () => {
    expect('nextVideoId' in videoDetailsOf(playback)).toBe(false)
  })

  it('keeps the related videos', () => {
    const upNext = [{ id: 'relatedaaa1' }, { id: 'relatedaaa2' }] as VideoResult[]
    expect(videoDetailsOf({ ...playback, upNext }).upNext).toEqual(upNext)
  })
})
