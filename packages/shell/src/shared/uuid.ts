const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** An ID the app made with `randomUUID`: a playlist of the user's own, or a token for a next page. */
export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value)
}
