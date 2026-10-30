<script setup lang="ts">
import Card from 'primevue/card'
import PageTitle from '@/components/PageTitle.vue'
</script>

<template>
  <Card>
    <template #title><PageTitle>Page Two</PageTitle></template>
    <template #content>
      <p>This page will become something useful later.</p>
    </template>
  </Card>
</template>
