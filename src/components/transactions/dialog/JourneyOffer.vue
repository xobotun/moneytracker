<script setup lang="ts">
import Button from 'primevue/button'
import { setIconClass } from '@/icons/sets'
import { KIND_ICONS } from '@/tags/look'

/**
 * The offer to join the journey under way on this device (design §6.8, UX12; mockup 2b): one
 * line right above Save, so it never pushes the amount down or moves a field while the user
 * types. Join asks to turn On a journey on (`join`), Not now to leave it (`dismiss`); `error`
 * says why a Join did not hold.
 */
defineProps<{ name: string; error?: string | null }>()
const emit = defineEmits<{ join: []; dismiss: [] }>()

const ICON = setIconClass(KIND_ICONS.journey)
</script>

<template>
  <div
    data-journey-offer
    class="flex flex-col gap-1 rounded-md border border-gray-200 px-3 py-1.5 dark:border-gray-700"
  >
    <div class="flex items-center gap-2">
      <span :class="[ICON, 'text-gray-500 dark:text-gray-400']" aria-hidden="true" />
      <!-- One line at any name length (MTKR-205): the name gives way (cut with "…", whole in the
           title), the rest of the sentence and both buttons keep their width. The question
           itself goes below `md`: the Join button names what it joins. -->
      <p :title="name" class="flex min-w-0 flex-1 gap-x-1 text-sm whitespace-nowrap">
        <span data-offer-name class="min-w-0 truncate">{{ `${name} ` }}</span>
        <span class="shrink-0">{{ 'is under way. ' }}</span>
        <span class="shrink-0 max-md:hidden">{{ 'Join it on this device?' }}</span>
      </p>
      <Button
        type="button"
        label="Not now"
        text
        severity="secondary"
        size="small"
        class="shrink-0"
        @click="emit('dismiss')"
      />
      <Button
        type="button"
        label="Join"
        size="small"
        class="shrink-0"
        :aria-label="`Join ${name} on this device`"
        @click="emit('join')"
      />
    </div>
    <small v-if="error" role="alert" class="text-sm text-red-600 dark:text-red-400">{{
      error
    }}</small>
  </div>
</template>
