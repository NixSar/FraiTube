import { describe, expect, it } from 'vitest'
import { pathIn } from '../../packages/android-web/src/links'

const LIST = 'PLabcdefghijklmnopqrstuvwxyz012345'

describe('pathIn', () => {
  it('opens a video link at its watch page', () => {
    expect(pathIn('https://www.youtube.com/watch?v=l8qxFcaLSM4')).toBe('/watch/l8qxFcaLSM4')
    expect(pathIn('https://youtu.be/l8qxFcaLSM4')).toBe('/watch/l8qxFcaLSM4')
  })

  it('plays a video link that names a playlist on through the playlist', () => {
    expect(pathIn(`https://www.youtube.com/watch?v=l8qxFcaLSM4&list=${LIST}`)).toBe(`/watch/l8qxFcaLSM4?list=${LIST}`)
  })

  it('opens a playlist link at the playlist\'s page', () => {
    expect(pathIn(`https://www.youtube.com/playlist?list=${LIST}`)).toBe(`/playlist/${LIST}`)
  })

  it('leaves out a mix, which is no playlist the app can open', () => {
    expect(pathIn('https://www.youtube.com/watch?v=l8qxFcaLSM4&list=RDl8qxFcaLSM4')).toBe('/watch/l8qxFcaLSM4')
    expect(pathIn('https://www.youtube.com/playlist?list=RDl8qxFcaLSM4')).toBeUndefined()
  })

  it('finds the link inside a shared text, without the punctuation after it', () => {
    expect(pathIn(`Watch this (https://www.youtube.com/playlist?list=${LIST}).`)).toBe(`/playlist/${LIST}`)
    expect(pathIn('Look: https://youtu.be/l8qxFcaLSM4, it is good')).toBe('/watch/l8qxFcaLSM4')
  })

  it('gives nothing for a text without a YouTube link', () => {
    expect(pathIn('nothing to open here')).toBeUndefined()
    expect(pathIn('https://example.com/watch?v=l8qxFcaLSM4')).toBeUndefined()
  })
})
