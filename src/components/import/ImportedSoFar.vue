<script setup lang="ts">
import { computed } from 'vue'
import { formatDayHeader, formatTimeOfDay } from '@/format/date'
import type { ImportSource } from '@/import/types'
import { todayLocal } from '@/money/dates'
import { useAccountsStore } from '@/stores/accounts'
import { useImportStore } from '@/stores/importReview'
import { formatName } from './fileLabels'

/**
 * What each account has imported so far (board 1): "up to <day, time>" of its newest recorded
 * statement line, or with none its newest MoneyLover line (`newestPerAccount`, STMT-09.6; the time
 * only when one of its sources has times: a CSV, not a PDF), and its sources ("Revolut
 * CSV + PDF"), or "never imported". Every live account that is not cash. Reads from the store:
 * `importedSoFar`; the accounts store's accounts.
 */
const store = useImportStore()
const accounts = useAccountsStore()

const WITH_TIMES: readonly string[] = ['revolut-csv']

const rows = computed(() => {
  const today = todayLocal()
  const byAccount = new Map(store.importedSoFar.map((s) => [s.account_id, s]))
  return accounts.active
    .filter((a) => !a.is_cash)
    .map((a) => {
      const done = byAccount.get(a.id)
      if (!done) return { id: a.id, name: a.name, sources: null, upTo: null }
      const at = done.line_at
      const pad = (n: number) => String(n).padStart(2, '0')
      const day = todayLocal(at)
      const timed = done.sources.some((s) => WITH_TIMES.includes(s))
      const clock = timed
        ? `, ${formatTimeOfDay(`${day}T${pad(at.getHours())}:${pad(at.getMinutes())}`)}`
        : ''
      return {
        id: a.id,
        name: a.name,
        sources: sourcesText(done.sources),
        upTo: `up to ${formatDayHeader(day, today)}${clock}`,
      }
    })
})

/** "Revolut CSV + PDF": sources of one bank share its first word, written once. */
function sourcesText(sources: readonly string[]): string {
  const names = sources.map((s) => formatName(s as ImportSource))
  const first = names[0]?.split(' ')[0]
  if (names.length > 1 && names.every((n) => n.split(' ')[0] === first))
    return `${first} ${names.map((n) => n.slice(first!.length + 1)).join(' + ')}`
  return names.join(' + ')
}
</script>

<template>
  <section
    class="border-gray-200 dark:border-gray-700 rounded-xl border p-4"
    aria-labelledby="import-so-far"
  >
    <div class="flex flex-wrap items-baseline gap-x-3">
      <h2 id="import-so-far" class="text-lg font-semibold">Imported so far</h2>
      <span class="text-gray-500 dark:text-gray-400 text-sm"
        >the newest statement line each account has, so you know where the next export should
        start</span
      >
    </div>
    <ul class="mt-3 flex flex-col text-sm">
      <li
        v-for="row in rows"
        :key="row.id"
        class="border-gray-200 dark:border-gray-700 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 border-b py-2 last:border-b-0"
        data-testid="so-far-row"
      >
        <span class="font-semibold">{{ row.name }}</span>
        <span v-if="row.sources" class="text-gray-500 dark:text-gray-400 md:ml-auto">{{
          row.sources
        }}</span>
        <span v-if="row.upTo" class="tabular-nums">{{ row.upTo }}</span>
        <span v-else class="text-gray-500 dark:text-gray-400">never imported</span>
      </li>
    </ul>
    <p v-if="rows.length === 0" class="text-gray-500 dark:text-gray-400 mt-3 text-sm">
      No accounts yet.
    </p>
  </section>
</template>
