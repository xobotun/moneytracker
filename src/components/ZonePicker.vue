<script setup lang="ts">
import { computed, ref } from 'vue'
import Select from 'primevue/select'
import { DERIVED_CLASS } from '@/components/derived'
import { getTransactionsRepository } from '@/db/init'
import { momentAt, type LocalMoment } from '@/db/LocalMoment'
import { FALLBACK_ZONE, deviceZone, isUsableZone } from '@/db/SyncedSettingKey'
import {
  DEVICE_ZONE_WORDS,
  WHOLE_HOUR_OFFSETS,
  etcZoneOf,
  fixedOffset,
  offsetAt,
  offsetWords,
  zoneName,
  zoneRegion,
} from '@/format/zoneName'
import { useTimeSettingsStore } from '@/stores/timeSettings'
import { zoneNote } from '@/transactions/entryInput'

/**
 * The one zone picker (stories-build design §8.2): the transaction dialog's When, the correction
 * form, the import's file list and Settings' home zone. The value is an IANA zone; closed, it reads
 * as the zone note of `moment` (now by default): "Tbilisi time (UTC+4)", "UTC+3 time". Its list,
 * in order:
 *  1. "This device's zone (<city>, UTC±h)";
 *  2. the frequent zones: `also` first (an import file's own zone), the 5 zones of the most live
 *     transactions (`zoneCounts`, read once, when the list first opens), the home zone, the
 *     device's zone and the value itself;
 *  3. every zone `Intl` knows, by its city and its offset now;
 *  4. "UTC−12" … "UTC+14", stored as `Etc/GMT±h` (`etcZoneOf`).
 * The search matches a city, a region or an offset ("+3", "UTC+3", "-3"). `derived` draws the value
 * faint with `source` on hover. Every pick is emitted, the value shown included (Settings stores
 * "This device's zone" as a pick).
 */
const props = withDefaults(
  defineProps<{
    modelValue: string
    /** What the picker is for, its accessible name: "Time zone", "Time zone of statement.csv". */
    label: string
    derived?: boolean
    /** Where a derived value comes from, on hover. */
    source?: string
    /** Zones that lead the frequent group: an import file's candidates. */
    also?: readonly string[]
    inputId?: string
    /**
     * The moment whose offset the closed picker names (a row's own time, its offset as written: a
     * time in a spring gap keeps the offset before the jump); null, or one in another zone: now.
     */
    moment?: LocalMoment | null
    /** The ids of what describes the picker. */
    describedby?: string
    /** PrimeVue's size: 'small' in a line of text (the import's file list). */
    size?: 'small'
  }>(),
  { derived: false, source: DEVICE_ZONE_WORDS, also: () => [], moment: null },
)
const emit = defineEmits<{ 'update:modelValue': [zone: string] }>()

const time = useTimeSettingsStore()

interface ZoneOption {
  /** Unique across the groups: a zone may sit in three of them. */
  key: string
  zone: string
  label: string
  /** What the search matches: the city, the zone's name, its region and its offset written several ways. */
  search: string
}
interface ZoneGroup {
  label: string
  items: ZoneOption[]
}

// Intl.supportedValuesOf is ES2022, above the ES2020 lib the app is checked against (as in
// src/format/currency.ts).
const intl = Intl as typeof Intl & { supportedValuesOf?: (key: 'timeZone') => string[] }

/** Every zone `Intl` lists; none where it cannot list them. */
function everyZone(): string[] {
  try {
    return intl.supportedValuesOf?.('timeZone') ?? []
  } catch {
    return []
  }
}

/** The offset as people type it: "UTC+3 +3 UTC-3 GMT-3"; UTC also as "UTC+0". */
function offsetSearch(minutes: number): string {
  const words = offsetWords(minutes)
  const ascii = words.replace('−', '-')
  return [words, ascii, `GMT${ascii.slice(3)}`, minutes === 0 ? 'UTC+0 GMT+0' : ''].join(' ')
}

function searchOf(zone: string, minutes: number): string {
  // A fixed offset is searched by its offset only: `Etc/GMT-3` must not answer "GMT-3".
  const names =
    fixedOffset(zone) === null ? [zoneName(zone), zone.replace(/_/g, ' '), zoneRegion(zone)] : []
  return [...names, offsetSearch(minutes)].join(' ')
}

function optionOf(group: string, zone: string, at: Date): ZoneOption {
  const minutes = offsetAt(zone, at)
  const name = zoneName(zone)
  const label = fixedOffset(zone) === null ? `${name} (${offsetWords(minutes)})` : name
  return { key: `${group}:${zone}`, zone, label, search: searchOf(zone, minutes) }
}

/** The device's zone as this picker reads it (one reader: `deviceZone` of the synced settings). */
const ownZone = () => deviceZone() ?? FALLBACK_ZONE

/** Set when the list first opens: until then no option is built (some 450 offsets to work out). */
const openedAt = ref<Date | null>(null)
const counted = ref<string[]>([])
let countsRead = false

async function readCounts(): Promise<void> {
  if (countsRead) return
  countsRead = true
  try {
    counted.value = (await getTransactionsRepository().zoneCounts(5)).map((c) => c.zone)
  } catch (e) {
    // The list works without them: the home zone, the device's and the value are still there.
    console.warn('Could not read the zones used most.', e)
  }
}

function onShow(): void {
  openedAt.value = new Date()
  void readCounts()
}

const groups = computed<ZoneGroup[]>(() => {
  const at = openedAt.value
  if (at === null) return []
  const device = ownZone()
  const deviceMinutes = offsetAt(device, at)
  const deviceWords =
    fixedOffset(device) === null
      ? `${zoneName(device)}, ${offsetWords(deviceMinutes)}`
      : zoneName(device)
  const frequent = [
    ...new Set([
      ...props.also,
      ...counted.value,
      time.effectiveHomeZone,
      device,
      props.modelValue,
    ]),
  ].filter(isUsableZone)
  const all = everyZone()
  return [
    {
      label: 'This device',
      items: [
        {
          key: `device:${device}`,
          zone: device,
          label: `This device's zone (${deviceWords})`,
          search: `this device's zone ${searchOf(device, deviceMinutes)}`,
        },
      ],
    },
    { label: 'Frequent', items: frequent.map((z) => optionOf('frequent', z, at)) },
    ...(all.length > 0
      ? [{ label: 'All zones', items: all.map((z) => optionOf('all', z, at)) }]
      : []),
    {
      label: 'UTC offsets',
      items: WHOLE_HOUR_OFFSETS.map((h) => optionOf('offset', etcZoneOf(h), at)),
    },
  ]
})

/** The option the value is: the first that holds its zone. */
const selectedKey = computed(() => {
  for (const g of groups.value) {
    const found = g.items.find((o) => o.zone === props.modelValue)
    if (found) return found.key
  }
  return null
})

const byKey = computed(() => {
  const map = new Map<string, string>()
  for (const g of groups.value) for (const o of g.items) map.set(o.key, o.zone)
  return map
})

function pick(key: string | null): void {
  const zone = key === null ? undefined : byKey.value.get(key)
  if (zone !== undefined) emit('update:modelValue', zone)
}

/** The value as the closed picker names it, with the offset of `moment` (else now's). */
const shown = computed(() => {
  const zone = props.modelValue
  if (!isUsableZone(zone)) return zone
  const m = props.moment
  return zoneNote(m && m.zone === zone ? m : momentAt(new Date(), zone))
})

const passThrough = computed(() => ({ label: { 'aria-describedby': props.describedby } }))
</script>

<template>
  <div class="flex min-w-0 items-center" :title="derived ? source : undefined">
    <Select
      :model-value="selectedKey"
      :input-id="inputId"
      :aria-label="label"
      :options="groups"
      option-group-label="label"
      option-group-children="items"
      option-label="label"
      option-value="key"
      filter
      :filter-fields="['search']"
      filter-placeholder="City, region or UTC+3"
      reset-filter-on-hide
      :size="size"
      :pt="passThrough"
      class="min-w-0 flex-1"
      data-zone-picker
      @before-show="onShow"
      @update:model-value="pick"
    >
      <template #value>
        <span class="block truncate" :class="derived && DERIVED_CLASS" data-zone-shown>{{
          shown
        }}</span>
      </template>
    </Select>
  </div>
</template>
