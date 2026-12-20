<script setup lang="ts">
import { computed, ref } from 'vue'
import Button from 'primevue/button'
import { DERIVED_CLASS } from '@/components/derived'
import FormRefusal from '@/components/FormRefusal.vue'
import AccountPicker from '@/components/transactions/dialog/AccountPicker.vue'
import TagPicker from '@/components/transactions/dialog/TagPicker.vue'
import type { ShortId } from '@/db/shortId'
import { promptQuestion } from '@/import/review'
import type { PromptKey } from '@/import/types'
import { useTagsStore } from '@/stores/tags'
import { useImportStore } from '@/stores/importReview'
import { promptId } from './selection'

/**
 * The first-time questions above the review (import design §11.1): the cash account, and the fee's
 * and the tax's categories, as `prompts` asks them. Reads from the store: `answers` (what is
 * answered), `answerPrompt`. An answered question leaves `prompts`, and the lines that needed it
 * unlock.
 */
const props = defineProps<{ prompts: readonly PromptKey[] }>()

const store = useImportStore()
const tags = useTagsStore()
const refusal = ref<string | null>(null)

/** The questions of the bank's lines, asked first; MoneyLover's categories follow under their own heading. */
const own = computed(() => props.prompts.filter((p) => p.kind !== 'ml_category'))
const mlCategories = computed(() =>
  props.prompts.flatMap((p) => (p.kind === 'ml_category' ? [p] : [])),
)

const nameOf = (id: ShortId) => tags.tags.find((t) => t.id === id)?.name ?? 'the category'
const suggestionOf = (name: string): ShortId | null => store.mlCategorySuggestions.get(name) ?? null
const suggestionSource = (name: string, id: ShortId) =>
  `Most of your matched rows use ${nameOf(id)}. It counts once you confirm it.`

// The question's words are the ones a waiting line quotes (STAGE-07.8); its picker's id is the one
// a waiting line's "Go to the question" focuses.
const question = promptQuestion
const idOf = promptId

async function answer(prompt: PromptKey, value: unknown): Promise<void> {
  if (typeof value !== 'string' || value === '') return
  refusal.value = null
  try {
    await store.answerPrompt(prompt, value as ShortId)
  } catch (e) {
    refusal.value = `Could not save the answer (${e instanceof Error ? e.message : String(e)}).`
  }
}

/** Answers MoneyLover's category `name`: a category, or `null` for "No category" (a learned transfer category). */
async function answerCategory(name: string, value: ShortId | null): Promise<void> {
  refusal.value = null
  try {
    await store.answerMoneyLoverCategory(name, value)
  } catch (e) {
    refusal.value = e instanceof Error ? e.message : String(e)
  }
}
</script>

<template>
  <section
    v-if="prompts.length > 0"
    class="flex flex-col gap-3"
    aria-label="Questions to answer first"
  >
    <div v-for="prompt in own" :key="idOf(prompt)" class="flex flex-col gap-1" data-prompt>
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
    <template v-if="mlCategories.length > 0">
      <h3 class="font-semibold">MoneyLover categories</h3>
      <div
        v-for="prompt in mlCategories"
        :key="idOf(prompt)"
        class="flex flex-col gap-1"
        data-prompt
        data-ml-category
      >
        <label :for="idOf(prompt)" class="font-medium">{{ question(prompt) }}</label>
        <div class="flex flex-wrap items-center gap-2">
          <TagPicker
            kind="category"
            :input-id="idOf(prompt)"
            :model-value="suggestionOf(prompt.name)"
            :source="
              suggestionOf(prompt.name) === null
                ? null
                : suggestionSource(prompt.name, suggestionOf(prompt.name)!)
            "
            :pending="[]"
            no-create
            placeholder="Pick a category"
            class="min-w-0 flex-1"
            @update:model-value="
              typeof $event === 'string' &&
              $event !== '' &&
              answerCategory(prompt.name, $event as ShortId)
            "
            @create="refusal = 'Make the category on the Tags page first, then pick it here.'"
          />
          <Button
            v-if="suggestionOf(prompt.name) !== null"
            label="Confirm"
            size="small"
            severity="secondary"
            :class="DERIVED_CLASS"
            :aria-label="`Confirm ${nameOf(suggestionOf(prompt.name)!)} for MoneyLover's ${prompt.name}`"
            @click="answerCategory(prompt.name, suggestionOf(prompt.name))"
          />
          <Button
            v-if="store.mlTransferCategories.has(prompt.name)"
            label="No category"
            size="small"
            severity="secondary"
            text
            :aria-label="`No category for MoneyLover's ${prompt.name}`"
            @click="answerCategory(prompt.name, null)"
          />
        </div>
      </div>
    </template>
    <FormRefusal :text="refusal" />
  </section>
</template>
