<script setup lang="ts">
import { computed } from 'vue'
import { GAUGE_COLOURS, gaugeParts, type GaugeModel } from './gaugeModel'

/**
 * A gauge as a dial (design §10.2): the bar's parts along a 270° arc, open
 * at the bottom, in the same order and colours, with the limit and pace as
 * ticks across it. Decorative: the gauge around it (BudgetGauge) carries the
 * words.
 */
const props = defineProps<{ model: GaugeModel; size: 'row' | 'page' }>()

const CENTRE = 50
const RADIUS = 40
const START = 135 // degrees, clockwise from three o'clock: bottom left
const SWEEP = 270

function point(fraction: number, radius = RADIUS): [number, number] {
  const angle = ((START + SWEEP * fraction) * Math.PI) / 180
  return [CENTRE + radius * Math.cos(angle), CENTRE + radius * Math.sin(angle)]
}

const round = (n: number) => Number(n.toFixed(3))

/** The arc from `from` to `to` (fractions of the dial). */
function arc(from: number, to: number): string {
  const [x0, y0] = point(from)
  const [x1, y1] = point(to)
  const large = (to - from) * SWEEP > 180 ? 1 : 0
  return `M ${round(x0)} ${round(y0)} A ${RADIUS} ${RADIUS} 0 ${large} 1 ${round(x1)} ${round(y1)}`
}

/** A tick across the arc at `fraction`. */
function tick(fraction: number) {
  const [x1, y1] = point(fraction, RADIUS - 9)
  const [x2, y2] = point(fraction, RADIUS + 9)
  return { x1: round(x1), y1: round(y1), x2: round(x2), y2: round(y2) }
}

const segments = computed(() => {
  let at = 0
  return gaugeParts(props.model).map((p) => {
    const d = arc(at, at + p.fraction)
    at += p.fraction
    return { ...p, d }
  })
})
</script>

<template>
  <svg
    viewBox="0 0 100 100"
    class="shrink-0"
    :class="size === 'page' ? 'size-48' : 'size-12'"
    aria-hidden="true"
  >
    <path
      :d="arc(0, 1)"
      fill="none"
      stroke="currentColor"
      stroke-width="10"
      :class="GAUGE_COLOURS.track"
    />
    <path
      v-for="s in segments"
      :key="s.part"
      :data-part="s.part"
      :d="s.d"
      fill="none"
      stroke="currentColor"
      stroke-width="10"
      :class="s.colour"
    />
    <line
      v-if="model.limitAt !== null"
      data-part="limit"
      v-bind="tick(model.limitAt)"
      stroke="currentColor"
      stroke-width="2.5"
      :class="GAUGE_COLOURS.limit"
    >
      <title>Limit</title>
    </line>
    <line
      v-if="model.paceAt !== null"
      data-part="pace"
      v-bind="tick(model.paceAt)"
      stroke="currentColor"
      stroke-width="2"
      :class="GAUGE_COLOURS.pace"
    >
      <title>Pace</title>
    </line>
  </svg>
</template>
