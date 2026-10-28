<script setup lang="ts">
// Dev builds only (SettingsView loads it behind `import.meta.env.DEV`); the
// generator is imported on click, so neither ends up in a production bundle.
import { ref } from 'vue'
import Button from 'primevue/button'
import Message from 'primevue/message'
import { getDatabase } from '@/db/init'
import { useAccountsStore } from '@/stores/accounts'
import { useTagsStore } from '@/stores/tags'

const accounts = useAccountsStore()
const tags = useTagsStore()

const adding = ref(false)
const added = ref<number | null>(null)
const error = ref('')

async function add(): Promise<void> {
  adding.value = true
  error.value = ''
  added.value = null
  try {
    const { addDemoTransactions } = await import('@/transactions/demoData')
    added.value = await addDemoTransactions(getDatabase())
    // The demo accounts and tags are new to the pages' stores.
    await Promise.all([accounts.load(), tags.load()])
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    adding.value = false
  }
}
</script>

<template>
  <div class="flex flex-col gap-2">
    <div class="flex items-center justify-between gap-2">
      <Button label="Add demo transactions" icon="pi pi-plus" :loading="adding" @click="add" />
    </div>
    <p class="text-sm text-surface-500">Demo rows sync like any others.</p>
    <Message v-if="added !== null" severity="success" :closable="false" class="text-sm">
      Added {{ added }} demo transactions.
    </Message>
    <Message v-if="error" severity="error" :closable="false" class="text-sm">{{ error }}</Message>
  </div>
</template>
