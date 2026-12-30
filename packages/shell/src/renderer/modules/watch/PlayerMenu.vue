<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, useTemplateRef, watch } from 'vue'
import AppIcon from '../../components/AppIcon.vue'
import type { IconName } from '../../components/icons'
import { nextMenuIndex } from './controlsVisibility'

/**
 * A button of the control bar with a menu above it that picks one of its items. The model names the
 * menu that is open, so only one is open at a time. `on` marks the button.
 */
const props = defineProps<{
  name: string
  icon: IconName
  items: { id: string; label: string }[]
  chosen: string
  maxHeight: number
  title?: string
  on?: boolean
  disabled?: boolean
}>()
const emit = defineEmits<{ choose: [id: string] }>()
const openMenu = defineModel<string>({ required: true })
const open = computed(() => openMenu.value === props.name)

const group = useTemplateRef<HTMLSpanElement>('group')
const menu = useTemplateRef<HTMLDivElement>('menu')
const button = useTemplateRef<HTMLButtonElement>('button')

function menuItems(): HTMLButtonElement[] {
  return [...(menu.value?.querySelectorAll('button') ?? [])]
}

/** The space, in pixels, from the player's left edge to the button's right one, which the menu lines up with. */
const room = ref(0)

function toggle(): void {
  room.value = group.value ? group.value.offsetLeft + group.value.offsetWidth : 0
  openMenu.value = open.value ? '' : props.name
}

function stopListening(): void {
  window.removeEventListener('pointerdown', onPointerDown, true)
  window.removeEventListener('keydown', onKeyDown, true)
}

watch(open, async (isOpen) => {
  if (!isOpen) {
    stopListening()
    return
  }
  window.addEventListener('pointerdown', onPointerDown, true)
  window.addEventListener('keydown', onKeyDown, true)
  // Focus moves to the current choice, so the arrow keys start from it.
  await nextTick()
  const items = menuItems()
  const current = items.find((item) => item.getAttribute('aria-checked') === 'true') ?? items[0]
  current?.focus()
})

onBeforeUnmount(() => {
  stopListening()
  if (open.value) {
    openMenu.value = ''
  }
})

/** Closes the menu; focus that was inside it goes back to the button. */
function closeKeepingFocus(): void {
  const hadFocus = menu.value?.contains(document.activeElement) === true
  openMenu.value = ''
  if (hadFocus) {
    button.value?.focus()
  }
}

function choose(id: string): void {
  closeKeepingFocus()
  emit('choose', id)
}

/** Up and Down move between the menu's items, going round at the ends. */
function onArrows(event: KeyboardEvent): void {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') {
    return
  }
  event.preventDefault()
  const items = menuItems()
  const current = items.findIndex((item) => item === document.activeElement)
  items[nextMenuIndex(current, items.length, event.key === 'ArrowDown' ? 1 : -1)]?.focus()
}

function onPointerDown(event: PointerEvent): void {
  const target = event.target
  const inside = target instanceof Node && (menu.value?.contains(target) || button.value?.contains(target))
  if (!inside) {
    openMenu.value = ''
  }
}

function onKeyDown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.stopPropagation()
    closeKeepingFocus()
  }
}
</script>

<template>
  <span
    ref="group"
    class="menu-group"
  >
    <button
      ref="button"
      type="button"
      class="icon-button"
      :class="{ on }"
      :title="title ?? name"
      :aria-label="name"
      aria-haspopup="menu"
      :aria-expanded="open"
      :disabled="disabled"
      @click="toggle"
    >
      <AppIcon
        :name="icon"
        :size="18"
      />
    </button>
    <div
      v-if="open"
      ref="menu"
      class="player-menu"
      role="menu"
      :aria-label="name"
      :style="{ maxBlockSize: `${maxHeight}px`, maxInlineSize: `min(16em, ${room}px)` }"
      @keydown="onArrows"
    >
      <button
        v-for="item in items"
        :key="item.id"
        type="button"
        role="menuitemradio"
        :aria-checked="item.id === chosen"
        @click="choose(item.id)"
      >
        {{ item.label }}
      </button>
    </div>
  </span>
</template>

<style scoped>
.menu-group {
  position: relative;
}

/* Opens above its button; its greatest height follows the player's, and more items than that scroll. */
.player-menu {
  position: absolute;
  inset-block-end: calc(100% + 6px);
  inset-inline-end: 0;
  z-index: 2;
  display: flex;
  flex-direction: column;
  min-inline-size: 9em;
  padding: 4px;
  overflow-y: auto;
  border-radius: 6px;
  background: rgb(0 0 0 / 85%);
  color-scheme: dark;
}

.menu-group .player-menu button {
  flex: none;
  padding: 5px 10px;
  border: none;
  border-radius: 4px;
  background: none;
  text-align: start;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  cursor: pointer;
}

.menu-group .player-menu button:hover,
.menu-group .player-menu button:focus-visible {
  background: rgb(255 255 255 / 15%);
  outline: none;
}

.menu-group .player-menu button[aria-checked="true"] {
  color: var(--color-accent);
  font-weight: bold;
}
</style>
