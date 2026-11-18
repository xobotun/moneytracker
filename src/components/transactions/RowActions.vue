<script setup lang="ts">
import { computed, ref } from 'vue'
import Button from 'primevue/button'
import Menu from 'primevue/menu'
import { useIsPhone } from '@/composables/useIsPhone'
import type { RowAction } from './rowShared'

/**
 * The actions of a transaction row beside opening it: from `md` up each is a small text Button
 * with its icon and label (the action's `short` label when it has one, its full label then the
 * Button's `title`), side by side in the row's trailing `actions` track and no taller than a line
 * of text, so they add nothing to the row's height. On a phone one `⋯` Button opens a popup
 * Menu of the same actions (the app's only ellipsis). A PC row also carries that `⋯` (in
 * `data-row-actions-collapsed`, hidden unless a list shows it) beside the Buttons (in
 * `data-row-actions-inline`): a list too narrow for the labels swaps one for the other by its
 * own width (`CountedRowList`). With none, an empty cell keeps the track's width (a row that
 * reserves it).
 */
const props = defineProps<{
  actions: readonly RowAction[]
  /** The row's title, for the `⋯` Button's name ("Actions for Rewe"). */
  title: string
}>()

/** The label's hook, for tests and lists that style it. */
const ACTION_PT = { label: { 'data-action-label': '' } }

const phone = useIsPhone()
const menu = ref<InstanceType<typeof Menu> | null>(null)
/**
 * Whether the menu is open, for the `⋯` Button's `aria-expanded`: PrimeVue's own flag, which
 * `toggle`, Escape, an item and an outside click all set. It is the Menu's reactive data, read
 * through its component proxy, so this computed follows it (`RowActions.spec` opens and closes
 * the real Menu each way). Not the Menu's `show` / `hide` events: they come from its
 * transition's enter and leave hooks, which never run under the test-utils transition stub the
 * other specs mount with, and `show` fires only once the menu has entered.
 */
const open = computed(
  () => (menu.value as { overlayVisible?: boolean } | null)?.overlayVisible === true,
)
const items = computed(() =>
  props.actions.map((a) => ({
    key: a.key,
    label: a.label,
    icon: a.icon,
    command: () => a.run(),
  })),
)
</script>

<template>
  <!-- No action, but the row reserves the track: an empty cell as wide as it (the ⋯ Button's width on a phone). -->
  <div
    v-if="actions.length === 0"
    class="w-8 shrink-0 md:w-auto"
    aria-hidden="true"
    data-row-actions-placeholder
  />
  <div v-else class="flex shrink-0 items-center gap-1 md:justify-end" data-row-actions>
    <!-- The ⋯ menu: the phone's whole row of actions; on a PC hidden until a narrow list shows it. -->
    <span :class="phone ? undefined : 'hidden'" data-row-actions-collapsed>
      <Button
        text
        severity="secondary"
        size="small"
        icon="pi pi-ellipsis-h"
        :aria-label="`Actions for ${title}`"
        aria-haspopup="true"
        :aria-expanded="open"
        data-row-actions-menu
        @click="menu?.toggle($event)"
      />
      <Menu ref="menu" :model="items" popup />
    </span>
    <span v-if="!phone" class="flex items-center gap-1" data-row-actions-inline>
      <Button
        v-for="action in actions"
        :key="action.key"
        text
        severity="secondary"
        size="small"
        :icon="action.icon"
        :label="action.short ?? action.label"
        :title="action.short ? action.label : undefined"
        :aria-label="action.ariaLabel"
        class="py-0! whitespace-nowrap"
        :pt="ACTION_PT"
        :data-action="action.key"
        @click="action.run()"
      />
    </span>
  </div>
</template>
