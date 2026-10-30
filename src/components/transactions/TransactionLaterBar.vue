<script lang="ts">
/** The id of the element that holds the unfolded days after today (the bar's `aria-controls`). */
export const LATER_DAYS_ID = 'transactions-later'
</script>

<script setup lang="ts">
import { computed, onBeforeUnmount, useTemplateRef, type ComponentPublicInstance } from 'vue'
import Button from 'primevue/button'
import { focusScrollerOf } from '@/components/focusScroller'
import { formatShortDate } from '@/format/date'
import { MUTED } from './rowShared'

/**
 * The Later bar (change plan 3.1): the Transactions list's rows dated after
 * today folded into one row above Today. Folded, it says how many there are
 * and over which days; unfolded, the days sit under it (the view renders them
 * in the element `LATER_DAYS_ID`) and it offers to fold them. One button
 * throughout, its text its accessible name, so it keeps the focus.
 */
const props = defineProps<{
  /** How many rows lie after today. */
  count: number
  /** 'YYYY-MM-DD': the first and the last day after today with rows. */
  firstDay: string
  lastDay: string
  today: string
  open: boolean
}>()

const emit = defineEmits<{ toggle: [event: MouseEvent] }>()

/** What follows "Later": " · 2 entries", and " after today" while unfolded (no range then). */
const summary = computed(() => {
  const entries = `${props.count} ${props.count === 1 ? 'entry' : 'entries'}`
  return ` · ${entries}${props.open ? ' after today' : ''}`
})
/** The days the rows fall on: "31 Oct – 1 Nov", or the one day. */
const range = computed(() => {
  const first = formatShortDate(props.firstDay, props.today)
  return props.firstDay === props.lastDay
    ? first
    : `${first} – ${formatShortDate(props.lastDay, props.today)}`
})

// PrimeVue's Button type hides $el: the button element is what holds the focus.
const button = useTemplateRef<ComponentPublicInstance>('button')
// The bar goes when nothing lies after today any more — today moved on with the
// page open, its rows now today's. Holding the focus, it hands it to the page's
// scroller: left to the browser, it would drop to <body>.
onBeforeUnmount(() => {
  const el = button.value?.$el as HTMLElement | undefined
  if (el && el === document.activeElement) focusScrollerOf(el)
})
</script>

<template>
  <Button
    ref="button"
    type="button"
    severity="secondary"
    outlined
    fluid
    size="small"
    class="justify-start!"
    :aria-expanded="open"
    :aria-controls="LATER_DAYS_ID"
    @click="emit('toggle', $event)"
  >
    <span :class="open ? 'pi pi-chevron-up' : 'pi pi-chevron-down'" aria-hidden="true" />
    <!-- The spaces between the parts are for the accessible name; the layout sets them apart. -->
    <span><span class="font-semibold">Later</span>{{ summary }}</span
    >{{ ' '
    }}<span class="ml-auto" :class="open ? undefined : MUTED">{{ open ? 'Fold' : range }}</span>
  </Button>
</template>
