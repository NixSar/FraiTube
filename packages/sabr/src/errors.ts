/** The stream stopped because the server refused its requests. */
export class StreamRefusedError extends Error {
  constructor() {
    super('The video server refused the stream')
    this.name = 'StreamRefusedError'
  }
}

/** The stream stopped because the server kept asking it to wait. A fresh playback usually fixes this. */
export class BackoffLoopError extends Error {
  constructor() {
    super('The video server kept asking to wait')
    this.name = 'BackoffLoopError'
  }
}

/** True for an error that says YouTube refused the stream or held its data back. */
export function isLimitError(error: unknown): boolean {
  return error instanceof StreamRefusedError || error instanceof BackoffLoopError
}
