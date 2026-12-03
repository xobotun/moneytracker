<script setup lang="ts">
import Checkbox from 'primevue/checkbox'
import { INPUT_IDS } from './inputIds'

/**
 * Under the merchant field of an imported line whose text names a merchant the app has not got:
 * `Create merchant "nahkauf"`, unticked. A review row has no clickable parts, so the offer lives
 * here; ticking it puts the new merchant in the field (created with the transaction), unticking
 * takes it out again.
 */
defineProps<{ name: string; ticked: boolean }>()
const emit = defineEmits<{ toggle: [on: boolean] }>()
const ID = `${INPUT_IDS.merchant}-create`
</script>

<template>
  <div class="flex items-center gap-2" data-create-merchant>
    <Checkbox
      :input-id="ID"
      binary
      :model-value="ticked"
      @update:model-value="(on: boolean) => emit('toggle', on)"
    />
    <label :for="ID" class="min-w-0 text-sm break-words">Create merchant “{{ name }}”</label>
  </div>
</template>
