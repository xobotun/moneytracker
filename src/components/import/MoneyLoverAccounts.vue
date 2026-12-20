<script setup lang="ts">
import { computed, ref } from 'vue'
import Button from 'primevue/button'
import SelectButton from 'primevue/selectbutton'
import { DERIVED_CLASS } from '@/components/derived'
import FormRefusal from '@/components/FormRefusal.vue'
import AccountPicker from '@/components/transactions/dialog/AccountPicker.vue'
import type { ShortId } from '@/db/shortId'
import type { PartAnswer, PartView } from '@/import/types'
import type { MoneyLoverMode } from '@/import/types'
import { useAccountsStore } from '@/stores/accounts'
import { MoneyLoverAnswerRefusedError, useImportStore } from '@/stores/importReview'
import { countOf } from './fileLabels'

/**
 * The MoneyLover account question (moneylover design §3, MLOVER-02): one row per MoneyLover
 * account of the exports in review (`moneyloverParts`), with the app account it is answered with,
 * Augment or Add once one is picked, and, for an Add, the rows it creates ("42 new rows on
 * Wallet"). A pick, a mode or Ignore answers at once (`answerMoneyLoverPart`: the answer and its
 * rule in one write); a refusal (its rows are recorded under another account, MLOVER-02.4) is said
 * under the rows and the old answer stays. A pre-pick (`answer_source` `suggested`) is drawn
 * derived with its source on hover; an Add that is only pre-picked is asked before anything is
 * imported, so while the page is on this question a button takes the pre-picks as they are. Two
 * answers that disagree (two devices) name both accounts with none picked.
 *
 * `collapsible`: in the review, a button opens it (the question stays reachable after it was
 * answered); nothing shows when no MoneyLover account is in review.
 */
const props = defineProps<{ collapsible?: boolean }>()

const store = useImportStore()
const accounts = useAccountsStore()

const open = ref(!props.collapsible)
const refusal = ref<string | null>(null)
const busy = ref(false)

interface Row {
  key: string
  /** The MoneyLover account's name. */
  name: string
  currency: string
  /** Each export's part of it: an answer goes to all. */
  members: PartView[]
  lead: PartView
  adds: number
  needCategory: number
}

const rows = computed<Row[]>(() => {
  const byKey = new Map<string, PartView[]>()
  for (const p of store.moneyloverParts) byKey.set(p.key, [...(byKey.get(p.key) ?? []), p])
  return [...byKey].map(([key, members]) => {
    const lead = members.find((m) => m.answer === null) ?? members[0]!
    return {
      key,
      name: lead.product,
      currency: lead.currency,
      members,
      lead,
      adds: members.reduce((sum, m) => sum + (m.add_count ?? 0), 0),
      needCategory: members.reduce((sum, m) => sum + (m.add_need_category ?? 0), 0),
    }
  })
})

const accountName = (id: ShortId) => accounts.byId.get(id)?.name ?? id

const accountOf = (row: Row): ShortId | null =>
  row.lead.answer !== null && 'account_id' in row.lead.answer ? row.lead.answer.account_id : null
const modeOf = (row: Row): MoneyLoverMode =>
  row.lead.answer !== null && 'account_id' in row.lead.answer
    ? (row.lead.answer.mode ?? 'augment')
    : 'augment'
const ignored = (row: Row) => row.lead.answer !== null && 'ignore' in row.lead.answer
const suggested = (row: Row) => row.lead.answer_source === 'suggested'
/** An Add the question only pre-picked: asked before anything is imported (the store's `phase`). */
const prePickedAdd = (row: Row) =>
  suggested(row) && accountOf(row) !== null && modeOf(row) === 'add'

const likelyOf = (row: Row) =>
  row.lead.ranked.filter((r) => r.score > 0 && accounts.byId.has(r.account_id))

const sourceTitle = (row: Row): string | null => {
  const source = row.lead.answer_source
  if (source === 'suggested') {
    const id = accountOf(row)
    const why = row.lead.ranked.find((r) => r.account_id === id)?.reasons.join(', ')
    return why ? `Suggested because ${why}.` : 'Suggested by the name and the rows of this account.'
  }
  if (source === 'rule') return 'Taken from your rule.'
  return null
}

/** The accounts two answers named, said as the question's reason (MLOVER-02.7). */
function conflictOf(row: Row): string | null {
  const answers = row.lead.conflict
  if (answers === undefined) return null
  const names = answers.map((a) => ('account_id' in a ? accountName(a.account_id) : 'Ignore'))
  return `${names.join(' and ')} are both answers for ${row.name}: pick which.`
}

const modes = [
  { label: 'Augment', value: 'augment' },
  { label: 'Add', value: 'add' },
]

async function answer(row: Row, value: Exclude<PartAnswer, { line_by_line: true }>): Promise<void> {
  refusal.value = null
  try {
    for (const m of row.members) {
      const a =
        'account_id' in value
          ? { account_id: value.account_id, mode: value.mode ?? 'augment' }
          : value
      await store.answerMoneyLoverPart(m.file_id, m.key, a)
    }
  } catch (e) {
    refusal.value =
      e instanceof MoneyLoverAnswerRefusedError
        ? e.message
        : `Could not save the answer (${e instanceof Error ? e.message : String(e)}).`
  }
}

const pick = (row: Row, id: ShortId | null) =>
  id === null ? undefined : answer(row, { account_id: id, mode: modeOf(row) })
const setMode = (row: Row, mode: MoneyLoverMode | null) => {
  const id = accountOf(row)
  if (mode !== null && id !== null && mode !== modeOf(row))
    return answer(row, { account_id: id, mode })
}

/** Takes the pre-picked Adds as they are; a row with no answer still needs one. */
async function confirm(): Promise<void> {
  refusal.value = null
  const open = rows.value.find((r) => r.lead.answer === null)
  if (open !== undefined) {
    refusal.value = `${open.name} still needs an account`
    return
  }
  busy.value = true
  try {
    for (const row of rows.value) {
      if (prePickedAdd(row)) await answer(row, { account_id: accountOf(row)!, mode: 'add' })
      else if (suggested(row) && ignored(row)) await answer(row, { ignore: true })
    }
  } finally {
    busy.value = false
  }
}

/** An Ignore answered (by Pavel or a rule), and one only pre-picked: a suggestion, nothing answered yet. */
const IGNORED = 'Ignored: its rows record nothing.'
const IGNORE_SUGGESTED = 'Ignore is suggested: its rows would record nothing.'

const asking = computed(() => store.phase === 'accounts')
const needsConfirm = computed(() =>
  rows.value.some((r) => r.lead.answer === null || prePickedAdd(r)),
)
const summary = computed(() => countOf(rows.value.length, 'MoneyLover account'))
</script>

<template>
  <section
    v-if="rows.length > 0"
    class="flex flex-col gap-3"
    aria-label="Which account each MoneyLover account belongs to"
    data-ml-accounts
  >
    <div v-if="collapsible && !asking">
      <Button
        :label="summary"
        :icon="open ? 'pi pi-chevron-up' : 'pi pi-chevron-down'"
        size="small"
        severity="secondary"
        text
        :aria-expanded="open"
        aria-label="MoneyLover accounts and their answers"
        data-ml-toggle
        @click="open = !open"
      />
    </div>
    <template v-if="open || asking">
      <p v-if="asking">
        MoneyLover names its accounts, not yours. For each one, pick the account in the app and
        whether to Augment its rows (fill in what the app has) or Add (also create the rows the app
        lacks); the answers are remembered for the next import.
      </p>
      <div
        v-for="(row, r) in rows"
        :key="row.key"
        data-ml-account
        class="grid gap-x-3 gap-y-1 border-t border-gray-200 pt-2 md:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)] dark:border-gray-700"
      >
        <div>
          <div class="font-medium break-words">{{ row.name }}</div>
          <div class="text-sm text-gray-600 dark:text-gray-400">
            {{ row.currency }} · {{ countOf(row.lead.lines, 'row') }}
          </div>
        </div>
        <div class="flex min-w-0 flex-col gap-2">
          <p v-if="conflictOf(row)" class="text-sm" data-conflict>{{ conflictOf(row) }}</p>
          <label :for="`ml-account-${r}`" class="text-sm md:hidden">Account in the app</label>
          <AccountPicker
            variant="field"
            :model-value="ignored(row) ? null : accountOf(row)"
            :input-id="`ml-account-${r}`"
            :ranked="likelyOf(row)"
            :source="suggested(row) && accountOf(row) !== null ? sourceTitle(row) : null"
            hide-source
            @update:model-value="pick(row, $event)"
          />
          <div v-if="accountOf(row) !== null" class="flex flex-wrap items-center gap-2">
            <span :class="suggested(row) && DERIVED_CLASS" :title="sourceTitle(row) ?? undefined">
              <SelectButton
                :model-value="modeOf(row)"
                :options="modes"
                option-label="label"
                option-value="value"
                :allow-empty="false"
                :aria-label="`Mode for ${row.name}`"
                @update:model-value="setMode(row, $event)"
              />
            </span>
            <span
              v-if="modeOf(row) === 'add'"
              class="text-sm"
              :class="suggested(row) && DERIVED_CLASS"
              data-add-count
              >{{ countOf(row.adds, 'new row') }} on {{ accountName(accountOf(row)!)
              }}<template v-if="row.needCategory > 0">
                ({{ row.needCategory }} need{{ row.needCategory === 1 ? 's' : '' }} a
                category)</template
              ></span
            >
          </div>
          <p
            v-else-if="ignored(row)"
            class="text-sm"
            data-ignored
            :class="suggested(row) && DERIVED_CLASS"
            :title="sourceTitle(row) ?? undefined"
          >
            {{ suggested(row) ? IGNORE_SUGGESTED : IGNORED }}
          </p>
          <div v-if="!ignored(row) || suggested(row)">
            <Button
              label="Ignore this account"
              size="small"
              severity="secondary"
              outlined
              :aria-label="`Ignore the MoneyLover account ${row.name}`"
              @click="answer(row, { ignore: true })"
            />
          </div>
        </div>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <FormRefusal :text="refusal" />
        <span class="flex-1" />
        <Button
          v-if="asking && needsConfirm"
          label="Continue to the review"
          :loading="busy"
          @click="confirm"
        />
      </div>
    </template>
  </section>
</template>
