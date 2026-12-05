/**
 * A playlist's card, as a search or a channel's Playlists tab shows it: a stack of thumbnails with the
 * video count, and under the title the channel, when the card names one.
 */
export function playlistCard(contentId: string, options: { owner?: { id: string; name: string }; type?: string } = {}): Record<string, unknown> {
  const { owner, type = 'PLAYLIST' } = options
  return {
    lockupViewModel: {
      contentId,
      contentType: `LOCKUP_CONTENT_TYPE_${type}`,
      contentImage: {
        collectionThumbnailViewModel: {
          primaryThumbnail: {
            thumbnailViewModel: {
              image: { sources: [{ url: 'https://i.ytimg.com/vi/firstvideo1/hqdefault.jpg', width: 480, height: 270 }] },
              overlays: [{ thumbnailOverlayBadgeViewModel: { thumbnailBadges: [{ thumbnailBadgeViewModel: { text: '42 videos', badgeStyle: 'THUMBNAIL_OVERLAY_BADGE_STYLE_DEFAULT' } }] } }]
            }
          }
        }
      },
      metadata: {
        lockupMetadataViewModel: {
          title: { content: `List ${contentId}` },
          metadata: {
            contentMetadataViewModel: {
              metadataRows: [
                {
                  metadataParts: owner
                    ? [{ text: { content: owner.name, commandRuns: [{ startIndex: 0, length: owner.name.length, onTap: { innertubeCommand: { browseEndpoint: { browseId: owner.id } } } }] } }, { text: { content: 'Playlist' } }]
                    : [{ text: { content: 'Playlist' } }]
                },
                { metadataParts: [{ text: { content: 'View full playlist' } }] }
              ]
            }
          }
        }
      },
      rendererContext: {}
    }
  }
}
