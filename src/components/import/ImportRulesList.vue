<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import Button from 'primevue/button'
import Message from 'primevue/message'
import UndoToast from '@/components/transactions/UndoToast.vue'
import type { ImportRule } from '@/db/types'
import { useAccountsStore } from '@/stores/accounts'
import { useImportStore } from '@/stores/importReview'
import { useTagsStore } from '@/stores/tags'
import ImportRuleDialog from './ImportRuleDialog.vue'
import { namingFrom, ruleWords } from './ruleWords'

/**
 * The import rules set by hand, folded under "Imported so far" (import design §6.2): each live
 * rule in words, with Edit and Delete (an Undo toast follows), and "Add a card or IBAN". Reads
 * from the store: `rules`, `saveRule`, `removeRule`.
 */
const UNDO_SECONDS = 10

const store = useImportStore()
const accounts = useAccountsStore()
const tags = useTagsStore()

const open = ref(false)
const dialogVisible = ref(false)
const editing = ref<ImportRule | null>(null)
const adding = ref(false)
const deleted = ref<{ rule: ImportRule; key: number } | null>(null)
const undoError = ref<string | null>(null)
const deleteError = ref<string | null>(null)
let keys = 0

onMounted(async () => {
  if (!accounts.loaded) await accounts.load()
  if (!tags.loaded) await tags.load()
})

const names = computed(() => namingFrom(accounts.byId, tags.byId))
const rows = computed(() =>
  store.rules.map((rule) => ({ rule, words: ruleWords(rule, names.value) })),
)

function edit(rule: ImportRule): void {
  editing.value = rule
  adding.value = false
  dialogVisible.value = true
}

function add(): void {
  editing.value = null
  adding.value = true
  dialogVisible.value = true
}

async function remove(rule: ImportRule): Promise<void> {
  deleteError.value = null
  undoError.value = null
  try {
    await store.removeRule(rule.id)
  } catch (e) {
    deleteError.value = `The rule could not be deleted: ${e instanceof Error ? e.message : String(e)}`
    return
  }
  deleted.value = { rule, key: ++keys }
}

async function undo(): Promise<void> {
  const gone = deleted.value
  if (gone === null) return
  try {
    const { source, account_id, pattern, outcome } = gone.rule
    await store.saveRule({ source, account_id, pattern, outcome })
    deleted.value = null
    undoError.value = null
  } catch (e) {
    undoError.value = `The rule could not be brought back: ${e instanceof Error ? e.message : String(e)}`
  }
}
</script>

<template>
  <section class="flex flex-col gap-2" data-import-rules>
    <Button
      type="button"
      text
      severity="secondary"
      class="self-start"
      :icon="open ? 'pi pi-chevron-down' : 'pi pi-chevron-right'"
      :label="`Rules (${store.rules.length})`"
      :aria-expanded="open"
      aria-controls="import-rules-body"
      @click="open = !open"
    />
    <div v-if="open" id="import-rules-body" class="flex flex-col gap-2">
      <p v-if="rows.length === 0" class="text-sm text-gray-500 dark:text-gray-400">
        No rules yet. The import adds one each time you answer a first-time question.
      </p>
      <ul v-else class="flex flex-col divide-y divide-gray-200 dark:divide-gray-700">
        <li
          v-for="{ rule, words } in rows"
          :key="rule.id"
          data-rule
          class="row-hover flex flex-wrap items-center gap-x-3 gap-y-1 py-2"
        >
          <span class="min-w-0 flex-1 basis-60 break-words">{{ words }}</span>
          <span class="flex shrink-0 gap-1">
            <Button
              type="button"
              text
              severity="secondary"
              size="small"
              icon="pi pi-pencil"
              label="Edit"
              :aria-label="`Edit ${words}`"
              :pt="{ label: { class: 'hidden md:inline' } }"
              @click="edit(rule)"
            />
            <Button
              type="button"
              text
              severity="secondary"
              size="small"
              icon="pi pi-trash"
              label="Delete"
              :aria-label="`Delete ${words}`"
              :pt="{ label: { class: 'hidden md:inline' } }"
              @click="remove(rule)"
            />
          </span>
        </li>
      </ul>
      <Message v-if="deleteError" severity="error">{{ deleteError }}</Message>
      <Button
        type="button"
        outlined
        severity="secondary"
        class="self-start"
        icon="pi pi-plus"
        label="Add a card or IBAN"
        @click="add"
      />
    </div>
    <div v-if="deleted" class="pointer-events-none sticky bottom-4 z-10 flex" data-undo-corner>
      <UndoToast
        :key="deleted.key"
        :text="undoError ?? 'Rule deleted'"
        :seconds="UNDO_SECONDS"
        @undo="undo"
        @expire="deleted = null"
      />
    </div>
    <ImportRuleDialog v-model:visible="dialogVisible" :rule="editing" :adding="adding" />
  </section>
</template>
