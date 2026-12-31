/** Where a piece of a media file that can be played from starts. */
export interface FilePiece {
  /** In seconds. */
  time: number
  /** In bytes from the start of the file. */
  position: number
}

/** A range of bytes in a file, with both ends in it. */
export interface ByteRange {
  start: number
  end: number
}

/** The element IDs of a WebM file that lead to its list of pieces. */
const EBML_HEADER = 0x1a45dfa3
const SEGMENT = 0x18538067
const INFO = 0x1549a966
const TIMESTAMP_SCALE = 0x2ad7b1
const CUES = 0x1c53bb6b
const CUE_POINT = 0xbb
const CUE_TIME = 0xb3
const CUE_POSITIONS = 0xb7
const CUE_CLUSTER_POSITION = 0xf1

const DEFAULT_TIMESTAMP_SCALE = 1_000_000
const NANOSECONDS = 1_000_000_000

/** Reads the pieces of an MP4 file from its `sidx` box. */
function readSidx(view: DataView, index: ByteRange): FilePiece[] {
  let at = index.start
  if (view.getUint32(at + 4) !== 0x73696478) {
    throw new Error('The video file has no list of its pieces')
  }
  const version = view.getUint8(at + 8)
  const timescale = view.getUint32(at + 16)
  at += 20
  let time: number
  let position = index.end + 1
  if (version === 0) {
    time = view.getUint32(at)
    position += view.getUint32(at + 4)
    at += 8
  } else {
    time = Number(view.getBigUint64(at))
    position += Number(view.getBigUint64(at + 8))
    at += 16
  }
  const count = view.getUint16(at + 2)
  at += 4
  const pieces: FilePiece[] = []
  for (let piece = 0; piece < count; piece++, at += 12) {
    pieces.push({ time: time / timescale, position })
    // The first bit tells the kind of the piece, the others its size.
    position += view.getUint32(at) & 0x7fffffff
    time += view.getUint32(at + 4)
  }
  return pieces
}

interface Element {
  id: number
  start: number
  end: number
}

/** The number at a place in a WebM file, whose first byte tells its length. An ID keeps the bits that tell it. */
function readVariable(view: DataView, at: number, keepLength: boolean): { value: number; length: number } {
  const first = view.getUint8(at)
  const length = Math.clz32(first) - 23
  if (length > 8) {
    throw new Error('The video file could not be read')
  }
  let value = keepLength ? first : first & (0xff >> length)
  for (let byte = 1; byte < length; byte++) {
    value = value * 256 + view.getUint8(at + byte)
  }
  return { value, length }
}

/** The elements in a part of a WebM file, one after the other. The last one may reach past the part. */
function* elements(view: DataView, from: number, to: number): Generator<Element> {
  for (let at = from; at < to;) {
    const id = readVariable(view, at, true)
    const size = readVariable(view, at + id.length, false)
    const start = at + id.length + size.length
    yield { id: id.value, start, end: start + size.value }
    at = start + size.value
  }
}

function child(view: DataView, parent: Element, id: number): Element | undefined {
  for (const element of elements(view, parent.start, parent.end)) {
    if (element.id === id) {
      return element
    }
  }
  return undefined
}

function readNumber(view: DataView, element: Element | undefined): number | undefined {
  if (!element) {
    return undefined
  }
  let value = 0
  for (let at = element.start; at < element.end; at++) {
    value = value * 256 + view.getUint8(at)
  }
  return value
}

/** Reads the pieces of a WebM file from its Cues, whose positions count from the start of the Segment's contents. */
function readCues(view: DataView, init: ByteRange, index: ByteRange): FilePiece[] {
  let contents: number | undefined
  let scale = DEFAULT_TIMESTAMP_SCALE
  for (const element of elements(view, init.start, init.end + 1)) {
    if (element.id === SEGMENT) {
      contents = element.start
      for (const part of elements(view, element.start, init.end + 1)) {
        if (part.id === INFO) {
          scale = readNumber(view, child(view, part, TIMESTAMP_SCALE)) ?? scale
        }
      }
    }
  }
  const [cues] = elements(view, index.start, index.end + 1)
  if (contents === undefined || cues?.id !== CUES) {
    throw new Error('The video file has no list of its pieces')
  }
  const pieces: FilePiece[] = []
  for (const point of elements(view, cues.start, cues.end)) {
    const positions = point.id === CUE_POINT ? child(view, point, CUE_POSITIONS) : undefined
    const time = readNumber(view, child(view, point, CUE_TIME))
    const position = positions && readNumber(view, child(view, positions, CUE_CLUSTER_POSITION))
    if (time !== undefined && position !== undefined) {
      pieces.push({ time: time * scale / NANOSECONDS, position: contents + position })
    }
  }
  return pieces
}

/** The pieces of an MP4 or WebM file in order, from the file's first bytes, up to the end of its index. */
export function readPieces(head: Uint8Array, init: ByteRange, index: ByteRange): FilePiece[] {
  const view = new DataView(head.buffer, head.byteOffset, head.byteLength)
  const pieces = view.getUint32(init.start) === EBML_HEADER ? readCues(view, init, index) : readSidx(view, index)
  if (pieces.length === 0) {
    throw new Error('The video file has no list of its pieces')
  }
  return pieces
}

/** Where to read from to play from a time: the start of the piece that holds it. */
export function positionAt(pieces: readonly FilePiece[], seconds: number): number {
  return (pieces.findLast((piece) => piece.time <= seconds) ?? pieces[0])?.position ?? 0
}
