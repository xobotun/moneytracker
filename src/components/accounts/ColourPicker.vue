<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { usersText, readColoursInUse } from '@/components/looksInUse'
import type { ColourInUse } from '@/db/repositories/LooksRepository'
import { COLOUR_PRESETS, COLOUR_PRESET_NAMES } from '@/format/colours'

/**
 * The one colour picker (TAGS-04.13): the preset swatches, then the colours
 * already in use across the app that are not presets (read when it opens),
 * then the custom colour, which shows the picked colour when it is neither.
 */

/** The selected colour, '#rrggbb'. */
const colour = defineModel<string>({ required: true })

const isPreset = (c: string) => (COLOUR_PRESETS as readonly string[]).includes(c)

/** The colours in use that are not presets, most used first. */
const inUse = ref<ColourInUse[]>([])
onMounted(async () => {
  inUse.value = (await readColoursInUse()).filter((c) => !isPreset(c.colour))
})

const selected = computed(() => colour.value.toLowerCase())
// <input type="color"> only accepts #rrggbb; a short #rgb stored elsewhere shows as black.
const pickerValue = computed(() =>
  /^#[0-9a-f]{6}$/i.test(colour.value) ? colour.value : '#000000',
)
const isCustom = computed(
  () => !isPreset(selected.value) && !inUse.value.some((c) => c.colour === selected.value),
)

const usedLabel = (c: ColourInUse) => `${c.colour}, used by ${usersText(c.users)}`

// Selected swatches get the primary ring, the others a grey one on hover.
const swatchRing = (selected: boolean) =>
  selected
    ? 'ring-2 ring-(--p-primary-color)'
    : 'hover:ring-2 hover:ring-gray-300 dark:hover:ring-gray-600'
const SWATCH =
  'size-8 cursor-pointer rounded-full ring-offset-2 ring-offset-white transition-shadow dark:ring-offset-gray-900'
</script>

<template>
  <div class="flex flex-wrap items-center gap-2">
    <button
      v-for="preset in COLOUR_PRESETS"
      :key="preset"
      type="button"
      :class="[SWATCH, swatchRing(selected === preset)]"
      :style="{ backgroundColor: preset }"
      :aria-label="COLOUR_PRESET_NAMES[preset]"
      :aria-pressed="selected === preset"
      @click="colour = preset"
    />
    <div v-if="inUse.length > 0" role="group" aria-label="Colours in use" class="contents">
      <button
        v-for="used in inUse"
        :key="used.colour"
        type="button"
        :class="[SWATCH, swatchRing(selected === used.colour)]"
        :style="{ backgroundColor: used.colour }"
        :aria-label="`Colour ${usedLabel(used)}`"
        :aria-pressed="selected === used.colour"
        :title="usedLabel(used)"
        @click="colour = used.colour"
      />
    </div>
    <!-- Shows the picked colour when it is neither a preset nor one in use. -->
    <label
      class="relative flex size-8 cursor-pointer items-center justify-center rounded-full border border-dashed border-gray-400 ring-offset-2 ring-offset-white transition-shadow dark:ring-offset-gray-900"
      :class="swatchRing(isCustom)"
      :style="isCustom ? { backgroundColor: colour } : undefined"
      title="Custom colour"
    >
      <span v-if="!isCustom" class="pi pi-palette text-sm" aria-hidden="true" />
      <input
        type="color"
        class="absolute inset-0 size-full cursor-pointer opacity-0"
        aria-label="Custom colour"
        :value="pickerValue"
        @input="colour = ($event.target as HTMLInputElement).value"
      />
    </label>
  </div>
</template>
