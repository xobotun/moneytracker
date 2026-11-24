<script setup lang="ts">
import { computed } from 'vue'
import type { ShortId } from '@/db/shortId'
import BudgetDialTile from './BudgetDialTile.vue'
import GroupCell from './GroupCell.vue'
import type { PageSection } from './budgetsPage'

/**
 * The Budgets page's Dials mode: each group's budgets as dials, the group's name down its
 * left edge; the budgets in no group last, under an empty cell. A section with no budget
 * is left out.
 */
const props = defineProps<{
  sections: PageSection[]
  today: string
  dateQuery: string | null
  /** The budget just added: its tile has a ring for a moment, as a List row does. */
  justAdded?: ShortId | null
}>()

const filled = computed(() => props.sections.filter((s) => s.rows.length > 0))
</script>

<template>
  <div data-dials class="flex flex-col gap-3">
    <section
      v-for="section in filled"
      :key="section.group?.id ?? 'ungrouped'"
      data-dials-group
      :aria-label="section.group ? section.group.name : 'Budgets in no group'"
      class="grid grid-cols-[2.5rem_minmax(0,1fr)] gap-2 md:grid-cols-[6rem_minmax(0,1fr)]"
    >
      <GroupCell :group="section.group" />
      <div
        class="grid grid-cols-2 gap-2 md:grid-cols-[repeat(auto-fill,minmax(9rem,1fr))]"
      >
        <BudgetDialTile
          v-for="row in section.rows"
          :key="row.budget.id"
          :row="row"
          :today="today"
          :date-query="dateQuery"
          v-bind="row.budget.id === justAdded ? { 'data-just-added': '', class: 'ring-2 ring-(--p-primary-color)' } : undefined"
        />
      </div>
    </section>
  </div>
</template>
