<script setup lang="ts">
import Button from 'primevue/button'
import Card from 'primevue/card'
import PageTitle from '@/components/PageTitle.vue'
</script>

<template>
  <Card>
    <template #title><PageTitle>Page not found</PageTitle></template>
    <template #content>
      <p>There is no page at this address.</p>
      <Button as="router-link" to="/transactions" label="Go to Transactions" class="mt-4" />
    </template>
  </Card>
</template>
