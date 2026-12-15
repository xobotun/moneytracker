<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import Checkbox from 'primevue/checkbox'
import Button from 'primevue/button'
import Message from 'primevue/message'
import FooterQuestion from '@/components/FooterQuestion.vue'
import FormRefusal from '@/components/FormRefusal.vue'
import IconBadge from '@/components/icons/IconBadge.vue'
import { useDiscardGuard } from '@/components/useDiscardGuard'
import { STICKY_FOOTER, firstRefused, revealRefusal } from '@/components/refusedSave'
import LookFields from '@/components/LookFields.vue'
import { YELLOW_BUTTON } from './yellowButton'
import { useAccountsStore } from '@/stores/accounts'
import { useTagsStore } from '@/stores/tags'
import { useMoneySettingsStore } from '@/stores/moneySettings'
import { DERIVED_CLASS } from '@/components/derived'
import type { Account } from '@/db/types'
import type { ShortId } from '@/db/shortId'
import CurrencyInput from '@/components/CurrencyInput.vue'
import ChipsInput from '@/components/ChipsInput.vue'
import MoneyText from '@/components/MoneyText.vue'
import type { MoneyAmount } from '@/db/MoneyAmount'
import { currencyName, currencySymbol } from '@/format/currency'
import { effectiveLook, type TagLook } from '@/tags/look'
import { foldCase, mergedNamesByTag } from '@/tags/otherNames'
import { tagSuggestions, type TagSuggestion } from '@/tags/tree'
import { tagForName } from './accountTags'
import {
  ACCOUNT_ICON,
  createInputFromDraft,
  currenciesByUse,
  draftFromAccount,
  hiddenTagIds,
  newAccountDraft,
  normaliseDraft,
  patchFromDraft,
  tagIdsToSave,
  validateDraft,
  type AccountDraft,
  type AccountDraftErrors,
} from './accountForm'

/** Edits `account`, or creates a new account when it is null. */
const props = defineProps<{
  account: Account | null
  /** A new account's starting name, currency and cash flag (the Import page's account question). */
  preset?: { name: string; currency: string; is_cash?: boolean } | null
}>()
const emit = defineEmits<{ saved: [account: Account] }>()
const visible = defineModel<boolean>('visible', { required: true })

const store = useAccountsStore()
const tagsStore = useTagsStore()
const moneySettings = useMoneySettingsStore()

const draft = ref<AccountDraft>(newAccountDraft([]))
// Tag ids the draft cannot show (deleted or unknown tags); saving keeps them.
// Taken when the dialog opens: saving reloads the tags store meanwhile.
const hiddenTags = ref<ShortId[]>([])
// Tags picked from the suggestions, by main name (folded): saving keeps
// exactly these, where the name alone could find a namesake elsewhere.
const pickedTags = ref(new Map<string, ShortId>())
const tagsField = ref<InstanceType<typeof ChipsInput> | null>(null)
const submitted = ref(false)
const saving = ref(false)
const confirmingDelete = ref(false)
const confirmingArchive = ref(false)
const error = ref<string | null>(null)
const recalculating = ref(false)
// What the last recalculation found: whether the balance was off, what it is now (the cache
// it rebuilt, every live row counted), and whether the page leaves rows still to come out of it.
const recalculated = ref<{
  changed: boolean
  balance: MoneyAmount | null
  laterIncluded: boolean
} | null>(null)
const currencyLocked = ref(false)
// What a new account's currency was filled in from while it is still untouched; null once typed.
const currencyDerivedFrom = ref<string | null>(null)
function currencySource(code: string): string | null {
  if (code === '') return null
  return store.accounts.some((a) => a.balance.currency === code)
    ? 'The currency most of your accounts use'
    : 'Your base currency (Settings)'
}
watch(
  () => draft.value.currency,
  () => (currencyDerivedFrom.value = null),
  { flush: 'sync' },
)
// Transactions on the account being edited; null while counting (or for a new one).
const transactionCount = ref<number | null>(null)
// Its live balance corrections, counted with the transactions.
const correctionCount = ref<number | null>(null)

/** A tag's name for the editor; null for a deleted or unknown tag. */
function visibleTagName(id: ShortId): string | null {
  const tag = tagsStore.byId.get(id)
  return tag && tag.deleted_at_utc === null ? tag.name : null
}

/** What the form opened with (JSON): it has changes when the draft now differs. */
let opened = ''
const discardGuard = useDiscardGuard({
  // Text typed into the tags field and not yet a chip is a change too. Hidden, it holds none: the
  // transaction dialog keeps it mounted, and the new version's Reload asks (`hasUnsavedWork`).
  hasChanges: () =>
    visible.value &&
    (JSON.stringify(draft.value) !== opened || (tagsField.value?.pendingText() ?? '') !== ''),
  close: () => (visible.value = false),
})
const { asking: askingDiscard } = discardGuard

// Start from a fresh draft each time the dialog opens.
watch(
  visible,
  (open) => {
    if (!open) return
    draft.value = props.account
      ? draftFromAccount(props.account, visibleTagName)
      : {
          ...newAccountDraft(store.accounts, moneySettings.baseCurrency),
          ...presetFields(props.preset),
        }
    // The currency is derived (faint) until the user types over it (ACCT-03.12).
    currencyDerivedFrom.value =
      props.account || props.preset ? null : currencySource(draft.value.currency)
    hiddenTags.value = props.account ? hiddenTagIds(props.account, visibleTagName) : []
    pickedTags.value = new Map()
    opened = JSON.stringify(draft.value)
    discardGuard.keepEditing()
    submitted.value = false
    confirmingDelete.value = false
    confirmingArchive.value = false
    error.value = null
    recalculated.value = null
    void checkCurrencyLock()
  },
  { immediate: true },
)

// An account that transactions or balance corrections use keeps its currency
// (their amounts are in it, and its balance counts only amounts in its own
// currency): the dialog shows it read-only instead of the picker. Read-only
// until the count is known, so it cannot change in between.
async function checkCurrencyLock() {
  const account = props.account
  currencyLocked.value = account !== null
  transactionCount.value = null
  correctionCount.value = null
  if (!account) return
  try {
    const [n, c] = await Promise.all([
      store.transactionCount(account.id),
      store.correctionCount(account.id),
    ])
    if (props.account?.id !== account.id) return // the dialog moved on meanwhile
    transactionCount.value = n
    correctionCount.value = c
    currencyLocked.value = n + c > 0
  } catch (e) {
    error.value = `Could not check the account's transactions, so its currency stays as it is. ${(e as Error).message}`
  }
}

/** What locks the currency, said beside it: "3 transactions, 1 correction". */
const usedBy = computed(() => {
  const n = transactionCount.value ?? 0
  const c = correctionCount.value ?? 0
  return [
    ...(n > 0 ? [`${n} transaction${n === 1 ? '' : 's'}`] : []),
    ...(c > 0 ? [`${c} correction${c === 1 ? '' : 's'}`] : []),
  ].join(', ')
})

const errors = computed(() => validateDraft(draft.value))
// Errors appear only after the first save attempt, not while typing.
const shownErrors = computed<AccountDraftErrors>(() => (submitted.value ? errors.value : {}))
const refusal = computed(() =>
  firstRefused(shownErrors.value, [
    ['name', 'account-name'],
    ['currency', 'account-currency'],
  ]),
)

// While the suggestions are open, Escape closes only them, not the dialog
// (both listen for it; the dialog reads this flag when the key is pressed).
const currencyListOpen = ref(false)
// Likewise while the icon dialog is open on top of this one, and while tags are suggested.
const iconDialogOpen = ref(false)
const tagListOpen = ref(false)

// --- Tags: chips of names; existing plain tags are suggested while typing ---

const mergedNames = computed(() => mergedNamesByTag(tagsStore.tags))

function suggestTags(query: string): TagSuggestion[] {
  return tagSuggestions(tagsStore.tags, 'tag', query, draft.value.tags, mergedNames.value)
}

function pickTag(suggestion: TagSuggestion) {
  pickedTags.value.set(foldCase(suggestion.name), suggestion.id)
}

/** The look of the tag a chip stands for, as saving finds it; null for a new name. */
function chipLook(name: string): TagLook | null {
  const picked = pickedTags.value.get(foldCase(name))
  const tag =
    (picked === undefined ? undefined : tagsStore.byId.get(picked)) ??
    tagForName(name, props.account?.tags ?? [], tagsStore.tags, mergedNames.value)
  return tag ? effectiveLook(tag, tagsStore.byId) : null
}

/** The draft's tag names as ids: a picked tag as picked, any other name as `resolvePlainTags` finds or makes it. */
async function resolveTags(names: readonly string[]): Promise<ShortId[]> {
  const picked = names.flatMap((name) => pickedTags.value.get(foldCase(name)) ?? [])
  const typed = names.filter((name) => !pickedTags.value.has(foldCase(name)))
  const found = await tagsStore.resolvePlainTags(typed, props.account?.tags)
  return [...new Set([...picked, ...found])]
}

/** The draft fields a preset gives a new account. */
function presetFields(preset: typeof props.preset) {
  if (!preset) return {}
  return { name: preset.name, currency: preset.currency, is_cash: preset.is_cash ?? false }
}

async function save() {
  tagsField.value?.commit()
  submitted.value = true
  if (Object.keys(errors.value).length > 0) {
    if (refusal.value) await revealRefusal(refusal.value.inputId)
    return
  }
  const clean = normaliseDraft(draft.value)
  saving.value = true
  error.value = null
  try {
    const tagIds = await resolveTags(clean.tags)
    if (props.account) {
      const toSave = tagIdsToSave(props.account.tags, tagIds, hiddenTags.value)
      await store.update(props.account.id, patchFromDraft(props.account, clean, toSave))
    } else {
      emit('saved', await store.create(createInputFromDraft(clean, tagIds)))
    }
    visible.value = false
  } catch (e) {
    error.value = `Could not save the account. ${(e as Error).message}`
  } finally {
    saving.value = false
  }
}

// The balance is a cache of the transactions and balance corrections; this rebuilds it for this account.
async function recalculate() {
  if (!props.account) return
  const id = props.account.id
  recalculating.value = true
  error.value = null
  try {
    const changed = await store.recalculateBalance(id)
    const account = store.accounts.find((a) => a.id === id)
    recalculated.value = {
      changed,
      balance: account?.balance ?? null,
      laterIncluded: account ? store.leavesOutLaterRows(account) : false,
    }
  } catch (e) {
    error.value = `Could not recalculate the balance. ${(e as Error).message}`
  } finally {
    recalculating.value = false
  }
}

async function remove() {
  if (!props.account) return
  saving.value = true
  error.value = null
  try {
    await store.remove(props.account.id)
    visible.value = false
  } catch (e) {
    error.value = `Could not delete the account. ${(e as Error).message}`
    confirmingDelete.value = false
  } finally {
    saving.value = false
  }
}

// --- Archive: out of the page and group totals, its history kept ---

/** The account as the store holds it now (a recalculation may have changed the balance). */
const current = computed(() =>
  props.account ? (store.accounts.find((a) => a.id === props.account!.id) ?? props.account) : null,
)
const isArchived = computed(() => current.value?.archived_at_utc != null)
/**
 * What the account still holds, when that is not zero: the cached balance, every live row
 * counted. Rows still to come are money it holds too, so an account at zero today with a
 * planned row still asks before archiving, whatever the Balances setting shows on the page.
 */
const heldAmount = computed(() => {
  const balance = current.value?.balance
  return balance && balance.value !== 0 ? balance : null
})
/** Said after the cached figure when the page shows another one: it leaves those rows out. */
const LATER_NOTE = ' (rows still to come included)'
const heldNote = computed(() =>
  current.value && store.leavesOutLaterRows(current.value) ? LATER_NOTE : '',
)

/** Archives at once when the account is empty; otherwise asks first. */
function askArchive() {
  error.value = null
  if (heldAmount.value) confirmingArchive.value = true
  else void setArchived(true)
}

async function setArchived(archived: boolean) {
  if (!props.account) return
  saving.value = true
  error.value = null
  try {
    if (archived) await store.archive(props.account.id)
    else await store.unarchive(props.account.id)
    visible.value = false
  } catch (e) {
    error.value = `Could not ${archived ? 'archive' : 'unarchive'} the account. ${(e as Error).message}`
    confirmingArchive.value = false
  } finally {
    saving.value = false
  }
}

/**
 * Enter in an open list (the currency's, the tags') is the list's: it picks or only shuts it, and
 * the form is not submitted; the next Enter saves (ACCT-03.11, as TXN-11.6 in the transaction
 * dialog). PrimeVue shuts the list after this key, so `aria-expanded` still says it was open.
 */
function holdEnterForOpenList(event: KeyboardEvent): void {
  if (event.isComposing) return
  const target = event.target
  if (target instanceof Element && target.getAttribute('aria-expanded') === 'true') {
    event.preventDefault()
  }
}
</script>

<template>
  <Dialog
    :visible="visible"
    modal
    :header="account ? 'Edit account' : 'New account'"
    :draggable="false"
    :close-on-escape="!currencyListOpen && !iconDialogOpen && !tagListOpen"
    class="w-[32rem] max-w-[calc(100vw-2rem)]"
    @update:visible="(open: boolean) => (open ? (visible = true) : discardGuard.requestClose())"
  >
    <form
      class="flex flex-col gap-5"
      novalidate
      @keydown.enter="holdEnterForOpenList"
      @submit.prevent="save"
    >
      <div class="flex items-start gap-3">
        <IconBadge
          :icon="draft.icon"
          :colour="draft.colour"
          :fallback="ACCOUNT_ICON"
          large
          class="mt-6"
        />
        <div class="flex min-w-0 flex-1 flex-col gap-1">
          <label for="account-name" class="text-sm font-medium">Name</label>
          <InputText
            id="account-name"
            v-model="draft.name"
            autofocus
            maxlength="60"
            autocomplete="off"
            :invalid="!!shownErrors.name"
            :aria-invalid="shownErrors.name ? 'true' : undefined"
            :aria-describedby="shownErrors.name ? 'account-name-error' : undefined"
          />
          <small v-if="shownErrors.name" id="account-name-error" class="text-red-600">
            {{ shownErrors.name }}
          </small>
        </div>
      </div>

      <!-- Read-only once transactions use the account (see checkCurrencyLock). -->
      <div v-if="currencyLocked && account" class="flex flex-col gap-1">
        <span class="text-sm font-medium">Currency</span>
        <p
          id="account-currency-value"
          class="flex min-h-10 items-center gap-3 rounded-md bg-gray-100 px-3 dark:bg-white/5"
        >
          <span class="font-medium">{{ account.balance.currency }}</span>
          <span v-if="currencySymbol(account.balance.currency)">
            {{ currencySymbol(account.balance.currency) }}
          </span>
          <span class="text-sm text-gray-500 dark:text-gray-400">
            {{ currencyName(account.balance.currency) }}
          </span>
          <span v-if="usedBy" class="text-xs text-gray-500 dark:text-gray-400">
            ({{ usedBy }})
          </span>
        </p>
      </div>
      <div v-else class="flex flex-col gap-1">
        <label for="account-currency" class="text-sm font-medium">Currency</label>
        <CurrencyInput
          v-model="draft.currency"
          :class="currencyDerivedFrom ? DERIVED_CLASS : undefined"
          :title="currencyDerivedFrom ?? undefined"
          :preferred="currenciesByUse(store.accounts)"
          input-id="account-currency"
          fluid
          :invalid="!!shownErrors.currency"
          :describedby="shownErrors.currency ? 'account-currency-error' : 'account-currency-hint'"
          @show="currencyListOpen = true"
          @hide="currencyListOpen = false"
        />
        <small v-if="shownErrors.currency" id="account-currency-error" class="text-red-600">
          {{ shownErrors.currency }}
        </small>
        <small v-else id="account-currency-hint" class="text-gray-500 dark:text-gray-400">
          ISO code like EUR, or your own like BTC.
        </small>
      </div>

      <div class="flex flex-col gap-1">
        <div class="flex items-center gap-2">
          <Checkbox
            v-model="draft.is_cash"
            input-id="account-is-cash"
            binary
            :pt="{ input: { 'aria-describedby': 'account-is-cash-hint' } }"
          />
          <label for="account-is-cash" class="text-sm font-medium">Cash</label>
        </div>
        <small id="account-is-cash-hint" class="text-gray-500 dark:text-gray-400">
          Money in hand, like a wallet, rather than in a bank.
        </small>
      </div>

      <LookFields
        v-model:icon="draft.icon"
        v-model:colour="draft.colour"
        v-model:open="iconDialogOpen"
        owner-noun="account"
        :fallback="ACCOUNT_ICON"
      />

      <div class="flex flex-col gap-1">
        <label for="account-tags" class="text-sm font-medium">Tags</label>
        <ChipsInput
          ref="tagsField"
          v-model="draft.tags"
          input-id="account-tags"
          fluid
          :suggest="suggestTags"
          :chip-look="chipLook"
          :pt="{ input: { 'aria-describedby': 'account-tags-hint' } }"
          @pick="pickTag"
          @show="tagListOpen = true"
          @hide="tagListOpen = false"
        />
        <small id="account-tags-hint" class="text-gray-500 dark:text-gray-400">
          Optional. Type to find a tag, or type a new one and press Enter.
        </small>
      </div>

      <Message v-if="error" severity="error" :closable="false">{{ error }}</Message>
      <Message v-if="recalculated" severity="info" :closable="false">
        <template v-if="recalculated.changed">
          The balance was off; it is
          <MoneyText v-if="recalculated.balance" :amount="recalculated.balance" /> now{{
            recalculated.laterIncluded ? LATER_NOTE : ''
          }}.
        </template>
        <template v-else>
          The balance was already right:
          <MoneyText v-if="recalculated.balance" :amount="recalculated.balance" />{{
            recalculated.laterIncluded ? LATER_NOTE : ''
          }}.
        </template>
      </Message>

      <div data-form-footer :class="STICKY_FOOTER">
        <FooterQuestion
          v-if="askingDiscard"
          question="Discard your changes?"
          keep-label="Keep editing"
          confirm-label="Discard"
          @keep="discardGuard.keepEditing"
          @confirm="discardGuard.discard"
        />
        <div
          v-else-if="confirmingDelete && account"
          class="flex flex-col gap-3 rounded-md border border-red-300 p-3 dark:border-red-800"
          role="alert"
        >
          <p>Delete “{{ account.name }}”? It is removed on every device this app syncs with.</p>
          <div class="flex justify-end gap-2">
            <Button
              type="button"
              label="Keep it"
              severity="secondary"
              text
              @click="confirmingDelete = false"
            />
            <Button
              type="button"
              label="Delete account"
              severity="danger"
              :loading="saving"
              @click="remove"
            />
          </div>
        </div>
        <div
          v-else-if="confirmingArchive && account"
          class="flex flex-col gap-3 rounded-md border border-amber-300 p-3 dark:border-amber-700"
          role="alert"
        >
          <p>
            It still holds <MoneyText v-if="heldAmount" :amount="heldAmount" />{{ heldNote }}.
            Archive it anyway?
          </p>
          <div class="flex justify-end gap-2">
            <Button
              type="button"
              label="Keep it"
              severity="secondary"
              text
              @click="confirmingArchive = false"
            />
            <Button
              type="button"
              label="Archive account"
              :loading="saving"
              @click="setArchived(true)"
            />
          </div>
        </div>
        <div v-else class="flex flex-wrap items-center gap-2">
          <!-- Its own line: with three labelled buttons beside it the row wrapped unevenly. -->
          <FormRefusal :text="refusal?.reason ?? null" own-row />
          <Button
            v-if="account"
            type="button"
            label="Delete"
            icon="pi pi-trash"
            severity="danger"
            text
            aria-label="Delete account"
            :pt="{ label: { class: 'hidden md:inline' } }"
            :disabled="saving"
            @click="confirmingDelete = true"
          />
          <Button
            v-if="account && isArchived"
            type="button"
            label="Unarchive"
            icon="pi pi-replay"
            severity="secondary"
            text
            :aria-label="`Unarchive ${account.name}`"
            :pt="{ label: { class: 'hidden md:inline' } }"
            :disabled="saving"
            @click="setArchived(false)"
          />
          <Button
            v-else-if="account"
            type="button"
            label="Archive"
            icon="pi pi-inbox"
            severity="secondary"
            text
            :aria-label="`Archive ${account.name}`"
            :pt="{ label: { class: 'hidden md:inline' } }"
            :disabled="saving"
            @click="askArchive"
          />
          <Button
            v-if="account"
            type="button"
            label="Recalculate"
            icon="pi pi-refresh"
            severity="warn"
            :class="YELLOW_BUTTON"
            aria-label="Recalculate balance"
            :pt="{ label: { class: 'hidden md:inline' } }"
            :loading="recalculating"
            :disabled="saving"
            @click="recalculate"
          />
          <!-- Kept together on the right, on a line of their own on a narrow screen. -->
          <div class="ml-auto flex gap-2">
            <Button
              type="button"
              label="Cancel"
              severity="secondary"
              text
              @click="discardGuard.requestClose"
            />
            <Button type="submit" :label="account ? 'Save' : 'Add account'" :loading="saving" />
          </div>
        </div>
      </div>
    </form>
  </Dialog>
</template>
