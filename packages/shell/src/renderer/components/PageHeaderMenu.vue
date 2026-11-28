<!-- A page header's ⋮ menu, which stands in for the header's buttons on phones and narrow windows; hidden on wider ones. -->
<script setup lang="ts">
import VideoMenu from './VideoMenu.vue'
import type { VideoMenuItem } from './videoMenu'

defineProps<{ items: VideoMenuItem[] }>()
</script>

<template>
  <span class="page-header-menu">
    <VideoMenu :items="items" />
  </span>
</template>

<style scoped>
.page-header-menu {
  display: none;
}

@media (width < 600px) {
  .page-header-menu {
    display: block;
  }

  /* The same touch size as every other ⋮ button on the phone. */
  .page-header-menu :deep(.more) {
    inline-size: 48px;
    block-size: 48px;
    font-size: 1.4rem;
  }
}
</style>
