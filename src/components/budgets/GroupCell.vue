<script setup lang="ts">
import { computed } from 'vue'
import { groupTints } from '@/components/accounts/groupTint'
import type { BudgetGroup } from '@/budgets/types'

/**
 * A group's name down the left edge of its dials or its calendar lanes (the Budgets page's
 * Dials and Calendar modes), tinted as the group's block is on the List. The name is cut to
 * the cell's size: beside dials it reads along the edge on a phone and across it from `md`;
 * `dense`, for the calendar's short lanes, it reads across on one line at every width, with
 * little padding and small corners. Focused (by a click or a tap: it is not a Tab stop), it
 * widens over its neighbours to show the whole name. With no group it is an empty cell that
 * a screen reader still names. It fills the grid area its parent gives it.
 */
const props = defineProps<{ group: BudgetGroup | null; dense?: boolean }>()

const style = computed(() => {
  if (props.group === null) return undefined
  const { light, dark } = groupTints(props.group.colour)
  return { '--tint-light': light, '--tint-dark': dark }
})
</script>

<template>
  <div v-if="group === null" data-group-cell><span class="sr-only">No group</span></div>
  <div v-else class="relative" data-group-cell>
    <div
      tabindex="-1"
      :title="group.name"
      :style="style"
      :class="
        dense
          ? 'rounded-sm py-0.5 text-[10px] md:text-xs'
          : 'rounded-lg py-2 text-xs [writing-mode:vertical-rl] rotate-180 md:rotate-0 md:[writing-mode:horizontal-tb] md:line-clamp-4 md:break-words md:whitespace-normal'
      "
      class="absolute inset-y-0 left-0 h-full w-full overflow-hidden bg-(--tint-light) px-1 font-semibold text-ellipsis whitespace-nowrap outline-none dark:bg-(--tint-dark) md:px-2 focus:z-20 focus:h-max focus:max-h-none focus:w-max focus:max-w-[min(20rem,80vw)] focus:rotate-0 focus:overflow-visible focus:whitespace-normal focus:bg-(--tint-light) focus:px-2 focus:shadow-md focus:ring-2 focus:ring-(--p-primary-color) focus:[writing-mode:horizontal-tb] dark:focus:bg-(--tint-dark)"
    >
      {{ group.name }}
    </div>
  </div>
</template>
