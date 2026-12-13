<script setup lang="ts">
import {
  computed,
  nextTick,
  provide,
  ref,
  onMounted,
  onUnmounted,
  useTemplateRef,
  watch,
} from 'vue'
import { useRoute } from 'vue-router'
import { useLayoutStore } from '@/stores/layout'
import AppMenubar from './AppMenubar.vue'
import AppSidebar from './AppSidebar.vue'
import AppUpdateNotice from './AppUpdateNotice.vue'
import { PAGE_BAR } from './pageBar'

const layoutStore = useLayoutStore()
const route = useRoute()
const windowWidth = ref(window.innerWidth)

function onResize() {
  windowWidth.value = window.innerWidth
}

onMounted(() => window.addEventListener('resize', onResize))
onUnmounted(() => window.removeEventListener('resize', onResize))

const main = useTemplateRef<HTMLElement>('main')
/**
 * The keyboard (Page Down, Space, the arrows) scrolls whatever holds the
 * focus, and the document no longer scrolls: <main> takes the focus when the
 * app opens and on each new page, unless the page put it inside itself. A
 * change of the query only (a filter, a tab) leaves the focus alone.
 */
function focusContent() {
  const el = main.value
  if (el && !el.contains(document.activeElement)) el.focus({ preventScroll: true })
}
onMounted(focusContent)
/**
 * <main> is the one scroller of every page, so a new page would open at the offset the last one
 * had. The reset runs before the new page renders (a `pre` watcher), so a page that places its own
 * list while it mounts (Transactions: today, or a jumped-to day) keeps what it sets. A change of
 * the query only (a filter, a tab, a jump to a date) keeps the offset.
 */
watch(
  () => route.path,
  () => {
    if (main.value) main.value.scrollTop = 0
    nextTick(focusContent)
  },
)

const position = computed(() => layoutStore.effectivePosition(windowWidth.value))
const isHorizontal = computed(() => position.value === 'top' || position.value === 'bottom')
const isTop = computed(() => position.value === 'top')
const isLeft = computed(() => position.value === 'left')

// The top bar holds the page's title and actions on a phone with the nav at the top; a PC with
// the nav at the top keeps the title in the page (its wide menubar has the items in it).
provide(PAGE_BAR, {
  inBar: computed(() => layoutStore.pageInBar(windowWidth.value)),
  titleHidden: ref(false),
})
</script>

<template>
  <div class="relative flex h-dvh overflow-hidden" :class="isHorizontal ? 'flex-col' : 'flex-row'">
    <!-- Exactly the viewport's height (h-dvh: without the mobile browser's address
         bar): the document never scrolls, <main> does, so the navigation stays put.
         `relative` here and on <main> makes them clip absolutely placed descendants
         too (sr-only labels), which would otherwise stretch the document and let it
         scroll. -->

    <!-- Top menubar -->
    <AppMenubar v-if="isHorizontal && isTop" />

    <!-- Left sidebar -->
    <AppSidebar v-if="!isHorizontal && isLeft" />

    <!-- Content: the page's only scroller. `isolate` keeps a page's pinned toolbars
         (z-10) and the map's layers under the navigation and its dropdown menu.
         Focusable from script only, without a ring: see focusContent. -->
    <!-- The content and, under it, the new-version notice (MTKR-283): in the flow, so it sits above
         a bottom navigation and clear of a page's floating button, not over the page. -->
    <div class="flex min-h-0 min-w-0 flex-1 flex-col">
      <main
        ref="main"
        tabindex="-1"
        class="relative isolate min-h-0 min-w-0 flex-1 overflow-auto focus:outline-none"
      >
        <RouterView />
      </main>
      <AppUpdateNotice />
    </div>

    <!-- Right sidebar -->
    <AppSidebar v-if="!isHorizontal && !isLeft" />

    <!-- Bottom menubar: its menu opens upwards, there is no room below it. -->
    <AppMenubar v-if="isHorizontal && !isTop" opens-up />
  </div>
</template>
