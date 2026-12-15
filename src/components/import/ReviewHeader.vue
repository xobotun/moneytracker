<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import Button from 'primevue/button'
import MoneyText from '@/components/MoneyText.vue'
import { MUTED } from '@/components/transactions/rowShared'
import { moneyAmount, type MoneyAmount } from '@/db/MoneyAmount'
import { formatShortDate } from '@/format/date'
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
 * (`review.before`), folded across the files: one line per day for the checks that continue the balance, and one per difference.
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

/** One account (or a pocket sum) of a continuing line, with the files that say it. */
interface Entry {
  names: string
  files: { short: string; full: string }[]
}
/**
 * A line of the balances before Import: every check that continues the balance of one day shares
 * a line (`continues`); a difference, or a balance in two currencies, has a line of its own.
 */
type Balance =
  | { kind: 'continues'; key: string; day: string; entries: Entry[]; accounts: number }
  | {
      kind: 'differs' | 'unknown'
      key: string
      names: string
      files: { short: string; full: string }[]
      /** The difference the statement's first balance has from the app's; null in two currencies. */
      difference: MoneyAmount | null
      check: BalanceCheck
    }

const balances = computed<Balance[]>(() => {
  const today = todayLocal()
  const labels = fileLabels(props.files, filePeriods(store.staged))
  const filesOf = (check: BalanceCheck) =>
    check.files.flatMap((id) => {
      const f = props.files.find((x) => x.id === id)
      return f === undefined
        ? []
        : [{ short: labels.get(id)?.short ?? f.name, full: labels.get(id)?.full ?? f.name }]
    })
  const out: Balance[] = []
  for (const check of props.review.before) {
    const names = check.account_ids
      .map((id) => accounts.byId.get(id)?.name ?? 'an account')
      .join(' + ')
    const files = filesOf(check)
    const difference = minus(check.app, check.statement)
    if (difference === null || difference.value !== 0) {
      out.push({
        kind: difference === null ? 'unknown' : 'differs',
        key: `${check.product}|${check.account_ids.join('+')}|${check.files.join('+')}|${check.first_day}`,
        names,
        files,
        difference,
        check,
      })
      continue
    }
    const day = formatShortDate(addDays(check.first_day, -1), today)
    let line = out.find((b) => b.kind === 'continues' && b.day === day)
    if (line === undefined || line.kind !== 'continues') {
      line = { kind: 'continues', key: `continues|${day}`, day, entries: [], accounts: 0 }
      out.push(line)
    }
    // Two products on one account read as one entry, naming every file.
    const entry = line.entries.find((e) => e.names === names)
    if (entry === undefined) line.entries.push({ names, files: [...files] })
    else
      for (const f of files) if (!entry.files.some((x) => x.short === f.short)) entry.files.push(f)
    line.accounts = new Set(line.entries.flatMap((e) => e.names.split(' + '))).size
  }
  return out
})
/**
 * The files of an account, as readable as the names allow: formats of one name read together
 * ("Revolut EUR (CSV and PDF)"), a name that is the account's own is told by its formats alone
 * ("CSV and PDF"), and files that are the account itself (its savings statement, `Deposit
 * "Holiday"`) need no parentheses at all.
 */
function fileWords(names: string, files: Entry['files']): string {
  const parts = names.split(' + ')
  const own = (name: string) => parts.some((p) => name === p || name.endsWith(`"${p}"`))
  if (files.every((f) => own(f.short))) return ''
  const groups = new Map<string, string[]>()
  for (const { short } of files) {
    const m = /^(.+?) \(([^()]*)\)$/.exec(short)
    const base = m === null ? short : m[1]!
    groups.set(base, m === null ? [] : [...(groups.get(base) ?? []), m[2]!])
  }
  const join = (xs: string[]) =>
    xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`
  return [...groups]
    .map(([base, formats]) =>
      formats.length === 0 ? base : own(base) ? join(formats) : `${base} (${join(formats)})`,
    )
    .join(', ')
}
/** " (CSV and PDF)" after an account, or nothing. */
const entryText = (e: { names: string; files: Entry['files'] }) => {
  const words = fileWords(e.names, e.files)
  return words === '' ? '' : ` (${words})`
}
const fullNames = (files: Entry['files']) => files.map((f) => f.full).join(', ')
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
        <template v-if="b.kind === 'continues'">
          <template v-if="b.entries.length > 2">All {{ b.accounts }} accounts</template>
          <template v-for="(e, i) in b.entries" v-else :key="e.names">
            <template v-if="i > 0"> and </template>
            <span :title="fullNames(e.files)"
              ><span class="font-medium">{{ e.names }}</span
              >{{ entryText(e) }}</span
            >
          </template>
          {{ b.entries.length > 1 ? 'continue' : 'continues' }} your balance of {{ b.day
          }}<template v-if="b.entries.length > 2"
            >:
            <template v-for="(e, i) in b.entries" :key="e.names"
              ><template v-if="i > 0">, </template><span class="font-medium">{{ e.names }}</span
              >{{ entryText(e) }}</template
            ></template
          >
        </template>
        <template v-else>
          <span :title="fullNames(b.files)"
            ><span class="font-medium">{{ b.names }}</span
            >{{ entryText({ names: b.names, files: b.files }) }}</span
          >:
          <template v-if="b.difference !== null">
            differs by <MoneyText :amount="magnitude(b.difference)" /> (the statement starts from
            <MoneyText :amount="b.check.statement" />, your balance is
            <MoneyText :amount="b.check.app" />)
          </template>
          <template v-else>
            the statement starts from <MoneyText :amount="b.check.statement" />, your balance is
            <MoneyText :amount="b.check.app" />
          </template>
        </template>
      </li>
    </ul>
    <ReviewDiscard v-model:visible="asking" :files="files" @discarded="emit('discarded')" />
  </section>
</template>
