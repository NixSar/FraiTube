/** The body of an Innertube /player request, as youtube.com sends it, with what the mobile site adds to its content context. */
export function playerRequestBody(
  videoId: string,
  signatureTimestamp: number | undefined,
  poToken: string,
  reloadToken?: string,
  contentContext?: Record<string, unknown>
): Record<string, unknown> {
  return {
    videoId,
    racyCheckOk: true,
    contentCheckOk: true,
    playbackContext: {
      contentPlaybackContext: { vis: 0, splay: false, lactMilliseconds: '-1', signatureTimestamp, ...contentContext },
      // Sent when the SABR server asks for fresh streaming data in the middle of playback.
      ...(reloadToken ? { reloadPlaybackContext: { reloadPlaybackParams: { token: reloadToken } } } : {})
    },
    serviceIntegrityDimensions: { poToken }
  }
}
