import qrcode from 'qrcode-generator'

/** Empty squares around a QR code, which readers need to find it. */
const MARGIN = 4

export interface QrDrawing {
  /** Squares along each side, the margin included. */
  size: number
  /** The dark squares as an SVG path. */
  path: string
}

/** Draws a text as a QR code. */
export function drawQr(text: string): QrDrawing {
  const code = qrcode(0, 'M')
  code.addData(text)
  code.make()
  const count = code.getModuleCount()
  let path = ''
  for (let row = 0; row < count; row++) {
    for (let column = 0; column < count; column++) {
      if (code.isDark(row, column)) {
        path += `M${column + MARGIN} ${row + MARGIN}h1v1h-1z`
      }
    }
  }
  return { size: count + 2 * MARGIN, path }
}
