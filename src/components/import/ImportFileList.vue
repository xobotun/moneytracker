<script setup lang="ts">
import { computed, ref } from 'vue'
import Button from 'primevue/button'
import Message from 'primevue/message'
import Select from 'primevue/select'
import type { UUID } from '@/db/uuid'
import { useImportStore, type StagedFileView } from '@/stores/importReview'
import { countOf, formatName, isUnreadable, periodText } from './fileLabels'
import ImportFileActions from './ImportFileActions.vue'

/**
 * The files in review (board 2): each one's format, what it brought, its zone (`zone_note`), its
 * read error (`error`, on screen only: it may quote the statement, so it is never logged, stored or
 * sent), the pocket statements it lacks (`missing_pockets`, with Add files: `addFiles`, on which the
 * page opens its file picker and stages what is chosen), Download and Remove (`ImportFileActions`).
 * Reads from the store: `staged` (each file's lines), `setZone`.
 */
const props = defineProps<{ files: readonly StagedFileView[] }>()
defineEmits<{ addFiles: [] }>()

const store = useImportStore()

// Intl.supportedValuesOf is ES2022, above the ES2020 lib the app is checked against (as in
// src/format/currency.ts).
const intl = Intl as typeof Intl & { supportedValuesOf?: (key: 'timeZone') => string[] }

/**
 * The zones the picker offers: the file's own and the device's always (where `Intl` cannot list
 * zones, they are all there is), then every zone `Intl` knows.
 */
function zonesFor(file: StagedFileView): string[] {
  const device = new Intl.DateTimeFormat().resolvedOptions().timeZone
  return [...new Set([file.zone, device, ...(intl.supportedValuesOf?.('timeZone') ?? [])])]
}

const NUMBER_WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine']

interface Facts {
  period: string | null
  reverted: number
  pending: number
  foreign: { count: number; currencies: string[] }
}

/** What each file's staged lines say: its days, its reverted and pending lines, its foreign payments. */
const facts = computed(() => {
  const out = new Map<string, Facts>()
  for (const { file_id, line } of store.staged) {
    let f = out.get(file_id)
    if (!f) {
      f = { period: null, reverted: 0, pending: 0, foreign: { count: 0, currencies: [] } }
      out.set(file_id, f)
    }
    if (line.state === 'reverted') f.reverted++
    if (line.state === 'pending') f.pending++
    const purchase = line.pdf?.purchase
    if (purchase && purchase.currency !== line.currency) {
      f.foreign.count++
      if (!f.foreign.currencies.includes(purchase.currency))
        f.foreign.currencies.push(purchase.currency)
    }
  }
  // The period: the first and last day any of the file's lines names.
  const days = new Map<string, { from: string; to: string }>()
  for (const { file_id, line } of store.staged) {
    for (const stamp of [line.started, line.date, line.completed]) {
      const day = stamp?.slice(0, 10)
      if (!day) continue
      const d = days.get(file_id)
      if (!d) days.set(file_id, { from: day, to: day })
      else {
        if (day < d.from) d.from = day
        if (day > d.to) d.to = day
      }
    }
  }
  for (const [id, d] of days) out.get(id)!.period = periodText(d.from, d.to)
  return out
})

const hasCsv = computed(() => props.files.some((f) => f.format === 'revolut-csv'))

/** The parts of a file as one phrase: "Current and Deposit (two pockets)"; one part just its name. */
function partsText(file: StagedFileView): string | null {
  const names: string[] = []
  for (const p of file.parts) if (!names.includes(p.product)) names.push(p.product)
  if (names.length === 0) return null
  if (names.length === 1) return names[0]!
  const word = NUMBER_WORDS[names.length] ?? String(names.length)
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]} (${word} pockets)`
}

/** The one line of what a file brought. */
function brought(file: StagedFileView): string | null {
  const f = facts.value.get(file.id)
  if (file.format === 'unknown') return null
  if (file.format === 'revolut-pdf' && hasCsv.value) {
    const foreign = f?.foreign
    return foreign && foreign.count > 0
      ? `Matches the CSV line by line · adds the paid amount and currency for ${countOf(foreign.count, 'foreign payment')} (${foreign.currencies.join(', ')})`
      : 'Matches the CSV line by line'
  }
  const lines = countOf(file.lines, 'line')
  if (file.format === 'revolut-csv')
    return [lines, f?.period, partsText(file)].filter((x) => x).join(' · ')
  return `${lines} · dates only`
}

const reasonOf = (file: StagedFileView): string =>
  file.error ??
  (file.note === 'Not readable'
    ? 'The file could not be read.'
    : 'No reader knows this kind of file yet.')

const unreadable = isUnreadable

/** The sentences asking for pocket statements, one per distinct set of pockets. */
const pocketAsks = computed(() => {
  const sets: string[] = []
  for (const f of props.files)
    if (f.missing_pockets.length > 0) {
      const text = f.missing_pockets.join(', ')
      if (!sets.includes(text)) sets.push(text)
    }
  return sets
})

const left = computed(() => {
  let reverted = 0
  let pending = 0
  for (const f of facts.value.values()) {
    reverted += f.reverted
    pending += f.pending
  }
  const parts: string[] = []
  if (reverted > 0)
    parts.push(
      `${countOf(reverted, 'reverted line')} ${reverted === 1 ? 'is' : 'are'} left out (the bank undid ${reverted === 1 ? 'it' : 'them'}).`,
    )
  if (pending > 0)
    parts.push(
      `${countOf(pending, 'pending line')} ${pending === 1 ? 'comes' : 'come'} in now and ${pending === 1 ? 'is' : 'are'} updated when a later statement has ${pending === 1 ? 'it' : 'them'} completed.`,
    )
  return parts.join(' ')
})

// --- the zone a file's times are read in -----------------------------------------------------------

const changing = ref<UUID | null>(null)
const zoneFailure = ref<string | null>(null)

async function chooseZone(file: StagedFileView, zone: string | null): Promise<void> {
  changing.value = null
  if (zone === null || zone === file.zone) return
  zoneFailure.value = null
  try {
    await store.setZone(file.id, zone)
  } catch (e) {
    zoneFailure.value = `Could not change the zone (${e instanceof Error ? e.message : String(e)}).`
  }
}
</script>

<template>
  <section aria-label="Files" class="flex flex-col gap-3">
    <ul
      class="border-gray-200 dark:border-gray-700 divide-gray-200 dark:divide-gray-700 divide-y rounded-xl border px-4"
    >
      <li v-for="file in files" :key="file.id" class="flex flex-wrap items-center gap-3 py-3">
        <i class="pi pi-file text-gray-500 dark:text-gray-400 text-xl" aria-hidden="true" />
        <div class="min-w-0 grow">
          <div class="flex flex-wrap items-center gap-2">
            <span class="font-semibold [overflow-wrap:anywhere]">{{ file.name }}</span>
            <span
              class="rounded-full px-2 py-0.5 text-xs"
              :class="
                file.format === 'unknown'
                  ? 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300'
                  : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300'
              "
              >{{ unreadable(file) ? 'Not readable' : formatName(file.format) }}</span
            >
          </div>
          <div v-if="file.format === 'unknown'" class="text-gray-500 dark:text-gray-400 text-sm">
            {{ reasonOf(file) }}
          </div>
          <div v-else class="text-gray-500 dark:text-gray-400 text-sm">{{ brought(file) }}</div>
          <div
            v-if="file.format !== 'unknown' && file.note"
            class="mt-1 text-sm text-amber-700 dark:text-amber-300"
            data-testid="file-note"
          >
            <i class="pi pi-exclamation-triangle mr-1" aria-hidden="true" />{{ file.note }}. Nothing
            from them can be imported.
          </div>
          <div
            v-if="file.format === 'revolut-csv'"
            class="text-gray-500 dark:text-gray-400 mt-1 flex flex-wrap items-center gap-2 text-sm"
          >
            <template v-if="changing === file.id">
              <Select
                :model-value="file.zone"
                :options="zonesFor(file)"
                filter
                size="small"
                :aria-label="`Time zone of ${file.name}`"
                @update:model-value="chooseZone(file, $event)"
              />
              <Button
                label="Cancel"
                size="small"
                text
                severity="secondary"
                @click="changing = null"
              />
            </template>
            <template v-else>
              <span data-testid="zone-line">{{
                file.zone_note ?? `Times are read as ${file.zone} time.`
              }}</span>
              <Button
                label="Change"
                :aria-label="`Change the time zone of ${file.name}`"
                size="small"
                outlined
                severity="secondary"
                @click="changing = file.id"
              />
            </template>
          </div>
        </div>
        <ImportFileActions :id="file.id" :name="file.name" />
      </li>
    </ul>
    <p v-if="zoneFailure" role="alert" class="text-sm text-red-600 dark:text-red-400">
      {{ zoneFailure }}
    </p>
    <Message v-if="left" severity="info" :closable="false" size="small">{{ left }}</Message>
    <Message v-for="text in pocketAsks" :key="text" severity="info" :closable="false" size="small">
      <div class="flex flex-wrap items-center gap-3">
        <span
          >Add your pockets' statements too ({{ text }}): each pocket's lines and balance are then
          checked</span
        >
        <Button
          label="Add files"
          size="small"
          outlined
          severity="secondary"
          @click="$emit('addFiles')"
        />
      </div>
    </Message>
  </section>
</template>
