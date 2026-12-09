<script setup lang="ts">
import { computed } from 'vue'
import Button from 'primevue/button'
import { focusScrollerOf } from '@/components/focusScroller'
import { formatMoment } from '@/format/date'
import { useAccountsStore } from '@/stores/accounts'
import { useTagsStore } from '@/stores/tags'
import { tagTreeOptions } from '@/tags/tree'
import {
  filterAccountLabel,
  FILTER_KINDS,
  KIND_TITLES,
  type ListFilterState,
} from '@/transactions/filter'

/**
 * Each account and tag picked in the transactions' filter as a chip that
 * removes it: one list, nothing without a pick. It holds no filter of its
 * own: `state` comes from its user, and every change is emitted.
 */
const props = defineProps<{ state: ListFilterState }>()
const emit = defineEmits<{ change: [state: ListFilterState] }>()

const accounts = useAccountsStore()
const tags = useTagsStore()

/**
 * A chip, in parts: on a phone only `name` shows (the row stays short beside
 * an account's balance, as the row chips lead with the leaf); from `md` up the
 * kind and the path above the tag too. Its button is always named whole.
 */
interface Chip {
  key: string
  /** "Account", "Category" */
  kind: string
  /** The path above the tag ("Food" for Food › Groceries); '' for an account or a top-level tag. */
  parents: string
  /** "Revolut EUR", "Groceries", with " (archived)" when it is */
  name: string
  /** A chip worded whole, the same at every width (the import's): `kind` and `parents` stay empty. */
  text?: string
  /** The filters without it. */
  without: Partial<ListFilterState>
}

/** "Category: Food › Groceries": what a chip says from `md` up, and its button's name after "Remove filter". */
const chipLabel = (chip: Chip) =>
  chip.text ?? `${chip.kind}: ${chip.parents === '' ? '' : `${chip.parents} › `}${chip.name}`

const chips = computed<Chip[]>(() => {
  const s = props.state
  const result: Chip[] = s.accountIds.map((id) => {
    const account = accounts.byId.get(id)
    return {
      key: `account:${id}`,
      kind: 'Account',
      parents: '',
      name: account ? filterAccountLabel(account) : id,
      without: { accountIds: s.accountIds.filter((other) => other !== id) },
    }
  })
  for (const kind of FILTER_KINDS) {
    if (s.tagIds[kind].length === 0) continue
    const options = tagTreeOptions(tags.tags, kind)
    for (const id of s.tagIds[kind]) {
      const option = options.find((o) => o.id === id)
      result.push({
        key: `${kind}:${id}`,
        kind: KIND_TITLES[kind],
        parents: option?.parents ?? '',
        name: option?.name ?? id,
        without: {
          tagIds: { ...s.tagIds, [kind]: s.tagIds[kind].filter((other) => other !== id) },
        },
      })
    }
  }
  if (s.importedAt !== null) {
    const text = `From the import of ${formatMoment(new Date(s.importedAt))}`
    result.push({
      key: 'imported',
      kind: '',
      parents: '',
      name: text,
      text,
      without: { importedAt: null },
    })
  }
  return result
})

/** A chip goes with its account or tag, taking the focus away with it: the page's scroller keeps it. */
function removeChip(event: Event, chip: Chip) {
  focusScrollerOf(event.currentTarget)
  emit('change', { ...props.state, ...chip.without })
}
</script>

<template>
  <ul
    v-if="chips.length > 0"
    class="flex shrink-0 gap-2 md:min-w-0 md:shrink md:flex-wrap"
    aria-label="Active filters"
  >
    <li v-for="chip in chips" :key="chip.key" class="shrink-0">
      <Button
        severity="secondary"
        size="small"
        rounded
        :aria-label="`Remove filter ${chipLabel(chip)}`"
        @click="removeChip($event, chip)"
      >
        <!-- In the button's own slot: a PrimeVue label cannot hide a part of itself.
             A phone shows the name alone; the kind and the path join it from md up. -->
        <span class="p-button-label">
          <span v-if="chip.kind !== ''" class="hidden md:inline" data-chip-kind>{{
            `${chip.kind}: `
          }}</span>
          <span v-if="chip.parents !== ''" class="hidden md:inline" data-chip-parents>{{
            `${chip.parents} › `
          }}</span>
          <span data-chip-name>{{ chip.name }}</span>
        </span>
        <span class="p-button-icon pi pi-times" aria-hidden="true" />
      </Button>
    </li>
  </ul>
</template>
