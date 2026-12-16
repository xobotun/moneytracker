// The new-transaction dialog's fourth kind, Correction (MTKR-313, ACCT-07.17): a new balance
// correction typed in the transaction dialog, over the transaction draft, which waits for a switch
// back. What carries across the switch (the account, the moment, the note), the account it shows,
// why Save is refused, and Save itself, which writes a correction, never a transaction.
import { computed, ref, watch, type ComputedRef, type Ref } from 'vue'
import type { ShortId } from '@/db/shortId'
import { useAccountsStore } from '@/stores/accounts'
import { useTransactionsStore } from '@/stores/transactions'
import {
  formMoment,
  formRefusal,
  newCorrectionForm,
  type CorrectionForm,
} from '@/transactions/correctionForm'
import {
  ACCOUNT_SIDES,
  setAccount,
  setDescription,
  setWhen,
  setZone,
  type Shown,
} from '@/transactions/draft'
import type { TransactionDialog } from '@/views/useTransactionDialog'

/** The correction's inputs by id: what its labels point at, and where a refused Save puts the focus. */
export const CORRECTION_IDS = {
  account: 'correction-account',
  amount: 'correction-amount',
  date: 'correction-date',
  time: 'correction-time',
} as const

/** The correction's inputs in the order of the form: the first refusal is the first of these. */
const ORDER = [
  CORRECTION_IDS.account,
  CORRECTION_IDS.amount,
  CORRECTION_IDS.date,
  CORRECTION_IDS.time,
] as const

export const PICK_ACCOUNT = 'Pick the account to correct.'

export interface CorrectionEntry {
  form: Ref<CorrectionForm>
  /** Applies an edit of the form (`CorrectionFields`' `change`) to the form as it is now. */
  change(edit: (form: CorrectionForm) => CorrectionForm): void
  /** The account the correction is for, as shown: typed, or derived with its source. */
  account: ComputedRef<Shown<ShortId | null>>
  /** Picks the account here (typed). */
  pickAccount(id: ShortId | null): void
  /** Why the amount, date or time text is no value, by input id. */
  unparsed: Ref<Map<string, string>>
  onUnparsed(inputId: string, reason: string | null): void
  /** Save was pressed in this opening: the reasons show. */
  submitted: Ref<boolean>
  /** What keeps Save from writing now: the first refused input and why. */
  block: ComputedRef<{ inputId: string; reason: string } | null>
  /** Something was typed here since the correction was chosen. */
  changed: ComputedRef<boolean>
  saving: Ref<boolean>
  /** Writes the correction; rejects, writing nothing, with the reason. */
  save(): Promise<void>
}

/**
 * The correction over `dialog`'s draft while `correcting` holds. Each time Correction is chosen
 * (or a dialog opens on it), the form takes from the draft what still fits: its typed day and
 * time, a zone picked, and the note; an amount and a category typed here before stay for a switch
 * back. The account follows the draft's (typed, or the list's one account, an archived one too,
 * else as the draft derives it) until one is picked here. Leaving for another kind gives the
 * draft back the account picked here, the day and time typed, the zone and the note (TXN-03.2).
 */
export function useCorrectionEntry(
  dialog: TransactionDialog,
  correcting: Readonly<Ref<boolean>>,
  listAccountId: Readonly<Ref<ShortId | null>>,
): CorrectionEntry {
  const accounts = useAccountsStore()
  const transactions = useTransactionsStore()
  const { draft, resolved, openedAt } = dialog

  const form = ref<CorrectionForm>(newCorrectionForm())
  /** The account picked here; null while it follows the draft's. */
  const picked = ref<ShortId | null>(null)
  const unparsed = ref(new Map<string, string>())
  const submitted = ref(false)
  const saving = ref(false)
  const snapshotOf = (f: CorrectionForm, pickedId: ShortId | null) =>
    JSON.stringify({ form: f, picked: pickedId })
  /**
   * The form and account as a blank correction with what was carried in from the draft: what
   * "changed" compares with. An amount or a category typed before a switch back is a change.
   */
  const baseline = ref(snapshotOf(form.value, null))

  /** The draft's account side a correction stands for: an expense's, an income's, a transfer's From. */
  const side = () => ACCOUNT_SIDES[draft.value?.kind ?? 'expense'][0]!

  const account = computed<Shown<ShortId | null>>(() => {
    if (picked.value !== null) return { value: picked.value, typed: true, source: null }
    const d = draft.value
    const typed = d?.account[side()] ?? null
    if (typed !== null && typed.value !== null) {
      return { value: typed.value, typed: true, source: null }
    }
    // The statement's account, archived too: an archived account can be corrected (ACCT-07.10),
    // and the draft offers only active ones.
    const list = listAccountId.value
    const listed = list === null ? undefined : accounts.byId.get(list)
    if (listed !== undefined && listed.deleted_at_utc === null) {
      return { value: listed.id, typed: false, source: 'from the statement' }
    }
    return resolved.value?.account[side()] ?? { value: null, typed: false, source: null }
  })

  function change(edit: (f: CorrectionForm) => CorrectionForm): void {
    form.value = edit(form.value)
  }

  function pickAccount(id: ShortId | null): void {
    picked.value = id
  }

  /** Correction chosen: the form takes the draft's day and time, zone and note. */
  function enter(): void {
    const d = draft.value
    const r = resolved.value
    if (d === null || r === null) return
    const carried = {
      when: d.when?.value ?? null,
      zone: r.zone.typed && r.zone.value !== openedAt.value.zone ? r.zone.value : null,
      note: d.description,
    }
    form.value = { ...form.value, ...carried }
    picked.value = null
    unparsed.value = new Map()
    // Blank amount and category plus what came in: an amount typed before stays, and counts.
    baseline.value = snapshotOf({ ...newCorrectionForm(), ...carried }, null)
  }

  /** Another kind chosen: the draft takes back what was typed here that still fits. */
  function leave(): void {
    if (draft.value === null) return
    const { when, zone, note } = form.value
    const account = picked.value
    dialog.change((d, ctx) => {
      let next = d
      if (account !== null) next = setAccount(next, ACCOUNT_SIDES[next.kind][0]!, account)
      if (when !== null) next = setWhen(next, when)
      next = setZone(next, zone ?? ctx.openedAt.zone)
      return setDescription(next, note)
    })
    picked.value = null
    unparsed.value = new Map()
  }

  watch(correcting, (now, was) => {
    if (now && !was) enter()
    else if (!now && was) leave()
  })
  // Each opening starts afresh: nothing typed, nothing refused; one that opens on Correction
  // takes what the new draft shows.
  watch(draft, (next, previous) => {
    if (next === null || previous !== null) return
    form.value = newCorrectionForm()
    picked.value = null
    unparsed.value = new Map()
    submitted.value = false
    saving.value = false
    baseline.value = snapshotOf(form.value, null)
    if (correcting.value) enter()
  })

  function onUnparsed(inputId: string, reason: string | null): void {
    const next = new Map(unparsed.value)
    if (reason === null) next.delete(inputId)
    else next.set(inputId, reason)
    unparsed.value = next
  }

  const block = computed(() => {
    const reasons = new Map<string, string>(unparsed.value)
    if (account.value.value === null) reasons.set(CORRECTION_IDS.account, PICK_ACCOUNT)
    const amount = formRefusal(form.value)
    if (amount !== null && !reasons.has(CORRECTION_IDS.amount)) {
      reasons.set(CORRECTION_IDS.amount, amount)
    }
    const first = ORDER.find((id) => reasons.has(id))
    return first === undefined ? null : { inputId: first, reason: reasons.get(first)! }
  })

  const changed = computed(
    () => unparsed.value.size > 0 || snapshotOf(form.value, picked.value) !== baseline.value,
  )

  async function save(): Promise<void> {
    const id = account.value.value
    const balance = form.value.balance
    if (block.value !== null || id === null || balance === null) {
      throw new Error(block.value?.reason ?? PICK_ACCOUNT)
    }
    const note = form.value.note.trim()
    saving.value = true
    try {
      await transactions.createCorrection({
        account_id: id,
        balance,
        corrected_at: formMoment(form.value, { stored: null, now: openedAt.value }),
        note: note === '' ? null : note,
        category_id: form.value.categoryId,
      })
    } finally {
      saving.value = false
    }
  }

  return {
    form,
    change,
    account,
    pickAccount,
    unparsed,
    onUnparsed,
    submitted,
    block,
    changed,
    saving,
    save,
  }
}
