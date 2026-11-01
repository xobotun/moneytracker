<script setup lang="ts">
import Card from 'primevue/card'
import PageTitle from '@/components/PageTitle.vue'
</script>

<template>
  <Card>
    <template #title><PageTitle>Home</PageTitle></template>
    <template #content>
      <p>Welcome to Money Tracker — your offline-first personal finance app.</p>
    </template>
  </Card>
</template>
