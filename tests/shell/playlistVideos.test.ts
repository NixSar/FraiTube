import { describe, expect, it } from 'vitest'
import type { VideoResult } from '../../packages/youtube/src/types'
import { addToPlaylistItem, errorMessage, ownPlaylists, playlistDetails } from '../../packages/shell/src/renderer/modules/playlists/store'
import { historyVideoOf, listedOwn, listedYoutube, savedVideo } from '../../packages/shell/src/renderer/modules/playlists/videos'
import { isHistoryVideo, type HistoryVideo } from '../../packages/shell/src/shared/history'
import type { PlaylistSummary } from '../../packages/shell/src/shared/playlists'

const CHANNEL = 'UChIs72whgZI9w6d6FhwGGHA'

const found: VideoResult = {
  id: 'aaaaaaaaaaa',
  title: 'A video',
  channelId: CHANNEL,
  channelName: 'Gamers Nexus',
  channelAvatar: 'https://yt3.ggpht.com/avatar=s68',
  durationText: '12:34',
  viewsText: '1.2M views',
  publishedText: '3 years ago',
  thumbnail: 'https://i.ytimg.com/vi/aaaaaaaaaaa/hqdefault.jpg',
  isLive: false
}

const own: PlaylistSummary = { id: '123e4567-e89b-42d3-a456-426614174000', name: 'Watch later', createdAt: 1, videoCount: 2 }
const youtube: PlaylistSummary = {
  id: 'PLabcdefghijklmnopqrstuvwxyz012345',
  name: 'Lectures',
  createdAt: 2,
  videoCount: 0,
  youtube: { channelId: CHANNEL, channelName: 'Gamers Nexus', videoCountText: '42 videos', thumbnail: '' }
}

describe('playlistDetails', () => {
  it('counts the videos of one of the user\'s own playlists', () => {
    expect(playlistDetails(own)).toEqual(['2 videos'])
    expect(playlistDetails({ ...own, videoCount: 1 })).toEqual(['1 video'])
    expect(playlistDetails({ ...own, videoCount: 0 })).toEqual(['0 videos'])
  })

  it('names the channel and YouTube\'s count of a saved YouTube playlist, leaving out what is empty', () => {
    expect(playlistDetails(youtube)).toEqual(['Gamers Nexus', '42 videos'])
    expect(playlistDetails({ ...youtube, youtube: { ...youtube.youtube!, channelName: '' } })).toEqual(['42 videos'])
  })
})

describe('ownPlaylists', () => {
  it('keeps the user\'s own playlists and leaves out the saved YouTube ones', () => {
    expect(ownPlaylists([own, youtube])).toEqual([own])
  })
})

describe('addToPlaylistItem', () => {
  it('opens the dialog for its video', () => {
    const opened: HistoryVideo[] = []
    const video = savedVideo(found)
    const item = addToPlaylistItem(video, (chosen) => opened.push(chosen))
    expect(item.label).toBe('Add to playlist')
    item.run()
    expect(opened).toEqual([video])
  })
})

describe('errorMessage', () => {
  it('gives the main process\'s own words', () => {
    expect(errorMessage(new Error('Error invoking remote method \'playlists:add\': Error: This playlist no longer exists.'))).toBe('This playlist no longer exists.')
    expect(errorMessage(new Error('This playlist is full.'))).toBe('This playlist is full.')
    expect(errorMessage('offline')).toBe('offline')
  })
})

describe('a playlist\'s video as it is listed', () => {
  it('shows a YouTube playlist\'s video with its length and the texts under its title', () => {
    expect(listedYoutube(found)).toEqual({
      videoId: 'aaaaaaaaaaa',
      title: 'A video',
      channelId: CHANNEL,
      channelName: 'Gamers Nexus',
      channelAvatar: 'https://yt3.ggpht.com/avatar=s68',
      durationSeconds: 0,
      thumbnail: 'https://i.ytimg.com/vi/aaaaaaaaaaa/hqdefault.jpg',
      badge: '12:34',
      details: ['1.2M views', '3 years ago']
    })
  })

  it('marks a live video and a short, and leaves out a channel ID that is none', () => {
    expect(listedYoutube({ ...found, isLive: true, durationText: '' }).badge).toBe('LIVE')
    expect(listedYoutube({ ...found, isShort: true }).short).toBe(true)
    expect(listedYoutube({ ...found, channelId: 'VLnotachannel', channelAvatar: '' })).toMatchObject({ channelId: '' })
    expect(listedYoutube({ ...found, channelAvatar: '' })).not.toHaveProperty('channelAvatar')
  })

  it('shows a video of one of the user\'s own playlists with its length and picture', () => {
    const listed = listedOwn({ videoId: 'aaaaaaaaaaa', title: 'A video', channelId: CHANNEL, channelName: 'Gamers Nexus', channelAvatar: '', durationSeconds: 754, short: true, position: 3, addedAt: 9 })
    expect(listed).toMatchObject({ videoId: 'aaaaaaaaaaa', badge: '12:34', short: true, details: [] })
    expect(listed.thumbnail).toContain('aaaaaaaaaaa')
    expect(listed).not.toHaveProperty('position')
    expect(listedOwn({ videoId: 'aaaaaaaaaaa', title: '', channelId: '', channelName: '', durationSeconds: 0, position: 1, addedAt: 1 }).badge).toBe('')
  })

  it('gives a video a playlist accepts, with the short mark when asked for', () => {
    expect(isHistoryVideo(savedVideo(found))).toBe(true)
    expect(savedVideo(found)).toEqual(historyVideoOf(listedYoutube(found)))
    expect(savedVideo(found).short).toBeUndefined()
    expect(savedVideo(found, true).short).toBe(true)
    expect(savedVideo({ ...found, isShort: true }).short).toBe(true)
    expect(isHistoryVideo(savedVideo({ ...found, channelId: '', channelAvatar: '' }, true))).toBe(true)
  })
})
