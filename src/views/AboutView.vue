<script setup lang="ts">
import Card from 'primevue/card'
import PageTitle from '@/components/PageTitle.vue'
</script>

<template>
  <Card>
    <template #title><PageTitle>About</PageTitle></template>
    <template #content>
      <p>Money Tracker is a personal finance app that works offline and syncs to the cloud.</p>
      <p>Built with Vue 3, TypeScript, Tailwind CSS, and PrimeVue.</p>
    </template>
  </Card>
</template>
