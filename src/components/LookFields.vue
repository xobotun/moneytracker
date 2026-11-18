<script setup lang="ts">
import Button from 'primevue/button'
import ColourPicker from '@/components/accounts/ColourPicker.vue'
import IconPicker from '@/components/accounts/IconPicker.vue'
import { DERIVED_CLASS } from '@/components/derived'
import type { Icon, SetIcon } from '@/icons/types'

/**
 * The icon and colour of a group or a budget, the same two pickers in the same
 * order wherever they are asked (Icon, then Colour). `iconSource` /
 * `colourSource` are set while that part is derived from something: it shows
 * fainter, with the source as its title. `resetLabel`, while set, adds a
 * button that emits `reset` (the derived look back). `open` tells the dialog
 * underneath that the icon dialog is open (see IconPicker).
 */
defineProps<{
  ownerNoun: string
  fallback: SetIcon
  iconSource?: string | null
  colourSource?: string | null
  resetLabel?: string | null
}>()
const icon = defineModel<Icon | null>('icon', { required: true })
const colour = defineModel<string>('colour', { required: true })
const open = defineModel<boolean>('open', { default: false })
const emit = defineEmits<{ reset: [] }>()
</script>

<template>
  <fieldset class="flex min-w-0 flex-col gap-2">
    <legend class="mb-2 text-sm font-medium">Icon</legend>
    <div
      data-look="icon"
      :class="iconSource ? DERIVED_CLASS : undefined"
      :title="iconSource ?? undefined"
    >
      <IconPicker
        :model-value="icon ?? fallback"
        v-model:open="open"
        :colour="colour"
        :owner-noun="ownerNoun"
        :fallback="fallback"
        @update:model-value="(picked: Icon) => (icon = picked)"
      />
    </div>
  </fieldset>
  <fieldset class="flex min-w-0 flex-col gap-2">
    <legend class="mb-2 text-sm font-medium">Colour</legend>
    <div
      data-look="colour"
      :class="colourSource ? DERIVED_CLASS : undefined"
      :title="colourSource ?? undefined"
    >
      <ColourPicker v-model="colour" />
    </div>
  </fieldset>
  <div v-if="resetLabel">
    <Button
      type="button"
      :label="resetLabel"
      icon="pi pi-undo"
      severity="secondary"
      text
      size="small"
      @click="emit('reset')"
    />
  </div>
</template>
