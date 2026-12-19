<script setup lang="ts">
import { computed, ref } from 'vue'
import Menu from 'primevue/menu'
import Button from 'primevue/button'
import { useRoute } from 'vue-router'
import { useLayoutStore } from '@/stores/layout'
import SyncStaleChip from './SyncStaleChip.vue'

const layoutStore = useLayoutStore()
const route = useRoute()
const isHovered = ref(false)

/** The item's page is shown: itself, or a page under it (a budget's under Budgets). */
const isCurrent = (to: string) => route.path === to || route.path.startsWith(`${to}/`)

const isExpanded = computed(() => {
  if (layoutStore.collapseMode === 'always-expanded') {
    return !layoutStore.isTemporarilyToggled
  }
  if (layoutStore.collapseMode === 'always-collapsed') {
    return layoutStore.isTemporarilyToggled
  }
  // opens-on-hover
  return isHovered.value || layoutStore.isTemporarilyToggled
})

const menuItems = computed(() =>
  layoutStore.navItems.map((item) => ({
    label: isExpanded.value ? item.label : undefined,
    icon: item.icon,
    route: item.route,
    // Collapsed items show only an icon; this keeps them named for screen readers.
    ariaLabel: item.label,
  })),
)

const toggleIcon = computed(() => {
  const pos = layoutStore.navPosition
  if (pos === 'right') {
    return isExpanded.value ? 'pi pi-chevron-right' : 'pi pi-chevron-left'
  }
  return isExpanded.value ? 'pi pi-chevron-left' : 'pi pi-chevron-right'
})

const toggleLabel = computed(() => {
  if (!isExpanded.value) return undefined
  return isExpanded.value && layoutStore.isTemporarilyToggled ? 'Unpin' : 'Pin'
})

const toggleAriaLabel = computed(() =>
  isExpanded.value ? `${toggleLabel.value} sidebar` : 'Expand sidebar',
)

function toggleSidebar() {
  layoutStore.isTemporarilyToggled = !layoutStore.isTemporarilyToggled
}
</script>

<template>
  <!-- h-dvh, not h-screen: 100vh on mobile includes the area behind the browser's address bar. -->
  <nav
    aria-label="Main"
    class="h-dvh flex flex-col transition-all duration-200 overflow-hidden"
    :class="[
      isExpanded ? 'w-56' : 'w-16',
      'shrink-0',
      layoutStore.navPosition === 'right'
        ? 'border-l border-gray-200 dark:border-gray-700'
        : 'border-r border-gray-200 dark:border-gray-700',
    ]"
    @mouseenter="isHovered = true"
    @mouseleave="isHovered = false"
  >
    <div class="p-3 font-bold text-center">
      {{ isExpanded ? 'MoneyTracker' : 'MT' }}
    </div>
    <!-- On a screen too short for every item, the items scroll on their own. -->
    <Menu
      :model="menuItems"
      class="flex-1 border-0 w-full min-w-0 min-h-0 overflow-x-hidden overflow-y-auto"
    >
      <!-- Render items as real links (href, middle-click, active state)
           instead of click handlers calling router.push. -->
      <template #item="{ item, props }">
        <RouterLink v-slot="{ href, navigate }" :to="item.route" custom>
          <a
            :href="href"
            v-bind="props.action"
            :aria-label="item.label ? undefined : item.ariaLabel"
            :aria-current="isCurrent(item.route) ? 'page' : undefined"
            :class="{
              'font-semibold bg-gray-200 dark:bg-gray-700 rounded-md': isCurrent(item.route),
            }"
            @click="navigate"
          >
            <span :class="[item.icon, { 'text-sky-700 dark:text-sky-400': isCurrent(item.route) }]" />
            <span v-if="item.label" class="ml-2">{{ item.label }}</span>
          </a>
        </RouterLink>
      </template>
    </Menu>
    <div class="flex flex-col gap-1 p-2">
      <!-- This device has not synced for days (SYNC-13.12): opens Settings. -->
      <SyncStaleChip :label="isExpanded ? 'always' : 'never'" />
      <Button
        as="router-link"
        to="/settings"
        icon="pi pi-cog"
        :label="isExpanded ? 'Settings' : undefined"
        :aria-label="isExpanded ? undefined : 'Settings'"
        severity="secondary"
        text
      />
      <Button
        :icon="toggleIcon"
        :label="toggleLabel"
        :aria-label="toggleAriaLabel"
        severity="secondary"
        text
        size="small"
        @click="toggleSidebar"
      />
    </div>
  </nav>
</template>
