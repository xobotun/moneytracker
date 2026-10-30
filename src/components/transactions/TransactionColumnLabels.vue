<script setup lang="ts">
import { computed } from 'vue'
import { COLUMN_ALIGN, GRID_CLASS, columnLabels, gridColumn, type ColumnLayout } from './columns'
import { MUTED } from './rowShared'

/**
 * The names of the amount columns, pinned over the list on the PC (`md` and up) on the same
 * tracks as the rows. Hidden from screen readers: each cell names itself ("paid", "balance").
 */
const props = defineProps<{
  layout: ColumnLayout
  /** The currency the ≈ amounts are shown in. */
  base: string
}>()

const labels = computed(() => columnLabels(props.layout, props.base))
</script>

<template>
  <div
    class="hidden pb-1 md:grid"
    :class="GRID_CLASS[layout]"
    aria-hidden="true"
    data-column-labels
  >
    <span
      v-for="item in labels"
      :key="item.key"
      class="text-xs whitespace-nowrap uppercase"
      :class="[MUTED, COLUMN_ALIGN[item.key] === 'left' ? 'text-left' : 'text-right']"
      :style="{ gridColumn: gridColumn(layout, item.key) }"
      >{{ item.label }}</span
    >
  </div>
</template>
