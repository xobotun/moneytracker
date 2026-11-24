<script setup lang="ts">
import { computed, useTemplateRef } from 'vue'
import { RouterLink } from 'vue-router'
import IconBadge from '@/components/icons/IconBadge.vue'
import { DERIVED_CLASS } from '@/components/derived'
import { budgetRoute } from './budgetsPage'
import { monthGrid } from '@/budgets/monthGrid'
import type { BudgetGroup } from '@/budgets/types'
import { formatShortDate } from '@/format/date'
import { useBudgetsStore } from '@/stores/budgets'
import { useLayoutStore } from '@/stores/layout'
import { useTagsStore } from '@/stores/tags'
import { usePinnedHeader } from '@/views/usePinnedHeader'
import BudgetDialTile from './BudgetDialTile.vue'
import GroupCell from './GroupCell.vue'
import { budgetLook, type BudgetLook } from './budgetLook'
import { lookRule, type PageSection } from './budgetsPage'
import {
  calendarLayout,
  legendItems,
  monthTitle,
  toneColours,
  toneText,
  weekPieces,
  type CalendarLane,
  type CalendarPiece,
  type LegendKey,
} from './calendarModel'
import { WEEKDAY_NAMES } from './periodForm'

/**
 * The Budgets page's Calendar mode (design §10.1; plan 2026-11-24, Task 4): the month holding
 * the date shown, week by week from Monday, each budget a lane in its group and each of its
 * periods a bar (`calendarModel`: tones, parts, labels and titles come from the gauge). A
 * period opens its budget's page. The budgets with no period (envelopes, piles) are dials
 * below the weeks. The weekday header stays pinned while the page scrolls.
 */
const props = defineProps<{ sections: PageSection[]; today: string; shownDate: string }>()

const store = useBudgetsStore()
const layout = useLayoutStore()
const tags = useTagsStore()

/** The columns of the header and of every week: Group, Budget, then Monday to Sunday. */
const COLUMNS =
  'grid-cols-[2.5rem_3.25rem_repeat(7,minmax(0,1fr))] md:grid-cols-[6rem_9.5rem_repeat(7,minmax(0,1fr))]'
const WEEKDAYS = Object.values(WEEKDAY_NAMES)
/** A running period's stripes, in the colour of the element that draws them. */
const STRIPES = {
  backgroundImage: 'repeating-linear-gradient(135deg, currentColor 0 4px, transparent 4px 7px)',
}
/**
 * A label wider than its piece would run under the next piece: on PC (the phone's narrow labels
 * are shown by the model only where they fit) it hides while the piece is narrower than the
 * longest wide label ("1467 % so far", about 84 px at 12 px), measured at 768 px with the
 * sidebar open, where a two-day piece is 73 px.
 */
const LABEL_FITS = 'md:@max-[5.5rem]:hidden'
const DASHED = 'border border-dashed border-gray-400 bg-(--p-card-background) dark:border-gray-500'

const grid = computed(() => monthGrid(props.shownDate))
const shown = computed(() =>
  calendarLayout(props.sections, store.monthPeriods, {
    today: props.today,
    thresholds: layout.budgetThresholds,
    amountsShown: !layout.hideAmounts,
  }),
)

interface DrawnLane {
  lane: CalendarLane
  row: number // its grid row in a week; row 1 is the days
  groupStart: boolean
  badge: BudgetLook
}
interface DrawnGroup {
  key: string
  group: BudgetGroup | null
  row: number
  span: number
}

/** The lanes one under another, each group's cell spanning its own. */
const drawn = computed(() => {
  const lanes: DrawnLane[] = []
  const groups: DrawnGroup[] = []
  let row = 2
  for (const { group, lanes: inGroup } of shown.value.groups) {
    groups.push({ key: group?.id ?? 'ungrouped', group, row, span: inGroup.length })
    inGroup.forEach((lane, i) => {
      const budget = lane.row.budget
      const rule = lookRule(lane.row, store.versionsOf(budget.id))
      lanes.push({ lane, row, groupStart: i === 0, badge: budgetLook(budget, rule, tags.byId) })
      row += 1
    })
  }
  return { lanes, groups }
})

/**
 * The month's weeks with each lane's pieces. A lane has one Tab stop on its name (the first
 * week's) and one on each period (its first piece in the month); the other links of the same
 * target stay clickable but are left out of the Tab order.
 */
const weeks = computed(() => {
  const seen = new Set<string>()
  return grid.value.weeks.map((days, w) => ({
    monday: days[0]!,
    days,
    nameStop: w === 0,
    pieces: drawn.value.lanes.map((l) =>
      weekPieces(l.lane.periods, days, props.today).map((piece) => {
        const key = `${l.lane.row.budget.id}|${piece.period.view.period.start}`
        const stop = !seen.has(key)
        seen.add(key)
        return { piece, stop }
      }),
    ),
  }))
})

const inMonth = (day: string) => day.slice(0, 7) === grid.value.month
/** A month's first day with its month ("1 Nov", by the date settings), any other day its number. */
const dayText = (day: string) =>
  day.endsWith('-01') ? formatShortDate(day, day) : String(Number(day.slice(8)))

function band(day: string, first: boolean): string[] {
  return [
    'border-l',
    first ? 'border-gray-300 dark:border-gray-600' : 'border-gray-200 dark:border-gray-800',
    day === props.today
      ? 'bg-(--p-primary-color)/10'
      : inMonth(day)
        ? ''
        : 'bg-gray-100 dark:bg-gray-800/60',
  ]
}

function bar(piece: CalendarPiece): string[] {
  const round = [piece.roundStart ? 'rounded-l-sm' : '', piece.roundEnd ? 'rounded-r-sm' : '']
  if (piece.part === 'ended') return ['bg-current', piece.period.colours.strong, ...round]
  if (piece.part === 'so-far') return ['bg-current', piece.period.colours.light, ...round]
  return [DASHED, ...round]
}

const legend = computed(() => legendItems(layout.budgetThresholds))
function swatch(key: LegendKey): string[] {
  if (key === 'to-come') return [DASHED]
  if (key === 'so-far') return ['bg-current', toneColours('neutral').light]
  const tone = key === 'within' ? 'neutral' : key
  return ['bg-current', toneColours(tone).strong]
}

/** The `?date=` a dial below passes on: none while today shows. */
const dateQuery = computed(() => (props.shownDate === props.today ? null : props.shownDate))

// The weekday header, pinned: a period reached with Tab is scrolled to below it (P20).
const pinned = useTemplateRef<HTMLElement>('pinned')
usePinnedHeader(() => pinned.value)
</script>

<template>
  <section data-calendar :aria-label="`Budgets in ${monthTitle(shownDate)}`">
    <ul
      data-legend
      aria-label="Legend"
      class="mb-2 flex flex-wrap gap-x-3.5 gap-y-1 text-xs text-gray-600 dark:text-gray-300"
    >
      <li v-for="item in legend" :key="item.key" class="inline-flex items-center gap-1.5">
        <span aria-hidden="true" class="inline-block h-3 w-5 rounded-sm" :class="swatch(item.key)">
          <span
            v-if="item.key === 'so-far'"
            class="block size-full rounded-[inherit]"
            :class="toneColours('neutral').strong"
            :style="STRIPES"
          />
        </span>
        {{ item.text }}
      </li>
    </ul>

    <div class="border-b border-gray-400 tabular-nums dark:border-gray-500">
      <div
        ref="pinned"
        data-pinned
        aria-hidden="true"
        class="sticky top-0 z-10 grid bg-(--p-card-background) py-1 text-[11px] font-semibold tracking-wide text-gray-500 uppercase md:text-xs dark:text-gray-400"
        :class="COLUMNS"
      >
        <span class="truncate px-1 md:px-2"><span class="hidden md:inline">Group</span></span>
        <span class="truncate px-1 md:px-2"><span class="hidden md:inline">Budget</span></span>
        <span v-for="name in WEEKDAYS" :key="name" class="truncate px-0.5 md:px-1.5">
          <span class="hidden md:inline">{{ name }}</span>
          <span class="md:hidden">{{ name.charAt(0) }}</span>
        </span>
      </div>

      <div
        v-for="week in weeks"
        :key="week.monday"
        role="group"
        :aria-label="`Week of ${formatShortDate(week.monday, today)}`"
        :data-week="week.monday"
        class="grid auto-rows-[1.125rem] border-t border-gray-400 md:auto-rows-[1.375rem] dark:border-gray-500"
        :class="COLUMNS"
      >
        <!-- The day row's ground, then each day's column: grey outside the month, tinted today. -->
        <div aria-hidden="true" class="col-span-full row-start-1 bg-gray-50 dark:bg-gray-900/50" />
        <div
          v-for="(day, i) in week.days"
          :key="`band-${day}`"
          aria-hidden="true"
          :class="band(day, i === 0)"
          :style="{ gridColumn: i + 3, gridRow: `1 / span ${drawn.lanes.length + 1}` }"
        />
        <div
          v-for="(day, i) in week.days"
          :key="day"
          :aria-current="day === today ? 'date' : undefined"
          class="relative z-[2] truncate px-0.5 text-[11px] leading-[1.125rem] md:px-1.5 md:text-xs md:leading-[1.375rem]"
          :class="
            day === today
              ? 'font-bold text-(--p-primary-color)'
              : inMonth(day)
                ? 'font-medium text-gray-700 dark:text-gray-200'
                : 'text-gray-400 dark:text-gray-500'
          "
          :style="{ gridRow: 1, gridColumn: i + 3 }"
        >
          {{ dayText(day) }}<span v-if="day === today" class="hidden md:inline"> · today</span>
        </div>

        <!-- A hairline above each lane; a group's first lane gets the group's line, across its cell too. -->
        <div
          v-for="l in drawn.lanes"
          :key="`rule-${l.lane.row.budget.id}`"
          aria-hidden="true"
          class="relative z-[1] self-start border-t"
          :class="
            l.groupStart
              ? 'border-gray-300 dark:border-gray-600'
              : 'border-gray-200 dark:border-gray-800'
          "
          :style="{ gridRow: l.row, gridColumn: l.groupStart ? '1 / -1' : '2 / -1' }"
        />

        <GroupCell
          v-for="g in drawn.groups"
          :key="g.key"
          :group="g.group"
          dense
          :style="{ gridColumn: 1, gridRow: `${g.row} / span ${g.span}` }"
        />

        <RouterLink
          v-for="l in drawn.lanes"
          :key="`name-${l.lane.row.budget.id}`"
          :to="budgetRoute(l.lane.row.budget.id, dateQuery)"
          data-lane-name
          :tabindex="week.nameStop ? undefined : -1"
          :title="l.lane.row.budget.name"
          :aria-label="l.lane.row.budget.name"
          class="relative z-[2] flex min-w-0 cursor-pointer items-center gap-0.5 overflow-hidden px-0.5 text-[11px] text-gray-700 outline-none hover:bg-gray-100 md:gap-1.5 md:px-2 md:text-[13px] dark:text-gray-200 dark:hover:bg-gray-800 focus:z-20 focus:w-max focus:max-w-[min(20rem,80vw)] focus:overflow-visible focus:rounded focus:bg-(--p-card-background) focus:shadow-md focus:ring-2 focus:ring-(--p-primary-color)"
          :style="{ gridRow: l.row, gridColumn: 2 }"
        >
          <IconBadge
            inline
            :icon="l.badge.icon"
            :colour="l.badge.colour"
            :fallback="l.badge.fallback"
          />
          <span class="min-w-0 truncate">{{ l.lane.row.budget.name }}</span>
        </RouterLink>

        <template v-for="(l, k) in drawn.lanes" :key="`pieces-${l.lane.row.budget.id}`">
          <RouterLink
            v-for="{ piece, stop } in week.pieces[k]"
            :key="`${piece.period.view.period.start}-${piece.part}`"
            :to="piece.period.to"
            data-piece
            :tabindex="stop ? undefined : -1"
            :data-part="piece.part"
            :data-tone="piece.period.tone"
            :data-budget-id="l.lane.row.budget.id"
            :title="piece.period.title"
            :aria-label="piece.period.title"
            class="group @container relative z-[3] flex min-w-0 cursor-pointer items-stretch gap-0.5 pt-px focus-visible:outline-2 focus-visible:outline-(--p-primary-color) md:gap-1"
            :class="[
              piece.roundStart ? 'pl-0.5' : '',
              piece.roundEnd ? 'pr-0.5' : '',
            ]"
            :style="{ gridRow: l.row, gridColumn: `${piece.column + 3} / span ${piece.span}` }"
          >
            <span
              class="min-w-1 flex-1 group-hover:outline-2 group-hover:-outline-offset-2 group-hover:outline-gray-900 dark:group-hover:outline-gray-100"
              :data-estimated="piece.period.view.period.estimated ? '' : undefined"
              :class="[bar(piece), piece.period.view.period.estimated ? DERIVED_CLASS : '']"
            >
              <span
                v-if="piece.part === 'so-far'"
                class="block size-full rounded-[inherit]"
                :class="piece.period.colours.strong"
                :style="STRIPES"
              />
            </span>
            <span
              v-if="piece.label"
              data-piece-label
              class="shrink-0 self-center text-[10px] whitespace-nowrap md:text-xs"
              :class="[
                piece.part === 'to-come'
                  ? 'font-medium text-gray-600 italic dark:text-gray-400'
                  : ['font-semibold', toneText(piece.period.tone)],
                piece.labelOnPhone ? '' : 'hidden md:inline',
                LABEL_FITS,
              ]"
            >
              <span class="md:hidden">{{ piece.label.narrow }}</span>
              <span class="hidden md:inline">{{ piece.label.wide }}</span>
            </span>
          </RouterLink>
        </template>
      </div>
    </div>

    <section
      v-if="shown.piles.length > 0"
      data-piles
      aria-labelledby="calendar-piles-heading"
      class="mt-4 flex flex-col gap-2"
    >
      <h2
        id="calendar-piles-heading"
        class="text-sm font-semibold text-gray-600 dark:text-gray-300"
      >
        Budgets with no period
      </h2>
      <div class="flex flex-wrap gap-2">
        <BudgetDialTile
          v-for="row in shown.piles"
          :key="row.budget.id"
          :row="row"
          :today="today"
          :date-query="dateQuery"
          class="w-36"
        />
      </div>
    </section>
  </section>
</template>
