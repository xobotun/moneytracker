<script setup lang="ts">
import Menubar from 'primevue/menubar'
import Button from 'primevue/button'
import { useRoute } from 'vue-router'
import { useLayoutStore } from '@/stores/layout'
import { computed } from 'vue'
import { PAGE_ACTIONS_ID, usePageBar } from './pageBar'
import SyncStaleChip from './SyncStaleChip.vue'

const { opensUp = false } = defineProps<{
  /**
   * The bar sits at the bottom of the screen: on a narrow screen its menu
   * (a dropdown under the bar) opens above it instead.
   */
  opensUp?: boolean
}>()

const layoutStore = useLayoutStore()
const route = useRoute()
const bar = usePageBar()

/** The item's page is shown: itself, or a page under it (a budget's under Budgets). */
const isCurrent = (to: string) => route.path === to || route.path.startsWith(`${to}/`)

const menuItems = computed(() =>
  layoutStore.navItems.map((item) => ({
    label: item.label,
    icon: item.icon,
    route: item.route,
  })),
)

// Only the narrow-screen dropdown is positioned; on a wide screen the list sits in the bar.
// In bar mode (a phone, the nav at the top) the bar reads: menu button, the page's title,
// the page's actions (the end grows to hold them), Settings.
const pt = computed(() => {
  const sections: Record<string, { class: string }> = {}
  if (opensUp) sections.rootList = { class: 'top-auto! bottom-full!' }
  if (bar.inBar.value) {
    sections.button = { class: 'order-first' }
    sections.end = { class: 'flex-1 min-w-0' }
  }
  return Object.keys(sections).length > 0 ? sections : undefined
})
</script>

<template>
  <Menubar :model="menuItems" aria-label="Main" :pt="pt">
    <template #start>
      <span v-if="!bar.inBar.value" class="font-bold">MoneyTracker</span>
      <span v-else-if="!bar.titleHidden.value" class="font-bold">{{
        route.meta.title ?? 'MoneyTracker'
      }}</span>
    </template>
    <!-- Render items as real links (href, middle-click, active state)
         instead of click handlers calling router.push. -->
    <template #item="{ item, props }">
      <RouterLink v-slot="{ href, navigate }" :to="item.route" custom>
        <a
          :href="href"
          v-bind="props.action"
          :aria-current="isCurrent(item.route) ? 'page' : undefined"
          :class="{ 'font-semibold': isCurrent(item.route) }"
          @click="navigate"
        >
          <span :class="item.icon" />
          <span class="ml-2">{{ item.label }}</span>
        </a>
      </RouterLink>
    </template>
    <template #end>
      <div class="flex min-w-0 items-center gap-1">
        <!-- The page's actions land here in bar mode (Teleport); empty otherwise. -->
        <span :id="PAGE_ACTIONS_ID" class="flex min-w-0 flex-1 items-center justify-end gap-1" />
        <!-- This device has not synced for days (SYNC-13.12): opens Settings. -->
        <SyncStaleChip class="shrink-0" />
        <Button
          as="router-link"
          to="/settings"
          icon="pi pi-cog"
          aria-label="Settings"
          severity="secondary"
          text
          rounded
        />
      </div>
    </template>
  </Menubar>
</template>
