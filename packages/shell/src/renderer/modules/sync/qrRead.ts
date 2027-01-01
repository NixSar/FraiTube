import jsQR from 'jsqr'

/** The text of a QR code in a picture given as red, green, blue and alpha bytes. Undefined without one. */
export function readQr(pixels: Uint8ClampedArray, width: number, height: number): string | undefined {
  return jsQR(pixels, width, height, { inversionAttempts: 'dontInvert' })?.data || undefined
}
