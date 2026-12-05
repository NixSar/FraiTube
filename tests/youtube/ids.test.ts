import { describe, expect, it } from 'vitest'
import { isPlaylistId, isShortsLink, isVideoId, parseVideoId, playlistIdFromLink, videoIdFromLink } from '../../packages/youtube/src/ids'

describe('isShortsLink', () => {
  it('is true for a YouTube Shorts link, with or without its address start', () => {
    expect(isShortsLink('https://www.youtube.com/shorts/W5FeihU43oc')).toBe(true)
    expect(isShortsLink(' youtube.com/shorts/W5FeihU43oc?feature=share ')).toBe(true)
  })

  it('is false for other video links, other sites and bare IDs', () => {
    expect(isShortsLink('https://www.youtube.com/watch?v=W5FeihU43oc')).toBe(false)
    expect(isShortsLink('https://youtu.be/W5FeihU43oc')).toBe(false)
    expect(isShortsLink('https://example.com/shorts/W5FeihU43oc')).toBe(false)
    expect(isShortsLink('https://www.youtube.com/shorts/')).toBe(false)
    expect(isShortsLink('W5FeihU43oc')).toBe(false)
  })
})

describe('parseVideoId', () => {
  it('accepts bare IDs and common link forms', () => {
    expect(parseVideoId('dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ')
    expect(parseVideoId(' https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10 ')).toBe('dQw4w9WgXcQ')
    expect(parseVideoId('youtube.com/watch?v=dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ')
    expect(parseVideoId('https://youtu.be/dQw4w9WgXcQ?si=x')).toBe('dQw4w9WgXcQ')
    expect(parseVideoId('https://m.youtube.com/shorts/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ')
    expect(parseVideoId('https://www.youtube.com/embed/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ')
    expect(parseVideoId('https://www.youtube.com/live/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ')
  })

  it('rejects everything else', () => {
    expect(parseVideoId('')).toBeUndefined()
    expect(parseVideoId('short')).toBeUndefined()
    expect(parseVideoId('https://example.com/watch?v=dQw4w9WgXcQ')).toBeUndefined()
    expect(parseVideoId('https://www.youtube.com/watch?v=bad')).toBeUndefined()
    expect(parseVideoId('https://www.youtube.com/channel/UC123')).toBeUndefined()
  })
})

describe('isVideoId', () => {
  it('checks type and shape', () => {
    expect(isVideoId('dQw4w9WgXcQ')).toBe(true)
    expect(isVideoId('dQw4w9WgXc')).toBe(false)
    expect(isVideoId(42)).toBe(false)
  })
})

describe('isPlaylistId', () => {
  it('accepts the IDs of playlists, uploads lists and albums', () => {
    expect(isPlaylistId('PLabcdefghijklmnopqrstuvwxyz012345')).toBe(true)
    expect(isPlaylistId('PL0123456789ABCDEF')).toBe(true)
    expect(isPlaylistId('UUabcdefghijklmnopqrstuv')).toBe(true)
    expect(isPlaylistId('OLAK5uy_abcdefghijklmnopqrstuvwxyz0123456')).toBe(true)
  })

  it('refuses mixes, lists that need an account and anything else', () => {
    expect(isPlaylistId('RDdQw4w9WgXcQ')).toBe(false)
    expect(isPlaylistId('WL')).toBe(false)
    expect(isPlaylistId('LL')).toBe(false)
    expect(isPlaylistId('PL')).toBe(false)
    expect(isPlaylistId('PLabc def')).toBe(false)
    expect(isPlaylistId(`PL${'a'.repeat(80)}`)).toBe(false)
    expect(isPlaylistId(42)).toBe(false)
  })
})

describe('playlistIdFromLink', () => {
  const id = 'PLabcdefghijklmnopqrstuvwxyz012345'

  it('reads the playlist of a playlist link and of a video link that names one', () => {
    expect(playlistIdFromLink(`https://www.youtube.com/playlist?list=${id}`)).toBe(id)
    expect(playlistIdFromLink(` youtube.com/playlist?list=${id}&si=x `)).toBe(id)
    expect(playlistIdFromLink(`https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=${id}&index=2`)).toBe(id)
    expect(playlistIdFromLink(`https://youtu.be/dQw4w9WgXcQ?list=${id}`)).toBe(id)
  })

  it('gives nothing for mixes, other sites, links without a list and plain text', () => {
    expect(playlistIdFromLink('https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=RDdQw4w9WgXcQ')).toBeUndefined()
    expect(playlistIdFromLink(`https://example.com/playlist?list=${id}`)).toBeUndefined()
    expect(playlistIdFromLink('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBeUndefined()
    expect(playlistIdFromLink(`https://www.youtube.com/channel/UC123?list=${id}`)).toBeUndefined()
    expect(playlistIdFromLink(id)).toBeUndefined()
    expect(playlistIdFromLink('hardware news')).toBeUndefined()
  })
})

describe('videoIdFromLink', () => {
  it('opens video links', () => {
    expect(videoIdFromLink('https://www.youtube.com/watch?v=l8qxFcaLSM4&t=30')).toBe('l8qxFcaLSM4')
    expect(videoIdFromLink('  https://youtu.be/l8qxFcaLSM4  ')).toBe('l8qxFcaLSM4')
  })

  it('searches anything else, including an eleven-letter word', () => {
    expect(videoIdFromLink('linuxgaming')).toBeUndefined()
    expect(videoIdFromLink('hardware news')).toBeUndefined()
    expect(videoIdFromLink('https://example.com/watch?v=l8qxFcaLSM4')).toBeUndefined()
  })
})
