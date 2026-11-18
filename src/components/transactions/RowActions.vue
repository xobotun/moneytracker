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
 * of text, so they add nothing to the row's height. The label carries `data-action-label`: a list
 * too narrow for the labels hides them (`CountedRowList`). On a phone one `⋯` Button opens a popup
 * Menu of the same actions (the app's only ellipsis). With none, an empty cell keeps the track's
 * width (a row that reserves it).
 */
const props = defineProps<{
  actions: readonly RowAction[]
  /** The row's title, for the `⋯` Button's name ("Actions for Rewe"). */
  title: string
}>()

/** The label's hook, for a list that hides the labels where it is narrow. */
const ACTION_PT = { label: { 'data-action-label': '' } }

const phone = useIsPhone()
const menu = ref<InstanceType<typeof Menu> | null>(null)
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
    <template v-if="phone">
      <Button
        text
        severity="secondary"
        size="small"
        icon="pi pi-ellipsis-h"
        :aria-label="`Actions for ${title}`"
        aria-haspopup="true"
        data-row-actions-menu
        @click="menu?.toggle($event)"
      />
      <Menu ref="menu" :model="items" popup />
    </template>
    <template v-else>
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
    </template>
  </div>
</template>
