import { randomUUID } from 'node:crypto'
import type { Session } from 'youtubei.js'
import { keptCommentPages, newestToken, readCommentPage, readCommentsSection, type CommentPages, type CommentsSection, type RawCommentPage } from './comments'
import { remember } from './remember'
import type { CommentPage, CommentSort, CommentsRequest } from './types'

/** Comment continuation tokens kept per video, enough for many pages and their replies. */
const REMEMBERED_COMMENT_TOKENS = 2000

/** What loads one page of comments: YouTube's token, and the session it was given to. */
interface PageSource {
  token: string
  session: Session
}

/** A video's comments, ready once its watch data is read. */
interface VideoComments extends CommentPages<PageSource> {
  session: Session
  comments: CommentsSection
}

export interface CommentReader {
  /** Readies a video's comments; the pages it already handed out stay, so shown comments can still load more. */
  ready(videoId: string, session: Session, watchData: unknown): void
  /** Loads comments, more comments or replies of a video whose comments are ready. */
  comments(request: CommentsRequest): Promise<CommentPage>
}

export function createCommentReader(): CommentReader {
  const states = new Map<string, VideoComments>()

  /** Gives a page an ID in place of YouTube's token, so tokens never leave this process. */
  function commentHandle(video: VideoComments, session: Session, token: string | undefined): string | undefined {
    if (!token) return undefined
    const handle = randomUUID()
    video.commentTokens.set(handle, { token, session })
    for (const oldest of video.commentTokens.keys()) {
      if (video.commentTokens.size <= REMEMBERED_COMMENT_TOKENS) break
      video.commentTokens.delete(oldest)
    }
    return handle
  }

  async function requestCommentPage(video: VideoComments, videoId: string, token: string, session = video.session): Promise<RawCommentPage> {
    const result = await session.actions.execute('/next', { continuation: token })
    const page = readCommentPage(result.data, videoId)
    video.commentSortTokens.top ??= page.sortTokens.top
    video.commentSortTokens.newest ??= page.sortTokens.newest
    return page
  }

  /** The first page in the asked order; the sort menu that names the orders comes with the first page. */
  async function firstCommentPage(video: VideoComments, videoId: string, sort: CommentSort, sectionToken: string): Promise<RawCommentPage> {
    const known = video.commentSortTokens[sort]
    if (known) {
      return requestCommentPage(video, videoId, known)
    }
    const top = await requestCommentPage(video, videoId, sectionToken)
    const newest = video.commentSortTokens.newest ?? newestToken(sectionToken, videoId)
    return sort === 'newest' && newest ? requestCommentPage(video, videoId, newest) : top
  }

  return {
    ready(videoId, session, watchData) {
      const previous = states.get(videoId)
      const kept = keptCommentPages<PageSource>(previous)
      if (previous?.session.context.client.clientName !== session.context.client.clientName) {
        // Another way of reaching YouTube gives its own first pages.
        kept.commentSortTokens = {}
      }
      remember(states, videoId, { session, comments: readCommentsSection(watchData), ...kept })
    },
    async comments(request) {
      const video = states.get(request.videoId)
      if (!video) {
        throw new Error('This video was not loaded')
      }
      let page: RawCommentPage
      let session = video.session
      if (request.continuation) {
        const source = video.commentTokens.get(request.continuation)
        if (!source) {
          throw new Error('These comments have expired. Open the video again.')
        }
        session = source.session
        page = await requestCommentPage(video, request.videoId, source.token, session)
      } else if (video.comments.token) {
        page = await firstCommentPage(video, request.videoId, request.sort, video.comments.token)
      } else {
        return { comments: [], countText: '', turnedOffText: video.comments.turnedOffText }
      }
      return {
        comments: page.comments.map((comment) => ({ ...comment, replies: commentHandle(video, session, comment.replies) })),
        continuation: commentHandle(video, session, page.continuation),
        countText: page.countText || (request.continuation ? '' : video.comments.countText ?? ''),
        turnedOffText: ''
      }
    }
  }
}
