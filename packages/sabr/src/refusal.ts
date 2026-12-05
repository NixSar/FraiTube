/** Answers with 403 in a row after which a stream counts as refused by the server. */
export const REFUSAL_LIMIT = 2

const FORBIDDEN = 403

export interface RefusalCounter {
  /** Records the status of an answer. Returns true once the stream counts as refused. */
  onAnswer(status: number): boolean
}

export function createRefusalCounter(): RefusalCounter {
  let inARow = 0
  return {
    onAnswer(status) {
      inARow = status === FORBIDDEN ? inARow + 1 : 0
      return inARow >= REFUSAL_LIMIT
    }
  }
}
