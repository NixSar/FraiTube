import { array, dig, object, text } from './json'

// The mobile site answers with the same content as the desktop site, in cards and lists of its own.
// These functions lay an answer out as the desktop site does, so one set of readers serves both.

type Json = Record<string, unknown>

const DESCRIPTION_PANEL = 'video-description-ep-identifier'
const DESKTOP_DESCRIPTION_PANEL = 'engagement-panel-structured-description'
const COMMENTS_PANEL = 'engagement-panel-comments-section'
const COMMENTS_SECTION = 'comment-item-section'
/** Items of the channel page the app does not read and the desktop site does not have. */
const MOBILE_ONLY = ['channelSearchBoxRenderer', 'channelFeaturedVideoRenderer']

/** The given fields that are there. */
function present(fields: Json): Json {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined))
}

function simple(value: string): Json {
  return { simpleText: value }
}

/** A text with only its first part, which names the channel where "Playlist" follows it. */
function firstRun(value: unknown): unknown {
  const [first] = array(dig(value, 'runs'))
  return first === undefined ? value : { runs: [first] }
}

function videoCard(card: Json): Json {
  const overlays = array(card['thumbnailOverlays'])
  const timed = overlays.some((overlay) => dig(overlay, 'thumbnailOverlayTimeStatusRenderer') !== undefined)
  return present({
    ...card,
    title: card['headline'] ?? card['title'],
    ownerText: card['shortBylineText'],
    channelThumbnailSupportedRenderers: card['channelThumbnail'],
    // A card without a time on its picture counts as live, so one that names a length gets it there.
    thumbnailOverlays: timed || card['lengthText'] === undefined
      ? overlays
      : [...overlays, { thumbnailOverlayTimeStatusRenderer: { text: card['lengthText'], style: 'DEFAULT' } }]
  })
}

function playlistCard(card: Json): Json {
  return present({ ...card, shortBylineText: firstRun(card['shortBylineText']), longBylineText: firstRun(card['longBylineText'] ?? card['shortBylineText']) })
}

/** A Shorts card. The channel page's names its title only in the text for screen readers. */
function shortsCard(card: Json): Json {
  const shown = object(card['overlayMetadata']) ?? {}
  const spoken = typeof card['accessibilityText'] === 'string' ? card['accessibilityText'] : ''
  const [, title] = /^(.+), [0-9.,]+(?: thousand| million| billion)? views?\b.* - play Short$/s.exec(spoken) ?? []
  return {
    ...card,
    overlayMetadata: present({
      ...shown,
      primaryText: shown['primaryText'] ?? (title === undefined ? undefined : { content: title }),
      secondaryText: shown['secondaryText'] ?? dig(array(dig(shown, 'secondRow', 'metadataParts'))[0], 'text')
    })
  }
}

/** The channel page's search is a tab that opens a box on the desktop site. */
function isSearchTab(tab: Json): boolean {
  const url = dig(tab, 'endpoint', 'commandMetadata', 'webCommandMetadata', 'url')
  return typeof url === 'string' && url.endsWith('/search')
}

/** A text made of parts as one text with links at places in it. */
function attributedText(value: unknown): Json {
  let content = ''
  const commandRuns: Json[] = []
  for (const run of array(dig(value, 'runs'))) {
    const part = dig(run, 'text')
    if (typeof part !== 'string') continue
    const command = dig(run, 'navigationEndpoint')
    if (command !== undefined) {
      commandRuns.push({ startIndex: content.length, length: part.length, onTap: { innertubeCommand: command } })
    }
    content += part
  }
  return { content, commandRuns }
}

/** One answer's translation. Comments keep their content apart from the list, so it is gathered on the way. */
class Translation {
  readonly mutations: Json[] = []

  private comment(comment: Json): Json {
    const id = String(comment['commentId'] ?? '')
    const heart = dig(comment, 'creatorHeart', 'creatorHeartRenderer')
    const hearted = dig(heart, 'isHearted') === true
    const badge = dig(comment, 'authorCommentBadge', 'authorCommentBadgeRenderer', 'icon', 'iconType')
    const thumbnails = (value: unknown): unknown => dig(array(dig(value, 'thumbnails')).at(-1), 'url')
    this.mutations.push(
      {
        entityKey: `comment-${id}`,
        payload: {
          commentEntityPayload: {
            properties: { commentId: id, content: attributedText(comment['contentText']), publishedTime: text(comment['publishedTimeText']) },
            author: {
              displayName: text(comment['authorText']),
              channelId: dig(comment, 'authorEndpoint', 'browseEndpoint', 'browseId'),
              avatarThumbnailUrl: thumbnails(comment['authorThumbnail']),
              isCreator: comment['authorIsChannelOwner'] === true,
              isVerified: typeof badge === 'string' && badge.startsWith('CHECK')
            },
            toolbar: {
              likeCountNotliked: text(comment['voteCount']),
              replyCount: comment['replyCount'],
              heartActiveTooltip: dig(heart, 'heartedTooltip'),
              creatorThumbnailUrl: thumbnails(dig(heart, 'creatorThumbnail'))
            }
          }
        }
      },
      { entityKey: `state-${id}`, payload: { engagementToolbarStateEntityPayload: { heartState: hearted ? 'TOOLBAR_HEART_STATE_HEARTED' : 'TOOLBAR_HEART_STATE_UNHEARTED' } } }
    )
    return present({
      commentKey: `comment-${id}`,
      toolbarStateKey: `state-${id}`,
      pinnedText: text(dig(comment, 'pinnedCommentBadge', 'pinnedCommentBadgeRenderer', 'label')) || undefined
    })
  }

  /** The entry of a renderer under its desktop name, its content already translated. */
  private entry(name: string, value: Json): [string, unknown] {
    switch (name) {
      case 'videoWithContextRenderer':
      case 'compactVideoRenderer':
        return ['videoRenderer', videoCard(value)]
      case 'compactChannelRenderer':
        return ['channelRenderer', value]
      case 'compactPlaylistRenderer':
        return ['playlistRenderer', playlistCard(value)]
      case 'shortsLockupViewModel':
        return [name, shortsCard(value)]
      case 'singleColumnBrowseResultsRenderer':
        return ['twoColumnBrowseResultsRenderer', value]
      case 'tabRenderer':
        return [isSearchTab(value) ? 'expandableTabRenderer' : name, value]
      case 'commentRenderer':
        return ['commentViewModel', this.comment(value)]
      case 'commentThreadRenderer': {
        const { comment, ...rest } = value
        return [name, comment === undefined ? value : { ...rest, commentViewModel: comment }]
      }
      default:
        return [name, value]
    }
  }

  translate(value: unknown): unknown {
    if (Array.isArray(value)) {
      return value.filter((item) => !MOBILE_ONLY.some((name) => dig(item, name) !== undefined)).map((item) => this.translate(item))
    }
    const source = object(value)
    if (!source) {
      return value
    }
    return Object.fromEntries(Object.entries(source).map(([name, inner]) => {
      const translated = this.translate(inner)
      const card = object(translated)
      return card ? this.entry(name, card) : [name, translated]
    }))
  }
}

/** A channel page's description of itself, with the channel's name alone as its title. */
function channelDescription(answer: Json): Json {
  const title = dig(answer, 'metadata', 'channelMetadataRenderer', 'title')
  const described = object(dig(answer, 'microformat', 'microformatDataRenderer'))
  return title === undefined || !described ? {} : { microformat: { microformatDataRenderer: { ...described, title } } }
}

/** What a playlist page says about the playlist, which the desktop site keeps in a sidebar. */
function playlistSidebar(answer: Json): Json {
  const page = dig(answer, 'header', 'pageHeaderRenderer', 'content', 'pageHeaderViewModel')
  if (page === undefined || answer['metadata'] !== undefined) {
    return {}
  }
  const parts = array(dig(page, 'metadata', 'contentMetadataViewModel', 'metadataRows')).flatMap((row) => array(dig(row, 'metadataParts')))
  const owner = parts.map((part) => dig(part, 'avatarStack', 'avatarStackViewModel')).find((part) => part !== undefined)
  const count = parts.map((part) => dig(part, 'text', 'content')).find((part) => typeof part === 'string' && /^[\d.,]+[KMB]? (videos?|episodes?|lessons?)$/i.test(part))
  const title = dig(page, 'title', 'dynamicTextViewModel', 'text', 'content') ?? dig(answer, 'header', 'pageHeaderRenderer', 'pageTitle')
  const image = dig(page, 'heroImage', 'contentPreviewImageViewModel', 'image', 'sources')
  const browse = array(dig(owner, 'text', 'commandRuns')).map((run) => dig(run, 'onTap', 'innertubeCommand')).find((command) => dig(command, 'browseEndpoint') !== undefined) ??
    dig(owner, 'rendererContext', 'commandContext', 'onTap', 'innertubeCommand')
  return {
    metadata: { playlistMetadataRenderer: { title } },
    sidebar: {
      playlistSidebarRenderer: {
        items: [
          {
            playlistSidebarPrimaryInfoRenderer: present({
              title: simple(String(title ?? '')),
              stats: typeof count === 'string' ? [simple(count)] : [],
              thumbnailRenderer: { playlistVideoThumbnailRenderer: { thumbnail: { thumbnails: array(image) } } }
            })
          },
          ...(owner === undefined
            ? []
            : [{
                playlistSidebarSecondaryInfoRenderer: {
                  videoOwner: {
                    videoOwnerRenderer: present({
                      title: { runs: [present({ text: dig(owner, 'text', 'content'), navigationEndpoint: browse })] },
                      navigationEndpoint: browse
                    })
                  }
                }
              }])
        ]
      }
    }
  }
}

function panelOf(answer: Json, identifier: string): unknown {
  return array(answer['engagementPanels'])
    .map((item) => dig(item, 'engagementPanelSectionListRenderer'))
    .find((panel) => dig(panel, 'panelIdentifier') === identifier)
}

/** The description panel under the desktop site's name, with the likes as plain numbers. */
function descriptionPanel(panel: unknown): Json {
  const items = array(dig(panel, 'content', 'structuredDescriptionContentRenderer', 'items')).map((item) => {
    const header = object(dig(item, 'videoDescriptionHeaderRenderer'))
    return header
      ? {
          videoDescriptionHeaderRenderer: {
            ...header,
            factoid: array(header['factoid']).map((fact) => dig(fact, 'sentimentFactoidRenderer', 'factoidIfIndifferent') ?? fact)
          }
        }
      : item
  })
  return { ...object(panel), panelIdentifier: DESKTOP_DESCRIPTION_PANEL, content: { structuredDescriptionContentRenderer: { items } } }
}

/** The section comments load from, with the number of comments, which the mobile site shows on its panel. */
function commentsSection(answer: Json): Json[] {
  const panel = panelOf(answer, COMMENTS_PANEL)
  const section = array(dig(panel, 'content', 'sectionListRenderer', 'contents'))
    .map((item) => object(dig(item, 'itemSectionRenderer')))
    .find((item) => item !== undefined)
  if (!section) {
    return []
  }
  const count = text(dig(panel, 'header', 'engagementPanelTitleHeaderRenderer', 'contextualInfo')).trim()
  return [{
    itemSectionRenderer: {
      ...section,
      sectionIdentifier: COMMENTS_SECTION,
      ...(count && { header: { commentsHeaderRenderer: { countText: simple(`${count} ${count === '1' ? 'Comment' : 'Comments'}`) } } })
    }
  }]
}

/** What stands beside and under a video. */
function watchResults(answer: Json): Json {
  const watch = dig(answer, 'contents', 'singleColumnWatchNextResults')
  if (watch === undefined) {
    return {}
  }
  const sections = array(dig(watch, 'results', 'results', 'contents'))
  const slim = sections.flatMap((section) => array(dig(section, 'slimVideoMetadataSectionRenderer', 'contents')))
  const subtitle = slim.map((part) => dig(part, 'videoMetadataViewModel', 'videoSubtitle', 'videoSubtitleViewModel')).find((part) => part !== undefined)
  const bar = slim
    .map((part) => dig(part, 'compactifyVideoActionBarViewModel', 'channelBar', 'compactChannelBarViewModel', 'channelBarHeader', 'channelBarHeaderViewModel'))
    .find((part) => part !== undefined)
  const description = array(dig(panelOf(answer, DESCRIPTION_PANEL), 'content', 'structuredDescriptionContentRenderer', 'items'))
    .map((item) => dig(item, 'videoDescriptionHeaderRenderer'))
    .find((item) => item !== undefined)
  const shown = (value: unknown): Json | undefined => (typeof value === 'string' && value ? simple(value) : undefined)
  const subscribers = dig(bar, 'subtitle')
  const related = sections
    .map((section) => dig(section, 'itemSectionRenderer'))
    .filter((section) => dig(section, 'sectionIdentifier') === 'related-items')
    .flatMap((section) => array(dig(section, 'contents')))
  return {
    contents: {
      twoColumnWatchNextResults: present({
        results: {
          results: {
            contents: [
              {
                videoPrimaryInfoRenderer: present({
                  viewCount: { videoViewCountRenderer: present({ viewCount: dig(description, 'views'), shortViewCount: shown(dig(subtitle, 'viewCount', 'content')) }) },
                  relativeDateText: shown(dig(subtitle, 'dateA11yLabel') ?? dig(subtitle, 'date', 'content')),
                  dateText: dig(description, 'publishDate')
                })
              },
              {
                videoSecondaryInfoRenderer: {
                  owner: {
                    videoOwnerRenderer: present({
                      thumbnail: { thumbnails: array(dig(bar, 'avatar', 'avatarViewModel', 'image', 'sources')) },
                      subscriberCountText: typeof subscribers === 'string' && subscribers
                        ? simple(/subscriber/i.test(subscribers) ? subscribers : `${subscribers} subscribers`)
                        : undefined
                    })
                  }
                }
              },
              ...commentsSection(answer)
            ]
          }
        },
        secondaryResults: { secondaryResults: { results: related } },
        autoplay: dig(watch, 'autoplay')
      })
    },
    engagementPanels: array(answer['engagementPanels']).map((item) => {
      const panel = dig(item, 'engagementPanelSectionListRenderer')
      return dig(panel, 'panelIdentifier') === DESCRIPTION_PANEL ? { engagementPanelSectionListRenderer: descriptionPanel(panel) } : item
    })
  }
}

/** An answer of the mobile site to a search, a channel, a playlist, a video's watch data or its comments, laid out as the desktop site's. */
export function toDesktopLayout(answer: unknown): unknown {
  const translation = new Translation()
  const translated = object(translation.translate(answer))
  if (!translated) {
    return answer
  }
  // The search page's own header holds nothing the app reads, in a shape the desktop site does not have.
  // A search's next page is read only when it has one.
  if (dig(translated, 'contents', 'sectionListRenderer') !== undefined || translated['onResponseReceivedCommands'] !== undefined) {
    translated['header'] = { searchHeaderRenderer: {} }
  }
  const known = array(dig(translated, 'frameworkUpdates', 'entityBatchUpdate', 'mutations'))
  return {
    ...translated,
    ...channelDescription(translated),
    ...playlistSidebar(translated),
    ...watchResults(translated),
    ...(translation.mutations.length > 0 && { frameworkUpdates: { entityBatchUpdate: { mutations: [...known, ...translation.mutations] } } })
  }
}

/** Whether an address gives an answer in the mobile site's own layout. */
export function hasMobileLayout(url: string): boolean {
  return /^https:\/\/m\.youtube\.com\/youtubei\/v1\/(search|browse|next)\?/.test(url)
}

/** A fetch whose answers from the mobile site come laid out as the desktop site's. */
export function withDesktopLayout(fetcher: typeof fetch): typeof fetch {
  return async (input, init) => {
    const response = await fetcher(input, init)
    const url = input instanceof Request ? input.url : String(input)
    if (!response.ok || !hasMobileLayout(url.replace('https://www.youtube.com/', 'https://m.youtube.com/'))) {
      return response
    }
    return new Response(JSON.stringify(toDesktopLayout(await response.json())), {
      status: response.status,
      headers: { 'content-type': 'application/json' }
    })
  }
}
