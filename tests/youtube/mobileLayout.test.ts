import { describe, expect, it } from 'vitest'
import { readAbout } from '../../packages/youtube/src/about'
import { createChannelReader } from '../../packages/youtube/src/channel'
import { newestToken, readCommentPage, readCommentsSection } from '../../packages/youtube/src/comments'
import { createInnertubeLoader } from '../../packages/youtube/src/innertube'
import { toDesktopLayout, withDesktopLayout } from '../../packages/youtube/src/mobileLayout'
import { readNext, readUpNext } from '../../packages/youtube/src/next'
import { createPlaylistReader } from '../../packages/youtube/src/playlist'
import { createSearcher } from '../../packages/youtube/src/search'

const VIDEO = 'dQw4w9WgXcQ'
const CHANNEL = 'UCabcdefghijklmnopqrstuv'
const OWN_PLAYLIST = 'PLabcdefghijklmnopqrstuvwxyz012345'

const runs = (...parts: string[]): unknown => ({ runs: parts.map((text) => ({ text })) })
const channelLink = { browseEndpoint: { browseId: CHANNEL, canonicalBaseUrl: '/@channel' }, commandMetadata: { webCommandMetadata: { url: '/@channel' } } }
const byline = { runs: [{ text: 'A channel', navigationEndpoint: channelLink }] }
const image = (name: string): unknown => ({ thumbnails: [{ url: `https://i.ytimg.com/${name}.jpg`, width: 320, height: 180 }] })
const more = (token: string): unknown => ({ continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token, request: 'CONTINUATION_REQUEST_TYPE_SEARCH' }, commandMetadata: { webCommandMetadata: { apiUrl: '/youtubei/v1/search' } } } } })
const section = (...contents: unknown[]): unknown => ({ itemSectionRenderer: { contents } })

function videoCard(videoId: string, extra: Record<string, unknown> = {}): unknown {
  return {
    videoWithContextRenderer: {
      videoId,
      headline: runs(`Video ${videoId}`),
      thumbnail: image(videoId),
      shortBylineText: byline,
      channelThumbnail: { channelThumbnailWithLinkRenderer: { thumbnail: { thumbnails: [{ url: 'https://yt3.ggpht.com/a', width: 68, height: 68 }] } } },
      lengthText: runs('12:34'),
      shortViewCountText: runs('209K views'),
      publishedTimeText: runs('12 days ago'),
      thumbnailOverlays: [{ thumbnailOverlayTimeStatusRenderer: { text: runs('12:34'), style: 'DEFAULT' } }],
      navigationEndpoint: { watchEndpoint: { videoId } },
      ...extra
    }
  }
}

function shortsCard(videoId: string, overlayMetadata: unknown, accessibilityText: string): unknown {
  return {
    shortsLockupViewModel: {
      entityId: `shorts-${videoId}`,
      accessibilityText,
      overlayMetadata,
      onTap: { innertubeCommand: { reelWatchEndpoint: { videoId } } },
      thumbnailViewModel: { thumbnailViewModel: { image: { sources: [{ url: `https://i.ytimg.com/${videoId}.jpg`, width: 405, height: 720 }] } } }
    }
  }
}

/** A client that gets these answers one after another, as the mobile site gives them. */
function client(...answers: unknown[]): ReturnType<ReturnType<typeof createInnertubeLoader>> {
  const queue = [...answers]
  return createInnertubeLoader(withDesktopLayout(async () => Response.json(queue.shift() ?? {})), 'test')()
}

describe('a search on the mobile site', () => {
  it('gives videos, live videos, channels and playlists, and the next page', async () => {
    const live = videoCard('livelivelil', {
      lengthText: undefined,
      publishedTimeText: undefined,
      shortViewCountText: runs('6', ' watching'),
      thumbnailOverlays: [{ thumbnailOverlayTimeStatusRenderer: { text: runs('LIVE'), style: 'LIVE' } }]
    })
    const channel = {
      compactChannelRenderer: {
        channelId: CHANNEL,
        title: runs('A channel'),
        thumbnail: { thumbnails: [{ url: '//yt3.ggpht.com/a', width: 88, height: 88 }] },
        subscriberCountText: runs('@channel'),
        videoCountText: runs('41.4K subscribers'),
        navigationEndpoint: channelLink
      }
    }
    const playlist = {
      compactPlaylistRenderer: {
        playlistId: OWN_PLAYLIST,
        title: runs('A playlist'),
        thumbnail: image('playlist'),
        shortBylineText: { runs: [...byline.runs, { text: ' - ' }, { text: 'Playlist' }] },
        videoCountText: runs('33', ' videos'),
        thumbnailText: runs('33', ' videos'),
        videoCountShortText: runs('33'),
        navigationEndpoint: { watchEndpoint: { videoId: VIDEO, playlistId: OWN_PLAYLIST } }
      }
    }
    const first = { contents: { sectionListRenderer: { contents: [section(videoCard(VIDEO), live, channel, playlist), more('two')] } }, header: { anything: {} } }
    const second = { onResponseReceivedCommands: [{ appendContinuationItemsAction: { continuationItems: [section(videoCard('secondvideo'))] } }] }
    const innertube = await client(first, second)
    const searcher = createSearcher(async () => innertube)
    const page = await searcher.search({ query: 'tokyo', filter: 'all' })
    expect(page.videos.map((video) => video.id)).toEqual([VIDEO, 'livelivelil', 'secondvideo'])
    expect(page.videos[0]).toEqual({
      id: VIDEO,
      title: `Video ${VIDEO}`,
      channelId: CHANNEL,
      channelName: 'A channel',
      channelAvatar: 'https://yt3.ggpht.com/a',
      durationText: '12:34',
      viewsText: '209K views',
      publishedText: '12 days ago',
      thumbnail: `https://i.ytimg.com/${VIDEO}.jpg`,
      isLive: false
    })
    expect(page.videos[1]).toMatchObject({ isLive: true, viewsText: '6 watching' })
    expect(page.channels).toEqual([{ id: CHANNEL, name: 'A channel', handle: '@channel', subscribersText: '41.4K subscribers', avatar: 'https://yt3.ggpht.com/a' }])
    expect(page.playlists[0]).toMatchObject({ id: OWN_PLAYLIST, title: 'A playlist', channelId: CHANNEL, channelName: 'A channel', videoCountText: '33 videos' })
  })
})

function channelPage(selected: string, content: unknown): unknown {
  const tab = (title: string, path: string): unknown => ({
    tabRenderer: {
      title,
      selected: title === selected,
      endpoint: { browseEndpoint: { browseId: CHANNEL, params: path }, commandMetadata: { webCommandMetadata: { url: `/@channel/${path}`, apiUrl: '/youtubei/v1/browse' } } },
      ...(title === selected ? { content } : {})
    }
  })
  return {
    contents: { singleColumnBrowseResultsRenderer: { tabs: [tab('Home', 'featured'), tab('Videos', 'videos'), tab('Shorts', 'shorts'), tab('Search', 'search')] } },
    header: {
      pageHeaderRenderer: {
        pageTitle: 'A channel',
        content: {
          pageHeaderViewModel: {
            title: { dynamicTextViewModel: { text: { content: 'A channel' } } },
            metadata: {
              contentMetadataViewModel: {
                metadataRows: [
                  { metadataParts: [{ text: { content: '@channel' } }] },
                  { metadataParts: [{ text: { content: '21.5M subscribers' } }, { text: { content: '1.8K videos' } }] }
                ]
              }
            }
          }
        }
      }
    },
    metadata: { channelMetadataRenderer: { title: 'A channel', description: '', externalId: CHANNEL, avatar: { thumbnails: [{ url: 'https://yt3.ggpht.com/a', width: 900, height: 900 }] } } },
    microformat: { microformatDataRenderer: { title: 'A channel - YouTube', thumbnail: { thumbnails: [{ url: 'https://yt3.ggpht.com/a', width: 200, height: 200 }] } } }
  }
}

const homePage = channelPage('Home', { sectionListRenderer: { contents: [section({ channelFeaturedVideoRenderer: { videoId: VIDEO } })] } })

function ownVideo(videoId: string): unknown {
  return {
    compactVideoRenderer: {
      videoId,
      title: runs(`Video ${videoId}`),
      thumbnail: image(videoId),
      lengthText: runs('7:47'),
      viewCountText: runs('4,166,472 views'),
      publishedTimeText: runs('7 days ago'),
      thumbnailOverlays: [],
      navigationEndpoint: { watchEndpoint: { videoId } }
    }
  }
}

describe('a channel on the mobile site', () => {
  it('gives its videos under its own name', async () => {
    const innertube = await client(homePage, channelPage('Videos', { richGridRenderer: { contents: [{ richItemRenderer: { content: ownVideo(VIDEO) } }, more('two')] } }))
    const page = await createChannelReader(async () => innertube).videos({ channelId: CHANNEL, tab: 'videos' })
    expect(page.channel).toEqual({ id: CHANNEL, name: 'A channel', handle: '@channel', subscribersText: '21.5M subscribers', avatar: 'https://yt3.ggpht.com/a' })
    expect(page.videos).toMatchObject([{ id: VIDEO, channelName: 'A channel', durationText: '7:47', viewsText: '4,166,472 views', publishedText: '7 days ago', isLive: false }])
    expect(page.continuation).toBeDefined()
  })

  it('names its Shorts, whose cards show only the views', async () => {
    const card = shortsCard(VIDEO, { secondRow: { metadataParts: [{ text: { content: '1.4M views' } }] } }, 'Santa, 2 views and me, 1.4 million views - play Short')
    const innertube = await client(homePage, channelPage('Shorts', { richGridRenderer: { contents: [{ richItemRenderer: { content: card } }] } }))
    const page = await createChannelReader(async () => innertube).videos({ channelId: CHANNEL, tab: 'shorts' })
    expect(page.videos).toMatchObject([{ id: VIDEO, title: 'Santa, 2 views and me', viewsText: '1.4M views', isShort: true }])
  })

  it('searches its videos', async () => {
    const found = channelPage('Search', { sectionListRenderer: { contents: [section({ channelSearchBoxRenderer: {} }), section(ownVideo(VIDEO)), section(ownVideo('secondvideo'))] } })
    const innertube = await client(homePage, found)
    const page = await createChannelReader(async () => innertube).videos({ channelId: CHANNEL, query: 'phone' })
    expect(page.videos.map((video) => video.id)).toEqual([VIDEO, 'secondvideo'])
  })
})

describe('a playlist on the mobile site', () => {
  it('gives its owner, its number of videos and the videos', async () => {
    const lockup = {
      lockupViewModel: {
        contentId: VIDEO,
        contentType: 'LOCKUP_CONTENT_TYPE_VIDEO',
        contentImage: { thumbnailViewModel: { image: { sources: [{ url: 'https://i.ytimg.com/a.jpg', width: 320, height: 180 }] }, overlays: [] } },
        metadata: { lockupMetadataViewModel: { title: { content: 'A video' }, metadata: { contentMetadataViewModel: { metadataRows: [{ metadataParts: [{ text: { content: 'A channel' } }, { text: { content: '1.3M views' } }] }] } } } }
      }
    }
    const innertube = await client({
      contents: { singleColumnBrowseResultsRenderer: { tabs: [{ tabRenderer: { selected: true, content: { sectionListRenderer: { contents: [section(lockup)] } } } }] } },
      header: {
        pageHeaderRenderer: {
          pageTitle: 'A playlist',
          content: {
            pageHeaderViewModel: {
              title: { dynamicTextViewModel: { text: { content: 'A playlist' } } },
              metadata: {
                contentMetadataViewModel: {
                  metadataRows: [
                    { metadataParts: [{ avatarStack: { avatarStackViewModel: { text: { content: 'A channel' }, rendererContext: { commandContext: { onTap: { innertubeCommand: channelLink } } } } } }] },
                    { metadataParts: [{ text: { content: 'Playlist' } }, { text: { content: '2 videos' } }, { text: { content: '863,888 views' } }] }
                  ]
                }
              }
            }
          }
        }
      }
    })
    const page = await createPlaylistReader(async () => innertube).videos({ playlistId: OWN_PLAYLIST })
    expect(page.playlist).toMatchObject({ id: OWN_PLAYLIST, title: 'A playlist', channelId: CHANNEL, channelName: 'A channel', videoCountText: '2 videos' })
    expect(page.videos).toMatchObject([{ id: VIDEO, title: 'A video', channelName: 'A channel' }])
  })
})

const watchData = {
  contents: {
    singleColumnWatchNextResults: {
      results: {
        results: {
          contents: [
            {
              slimVideoMetadataSectionRenderer: {
                contents: [
                  { videoMetadataViewModel: { videoSubtitle: { videoSubtitleViewModel: { viewCount: { content: '1.8B views' }, date: { content: '17y ago' }, dateA11yLabel: '17 years ago' } } } },
                  { compactifyVideoActionBarViewModel: { channelBar: { compactChannelBarViewModel: { channelBarHeader: { channelBarHeaderViewModel: { title: 'A channel', subtitle: '4.57M', avatar: { avatarViewModel: { image: { sources: [{ url: 'https://yt3.ggpht.com/a', width: 88, height: 88 }] } } } } } } } } }
                ]
              }
            },
            { itemSectionRenderer: { sectionIdentifier: 'related-items', contents: [videoCard('relatedvid1'), videoCard('relatedvid2'), more('related')] } }
          ]
        }
      },
      autoplay: { autoplay: { sets: [{ autoplayVideo: { watchEndpoint: { videoId: 'relatedvid2' } } }] } }
    }
  },
  engagementPanels: [
    {
      engagementPanelSectionListRenderer: {
        panelIdentifier: 'engagement-panel-comments-section',
        header: { engagementPanelTitleHeaderRenderer: { contextualInfo: runs('2.4M') } },
        content: { sectionListRenderer: { contents: [{ itemSectionRenderer: { contents: [more('comments-token')] } }] } }
      }
    },
    {
      engagementPanelSectionListRenderer: {
        panelIdentifier: 'video-description-ep-identifier',
        content: {
          structuredDescriptionContentRenderer: {
            items: [
              {
                videoDescriptionHeaderRenderer: {
                  views: { simpleText: '1,851,516,246 views' },
                  publishDate: { simpleText: 'Oct 25, 2009' },
                  factoid: [{ sentimentFactoidRenderer: { factoidIfIndifferent: { factoidRenderer: { value: { simpleText: '19M' }, label: { simpleText: 'Likes' } } } } }]
                }
              },
              { expandableVideoDescriptionBodyRenderer: { attributedDescriptionBodyText: { content: 'About this video' } } }
            ]
          }
        }
      }
    }
  ]
}

describe('a video on the mobile site', () => {
  it('gives what shows under and beside the video', () => {
    const data = toDesktopLayout(watchData)
    expect(readAbout(data, VIDEO)).toEqual({
      channelIcon: 'https://yt3.ggpht.com/a',
      subscribersText: '4.57M subscribers',
      viewsText: '1.8B views',
      exactViewsText: '1,851,516,246 views',
      relativeDateText: '17 years ago',
      publishDateText: 'Oct 25, 2009',
      likesText: '19M',
      description: [{ kind: 'text', text: 'About this video' }]
    })
    expect(readNext(data)).toBe('relatedvid2')
    expect(readUpNext(data).map((video) => video.id)).toEqual(['relatedvid2', 'relatedvid1'])
    expect(readCommentsSection(data)).toEqual({ token: 'comments-token', countText: '2.4M Comments', turnedOffText: '' })
  })

  it('gives its comments, with hearts, links and replies', () => {
    const thumbnails = [{ url: 'https://yt3.ggpht.com/small', width: 48 }, { url: 'https://yt3.ggpht.com/large', width: 176 }]
    const comment = {
      commentId: 'first-comment',
      authorText: runs('@someone'),
      authorThumbnail: { thumbnails },
      authorEndpoint: { browseEndpoint: { browseId: CHANNEL } },
      authorIsChannelOwner: false,
      contentText: { runs: [{ text: 'At ' }, { text: '0:42', navigationEndpoint: { watchEndpoint: { videoId: VIDEO, startTimeSeconds: 42 } } }, { text: ' he sings' }] },
      publishedTimeText: runs('7 years ago'),
      voteCount: runs('113K'),
      replyCount: 808,
      creatorHeart: { creatorHeartRenderer: { isHearted: true, heartedTooltip: 'Hearted by @channel', creatorThumbnail: { thumbnails } } }
    }
    const thread = {
      commentThreadRenderer: {
        comment: { commentRenderer: comment },
        replies: { commentRepliesRenderer: { contents: [{ continuationItemRenderer: { button: { buttonRenderer: { command: { continuationCommand: { token: 'replies-token' } } } } } }] } }
      }
    }
    const answer = { onResponseReceivedEndpoints: [{ reloadContinuationItemsCommand: { continuationItems: [thread, more('next-token')] } }] }
    const page = readCommentPage(toDesktopLayout(answer), VIDEO)
    expect(page.continuation).toBe('next-token')
    expect(page.comments).toMatchObject([{
      id: 'first-comment',
      authorName: '@someone',
      authorChannelId: CHANNEL,
      authorIcon: 'https://yt3.ggpht.com/large',
      publishedText: '7 years ago',
      likesText: '113K',
      replyCount: 808,
      heartText: 'Hearted by @channel',
      replies: 'replies-token'
    }])
    expect(page.comments[0]?.content).toEqual([{ kind: 'text', text: 'At ' }, { kind: 'time', text: '0:42', seconds: 42 }, { kind: 'text', text: ' he sings' }])
  })
})

describe('newestToken', () => {
  const token = (order: number): string => encodeURIComponent(btoa(`\x12\x0d"\x0b${VIDEO}0${String.fromCharCode(order)}x\x02`))

  it('asks for the newest comments with the token of the top ones', () => {
    expect(newestToken(token(0), VIDEO)).toBe(token(1))
  })

  it('gives nothing for a token built another way', () => {
    expect(newestToken('not-a-token', VIDEO)).toBeUndefined()
    expect(newestToken(token(0), 'anothervid1')).toBeUndefined()
  })
})

it('leaves the desktop site and other answers as they are', async () => {
  const answer = { contents: { singleColumnBrowseResultsRenderer: {} } }
  const ask = withDesktopLayout(async () => Response.json(answer))
  expect(await (await ask('https://m.youtube.com/youtubei/v1/player?prettyPrint=false')).json()).toEqual(answer)
  expect(await (await ask('https://m.youtube.com/youtubei/v1/browse?prettyPrint=false')).json()).toEqual({ contents: { twoColumnBrowseResultsRenderer: {} } })
})
