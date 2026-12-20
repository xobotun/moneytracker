<script setup lang="ts">
import { computed, ref } from 'vue'
import Button from 'primevue/button'
import Message from 'primevue/message'
import ZonePicker from '@/components/ZonePicker.vue'
import { useImportStore, type StagedFileView } from '@/stores/importReview'
import {
  countOf,
  fileLabels,
  filePeriods,
  formatName,
  isUnreadable,
  periodText,
} from './fileLabels'
import ImportFileActions from './ImportFileActions.vue'
import { ZONE_SOURCE_WORDS } from './waitWords'

/**
 * The files in review (board 2): each one's format, what it brought, a CSV's zone (`zone_note`,
 * then the zone picker, which changes it through `setZone`: the file is keyed again), its
 * read error (`error`, on screen only: it may quote the statement, so it is never logged, stored or
 * sent), the pocket statements it lacks (`missing_pockets`, with Add files: `addFiles`, on which the
 * page opens its file picker and stages what is chosen), Download and Remove (`ImportFileActions`).
 * Reads from the store: `staged` (each file's lines), `setZone`.
 */
const props = defineProps<{ files: readonly StagedFileView[] }>()
defineEmits<{ addFiles: [] }>()

const store = useImportStore()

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
  for (const [id, d] of filePeriods(store.staged)) out.get(id)!.period = periodText(d.from, d.to)
  return out
})

/** Each file's short name (the full one on hover): the same everywhere the page names a file. */
const labels = computed(() => fileLabels(props.files, filePeriods(store.staged)))
const labelOf = (file: StagedFileView): string => labels.value.get(file.id)?.short ?? file.name

const hasCsv = computed(() => props.files.some((f) => f.format === 'revolut-csv'))

/** The parts of a file as one phrase: "Current and Deposit (two pockets)"; the pockets counted by name. */
function partsText(file: StagedFileView): string | null {
  const names: string[] = []
  const pockets: string[] = []
  for (const p of file.parts) {
    if (!names.includes(p.product)) names.push(p.product)
    if (p.pocket !== null && !pockets.includes(p.pocket)) pockets.push(p.pocket)
  }
  if (names.length === 0) return null
  const text =
    names.length === 1
      ? names[0]!
      : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
  if (pockets.length === 0) return text
  const word = NUMBER_WORDS[pockets.length] ?? String(pockets.length)
  return `${text} (${pockets.length === 1 ? 'one pocket' : `${word} pockets`})`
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
  // A MoneyLover export: its rows and its MoneyLover accounts (its unread rows are the note below).
  if (file.format === 'moneylover-csv')
    return [
      `${file.lines.toLocaleString('en')} ${file.lines === 1 ? 'row' : 'rows'}`,
      countOf(file.ml_accounts ?? 0, 'account'),
    ].join(' · ')
  const lines = countOf(file.lines, 'line')
  if (file.format === 'revolut-csv')
    return [lines, f?.period, partsText(file)].filter((x) => x).join(' · ')
  return `${lines} · dates only`
}

const reasonOf = (file: StagedFileView): string =>
  file.error ??
  (file.note === 'Not readable'
    ? `${file.name} could not be read.`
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

const zoneFailure = ref<string | null>(null)

/** A zone picked for a file: its times are read there from now on (TZ-11.3); its own changes nothing. */
async function chooseZone(file: StagedFileView, zone: string): Promise<void> {
  if (zone === file.zone) return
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
      <li
        v-for="file in files"
        :key="file.id"
        class="row-hover flex flex-wrap items-center gap-3 py-3"
      >
        <i class="pi pi-file text-gray-500 dark:text-gray-400 text-xl" aria-hidden="true" />
        <div class="min-w-0 grow">
          <div class="flex flex-wrap items-center gap-2">
            <span class="font-semibold [overflow-wrap:anywhere]" :title="file.name">{{
              labelOf(file)
            }}</span>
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
            <span data-testid="zone-line">{{ file.zone_note ?? 'Times are read as' }}</span>
            <ZonePicker
              :model-value="file.zone"
              :label="`Time zone of ${labelOf(file)}`"
              :also="[file.zone]"
              :derived="file.zone_source !== 'typed'"
              :source="ZONE_SOURCE_WORDS[file.zone_source]"
              size="small"
              @update:model-value="chooseZone(file, $event)"
            />
          </div>
        </div>
        <ImportFileActions :id="file.id" :name="file.name" :label="labelOf(file)" />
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
