import { describe, expect, it } from 'vitest'
import { linkTarget } from '../../packages/shell/src/renderer/searchLink'

const list = 'PLabcdefghijklmnopqrstuvwxyz012345'

describe('linkTarget', () => {
  it('opens a video link as a video, marked as a short when it is a Shorts link', () => {
    expect(linkTarget('https://www.youtube.com/watch?v=l8qxFcaLSM4&t=30')).toEqual({ name: 'watch', params: { videoId: 'l8qxFcaLSM4' }, query: {} })
    expect(linkTarget('https://www.youtube.com/shorts/W5FeihU43oc')).toEqual({ name: 'watch', params: { videoId: 'W5FeihU43oc' }, query: { short: '1' } })
  })

  it('opens a video link that names a playlist as the video in that playlist', () => {
    expect(linkTarget(`https://www.youtube.com/watch?v=l8qxFcaLSM4&list=${list}&index=3`)).toEqual({ name: 'watch', params: { videoId: 'l8qxFcaLSM4' }, query: { list } })
    expect(linkTarget('https://www.youtube.com/watch?v=l8qxFcaLSM4&list=RDl8qxFcaLSM4')).toEqual({ name: 'watch', params: { videoId: 'l8qxFcaLSM4' }, query: {} })
  })

  it('opens a playlist link as the playlist', () => {
    expect(linkTarget(`https://www.youtube.com/playlist?list=${list}`)).toEqual({ name: 'playlist', params: { playlistId: list } })
  })

  it('leaves anything else to the search', () => {
    expect(linkTarget('hardware news')).toBeUndefined()
    expect(linkTarget('linuxgaming')).toBeUndefined()
    expect(linkTarget(`https://example.com/playlist?list=${list}`)).toBeUndefined()
  })
})
