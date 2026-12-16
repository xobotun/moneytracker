<script setup lang="ts">
import { computed } from 'vue'
import Button from 'primevue/button'
import Tag from 'primevue/tag'
import MoneyText from '@/components/MoneyText.vue'
import { MUTED } from '@/components/transactions/rowShared'
import { formatShortDate } from '@/format/date'
import type { MoveRow } from './budgetPage'

/**
 * A move on a budget's period (design §9): "50 € to Travel, 1 Dec – 31 Dec",
 * "50 € from Outside"; its note and the day it was made; "could not land" for
 * one that could not (neither side changed). Edit and Remove, as for a
 * transaction (Remove offers Undo on the page). `landsOn`: in an open-ended
 * period, the day of a move that has not reached it by the date shown; the
 * row is faint and says when it does.
 */
const props = defineProps<{
  row: MoveRow
  /** Whether it lands in the period shown (else it gives from it). */
  incoming: boolean
  today: string
  landsOn?: string | null
}>()
const emit = defineEmits<{ edit: []; remove: [] }>()

const direction = computed(() => (props.incoming ? 'from' : 'to'))
const name = computed(() => `${direction.value} ${props.row.other}`)
</script>

<template>
  <li
    class="row-hover flex flex-wrap items-center gap-x-3 gap-y-1 py-2"
    :data-move="row.move.id"
    :data-direction="row.direction"
  >
    <span
      :class="incoming ? 'pi pi-arrow-down-left' : 'pi pi-arrow-up-right'"
      class="text-gray-500 dark:text-gray-400"
      aria-hidden="true"
    />
    <div class="min-w-0 flex-1">
      <p class="font-medium" :class="landsOn ? MUTED : undefined" data-move-text>
        <MoneyText :amount="row.move.amount" /> {{ name }}
        <Tag
          v-if="row.dropped"
          value="could not land"
          severity="warn"
          class="ml-1 align-middle"
          data-dropped
        />
      </p>
      <p class="truncate text-sm" :class="MUTED">
        <span>made {{ formatShortDate(row.move.made_on, today) }}</span>
        <template v-if="landsOn"
          >{{ ' · '
          }}<span data-lands-on
            >{{ incoming ? 'lands' : 'leaves' }} {{ formatShortDate(landsOn, today) }}</span
          ></template
        >
        <template v-if="row.move.note">{{ ' · ' }}{{ row.move.note }}</template>
      </p>
    </div>
    <div class="flex shrink-0 gap-1">
      <Button
        type="button"
        label="Edit"
        icon="pi pi-pencil"
        severity="secondary"
        text
        size="small"
        :aria-label="`Edit the move ${name}`"
        :pt="{ label: { class: 'hidden md:inline' } }"
        @click="emit('edit')"
      />
      <Button
        type="button"
        label="Remove"
        icon="pi pi-trash"
        severity="secondary"
        text
        size="small"
        :aria-label="`Remove the move ${name}`"
        :pt="{ label: { class: 'hidden md:inline' } }"
        @click="emit('remove')"
      />
    </div>
  </li>
</template>
