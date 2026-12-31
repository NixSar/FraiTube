/** Changes a request's headers before it leaves, for example to match what a browser sends for that address. */
export type PrepareHeaders = (url: string, headers: Record<string, string>) => Record<string, string>

/** Sends one request to an address, with its headers changed by `prepare` just before it leaves. */
export type SendRequest = (url: string, init: RequestInit | undefined, prepare: PrepareHeaders) => Promise<Response>

/** A request's headers as plain names and values. */
export function plainHeaders(headers: HeadersInit | undefined): Record<string, string> {
  const plain: Record<string, string> = {}
  new Headers(headers).forEach((value, name) => {
    plain[name] = value
  })
  return plain
}

/** A fetch call's address and its options, with what a Request object holds moved into the options. */
export async function requestParts(input: RequestInfo | URL, init?: RequestInit): Promise<{ url: string; init: RequestInit }> {
  const request = input instanceof Request ? input : undefined
  const method = (init?.method ?? request?.method ?? 'GET').toUpperCase()
  return {
    url: request?.url ?? String(input),
    init: {
      method,
      headers: { ...plainHeaders(request?.headers), ...plainHeaders(init?.headers) },
      body: init?.body ?? (request && method !== 'GET' ? await request.clone().arrayBuffer() : null),
      signal: init?.signal ?? null
    }
  }
}
