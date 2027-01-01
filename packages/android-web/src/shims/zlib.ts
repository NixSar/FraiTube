// Stands in for the part of Node's zlib module the sync engine uses. The web view does the packing itself,
// outside the page's thread, so the screen goes on meanwhile.

type Done = (error: Error | null, result: Uint8Array) => void

/** Sends bytes through a stream. Fails as soon as more than the limit comes out. */
async function through(data: string | Uint8Array, stream: CompressionStream | DecompressionStream, limit: number): Promise<Uint8Array> {
  const reader = new Blob([data as BlobPart]).stream().pipeThrough(stream as ReadableWritablePair<Uint8Array, Uint8Array>).getReader()
  const parts: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) {
      break
    }
    total += value.length
    if (total > limit) {
      await reader.cancel()
      throw new RangeError('The unpacked data is larger than allowed')
    }
    parts.push(value)
  }
  const all = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    all.set(part, offset)
    offset += part.length
  }
  return all
}

function answer(work: Promise<Uint8Array>, done: Done): void {
  work.then((result) => done(null, result), (error: unknown) => done(error instanceof Error ? error : new Error(String(error)), new Uint8Array(0)))
}

/** Stand-in for Node's gzip: packs a text or bytes. */
export function gzip(data: string | Uint8Array, done: Done): void {
  answer(through(data, new CompressionStream('gzip'), Infinity), done)
}

/** Stand-in for Node's gunzip, which unpacks no more than the limit. */
export function gunzip(data: Uint8Array, options: { maxOutputLength?: number }, done: Done): void {
  answer(through(data, new DecompressionStream('gzip'), options.maxOutputLength ?? Infinity), done)
}
