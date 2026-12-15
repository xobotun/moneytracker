<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import Button from 'primevue/button'
import MoneyText from '@/components/MoneyText.vue'
import { MUTED } from '@/components/transactions/rowShared'
import { moneyAmount, type MoneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import type { UUID } from '@/db/uuid'
import { formatShortDate } from '@/format/date'
import { partKeyOf } from '@/import/parts'
import type { BalanceCheck, Review } from '@/import/types'
import { addDays, todayLocal } from '@/money/dates'
import { useAccountsStore } from '@/stores/accounts'
import { dayOfLine, useImportStore, type StagedFileView } from '@/stores/importReview'
import { countOf, fileLabels, filePeriods, formatName, periodText } from './fileLabels'
import ImportFileList from './ImportFileList.vue'
import ReviewDiscard from './ReviewDiscard.vue'

/**
 * The review's header (board 3): the files in one line ("Revolut CSV + PDF · 1 Nov – 28 Nov 2026 ·
 * 143 lines") and "Files", under which it renders `ImportFileList` itself (open while the review
 * has no line: "Nothing to review in these files"), Add files (`addFiles`, also the list's own Add
 * files passed on: the page opens its file picker), Discard (outlined; its question, then
 * `discard`, then `discarded`; a phone has it behind the bar's ⋯) and the balances before Import
 * (`review.before`), one per balance group.
 */
const props = defineProps<{ review: Review; files: readonly StagedFileView[] }>()
const emit = defineEmits<{ addFiles: []; discarded: [] }>()

const store = useImportStore()
const accounts = useAccountsStore()

const empty = computed(() => props.review.lines.length === 0)
const filesOpen = ref(empty.value)
watch(empty, (none) => {
  if (none) filesOpen.value = true
})
const asking = ref(false)

/** The days the staged lines cover, first and last. */
const span = computed(() => {
  let from: string | null = null
  let to: string | null = null
  for (const s of store.staged) {
    const day = dayOfLine(s.line)
    if (day === null) continue
    if (from === null || day < from) from = day
    if (to === null || day > to) to = day
  }
  return from === null || to === null ? null : { from, to }
})

/** "Revolut CSV + PDF · 1 Nov – 28 Nov 2026 · 143 lines". */
const filesLine = computed(() => {
  const names: string[] = []
  for (const f of props.files) {
    if (f.format === 'unknown') continue
    const name = formatName(f.format)
    if (!names.includes(name)) names.push(name)
  }
  const prefix = 'Revolut '
  const formats =
    names.length > 1 && names.every((n) => n.startsWith(prefix))
      ? `${prefix}${names.map((n) => n.slice(prefix.length)).join(' + ')}`
      : names.join(' + ')
  const lines = props.files.reduce((n, f) => n + f.lines, 0)
  const s = span.value
  return [formats, s === null ? null : periodText(s.from, s.to), countOf(lines, 'line')]
    .filter((x) => x !== null && x !== '')
    .join(' · ')
})

// --- the balances before Import ------------------------------------------------------------------

/** `b` − `a` in one scale; null when they are in two currencies. */
function minus(a: MoneyAmount, b: MoneyAmount): MoneyAmount | null {
  if (a.currency !== b.currency) return null
  const scale = Math.max(a.scale, b.scale)
  const up = (m: MoneyAmount) => m.value * 10 ** (scale - m.scale)
  return moneyAmount(up(b) - up(a), scale, a.currency)
}

interface Balance {
  key: string
  names: string
  /** The difference the statement's first balance has from the app's; zero when it continues it. */
  difference: MoneyAmount | null
  /** The day whose balance the file continues: the day before its first line. */
  day: string | null
  /** The files whose lines are on these accounts, named. */
  files: string[]
  check: BalanceCheck
}

/**
 * Each account's first day in the review: the earliest day of a staged line on it, by the account
 * its part was answered with (the review line's own for a line decided line by line).
 */
const firstDays = computed(() => {
  const byPart = new Map<string, ShortId>()
  for (const f of props.files)
    for (const p of f.parts)
      if (p.answer !== null && 'account_id' in p.answer)
        byPart.set(`${f.id}|${p.key}`, p.answer.account_id)
  const byRef = new Map<string, ShortId>()
  for (const l of props.review.lines)
    if (l.account_id !== null) for (const ref of l.refs) byRef.set(ref, l.account_id)
  const out = new Map<ShortId, string>()
  const filesOf = new Map<ShortId, Set<UUID>>()
  for (const s of store.staged) {
    const account = byPart.get(`${s.file_id}|${partKeyOf(s.line)}`) ?? byRef.get(s.ref)
    if (account === undefined) continue
    filesOf.set(account, (filesOf.get(account) ?? new Set()).add(s.file_id))
    const day = dayOfLine(s.line)
    if (day === null) continue
    const was = out.get(account)
    if (was === undefined || day < was) out.set(account, day)
  }
  return { days: out, files: filesOf }
})

/** The files holding staged lines of a balance group's accounts, as the file list names them. */
function filesNamed(accountIds: readonly ShortId[]): string[] {
  const ids = new Set<UUID>()
  for (const a of accountIds) for (const id of firstDays.value.files.get(a) ?? []) ids.add(id)
  const labels = fileLabels(props.files, filePeriods(store.staged))
  return props.files.filter((f) => ids.has(f.id)).map((f) => labels.get(f.id)?.short ?? f.name)
}

const balances = computed<Balance[]>(() => {
  const today = todayLocal()
  return props.review.before.map((check) => {
    const names = check.account_ids
      .map((id) => accounts.byId.get(id)?.name ?? 'an account')
      .join(' + ')
    let first: string | null = null
    for (const id of check.account_ids) {
      const day = firstDays.value.days.get(id) ?? null
      if (day !== null && (first === null || day < first)) first = day
    }
    return {
      key: check.account_ids.join('+'),
      names,
      difference: minus(check.app, check.statement),
      day: first === null ? null : formatShortDate(addDays(first, -1), today),
      files: filesNamed(check.account_ids),
      check,
    }
  })
})
/** " account-statement.csv (CSV) continues": the files the balance group's lines came from, named. */
const continuing = (files: readonly string[]) =>
  ` ${files.length === 0 ? 'the statement' : files.join(', ')} ${files.length > 1 ? 'continue' : 'continues'}`
const magnitude = (m: MoneyAmount) => moneyAmount(Math.abs(m.value), m.scale, m.currency)
</script>

<template>
  <section class="flex flex-col gap-3" data-review-header>
    <div class="flex flex-wrap items-center gap-2">
      <p class="min-w-0 font-medium [overflow-wrap:anywhere]" data-files-line>{{ filesLine }}</p>
      <div class="ml-auto flex flex-wrap items-center gap-2">
        <Button
          label="Files"
          :icon="filesOpen ? 'pi pi-chevron-up' : 'pi pi-chevron-down'"
          icon-pos="right"
          text
          severity="secondary"
          size="small"
          :aria-expanded="filesOpen"
          @click="filesOpen = !filesOpen"
        />
        <Button
          label="Add files"
          icon="pi pi-plus"
          outlined
          severity="secondary"
          size="small"
          @click="emit('addFiles')"
        />
        <!-- A phone has Discard behind the bar's ⋯. -->
        <div class="hidden md:flex">
          <Button
            label="Discard"
            icon="pi pi-times"
            outlined
            severity="secondary"
            size="small"
            @click="asking = true"
          />
        </div>
      </div>
    </div>
    <ImportFileList v-if="filesOpen" :files="files" @add-files="emit('addFiles')" />
    <p v-if="empty" :class="MUTED">Nothing to review in these files.</p>
    <p v-if="balances.length > 0" :class="['text-sm', MUTED]" data-balances-help>
      Before Import, each line compares what the statements say an account held with the balance in
      the app. Nothing to do when a file continues your balance; a difference is only information
      and never stops the Import.
    </p>
    <ul
      v-if="balances.length > 0"
      class="flex flex-col gap-0.5 text-sm"
      aria-label="Balances before Import"
    >
      <li v-for="b in balances" :key="b.key" data-balance-before>
        <span class="font-medium">{{ b.names }}:</span>
        <template v-if="b.difference !== null && b.difference.value === 0">
          {{ continuing(b.files) }} your balance{{ b.day === null ? '' : ` of ${b.day}` }}
        </template>
        <template v-else-if="b.difference !== null">
          differs by <MoneyText :amount="magnitude(b.difference)" /> (the statement starts from
          <MoneyText :amount="b.check.statement" />, your balance is
          <MoneyText :amount="b.check.app" />)
        </template>
        <template v-else>
          the statement starts from <MoneyText :amount="b.check.statement" />, your balance is
          <MoneyText :amount="b.check.app" />
        </template>
      </li>
    </ul>
    <ReviewDiscard v-model:visible="asking" :files="files" @discarded="emit('discarded')" />
  </section>
</template>
