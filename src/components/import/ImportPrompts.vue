<script setup lang="ts">
import { ref } from 'vue'
import FormRefusal from '@/components/FormRefusal.vue'
import AccountPicker from '@/components/transactions/dialog/AccountPicker.vue'
import TagPicker from '@/components/transactions/dialog/TagPicker.vue'
import type { ShortId } from '@/db/shortId'
import type { PromptKey } from '@/import/types'
import { useImportStore } from '@/stores/importReview'

/**
 * The first-time questions above the review (import design §11.1): the cash account, the fee, tax
 * and own-moves categories, as `prompts` asks them. Reads from the store: `answers` (what is
 * answered), `answerPrompt`. An answered question leaves `prompts`, and the lines that needed it
 * unlock.
 */
defineProps<{ prompts: readonly PromptKey[] }>()

const store = useImportStore()
const refusal = ref<string | null>(null)

function question(prompt: PromptKey): string {
  switch (prompt.kind) {
    case 'cash':
      return `Which cash account do ATM withdrawals in ${prompt.currency} go to?`
    case 'fee':
      return 'Which category do fees go to?'
    case 'tax':
      return 'Which category does withheld tax go to?'
    case 'transfer_category':
      return 'Which category do moves between your own accounts go to?'
  }
}

const idOf = (prompt: PromptKey) =>
  `import-prompt-${prompt.kind}${prompt.kind === 'cash' ? `-${prompt.currency}` : ''}`

async function answer(prompt: PromptKey, value: unknown): Promise<void> {
  if (typeof value !== 'string' || value === '') return
  refusal.value = null
  try {
    await store.answerPrompt(prompt, value as ShortId)
  } catch (e) {
    refusal.value = `Could not save the answer (${e instanceof Error ? e.message : String(e)}).`
  }
}
</script>

<template>
  <section
    v-if="prompts.length > 0"
    class="flex flex-col gap-3"
    aria-label="Questions to answer first"
  >
    <div v-for="prompt in prompts" :key="idOf(prompt)" class="flex flex-col gap-1" data-prompt>
      <label :for="idOf(prompt)" class="font-medium">{{ question(prompt) }}</label>
      <AccountPicker
        v-if="prompt.kind === 'cash'"
        variant="field"
        :input-id="idOf(prompt)"
        :model-value="null"
        :only="(a) => a.is_cash && a.balance.currency === prompt.currency"
        @update:model-value="answer(prompt, $event)"
      />
      <TagPicker
        v-else
        kind="category"
        :input-id="idOf(prompt)"
        :model-value="null"
        :pending="[]"
        no-create
        placeholder="Pick a category"
        @update:model-value="answer(prompt, $event)"
        @create="refusal = 'Make the category on the Tags page first, then pick it here.'"
      />
    </div>
    <FormRefusal :text="refusal" />
  </section>
</template>
