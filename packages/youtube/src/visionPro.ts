/** The name the browser of an Apple Vision Pro goes by. The Android side holds the same one. */
export const VISION_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15'

const CLIENT_VERSION = '1.02'

/** What YouTube's app on a Vision Pro says about itself in every request. */
export const VISION_CLIENT = {
  hl: 'en',
  gl: 'US',
  clientName: 'VISIONOS',
  clientVersion: CLIENT_VERSION,
  deviceMake: 'Apple',
  deviceModel: 'RealityDevice17,1',
  osName: 'visionOS',
  osVersion: '26.5.23O471',
  platform: 'MOBILE',
  userAgent: VISION_USER_AGENT,
  timeZone: 'UTC',
  utcOffsetMinutes: 0
}

export const VISION_HEADERS = {
  'content-type': 'application/json',
  'x-youtube-client-name': '101',
  'x-youtube-client-version': CLIENT_VERSION
}
