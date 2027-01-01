import { plainHeaders, requestParts, type PrepareHeaders, type SendRequest } from '@fraitube/youtube/request'

/** What the Android side offers a page for making network requests. */
export interface NativeRequests {
  /** Registers a request and returns the ID under which the page then fetches its answer. */
  request(details: string, bodyBase64: string): string
}

/** What the Android side offers the app page. */
export interface AppNative extends NativeRequests {
  /** Runs one database statement with its values as a JSON list; answers with JSON holding the rows or the error. */
  db(sql: string, params: string, wantRows: boolean): string
  /** Registers a request that plays a video, which leaves as Chrome on a phone; its answer is fetched like any other. */
  playbackRequest(details: string, bodyBase64: string): string
  /** Registers a request that leaves as an Apple Vision Pro; its answer is fetched like any other. */
  visionRequest(details: string, bodyBase64: string): string
  /** Whether playback requests go through Chrome's own network code, which not every phone carries. */
  hasNetworkEngine(): boolean
  /** Registers a request to a SponsorBlock server's segments address; its answer is fetched like any other. */
  sponsorRequest(details: string, bodyBase64: string): string
  /** The fetched feed as saved last, or an empty text when none is saved. */
  readFeed(): string
  /** Saves the fetched feed, replacing the one saved before. */
  writeFeed(text: string): void
  /**
   * Reports the page's video: whether there is one, whether it plays, its picture's width and height,
   * its title, and whether Previous and Next lead to a video.
   */
  playerState(hasVideo: boolean, playing: boolean, width: number, height: number, title: string, hasPrevious: boolean, hasNext: boolean): void
  /** Shrinks the app into a small floating video. */
  enterPictureInPicture(): void
  /** The YouTube link the app was opened with, handed out once, or an empty text. */
  takeLink(): string
  /** The browser name every YouTube request carries. */
  userAgent(): string
  /** The app's version. */
  version(): string
  /**
   * Opens Android's file picker for an import of the given kind, "subscriptions" or "history". The answer
   * arrives through `fraitubeNativeResult`: the file's name and the ID its contents are fetched with, as
   * JSON, or an empty text when no file was chosen. A NewPipe history backup is read with the given
   * statement and its values as a JSON list, and its contents are the rows found.
   */
  chooseFile(callId: string, kind: string, sql: string, params: string): void
  /**
   * Asks with Android's save picker where to save a file sent with uploadStart and uploadChunk, under a
   * suggested name. The answer arrives through `fraitubeNativeResult`: the saved file's name, or an
   * empty text when no place was chosen.
   */
  saveFile(callId: string, uploadId: string, name: string, mimeType: string): void
  /** Starts a file the page sends to the Android side in pieces, and returns its ID. */
  uploadStart(): string
  /** Adds one piece, as base64, to a file started with uploadStart. */
  uploadChunk(uploadId: string, base64: string): void
  /** A consistent copy of the database: JSON with the ID its contents are fetched with, or the error. */
  backupCopy(): string
  /**
   * Puts the database sent with uploadStart and uploadChunk in the place of this phone's, keeping this
   * phone's ID and the tables named in the first JSON list, and emptying the tables named in the
   * second. Answers with an empty text, or the error.
   */
  restoreDatabase(uploadId: string, keepTables: string, clearTables: string): string
  /**
   * One file call of the sync engine on the app's private sync folder: "mkdir", "readdir", "readFile",
   * "writeFile" (the contents as base64), "rename" (the new path), "rm", or "clear", which empties
   * the whole folder. Answers with JSON holding the value, or the error.
   */
  syncFile(op: string, path: string, arg: string): string
  /**
   * Opens Android's folder picker for the sync folder and keeps the access to it. The answer arrives
   * through `fraitubeNativeResult`: the folder's name, or an empty text when none was chosen. The folder
   * is used only after `useSyncFolder`.
   */
  chooseSyncFolder(callId: string): void
  /** Syncs through the folder just picked from now on. Call it once the changed sync place is noted. */
  useSyncFolder(): void
  /**
   * Saves the WebDAV password for an address; an empty password removes it. The Android side keeps the
   * password with its address and sends it only there. Answers with an empty text, or the error.
   */
  setSyncPassword(address: string, password: string): string
  /** Whether a password is saved for this very address. */
  hasSyncPassword(address: string): boolean
  /** Saves the sync code, encrypted by Android; an empty text removes it. Answers with an empty text, or the error. */
  setSyncCode(code: string): string
  /** The saved sync code, or an empty text. */
  getSyncCode(): string
  /** The name the phone goes by. */
  deviceName(): string
  /**
   * Copies sync files between the private sync folder and the place the phone syncs through: "pull"
   * brings the other computers' files in, "push" sends this phone's out, and "delete" deletes the files
   * of other computers that the details name by computer ID as "files". The details are JSON with the
   * mode ("folder" or "webdav"), the computer ID and, for WebDAV, the address and user name. The
   * answer arrives through `fraitubeNativeResult`: for "pull", JSON with the names listed at the place
   * by computer ID, otherwise an empty text, or the error.
   */
  syncTransfer(callId: string, direction: string, details: string): void
  /** Asks a yes or no question in a dialog. The answer arrives through `fraitubeNativeResult`: "yes", or an empty text. */
  confirm(callId: string, title: string, message: string, yesLabel: string): void
  /** Loads the app's page anew. */
  reload(): void
  /** Registers a request to FraiTube's releases on GitHub; its answer is fetched like any other. */
  updateRequest(details: string, bodyBase64: string): string
  /**
   * Downloads a release file of FraiTube from GitHub, of the given size in bytes as text, and keeps it
   * only when its SHA-256 matches. Progress arrives through `fraitubeUpdateProgress`, and the answer
   * through `fraitubeNativeResult`: an empty text, or the error.
   */
  downloadUpdate(callId: string, url: string, size: string, sha256: string): void
  /** Hands the downloaded file to Android's installer. The answer arrives through `fraitubeNativeResult`: an empty text, or the error. */
  installUpdate(callId: string): void
  /** Shows the notification that a newer version is out; tapping it opens the About page. */
  notifyUpdate(version: string): void
  /** Runs a task in the hidden page that has a site's address; the answer arrives through `fraitubeNativeResult`. */
  run(callId: string, site: HiddenSite, kind: string, payload: string): void
  /** The size in bytes of one file of the verbose log, 0 when it does not exist. Throws for any other file name. */
  logSize(name: string): number
  /** Adds text to the end of one file of the verbose log. */
  logAppend(name: string, text: string): void
  /** Renames one file of the verbose log to another of its names, replacing the file there. */
  logRename(from: string, to: string): void
  /** Deletes one file of the verbose log. */
  logRemove(name: string): void
  /** Tells the Android side whether Verbose logging is on, so it keeps or drops what it notes itself. */
  logSetEnabled(on: boolean): void
  /** What the Android side noted since the last call: a JSON list of entries with `time` in milliseconds, `level` and `message`. */
  logTakeEvents(): string
  /** The Android version and the phone's model, for the log's first lines. */
  systemInfo(): string
  /**
   * Asks with Android's save picker where to save a copy of the whole verbose log, under a suggested
   * name. The answer arrives through `fraitubeNativeResult`: the saved file's name, or an empty text
   * when no place was chosen.
   */
  saveLog(callId: string, name: string): void
}

/** The sites a hidden page can have the address of. */
export type HiddenSite = 'mobile' | 'desktop'

/**
 * A task the hidden page runs: minting a playback token, running YouTube's player script, or making a
 * request with the web view's own network code.
 */
export interface HiddenTask {
  /** Given by the Android side and handed back with the answer. */
  id: string
  kind: 'token' | 'eval' | 'fetch'
  payload: string
}

/** What the Android side offers the hidden page. */
export interface HiddenNative extends NativeRequests {
  /** The task this page was loaded for, as JSON, or an empty string when there is none. */
  takeTask(): string
  /** Hands back the result of the task with this ID, or why it failed. */
  done(id: string, ok: boolean, value: string): void
}

declare global {
  interface Window {
    FraiTubeNative: AppNative
    FraiTubeHidden: HiddenNative
    fraitubeNativeResult: (callId: string, ok: boolean, value: string) => void
    /** The bytes of an update download received so far. */
    fraitubeUpdateProgress?: (received: number) => void
  }
}

export function toBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunk = 0x8000
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk))
  }
  return btoa(binary)
}

/**
 * Sends requests through the Android side, which allows only the hosts it knows. The request is
 * registered with its body, then its answer is fetched from the page's own address under `answerPath`.
 */
export function createNativeSender(native: NativeRequests, answerPath: string): SendRequest {
  const pageFetch = window.fetch.bind(window)
  return async (url, init, prepare) => {
    const signal = init?.signal ?? undefined
    signal?.throwIfAborted()

    const given = plainHeaders(init?.headers)
    const method = (init?.method ?? 'GET').toUpperCase()
    if (method !== 'GET' && method !== 'POST') {
      throw new TypeError(`Unsupported method ${method}`)
    }
    const body = init?.body == null ? '' : toBase64(new Uint8Array(await new Response(init.body).arrayBuffer()))

    const id = native.request(JSON.stringify({ url, method, headers: prepare(url, given) }), body)
    const answer = await pageFetch(`${answerPath}${id}`, { signal })
    const status = Number(answer.headers.get('x-fraitube-status'))
    if (!Number.isInteger(status) || status < 200) {
      throw new TypeError(decodeURIComponent(answer.headers.get('x-fraitube-error') ?? '') || 'The request failed')
    }

    const headers = JSON.parse(decodeURIComponent(answer.headers.get('x-fraitube-headers') ?? '%5B%5D')) as [string, string][]
    const noBody = status === 204 || status === 304
    return new Response(noBody ? null : answer.body, {
      status,
      statusText: decodeURIComponent(answer.headers.get('x-fraitube-status-text') ?? ''),
      headers
    })
  }
}

/** A fetch function that sends requests through the Android side. */
export function createNativeFetch(native: NativeRequests, answerPath: string, prepare: PrepareHeaders = (_url, headers) => headers): typeof fetch {
  const send = createNativeSender(native, answerPath)
  return async (input, init) => {
    const parts = await requestParts(input, init)
    return send(parts.url, parts.init, prepare)
  }
}
