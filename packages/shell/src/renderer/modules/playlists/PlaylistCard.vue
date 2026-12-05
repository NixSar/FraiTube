<script setup lang="ts">
import { computed } from 'vue'
import { cardDetails } from '../../components/videoCard'

/** One playlist in a grid: its picture with a mark that it is a playlist, its name and details. */
const props = defineProps<{
  playlistId: string
  title: string
  /** Empty for a playlist without videos. */
  thumbnail: string
  details: readonly (string | undefined)[]
}>()

const detailsText = computed(() => cardDetails(props.details))
</script>

<template>
  <article class="playlist-card">
    <RouterLink
      class="link"
      :to="{ name: 'playlist', params: { playlistId } }"
    >
      <div class="thumbnail">
        <img
          v-if="thumbnail"
          :src="thumbnail"
          alt=""
          loading="lazy"
          decoding="async"
        >
        <span class="badge">Playlist</span>
      </div>
      <div class="text">
        <div
          class="title"
          :title="title"
        >
          {{ title }}
        </div>
        <div
          v-if="detailsText"
          class="meta"
        >
          {{ detailsText }}
        </div>
      </div>
    </RouterLink>
    <div
      v-if="$slots['actions']"
      class="actions"
    >
      <slot name="actions" />
    </div>
  </article>
</template>

<style scoped>
.playlist-card {
  display: flex;
  flex-direction: column;
  min-inline-size: 0;
}

.link {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 4px;
  border-radius: 8px;
  color: var(--color-text);
  text-decoration: none;
}

.link:hover {
  background: var(--color-hover);
}

/* Two edges above the picture show a stack of videos. */
.thumbnail {
  position: relative;
  aspect-ratio: 16 / 9;
  margin-block-start: 6px;
  border-radius: 8px;
  background: var(--color-surface);
  box-shadow:
    0 -3px 0 -1px var(--color-border),
    0 -6px 0 -2px color-mix(in srgb, var(--color-border) 60%, transparent);
}

.thumbnail img {
  display: block;
  inline-size: 100%;
  block-size: 100%;
  border-radius: 8px;
  object-fit: cover;
}

.badge {
  position: absolute;
  inset-inline-end: 6px;
  inset-block-end: 6px;
  padding: 1px 5px;
  border-radius: 4px;
  background: rgb(0 0 0 / 80%);
  color: #ffffff;
  font-size: 0.8rem;
}

.text {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-inline-size: 0;
}

.title {
  display: -webkit-box;
  overflow: hidden;
  font-weight: 600;
  line-clamp: 2;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow-wrap: anywhere;
}

.meta {
  opacity: 0.75;
  font-size: 0.9rem;
}

.actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 4px;
  padding-inline: 4px;
}
</style>
