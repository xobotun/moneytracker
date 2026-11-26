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
 * fainter, with the source as its title. Two forms of reset, for what the owner
 * needs: `resetLabel`, while set, adds one button that emits `reset` (both
 * parts back); `iconReset` / `colourReset`, while set (the part is typed),
 * give that part its own "Reset" button under it (the text is its aria-label and
 * hover title, naming the source) that emits `reset-icon` / `reset-colour`. With
 * `showSources` the part's source also shows as a line under it, in the place
 * of its reset while derived, so focus and phones can read it (a title cannot
 * be reached there). A per-part row has a fixed height, so nothing jumps when a
 * reset or a source line appears. `open` tells the dialog underneath that the
 * icon dialog is open (see IconPicker).
 */
const props = defineProps<{
  ownerNoun: string
  fallback: SetIcon
  iconSource?: string | null
  colourSource?: string | null
  resetLabel?: string | null
  iconReset?: string | null
  colourReset?: string | null
  showSources?: boolean
}>()
const icon = defineModel<Icon | null>('icon', { required: true })
const colour = defineModel<string>('colour', { required: true })
const open = defineModel<boolean>('open', { default: false })
const emit = defineEmits<{ reset: []; 'reset-icon': []; 'reset-colour': [] }>()
// A part gets its own row once the owner passes its reset prop (null while there is nothing to reset).
const iconRow = () => props.iconReset !== undefined || (props.showSources && !!props.iconSource)
const colourRow = () => props.colourReset !== undefined || (props.showSources && !!props.colourSource)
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
    <div v-if="iconRow()" class="flex min-h-[2.125rem] items-center gap-2 text-sm">
      <span v-if="showSources && iconSource" :class="DERIVED_CLASS">{{ iconSource }}</span>
      <Button
        v-else-if="iconReset"
        type="button"
        label="Reset"
        icon="pi pi-undo"
        severity="secondary"
        text
        size="small"
        :aria-label="iconReset"
        :title="iconReset"
        @click="emit('reset-icon')"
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
    <div v-if="colourRow()" class="flex min-h-[2.125rem] items-center gap-2 text-sm">
      <span v-if="showSources && colourSource" :class="DERIVED_CLASS">{{ colourSource }}</span>
      <Button
        v-else-if="colourReset"
        type="button"
        label="Reset"
        icon="pi pi-undo"
        severity="secondary"
        text
        size="small"
        :aria-label="colourReset"
        :title="colourReset"
        @click="emit('reset-colour')"
      />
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
