/** Letters and digits in a sync code, 5 bits each. */
export const SYNC_CODE_LENGTH = 16
/** What a sync code's QR code holds in front of the code. */
export const SYNC_CODE_PREFIX = 'fraitube-sync:'

/** Digits and capital letters without 0, 1, I and O, which are easily mistaken for each other. */
const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'
const CODE = new RegExp(`^[${ALPHABET}]{${SYNC_CODE_LENGTH}}$`)

function grouped(code: string): string {
  return code.match(/.{4}/g)?.join('-') ?? code
}

/** A new random sync code, such as K7QF-M2XD-9TRW-HB4N. */
export function newSyncCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(SYNC_CODE_LENGTH))
  // 32 letters and digits divide 256 evenly, so each is equally likely.
  return grouped([...bytes].map((byte) => ALPHABET.charAt(byte % ALPHABET.length)).join(''))
}

/** The code in a typed, pasted or scanned text, in its usual form. Undefined when the text is not a code. */
export function readSyncCode(text: unknown): string | undefined {
  if (typeof text !== 'string' || text.length > 100) {
    return undefined
  }
  const trimmed = text.trim()
  const code = (trimmed.startsWith(SYNC_CODE_PREFIX) ? trimmed.slice(SYNC_CODE_PREFIX.length) : trimmed).replace(/[\s-]/g, '').toUpperCase()
  return CODE.test(code) ? grouped(code) : undefined
}
