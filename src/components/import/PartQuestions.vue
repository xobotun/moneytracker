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
import { foldPartRows, isLineByLine, memberKey, type PartRow } from '@/import/parts'
import { currentPartKey } from '@/import/reviewSetup'
import type { PartAnswer, PartView } from '@/import/types'
import { useAccountsStore } from '@/stores/accounts'
import { useImportStore, type StagedFileView } from '@/stores/importReview'
import { countOf, fileLabels, filePeriods } from './fileLabels'

/**
 * The account question (board 2, import design §11.2): the parts of the files (`files[].parts`,
 * with `ranked` and `answer_source`) and the account in the app for each. Reads from the store:
 * `answerParts` (every answer: a row's parts in one step, and "Review <n> lines" every open row
 * in one step), `removeFile` (Cancel). `done` after "Review <n> lines", `cancel` after Cancel: the
 * page follows the store's phase, which the answers or the removals move on.
 *
 * The files the review ties together (a CSV and its PDF, a pocket's savings statement) show under
 * one heading, and the same part of them is one row with one picker (`foldPartRows`, MTKR-324),
 * listing the files it covers; its answer goes to each file's part. "Different accounts" splits a
 * row into one per file, for this visit of the question, except the files of one statement in two
 * formats, whose part is one account's (MTKR-364): a row of only those offers no such button. A
 * row whose files, rules or lines imported before name different accounts says so and pre-picks
 * none (`PartView.conflict`).
 *
 * A pick in a row that has no answer yet is kept here until "Review <n> lines" (the top ranked
 * account is pre-picked, drawn derived); a row the evidence answered shows its answer and source,
 * and "Change" opens its picker, whose pick, like "New account" and "Ignore these lines", answers
 * the row at once.
 */
const props = defineProps<{ files: readonly StagedFileView[] }>()
const emit = defineEmits<{ done: []; cancel: [] }>()

const store = useImportStore()
const accounts = useAccountsStore()

/** Accounts Pavel picked here, by row, not yet answered in the store. */
const picked = ref(new Map<string, ShortId>())
/** The answered rows whose picker is open ("Change"). */
const changing = ref(new Set<string>())
/** The parts "Different accounts" asked for one by one (`memberKey`). */
const split = ref(new Set<string>())
const refusal = ref<string | null>(null)
const busy = ref(false)
const creating = ref<PartRow | null>(null)
const creatingOpen = ref(false)

// A file with no part to ask (a MoneyLover export, which has its own question) gets no section:
// its heading would stand over an empty table.
const sections = computed(() => foldPartRows(props.files, split.value).filter((s) => s.rows.length > 0))
const rows = computed(() => sections.value.flatMap((s) => s.rows))

/** Each file's short name and its full one (STAGE-07.6), the files shown together told apart. */
const labels = computed(() => fileLabels(props.files, filePeriods(store.staged)))
const fileOf = (id: UUID) => props.files.find((f) => f.id === id)!
const shortOf = (id: UUID) => labels.value.get(id)?.short ?? fileOf(id).name
const fullOf = (id: UUID) => labels.value.get(id)?.full ?? fileOf(id).name

const sourceWords = (fileId: UUID): Record<string, string> => ({
  recorded: 'its lines were imported before',
  balance: `the first balance in ${shortOf(fileId)} continues the account's balance`,
  identifier: `${shortOf(fileId)} names this account`,
  rule: 'your rule',
  kept: 'the answer this part had when some of its lines were imported',
})

const SOURCE_NAMES: Record<string, string> = {
  'revolut-csv': 'Revolut',
  'revolut-pdf': 'Revolut',
  'moneylover-csv': 'MoneyLover',
}

function accountName(id: ShortId): string {
  return accounts.byId.get(id)?.name ?? id
}

function sameAnswer(a: PartAnswer, b: PartAnswer): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

/**
 * The part of a row whose answer or ranking the row shows: the first part with an answer, else
 * the one whose ranking found the strongest evidence (the first on a tie).
 */
function leadOf(row: PartRow): PartRow['members'][number] {
  const answered = row.members.find((m) => m.part.answer !== null)
  if (answered) return answered
  const top = (m: PartRow['members'][number]) => m.part.ranked[0]?.score ?? 0
  return row.members.reduce((best, m) => (top(m) > top(best) ? m : best))
}

/** The row's answer: its parts' when they all have the same one; null while any is open. */
function answerOf(row: PartRow): PartAnswer | null {
  const first = row.members[0]!.part.answer
  return first !== null &&
    row.members.every((m) => m.part.answer && sameAnswer(m.part.answer, first))
    ? first
    : null
}
const sourceOf = (row: PartRow) => leadOf(row).part.answer_source

/** The part as the file names it: `Current · EUR`, `Deposit · "Rainy day"`, `Deposit · lines naming no pocket`. */
function labelOf(row: PartRow): string {
  const { file_id, part } = leadOf(row)
  if (part.pocket !== null) return `${part.product} · "${part.pocket}"`
  if (isLineByLine(part, fileOf(file_id).parts)) return `${part.product} · lines naming no pocket`
  return `${part.product} · ${part.currency}`
}

/** The row named for a button or a refusal: its label, and its files when another row reads alike. */
function nameOf(row: PartRow): string {
  const label = labelOf(row)
  const alike = rows.value.filter((r) => labelOf(r) === label).length > 1
  return alike ? `${label} in ${row.members.map((m) => shortOf(m.file_id)).join(', ')}` : label
}

/** The lines of a row: its biggest part's (the files of a row show the same lines). */
const linesOf = (row: PartRow) => Math.max(...row.members.map((m) => m.part.lines))

/** An answered row's account, or "Ignored". */
function answerWords(row: PartRow): string {
  const answer = answerOf(row)
  return answer !== null && 'account_id' in answer ? accountName(answer.account_id) : 'Ignored'
}

const lineByLine = (row: PartRow) => {
  const a = answerOf(row)
  return a !== null && 'line_by_line' in a
}

/** Whether the row's picker shows: no answer yet, or "Change" was pressed. */
const editable = (row: PartRow) => answerOf(row) === null || changing.value.has(row.key)

/** Why no part of a CSV alone has an account pre-picked, said once above its parts (STMT-03.22). */
const CANNOT_TELL =
  'This file does not say whose it is, and its opening balance cannot tell which account it is: pick each account yourself.'

/**
 * Why a row is asked although its files or its lines imported before answered it: they name
 * different accounts, and one statement's lines go to one account (MTKR-364). Null otherwise.
 */
function conflictOf(row: PartRow): string | null {
  const answers = row.members.find((m) => m.part.conflict)?.part.conflict
  if (answers === undefined) return null
  const names = answers.map((a) =>
    'account_id' in a ? accountName(a.account_id) : '"Ignore these lines"',
  )
  const listed =
    names.length <= 2
      ? names.join(' and ')
      : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
  return `${listed} are ${names.length === 2 ? 'both ' : ''}answers for these lines. One statement goes to one account: pick which.`
}

/** Whether every file of a row is the same statement in another format: their part is one account's. */
const oneStatement = (row: PartRow) =>
  row.members.every((m) =>
    row.members.every((o) => o === m || fileOf(m.file_id).twins.includes(o.file_id)),
  )

/** Whether a section shows a file whose opening balance cannot tell its account. */
const cannotTell = (section: { rows: PartRow[] }) =>
  section.rows.some((row) => row.members.some((m) => m.part.cannot_tell))

/**
 * The account the picker holds: Pavel's pick, else the row's answer (Change), else the account a
 * part of the row was given already, else the top ranked one (none for a part whose opening
 * balance cannot tell its account).
 */
function pickOf(row: PartRow): { id: ShortId | null; derived: boolean } {
  const own = picked.value.get(row.key)
  if (own !== undefined) return { id: own, derived: false }
  const answer = answerOf(row)
  // An ignored part has no account to offer back, and no guess: the picker shows its placeholder.
  if (answer !== null)
    return 'account_id' in answer
      ? { id: answer.account_id, derived: sourceOf(row) !== 'asked' }
      : { id: null, derived: false }
  const given = row.members.find((m) => m.part.answer !== null && 'account_id' in m.part.answer)
  if (given && given.part.answer && 'account_id' in given.part.answer)
    return { id: given.part.answer.account_id, derived: given.part.answer_source !== 'asked' }
  // A CSV alone whose balance cannot tell its account (STMT-03.22), or a statement named for two
  // accounts (MTKR-364): Pavel picks it himself.
  if (row.members.some((m) => m.part.cannot_tell || m.part.conflict))
    return { id: null, derived: false }
  const top = leadOf(row).part.ranked[0]
  return top && top.score > 0 ? { id: top.account_id, derived: true } : { id: null, derived: false }
}

const sourceTitles = (fileId: UUID): Record<string, string> => ({
  recorded: 'Taken because its lines were imported before.',
  balance: `Taken because the first balance in ${shortOf(fileId)} continues the account's balance.`,
  identifier: `Taken because ${shortOf(fileId)} names this account.`,
  rule: 'Taken from your rule.',
  kept: 'Kept from when some of its lines were imported.',
})

/** Said as the title of a derived value: where it comes from, as a sentence. */
function sourceSentence(row: PartRow): string {
  if (!editable(row))
    return sourceTitles(leadOf(row).file_id)[sourceOf(row) ?? ''] ?? 'Taken from the evidence.'
  const why = whyOf(row)
  return why ? `Suggested because ${why}.` : 'Suggested by the ranking of your accounts.'
}

function whyOf(row: PartRow): string {
  const lead = leadOf(row)
  if (!editable(row)) {
    const source = sourceOf(row)
    return source ? (sourceWords(lead.file_id)[source] ?? '') : ''
  }
  const id = pickOf(row).id
  const given = row.members.find(
    (m) =>
      m.part.answer !== null && 'account_id' in m.part.answer && m.part.answer.account_id === id,
  )
  if (given?.part.answer_source) return sourceWords(given.file_id)[given.part.answer_source] ?? ''
  return lead.part.ranked.find((r) => r.account_id === id)?.reasons.join(', ') ?? ''
}

/** The ranked accounts the picker offers first (the ranking lists every account; only evidence counts). */
const likelyOf = (row: PartRow) =>
  leadOf(row).part.ranked.filter((r) => r.score > 0 && accounts.byId.has(r.account_id))

/**
 * Whether the row is the Current of a CSV alone whose balance cannot tell its account: its pick
 * says whose the file is, so it is answered at once and the file's other parts follow that
 * account's rules (STMT-03.22), not held for "Review".
 */
const settlesFile = (row: PartRow) =>
  row.members.some(
    (m) =>
      m.part.cannot_tell === true &&
      currentPartKey(fileOf(m.file_id).format, [m.part.key]) !== null,
  )

async function pick(row: PartRow, id: ShortId | null): Promise<void> {
  if (id === null) return
  refusal.value = null
  if (answerOf(row) === null && !settlesFile(row)) {
    picked.value = new Map(picked.value).set(row.key, id)
    return
  }
  await answer(row, { account_id: id })
}

/** The row's parts, as the store answers them. */
const partsOf = (row: PartRow) => row.members.map((m) => ({ fileId: m.file_id, part: m.part.key }))

/**
 * The rows of `row`'s files, other than it, that have no answer yet and hold Pavel's pick. They go
 * with an answer given at once: a Current's answer may make a rule answer them (STMT-03.22), and a
 * pick he made always wins over a rule.
 */
const heldBeside = (row: PartRow): PartRow[] => {
  const files = new Set(row.members.map((m) => m.file_id))
  return rows.value.filter(
    (r) =>
      r.key !== row.key &&
      answerOf(r) === null &&
      picked.value.has(r.key) &&
      r.members.some((m) => files.has(m.file_id)),
  )
}

async function answer(
  row: PartRow,
  value: { account_id: ShortId } | { ignore: true },
): Promise<void> {
  refusal.value = null
  const held = heldBeside(row)
  try {
    await store.answerParts([
      { parts: partsOf(row), answer: value },
      ...held.map((r) => ({ parts: partsOf(r), answer: { account_id: picked.value.get(r.key)! } })),
    ])
  } catch (e) {
    refusal.value = `Could not save the answer (${e instanceof Error ? e.message : String(e)}).`
    return
  }
  const next = new Map(picked.value)
  for (const r of [row, ...held]) next.delete(r.key)
  picked.value = next
  const open = new Set(changing.value)
  open.delete(row.key)
  changing.value = open
}

function change(row: PartRow): void {
  changing.value = new Set(changing.value).add(row.key)
}

/** "Different accounts": the row's files are asked one by one. */
function apart(row: PartRow): void {
  const next = new Set(split.value)
  for (const m of row.members) next.add(memberKey(m.file_id, m.part.key))
  split.value = next
  const kept = new Map(picked.value)
  kept.delete(row.key)
  picked.value = kept
}

const preset = computed(() => {
  const row = creating.value
  if (row === null) return null
  const part: PartView = leadOf(row).part
  const source = SOURCE_NAMES[part.key.slice(0, part.key.indexOf('|'))]
  return {
    name: part.pocket ?? (source ? `${source} ${part.product}` : part.product),
    currency: part.currency,
  }
})

function newAccount(row: PartRow): void {
  creating.value = row
  creatingOpen.value = true
}

async function created(account: Account): Promise<void> {
  const row = creating.value
  if (row !== null) await answer(row, { account_id: account.id })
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
  const pending: { row: PartRow; id: ShortId }[] = []
  for (const row of rows.value) {
    if (answerOf(row) !== null) continue
    const id = pickOf(row).id
    if (id === null) {
      refusal.value = `${nameOf(row)} still needs an account`
      return
    }
    pending.push({ row, id })
  }
  busy.value = true
  try {
    // One step: every answer and its rule in one write, and the review built once (STMT-03.14).
    await store.answerParts(
      pending.map(({ row, id }) => ({ parts: partsOf(row), answer: { account_id: id } })),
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
    <p v-if="store.retiringRules > 0" class="text-sm" data-retiring>
      {{
        store.retiringRules === 1
          ? '1 rule saved from the old account is retired when you import; the app learns again from these answers.'
          : `${store.retiringRules} rules saved from the old account are retired when you import; the app learns again from these answers.`
      }}
    </p>
    <div
      v-for="(section, s) in sections"
      :key="section.file_ids.join(',')"
      class="flex flex-col gap-2"
      data-file
    >
      <h3 class="font-semibold break-words">
        <template v-for="(id, i) in section.file_ids" :key="id"
          >{{ i > 0 ? ', ' : '' }}<span :title="fullOf(id)">{{ shortOf(id) }}</span></template
        >
      </h3>
      <p
        v-if="cannotTell(section)"
        class="text-sm text-gray-600 dark:text-gray-400"
        data-cannot-tell
      >
        {{ CANNOT_TELL }}
      </p>
      <div
        class="hidden gap-3 text-sm text-gray-600 md:grid md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_minmax(0,1.2fr)] dark:text-gray-400"
      >
        <span>{{ section.file_ids.length === 1 ? 'In the file' : 'In the files' }}</span>
        <span>Account in the app</span>
        <span>Why</span>
      </div>
      <div
        v-for="(row, r) in section.rows"
        :key="row.key"
        data-part
        class="grid gap-x-3 gap-y-1 border-t border-gray-200 pt-2 md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_minmax(0,1.2fr)] dark:border-gray-700"
      >
        <div>
          <div class="font-medium">{{ labelOf(row) }}</div>
          <div class="text-sm text-gray-600 dark:text-gray-400">
            {{ countOf(linesOf(row), 'line') }}
          </div>
          <div
            v-if="section.file_ids.length > 1"
            class="text-sm text-gray-600 dark:text-gray-400"
            data-part-files
          >
            In
            <template v-for="(m, i) in row.members" :key="m.file_id"
              >{{ i > 0 ? ', ' : ''
              }}<span :title="fullOf(m.file_id)">{{ shortOf(m.file_id) }}</span></template
            >
          </div>
        </div>
        <div class="flex min-w-0 flex-col gap-2">
          <p v-if="lineByLine(row)" data-answer>Decided line by line in the review</p>
          <template v-else-if="editable(row)">
            <p v-if="conflictOf(row)" class="text-sm" data-conflict>{{ conflictOf(row) }}</p>
            <label :for="`part-account-${s}-${r}`" class="text-sm md:hidden">
              Account in the app
            </label>
            <AccountPicker
              variant="field"
              :model-value="pickOf(row).id"
              :input-id="`part-account-${s}-${r}`"
              :ranked="likelyOf(row)"
              :source="pickOf(row).derived ? sourceSentence(row) : null"
              hide-source
              @update:model-value="pick(row, $event)"
            />
            <div class="flex flex-wrap gap-2">
              <Button
                label="New account"
                icon="pi pi-plus"
                size="small"
                severity="secondary"
                outlined
                :aria-label="`New account for ${nameOf(row)}`"
                @click="newAccount(row)"
              />
              <Button
                label="Ignore these lines"
                size="small"
                severity="secondary"
                outlined
                :aria-label="`Ignore the lines of ${nameOf(row)}`"
                @click="answer(row, { ignore: true })"
              />
            </div>
          </template>
          <div v-else class="flex flex-wrap items-center gap-2" data-answer>
            <span
              :class="sourceOf(row) !== 'asked' && DERIVED_CLASS"
              :title="sourceOf(row) !== 'asked' ? sourceSentence(row) : undefined"
              >{{ answerWords(row) }}</span
            >
            <Button
              label="Change"
              size="small"
              severity="secondary"
              outlined
              :aria-label="`Change the account of ${nameOf(row)}`"
              @click="change(row)"
            />
          </div>
          <div v-if="row.members.length > 1 && !lineByLine(row) && !oneStatement(row)">
            <Button
              label="Different accounts"
              size="small"
              severity="secondary"
              text
              :aria-label="`Different accounts: ask for ${labelOf(row)} in each file`"
              title="The files name different accounts alike: pick an account for each file"
              @click="apart(row)"
            />
          </div>
        </div>
        <p v-if="whyOf(row)" class="text-sm text-gray-600 dark:text-gray-400">
          <span class="md:hidden">Why: </span>{{ whyOf(row) }}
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
        Remove
        <template v-for="(f, i) in unanswered" :key="f.id"
          >{{ i > 0 ? ', ' : '' }}<span :title="fullOf(f.id)">{{ shortOf(f.id) }}</span></template
        >
        from this device? Their lines leave the review. Download them first if you have no other
        copy.
      </p>
    </ConfirmActionDialog>
    <AccountEditDialog
      v-model:visible="creatingOpen"
      :account="null"
      :preset="preset"
      @saved="created"
    />
  </section>
</template>
