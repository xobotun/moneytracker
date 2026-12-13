<script setup lang="ts">
import Button from 'primevue/button'

/** The open category list's line when no category exists: where to make them (TXN-07.16). */
</script>

<template>
  <span
    class="flex flex-wrap items-center gap-1 px-3 py-2 text-sm text-gray-500 dark:text-gray-400"
    role="note"
  >
    Create new categories on the
    <Button
      as="router-link"
      to="/tags"
      icon="pi pi-tags"
      label="Tags"
      size="small"
      severity="secondary"
      text
      aria-label="Tags page"
    />
    page
  </span>
</template>
