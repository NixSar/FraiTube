/** The window width from which the "Perhaps this next?" section has room beside the video, in pixels. */
export const UP_NEXT_BESIDE_MIN_WIDTH = 1100
export const UP_NEXT_BESIDE_QUERY = `(width >= ${UP_NEXT_BESIDE_MIN_WIDTH}px)`

/**
 * Where the watch page shows its "Perhaps this next?" section: nowhere while it is hidden or has no
 * videos, beside the video in a wide window, and otherwise under the chapters.
 */
export function upNextPlace(videoCount: number, hidden: boolean, roomBeside: boolean): 'none' | 'beside' | 'below' {
  if (hidden || videoCount === 0) {
    return 'none'
  }
  return roomBeside ? 'beside' : 'below'
}
