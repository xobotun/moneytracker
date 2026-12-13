<script setup lang="ts">
import { ref } from 'vue'
import AutoComplete, { type AutoCompleteCompleteEvent } from 'primevue/autocomplete'
import { currencyName, currencySuggestions, currencySymbol } from '@/format/currency'

/**
 * A currency code, typed freely (custom codes like BTC are fine) or picked from
 * suggestions that show each code's symbol and name. Other attributes and
 * listeners (input-id, invalid, @show, @blur, …) go to the AutoComplete.
 */
const code = defineModel<string>({ required: true })
const props = withDefaults(
  defineProps<{
    preferred?: readonly string[]
    /** Id of the hint or error describing the field. */
    describedby?: string
    /**
     * Highlights the first suggestion (so Enter picks it) only when it is a code starting with
     * the typed text, never a name-only match ('ETH' matches the name of ANG).
     */
    focusCodeMatch?: boolean
    /**
     * The focus lists every code, nothing highlighted (as the tag pickers do), and the dropdown
     * Button leaves the tab order: the list is already there.
     */
    browseOnFocus?: boolean
  }>(),
  { preferred: () => [], describedby: undefined, focusCodeMatch: false, browseOnFocus: false },
)

const options = ref<string[]>([])
const firstIsCodeMatch = ref(false)
function complete(event: AutoCompleteCompleteEvent) {
  options.value = currencySuggestions(event.query, props.preferred)
  const first = options.value[0]
  // Nothing typed (the list on focus only browses): nothing is highlighted, so Enter picks none.
  firstIsCodeMatch.value =
    event.query.trim() !== '' &&
    first !== undefined &&
    first.startsWith(event.query.trim().toUpperCase())
}

type Field = {
  hide: (isFocus?: boolean) => void
  search: (event: Event, query: string, source: string) => void
}
const field = ref<Field | null>(null)
function browse(event: Event): void {
  if (props.browseOnFocus) field.value?.search(event, '', 'focus')
}
defineExpose({ hide: () => field.value?.hide() })
</script>

<template>
  <!-- aria-describedby must sit on the input itself; on the AutoComplete it
       would land on the wrapper, where screen readers ignore it. PrimeVue
       gives the dropdown Button no name; it gets one here. When disabled,
       PrimeVue greys the input but leaves the dropdown button looking
       clickable; dim it too. -->
  <AutoComplete
    ref="field"
    v-model="code"
    :auto-option-focus="focusCodeMatch && firstIsCodeMatch"
    :suggestions="options"
    :min-length="browseOnFocus ? 0 : 1"
    dropdown
    class="[&_.p-autocomplete-dropdown:disabled]:cursor-not-allowed! [&_.p-autocomplete-dropdown:disabled]:opacity-50 [&_input:disabled]:cursor-not-allowed"
    :pt="{
      pcInputText: { root: { 'aria-describedby': describedby } },
      dropdown: { 'aria-label': 'Show currencies', tabindex: browseOnFocus ? -1 : undefined },
    }"
    @complete="complete"
    @focus="browse"
  >
    <template #option="{ option }">
      <span class="flex w-full min-w-0 items-center gap-3">
        <span class="w-12 shrink-0 font-medium">{{ option }}</span>
        <span class="w-6 shrink-0 text-center">{{ currencySymbol(option) }}</span>
        <span class="truncate text-sm text-gray-500 dark:text-gray-400">
          {{ currencyName(option) }}
        </span>
      </span>
    </template>
  </AutoComplete>
</template>
