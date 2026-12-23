<script setup lang="ts">
import { computed, ref } from 'vue'
import Button from 'primevue/button'
import Select from 'primevue/select'
import { ACCOUNT_ICON } from '@/components/accounts/accountForm'
import { DERIVED_CLASS } from '@/components/derived'
import IconBadge from '@/components/icons/IconBadge.vue'
import MoneyText from '@/components/MoneyText.vue'
import type { ShortId } from '@/db/shortId'
import type { Account } from '@/db/types'
import { useAccountsStore } from '@/stores/accounts'

/**
 * Picks the account of one side (§6.3): the active accounts in their groups, as the Accounts page
 * orders them. An archived account the row holds (`heldId`, or the value itself) stays offered,
 * marked "(archived)". `exclude`: the account the other side of a transfer uses. A `source`
 * marks the value as derived: faint, the source said after it ("· last used", unless `hideSource`) and as its title.
 * `variant`: a field (the PC's labelled row) or a line of text (the phone's "from Revolut EUR";
 * `prefix`, which an empty line asks with: "To which account?"). `ranked`: accounts to offer first,
 * first, with no heading, each with its reasons under it (the Import page's account question);
 * `only`: offers just the accounts it accepts (an archived one the row holds stays).
 * `canAdd`: an empty list offers a Button "Add an account" (`add`), so a new user is not left at
 * "No available options" (TXN-03.14). Each option shows the account's icon and, at its right, its
 * balance as the Accounts page shows it (`shownBalance`, in its own currency); a field's value
 * shows the icon too (TXN-03.26, TXN-03.27).
 */
const model = defineModel<ShortId | null>({ required: true })
const props = defineProps<{
  variant: 'line' | 'field'
  prefix?: 'from' | 'to'
  source?: string | null
  /** Keeps the source out of the value's text (it stays the title): a column beside says it. */
  hideSource?: boolean
  exclude?: ShortId | null
  ranked?: readonly { account_id: ShortId; reasons: readonly string[] }[]
  only?: (account: Account) => boolean
  heldId?: ShortId | null
  inputId: string
  invalid?: boolean
  /** The ids that name the picker (its label's). */
  labelledby?: string
  /** The id of what describes the picker (the reason under it). */
  describedby?: string
  canAdd?: boolean
  /** The empty field's words, in place of "From which account?" (a bulk edit's "Unchanged"). */
  emptyText?: string
}>()
const emit = defineEmits<{ add: [] }>()

const accounts = useAccountsStore()

const archivedMark = (a: Account) => (a.archived_at_utc === null ? '' : ' (archived)')
const option = (a: Account, reasons = '') => ({
  id: a.id,
  label: a.name + archivedMark(a),
  reasons,
  account: a,
})

const groups = computed(() => {
  const offered = (a: Account) => a.id !== props.exclude && (props.only?.(a) ?? true)
  const reasonsOf = new Map(
    (props.ranked ?? []).map((r) => [r.account_id, r.reasons.join(', ')] as const),
  )
  const sections = accounts.sections
    .map((s) => ({
      grouping: s.grouping,
      accounts: s.accounts.filter((a) => offered(a) && !reasonsOf.has(a.id)),
    }))
    .filter((s) => s.accounts.length > 0)
  const grouped = sections.some((s) => s.grouping !== null)
  const likely = [...reasonsOf].flatMap(([id, reasons]) => {
    const account = accounts.byId.get(id)
    return account && account.archived_at_utc === null && offered(account)
      ? [option(account, reasons)]
      : []
  })
  const list = [
    ...(likely.length > 0 ? [{ label: '', items: likely }] : []),
    ...sections.map((s) => ({
      label: s.grouping?.name ?? (grouped || likely.length > 0 ? 'Other accounts' : 'Accounts'),
      items: s.accounts.map((a) => option(a)),
    })),
  ]
  const held = [...new Set([model.value, props.heldId])].flatMap((id) => {
    const account = id === null || id === undefined ? undefined : accounts.byId.get(id)
    return account && account.archived_at_utc !== null && offered(account) ? [account] : []
  })
  if (held.length > 0) list.push({ label: 'Archived', items: held.map((a) => option(a)) })
  return list
})

const iconOf = (id: ShortId) => accounts.byId.get(id)

const labelOf = (id: ShortId) => {
  const account = accounts.byId.get(id)
  return account ? account.name + archivedMark(account) : id
}

/** A line with no account still says which side it is: "To which account?". */
const placeholder = computed(() =>
  props.emptyText ??
  (props.prefix ? `${props.prefix === 'from' ? 'From' : 'To'} which account?` : 'Pick an account'),
)

/** The part of the Select's instance that its type-ahead uses (not in its public types). */
interface SelectTypeAhead {
  searchValue: string | null
  searchOptions(event: KeyboardEvent, char: string): boolean
  hide(isFocus?: boolean): void
}
const select = ref<SelectTypeAhead | null>(null)

/**
 * PrimeVue's Select picks on Space, so a name with a space ("Demo EUR") could not be typed
 * ahead. While a type-ahead is running (a key was typed less than half a second ago), a space is
 * one more character of it; with none running it keeps its PrimeVue meaning, open or pick.
 */
function onKeys(event: KeyboardEvent): void {
  onTab(event)
  onSpace(event)
}
function onSpace(event: KeyboardEvent): void {
  const typeAhead = select.value
  if (event.code !== 'Space' || !typeAhead?.searchValue) return
  event.stopPropagation()
  event.preventDefault()
  typeAhead.searchOptions(event, ' ')
}

/** The part of the Select's instance that Tab uses (not in its public types). */
interface SelectTab {
  overlayVisible: boolean
  focusedOptionIndex: number
  visibleOptions: unknown[]
  onOptionSelect(event: Event, option: unknown, hide: boolean): void
  hide(isFocus?: boolean): void
}

/**
 * Tab in an open list (capture, before PrimeVue's own) picks the highlighted account and the key
 * goes on to the next field. PrimeVue's own Tab picks too, but its pick refocuses the picker a
 * tick later, after the key has moved the focus on, so the focus came back (TXN-07.13).
 * Shift+Tab only shuts the list.
 */
function onTab(event: KeyboardEvent): void {
  const open = select.value as unknown as SelectTab | null
  if (event.key !== 'Tab' || !open?.overlayVisible) return
  event.stopPropagation()
  const highlighted = open.visibleOptions[open.focusedOptionIndex]
  if (!event.shiftKey && highlighted !== undefined) open.onOptionSelect(event, highlighted, false)
  open.hide()
}

/** The list is shut first, so the dialog the Button opens is not under it. */
function addAccount(): void {
  select.value?.hide(true)
  emit('add')
}

const LINE_PT = {
  root: { class: 'border-0! bg-transparent! shadow-none!' },
  label: { class: 'px-0!' },
  // A narrow chevron: the line shares its row with the second amount.
  dropdown: { class: 'w-7!' },
}
/** `label` is the Select's focusable element, where the description belongs. */
const passThrough = computed(() => {
  const describe = { 'aria-describedby': props.describedby }
  const base =
    props.variant === 'line'
      ? { ...LINE_PT, label: { ...LINE_PT.label, ...describe } }
      : { label: describe }
  return {
    ...base,
    // The suggested accounts form a group with an empty label: its header row is hidden, so
    // nothing hangs above them whichever account is picked (STMT-03.21).
    optionGroup: { class: 'has-[>span:empty]:hidden' },
    // PrimeVue names an option by its label alone; a suggestion's reasons are part of its name.
    option: ({ context }: { context: { option: { label: string; reasons?: string } } }) =>
      context.option.reasons
        ? { 'aria-label': `${context.option.label}, ${context.option.reasons}` }
        : {},
  }
})
</script>

<template>
  <div class="flex min-w-0 items-center gap-1" :title="source ?? undefined">
    <Select
      ref="select"
      v-model="model"
      :input-id="inputId"
      :options="groups"
      option-group-label="label"
      option-group-children="items"
      option-label="label"
      option-value="id"
      :placeholder="placeholder"
      :invalid="invalid"
      :aria-labelledby="labelledby"
      :pt="passThrough"
      class="min-w-0 flex-1"
      @keydown.capture="onKeys"
    >
      <!-- One run of text, cut at its end when narrow: the source gives way before the name
           (the phone's line beside the second amount). -->
      <template #value="{ value, placeholder }">
        <span v-if="value" class="flex min-w-0 items-baseline whitespace-nowrap">
          <span v-if="prefix" class="shrink-0 whitespace-pre">{{ `${prefix} ` }}</span>
          <IconBadge
            v-if="variant === 'field' && iconOf(value)"
            inline
            :icon="iconOf(value)!.icon"
            :colour="iconOf(value)!.colour"
            :fallback="ACCOUNT_ICON"
            data-account-icon
            class="mr-2 shrink-0 self-center"
          />
          <span data-account-name :class="['min-w-0 truncate', source && DERIVED_CLASS]">{{
            labelOf(value)
          }}</span>
          <span
            v-if="source && !hideSource"
            data-account-source
            class="shrink-0 text-sm whitespace-pre text-gray-500 dark:text-gray-400"
            >{{ ` · ${source}` }}</span
          >
        </span>
        <span v-else class="text-(--p-select-placeholder-color)">{{ placeholder }}</span>
      </template>
      <template v-if="canAdd && groups.length === 0" #footer>
        <div class="p-2">
          <Button
            label="Add an account"
            icon="pi pi-plus"
            severity="secondary"
            text
            size="small"
            class="w-full"
            @click="addAccount"
          />
        </div>
      </template>
      <template #option="{ option }">
        <div class="flex min-w-0 flex-1 items-center gap-2">
          <IconBadge
            inline
            :icon="option.account.icon"
            :colour="option.account.colour"
            :fallback="ACCOUNT_ICON"
            data-option-icon
            class="shrink-0"
          />
          <div class="flex min-w-0 flex-1 flex-col">
            <span data-option-name>{{ option.label }}</span>
            <span
              v-if="option.reasons"
              data-option-reasons
              class="text-sm text-gray-600 dark:text-gray-400"
              >{{ option.reasons }}</span
            >
          </div>
          <MoneyText
            :amount="accounts.shownBalance(option.account)"
            signed
            data-option-balance
            class="shrink-0 text-sm whitespace-nowrap text-gray-600 tabular-nums dark:text-gray-400"
          />
        </div>
      </template>
    </Select>
  </div>
</template>
