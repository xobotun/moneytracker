<script setup lang="ts">
import { computed } from 'vue'
import { GAUGE_COLOURS, gaugeParts, type GaugeModel } from './gaugeModel'

/**
 * A gauge as a bar (design §10.1): spent, booked for later (lighter), what
 * went past the limit (red), the limit and pace ticks. Decorative: the
 * gauge around it (BudgetGauge) carries the words.
 */
const props = defineProps<{ model: GaugeModel; size: 'row' | 'page' }>()

const percent = (fraction: number) => `${(fraction * 100).toFixed(2)}%`
const parts = computed(() => gaugeParts(props.model))
</script>

<template>
  <div class="relative w-full" :class="size === 'page' ? 'h-3' : 'h-2'">
    <div
      class="flex h-full w-full overflow-hidden rounded-full bg-current"
      :class="GAUGE_COLOURS.track"
    >
      <div
        v-for="p in parts"
        :key="p.part"
        :data-part="p.part"
        class="h-full shrink-0 bg-current"
        :class="p.colour"
        :style="{ width: percent(p.fraction) }"
      />
    </div>
    <div
      v-if="model.limitAt !== null"
      data-part="limit"
      class="absolute -inset-y-1 w-0.5 -translate-x-1/2 bg-current"
      :class="GAUGE_COLOURS.limit"
      :style="{ left: percent(model.limitAt) }"
    />
    <div
      v-if="model.paceAt !== null"
      data-part="pace"
      class="absolute -inset-y-0.5 w-0.5 -translate-x-1/2 bg-current"
      :class="GAUGE_COLOURS.pace"
      :style="{ left: percent(model.paceAt) }"
    />
  </div>
</template>
