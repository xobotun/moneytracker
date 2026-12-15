<script setup lang="ts">
import { computed, ref } from 'vue'
import Button from 'primevue/button'
import ConfirmActionDialog from '@/components/ConfirmActionDialog.vue'
import AccountEditDialog from '@/components/accounts/AccountEditDialog.vue'
import { DERIVED_CLASS } from '@/components/derived'
import FormRefusal from '@/components/FormRefusal.vue'
import AccountPicker from '@/components/transactions/dialog/AccountPicker.vue'
import type { ShortId } from '@/db/shortId'
import type { Account } from '@/db/types'
import type { UUID } from '@/db/uuid'
import { isLineByLine } from '@/import/parts'
import type { PartView } from '@/import/types'
import { useAccountsStore } from '@/stores/accounts'
import { useImportStore, type StagedFileView } from '@/stores/importReview'
import { countOf, fileNamed } from './fileLabels'

/**
 * The account question (board 2, import design §11.2): each file's parts (`files[].parts`, with
 * `ranked` and `answer_source`) and the account in the app for each. Reads from the store:
 * `answerPart`, `answerParts` ("Review <n> lines": every answer in one step), `removeFile`
 * (Cancel). `done` after "Review <n> lines", `cancel` after Cancel: the page follows the store's
 * phase, which the answers or the removals move on.
 *
 * A pick in a part that has no answer yet is kept here until "Review <n> lines" (the top ranked
 * account is pre-picked, drawn derived); a part the evidence answered shows its answer and
 * source, and "Change" opens its picker, whose pick, like "New account" and "Ignore these lines",
 * answers the part at once.
 */
const props = defineProps<{ files: readonly StagedFileView[] }>()
const emit = defineEmits<{ done: []; cancel: [] }>()

const store = useImportStore()
const accounts = useAccountsStore()

const keyOf = (p: PartView) => `${p.file_id}\n${p.key}`
/** Accounts Pavel picked here, by part, not yet answered in the store. */
const picked = ref(new Map<string, ShortId>())
/** The answered parts whose picker is open ("Change"). */
const changing = ref(new Set<string>())
const refusal = ref<string | null>(null)
const busy = ref(false)
const creating = ref<PartView | null>(null)
const creatingOpen = ref(false)

const sourceWords = (file: StagedFileView): Record<string, string> => ({
  recorded: 'its lines were imported before',
  balance: `the first balance in ${fileNamed(file)} continues the account's balance`,
  identifier: `${fileNamed(file)} names this account`,
  rule: 'your rule',
  kept: 'the answer this part had when some of its lines were imported',
})

const SOURCE_NAMES: Record<string, string> = { 'revolut-csv': 'Revolut', 'revolut-pdf': 'Revolut' }

function accountName(id: ShortId): string {
  return accounts.byId.get(id)?.name ?? id
}

/** The part as the file names it: `Current · EUR`, `Deposit · "Rainy day"`, `Deposit · lines naming no pocket`. */
function labelOf(file: StagedFileView, part: PartView): string {
  if (part.pocket !== null) return `${part.product} · "${part.pocket}"`
  if (isLineByLine(part, file.parts)) return `${part.product} · lines naming no pocket`
  return `${part.product} · ${part.currency}`
}

const lineByLine = (part: PartView) => part.answer !== null && 'line_by_line' in part.answer

/** Whether the part's picker shows: no answer yet, or "Change" was pressed. */
const editable = (part: PartView) => part.answer === null || changing.value.has(keyOf(part))

/** The account the picker holds: Pavel's pick, else the answer (Change), else the top ranked one. */
function pickOf(part: PartView): { id: ShortId | null; derived: boolean } {
  const own = picked.value.get(keyOf(part))
  if (own !== undefined) return { id: own, derived: false }
  // An ignored part has no account to offer back, and no guess: the picker shows its placeholder.
  if (part.answer !== null)
    return 'account_id' in part.answer
      ? { id: part.answer.account_id, derived: part.answer_source !== 'asked' }
      : { id: null, derived: false }
  const top = part.ranked[0]
  return top && top.score > 0 ? { id: top.account_id, derived: true } : { id: null, derived: false }
}

const sourceTitles = (file: StagedFileView): Record<string, string> => ({
  recorded: 'Taken because its lines were imported before.',
  balance: `Taken because the first balance in ${fileNamed(file)} continues the account's balance.`,
  identifier: `Taken because ${fileNamed(file)} names this account.`,
  rule: 'Taken from your rule.',
  kept: 'Kept from when some of its lines were imported.',
})

/** Said as the title of a derived value: where it comes from, as a sentence. */
function sourceSentence(file: StagedFileView, part: PartView): string {
  if (!editable(part))
    return sourceTitles(file)[part.answer_source ?? ''] ?? 'Taken from the evidence.'
  const why = whyOf(file, part)
  return why ? `Suggested because ${why}.` : 'Suggested by the ranking of your accounts.'
}

function whyOf(file: StagedFileView, part: PartView): string {
  if (!editable(part))
    return part.answer_source ? (sourceWords(file)[part.answer_source] ?? '') : ''
  const id = pickOf(part).id
  return part.ranked.find((r) => r.account_id === id)?.reasons.join(', ') ?? ''
}

/** The ranked accounts the picker offers first (the ranking lists every account; only evidence counts). */
const likelyOf = (part: PartView) =>
  part.ranked.filter((r) => r.score > 0 && accounts.byId.has(r.account_id))

async function pick(file: StagedFileView, part: PartView, id: ShortId | null): Promise<void> {
  if (id === null) return
  refusal.value = null
  if (part.answer === null) {
    picked.value = new Map(picked.value).set(keyOf(part), id)
    return
  }
  await answer(file.id, part, { account_id: id })
}

async function answer(
  fileId: UUID,
  part: PartView,
  value: { account_id: ShortId } | { ignore: true },
): Promise<void> {
  refusal.value = null
  try {
    await store.answerPart(fileId, part.key, value)
  } catch (e) {
    refusal.value = `Could not save the answer (${e instanceof Error ? e.message : String(e)}).`
    return
  }
  const next = new Map(picked.value)
  next.delete(keyOf(part))
  picked.value = next
  const open = new Set(changing.value)
  open.delete(keyOf(part))
  changing.value = open
}

function change(part: PartView): void {
  changing.value = new Set(changing.value).add(keyOf(part))
}

const preset = computed(() => {
  const part = creating.value
  if (part === null) return null
  const source = SOURCE_NAMES[part.key.slice(0, part.key.indexOf('|'))]
  return {
    name: part.pocket ?? (source ? `${source} ${part.product}` : part.product),
    currency: part.currency,
  }
})

function newAccount(part: PartView): void {
  creating.value = part
  creatingOpen.value = true
}

async function created(file: StagedFileView, account: Account): Promise<void> {
  const part = creating.value
  if (part !== null) await answer(file.id, part, { account_id: account.id })
}

/** The lines the review will hold: every part's, those ignored aside. */
const lineCount = computed(() =>
  props.files
    .flatMap((f) => f.parts)
    .filter((p) => !(p.answer !== null && 'ignore' in p.answer))
    .reduce((sum, p) => sum + p.lines, 0),
)

async function review(): Promise<void> {
  refusal.value = null
  const pending: { file: StagedFileView; part: PartView; id: ShortId }[] = []
  for (const file of props.files)
    for (const part of file.parts) {
      if (part.answer !== null) continue
      const id = pickOf(part).id
      if (id === null) {
        refusal.value = `${labelOf(file, part)} still needs an account`
        return
      }
      pending.push({ file, part, id })
    }
  busy.value = true
  try {
    // One step: every answer and its rule in one write, and the review built once (STMT-03.14).
    await store.answerParts(
      pending.map(({ file, part, id }) => ({
        parts: [{ fileId: file.id, part: part.key }],
        answer: { account_id: id },
      })),
    )
  } catch (e) {
    refusal.value = `Could not save the answers (${e instanceof Error ? e.message : String(e)}).`
    return
  } finally {
    busy.value = false
  }
  emit('done')
}

const asking = ref(false)

/** Takes off the files that still have a part without an answer, once Pavel confirmed. */
async function cancel(): Promise<void> {
  busy.value = true
  refusal.value = null
  try {
    for (const file of props.files)
      if (file.parts.some((p) => p.answer === null)) await store.removeFile(file.id)
  } catch (e) {
    refusal.value = `Could not remove the files (${e instanceof Error ? e.message : String(e)}).`
    return
  } finally {
    busy.value = false
    asking.value = false
  }
  emit('cancel')
}

/** The files Cancel would take off the device. */
const unanswered = computed(() => props.files.filter((f) => f.parts.some((p) => p.answer === null)))
</script>

<template>
  <section class="flex flex-col gap-4" aria-label="Which account each part belongs to">
    <p>
      {{
        files.length === 1
          ? 'This file does not say which of your accounts it belongs to. For each part of it, pick the account in the app; the answers are remembered for the next import.'
          : 'These files do not say which of your accounts they belong to. For each part of a file, pick the account in the app; the answers are remembered for the next import.'
      }}
    </p>
    <div v-for="file in files" :key="file.id" class="flex flex-col gap-2" data-file>
      <h3 class="font-semibold break-all">{{ file.name }}</h3>
      <div
        class="hidden gap-3 text-sm text-gray-600 md:grid md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_minmax(0,1.2fr)] dark:text-gray-400"
      >
        <span>In the file</span>
        <span>Account in the app</span>
        <span>Why</span>
      </div>
      <div
        v-for="(part, i) in file.parts"
        :key="part.key"
        data-part
        class="grid gap-x-3 gap-y-1 border-t border-gray-200 pt-2 md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_minmax(0,1.2fr)] dark:border-gray-700"
      >
        <div>
          <div class="font-medium">{{ labelOf(file, part) }}</div>
          <div class="text-sm text-gray-600 dark:text-gray-400">
            {{ countOf(part.lines, 'line') }}
          </div>
        </div>
        <div class="flex min-w-0 flex-col gap-2">
          <p v-if="lineByLine(part)" data-answer>Decided line by line in the review</p>
          <template v-else-if="editable(part)">
            <label :for="`part-account-${file.id}-${i}`" class="text-sm md:hidden">
              Account in the app
            </label>
            <AccountPicker
              variant="field"
              :model-value="pickOf(part).id"
              :input-id="`part-account-${file.id}-${i}`"
              :ranked="likelyOf(part)"
              :source="pickOf(part).derived ? sourceSentence(file, part) : null"
              hide-source
              @update:model-value="pick(file, part, $event)"
            />
            <div class="flex flex-wrap gap-2">
              <Button
                label="New account"
                icon="pi pi-plus"
                size="small"
                severity="secondary"
                outlined
                :aria-label="`New account for ${labelOf(file, part)}`"
                @click="newAccount(part)"
              />
              <Button
                label="Ignore these lines"
                size="small"
                severity="secondary"
                outlined
                :aria-label="`Ignore the lines of ${labelOf(file, part)}`"
                @click="answer(file.id, part, { ignore: true })"
              />
            </div>
          </template>
          <div v-else class="flex flex-wrap items-center gap-2" data-answer>
            <span
              :class="part.answer_source !== 'asked' && DERIVED_CLASS"
              :title="part.answer_source !== 'asked' ? sourceSentence(file, part) : undefined"
              >{{
                part.answer && 'account_id' in part.answer
                  ? accountName(part.answer.account_id)
                  : 'Ignored'
              }}</span
            >
            <Button
              label="Change"
              size="small"
              severity="secondary"
              outlined
              :aria-label="`Change the account of ${labelOf(file, part)}`"
              @click="change(part)"
            />
          </div>
        </div>
        <p v-if="whyOf(file, part)" class="text-sm text-gray-600 dark:text-gray-400">
          <span class="md:hidden">Why: </span>{{ whyOf(file, part) }}
        </p>
      </div>
    </div>
    <p class="text-sm text-gray-600 dark:text-gray-400">
      Ignored lines are remembered and not offered again.
    </p>
    <div class="flex flex-wrap items-center gap-2">
      <FormRefusal :text="refusal" />
      <span class="flex-1" />
      <Button
        label="Cancel"
        severity="secondary"
        outlined
        :disabled="busy"
        @click="asking = true"
      />
      <Button :label="`Review ${countOf(lineCount, 'line')}`" :loading="busy" @click="review" />
    </div>
    <ConfirmActionDialog
      v-model:visible="asking"
      header="Remove the files?"
      cancel-label="Keep them"
      confirm-label="Remove"
      :loading="busy"
      @confirm="cancel"
    >
      <p>
        Remove {{ unanswered.map((f) => f.name).join(', ') }} from this device? Their lines leave
        the review. Download them first if you have no other copy.
      </p>
    </ConfirmActionDialog>
    <AccountEditDialog
      v-model:visible="creatingOpen"
      :account="null"
      :preset="preset"
      @saved="(a) => created(files.find((f) => f.id === creating?.file_id)!, a)"
    />
  </section>
</template>
