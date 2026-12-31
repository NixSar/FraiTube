import { mintPoToken } from '@fraitube/youtube/botguard'
import { createVisit, newCookies, ownBrands, phoneBrands } from '@fraitube/youtube/phoneBrowser'
import { MOBILE_ORIGIN } from '@fraitube/youtube/mobileSite'
import type { PoTokenRequest } from '@fraitube/youtube/types'
import { createNativeFetch, createNativeSender, type HiddenTask } from './native'

// Runs in the hidden pages, which have the address of YouTube's mobile or desktop site. A page is loaded
// once per task: it takes its task from the Android side, runs it and hands the result back.

const native = window.FraiTubeHidden

/** What the desktop site's own pages send with their requests. */
const ownPageHeaders = { origin: location.origin, referer: `${location.origin}/`, 'x-youtube-bootstrap-logged-in': 'false' }

// The web view's own fetch, which goes out through the web view's network code.
const webFetch = window.fetch.bind(window)

// Every request the token needs goes through the Android side, so no browser rule about other sites applies.
const NET_PATH = '/_fraitube/net/'
window.fetch = location.origin === MOBILE_ORIGIN
  ? createVisit(createNativeSender(native, NET_PATH), phoneBrands(ownBrands()), newCookies(Intl.DateTimeFormat().resolvedOptions().timeZone))
  : createNativeFetch(native, NET_PATH, (url, headers) => url.startsWith(`${location.origin}/`) ? { ...headers, ...ownPageHeaders } : headers)

/** Makes one request with the web view's own network code and returns its answer as JSON. */
async function webRequest(payload: string): Promise<string> {
  const request = JSON.parse(payload) as { url: string; method: string; headers: Record<string, string>; body: string }
  const response = await webFetch(request.url, {
    method: request.method,
    headers: request.headers,
    body: request.method === 'POST' ? request.body : undefined,
    credentials: 'omit'
  })
  const headers: [string, string][] = []
  response.headers.forEach((value, name) => headers.push([name, value]))
  return JSON.stringify({ status: response.status, headers, body: await response.text() })
}

async function run(task: HiddenTask): Promise<string> {
  if (task.kind === 'token') {
    return mintPoToken(JSON.parse(task.payload) as PoTokenRequest)
  }
  if (task.kind === 'fetch') {
    return webRequest(task.payload)
  }
  const result: unknown = new Function(`return ${task.payload}`)()
  return JSON.stringify(result)
}

const taken = native.takeTask()
if (taken) {
  const task = JSON.parse(taken) as HiddenTask
  // The answer carries the task's ID, so one that arrives late is not taken for the next task's.
  run(task).then(
    (value) => native.done(task.id, true, value),
    (cause: unknown) => native.done(task.id, false, cause instanceof Error ? cause.message : String(cause))
  )
}
