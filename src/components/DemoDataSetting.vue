<script setup lang="ts">
// Dev builds only (SettingsView loads it behind `import.meta.env.DEV`); the
// generators are imported on click, so neither ends up in a production bundle.
import { ref } from 'vue'
import Button from 'primevue/button'
import Message from 'primevue/message'
import { getDatabase } from '@/db/init'
import { getBudgetRepositories } from '@/budgets/init'
import { todayLocal } from '@/money/dates'
import { useAccountsStore } from '@/stores/accounts'
import { useBudgetsStore } from '@/stores/budgets'
import { useTagsStore } from '@/stores/tags'

const accounts = useAccountsStore()
const tags = useTagsStore()
const budgets = useBudgetsStore()

const adding = ref(false)
const added = ref<number | null>(null)
const addingBudgets = ref(false)
const addedBudgets = ref<number | null>(null)
const error = ref('')

async function add(): Promise<void> {
  adding.value = true
  error.value = ''
  added.value = null
  try {
    const { addDemoTransactions } = await import('@/transactions/demoData')
    added.value = await addDemoTransactions(getDatabase())
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    // Also after a failure: accounts, tags and some rows may be written already.
    // The budgets too, when there are any: the demo rows are written without
    // their budget counts, which a load of the budgets writes.
    try {
      await Promise.all([accounts.load(), tags.load()])
      await budgets.loadIfAny()
    } catch (e) {
      error.value ||= e instanceof Error ? e.message : String(e)
    }
    adding.value = false
  }
}

async function addBudgets(): Promise<void> {
  addingBudgets.value = true
  error.value = ''
  addedBudgets.value = null
  try {
    // The demo transactions may have just made the tags and accounts the budgets name.
    await Promise.all([accounts.load(), tags.load()])
    const { addDemoBudgets } = await import('@/budgets/demoBudgets')
    addedBudgets.value = await addDemoBudgets(
      getBudgetRepositories(),
      tags.tags,
      accounts.accounts,
      todayLocal(),
    )
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    // Also after a failure: some budgets may be written already. Once there
    // are any, the budgets are read, so the transactions' counts are kept.
    try {
      await budgets.loadIfAny()
    } catch (e) {
      error.value ||= e instanceof Error ? e.message : String(e)
    }
    addingBudgets.value = false
  }
}
</script>

<template>
  <div class="flex flex-col gap-2">
    <div class="flex flex-wrap gap-2">
      <Button label="Add demo transactions" icon="pi pi-plus" :loading="adding" @click="add" />
      <Button
        label="Add demo budgets"
        icon="pi pi-plus"
        severity="secondary"
        :loading="addingBudgets"
        @click="addBudgets"
      />
    </div>
    <Message severity="warn" :closable="false" class="text-sm">
      Demo rows sync like any others.
    </Message>
    <Message v-if="added !== null" severity="success" :closable="false" class="text-sm">
      Added {{ added }} demo transactions.
    </Message>
    <Message v-if="addedBudgets !== null" severity="success" :closable="false" class="text-sm">
      Added {{ addedBudgets }} demo budgets.
    </Message>
    <Message v-if="error" severity="error" :closable="false" class="text-sm">{{ error }}</Message>
  </div>
</template>
