<script setup lang="ts">
import { computed } from 'vue'
import Button from 'primevue/button'
import Checkbox from 'primevue/checkbox'
import { MUTED } from '@/components/transactions/rowShared'
import type { RateTable } from '@/money/rates'
import type { ReviewGroup, ReviewLine, StagedLine } from '@/import/types'
import ReviewLineRow from './ReviewLineRow.vue'
import { GROUP_WORDS, groupState, offered } from './selection'

/**
 * One group of the review (board 3, import design §9.1): its title, count, a line of explanation,
 * the group box (ticks or unticks its offered lines, incomplete ones included, never a locked
 * one), Fold / Unfold, and its rows: the first ones (`shown`, which the list works out), then
 * "Show all <n>".
 */
const props = defineProps<{
  group: ReviewGroup
  /** Every line of the group. */
  lines: readonly ReviewLine[]
  /** The lines drawn: none while folded, the first ones until "Show all". */
  shown: readonly ReviewLine[]
  folded: boolean
  staged: ReadonlyMap<string, StagedLine>
  support: {
    today: string
    now: Date
    deviceZone: string
    tableFor: (day: string) => RateTable
  }
  /** The review lines a refused Import gave one row twice. */
  takenTwice: ReadonlySet<string>
  /** The row a long-press started a range on. */
  anchor: string | null
  /** The line under the title, when the list words it from the lines (`groupAbout`); else the group's own. */
  about?: string
}>()
const emit = defineEmits<{
  fold: []
  showAll: []
  tickGroup: [ticked: boolean]
  tick: [ref: string, ticked: boolean, shift: boolean]
  open: [ref: string]
  focusLost: [ref: string]
}>()

const words = computed(() => GROUP_WORDS[props.group])
const state = computed(() => groupState(props.lines))
const boxable = computed(() => props.lines.some(offered))
const titleId = computed(() => `review-group-${props.group}`)
</script>

<template>
  <section :aria-labelledby="titleId" class="flex flex-col gap-1" :data-review-group="group">
    <div
      class="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-gray-200 pb-1 dark:border-gray-700"
    >
      <span v-if="boxable" class="flex" data-group-box>
        <Checkbox
          :model-value="state === 'all'"
          :indeterminate="state === 'some'"
          binary
          :aria-label="`Select every line of ${words.title}`"
          @update:model-value="emit('tickGroup', $event === true)"
        />
      </span>
      <h3 :id="titleId" class="font-semibold" data-group-title>{{ words.title }}</h3>
      <span class="text-sm tabular-nums" :class="MUTED" data-group-count>{{ lines.length }}</span>
      <Button
        class="ml-auto"
        :label="folded ? 'Unfold' : 'Fold'"
        :icon="folded ? 'pi pi-chevron-down' : 'pi pi-chevron-up'"
        text
        severity="secondary"
        size="small"
        :aria-expanded="!folded"
        :aria-label="`${folded ? 'Unfold' : 'Fold'} ${words.title}`"
        @click="emit('fold')"
      />
    </div>
    <p class="text-sm" :class="MUTED" data-group-about>{{ about ?? words.about }}</p>
    <ul v-if="!folded" class="flex flex-col">
      <ReviewLineRow
        v-for="line in shown"
        :key="line.ref"
        :line="line"
        :staged="staged"
        :support="support"
        :taken-twice="takenTwice.has(line.ref)"
        :anchor="anchor === line.ref"
        @tick="(ref, ticked, shift) => emit('tick', ref, ticked, shift)"
        @open="emit('open', $event)"
        @focus-lost="emit('focusLost', $event)"
      />
    </ul>
    <Button
      v-if="!folded && shown.length < lines.length"
      class="self-start"
      :label="`Show all ${lines.length}`"
      icon="pi pi-angle-down"
      text
      severity="secondary"
      size="small"
      @click="emit('showAll')"
    />
  </section>
</template>
