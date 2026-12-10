import { computed, ref, shallowRef, watch } from 'vue'
import { defineStore } from 'pinia'
import {
  getAccountGroupingsRepository,
  getAccountsRepository,
  getBalanceCorrectionsRepository,
  getTransactionsRepository,
} from '@/db/init'
import type { Account, AccountGrouping } from '@/db/types'
import { moneyAmount, sumMoney, type MoneyAmount } from '@/db/MoneyAmount'
import type { AccountCreateInput, AccountUpdateInput } from '@/db/repositories/AccountsRepository'
import type {
  AccountGroupingCreateInput,
  AccountGroupingUpdateInput,
} from '@/db/repositories/AccountGroupingsRepository'
import type { ShortId } from '@/db/shortId'
import { useToday } from '@/composables/useToday'
import { useLayoutStore } from './layout'

/** One block of the accounts page: a group with its accounts, or (grouping null) the rest. */
export interface AccountSection {
  grouping: AccountGrouping | null
  accounts: Account[]
}

/**
 * Accounts and their groups, as the accounts page arranges them.
 *
 * Write-through, like all financial data: every change is persisted first and
 * the lists are then re-read from SQLite, so the state never shows something
 * the database does not hold. A failed write rethrows and leaves the state as
 * it was. Re-reading the accounts is cheap (a handful of rows), and so is the `sumsAfter` in each `load()`: it is an index range seek over only the rows dated after today (idx_transactions_list_at), however many transactions there are (measured: flat, 0.4 ms at 15,000 to 60,000 rows), plus a look at the few balance corrections; only an account with a correction dated after today has its balance up to today rebuilt.
 */
export const useAccountsStore = defineStore('accounts', () => {
  const accounts = ref<Account[]>([])
  const groupings = ref<AccountGrouping[]>([])
  const loaded = ref(false)

  const layout = useLayoutStore()
  // The device's date and moment, kept current (midnight, the page shown again): what
  // "after today" means, and when to try a failed re-read again.
  const { today, now } = useToday()
  /** Per account, what its live rows dated after `laterSumsDay` change in its balance (see `shownBalance`); none: no entry. */
  const laterSums = shallowRef<ReadonlyMap<ShortId, MoneyAmount>>(new Map())
  /** The day `laterSums` count the rows after; null before the first read. */
  let laterSumsDay: string | null = null
  /** Why the later sums could not be read again for a new date; null when they are current. */
  const laterSumsError = ref<string | null>(null)
  /** Bumped by every load: an overtaken load drops its rows. */
  let loadRun = 0
  let latestLoad: Promise<void> = Promise.resolve()
  /** Bumped by every read of `laterSums` (a load's included): an overtaken read drops its sums. */
  let laterRun = 0

  /** The accounts that are not archived, in order: the ones the sections, totals and reorder see. */
  const active = computed(() => accounts.value.filter((a) => a.archived_at_utc === null))

  /** Every account by id, archived ones too: one map, shared by every reader. */
  const byId = computed(() => new Map<ShortId, Account>(accounts.value.map((a) => [a.id, a])))

  /** The archived accounts, by name: listed apart, out of the page and group totals. */
  const archived = computed(() =>
    accounts.value
      .filter((a) => a.archived_at_utc !== null)
      .sort(
        (a, b) =>
          a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) ||
          (a.id < b.id ? -1 : 1),
      ),
  )

  /**
   * Each live group with its active accounts, in order, then a last section
   * with the active accounts in no group — always present, even when empty.
   * An account whose group is deleted or missing (a sync merge can leave
   * that) goes there too. Archived accounts are in `archived` instead; they
   * keep their group, so unarchiving puts them back.
   */
  const sections = computed<AccountSection[]>(() => {
    const byGrouping = new Map<ShortId, Account[]>(groupings.value.map((g) => [g.id, []]))
    const ungrouped: Account[] = []
    for (const account of active.value) {
      const members = account.grouping_id === null ? undefined : byGrouping.get(account.grouping_id)
      ;(members ?? ungrouped).push(account)
    }
    return [
      ...groupings.value.map((g) => ({ grouping: g, accounts: byGrouping.get(g.id)! })),
      { grouping: null, accounts: ungrouped },
    ]
  })

  /** Takes the later sums read for `day` by read `run`, unless a newer read has started. */
  function applyLaterSums(run: number, day: string, sums: ReadonlyMap<ShortId, MoneyAmount>) {
    if (run !== laterRun) return
    laterSums.value = sums
    laterSumsDay = day
    laterSumsError.value = null
  }

  /** One read of everything, applied only while no newer load has started. */
  async function readAll(run: number): Promise<void> {
    const day = today.value
    const later = ++laterRun
    const [accountList, groupingList, sums] = await Promise.all([
      getAccountsRepository().list(),
      getAccountGroupingsRepository().list(),
      getAccountsRepository().sumsAfter(day),
    ])
    if (run !== loadRun) return
    accounts.value = accountList
    groupings.value = groupingList
    applyLaterSums(later, day, sums)
    loaded.value = true
  }

  /**
   * Reads the accounts and groups, with the later sums alongside: the balances
   * never show without them. Only the newest of overlapping loads is applied
   * (one state from one moment); resolves once the newest load has finished,
   * so a caller sees its own write.
   */
  async function load(): Promise<void> {
    latestLoad = readAll(++loadRun)
    let current: Promise<void>
    do {
      current = latestLoad
      await current
    } while (current !== latestLoad)
  }

  /**
   * A new date moves rows from "later" into the balances shown: read the sums
   * again. A failed read leaves the old day's sums in place (they then leave
   * out today's rows), says so in `laterSumsError`, and is tried again at the
   * next tick of `now`: when the page is shown again, or at midnight.
   */
  watch(now, async () => {
    const day = today.value
    if (!loaded.value || laterSumsDay === day) return
    const run = ++laterRun
    try {
      applyLaterSums(run, day, await getAccountsRepository().sumsAfter(day))
    } catch (e) {
      if (run !== laterRun) return
      const reason = e instanceof Error ? e.message : String(e)
      laterSumsError.value = `Could not bring the balances up to the new day (${reason}). Rows dated today may be left out; it tries again when the page is shown again.`
    }
  })

  /**
   * The balance to show for `account`, the one rule every page that shows an
   * account's balance reads (each account and the totals on the Accounts page,
   * "balance now" with every row counted). By the device's Balances setting:
   * up to today (the default), the cached balance minus what its rows dated
   * after today change (a balance correction among them included); or
   * including the later rows, the cached balance itself. Exact.
   * The cache always counts every row (see `recalculateBalances`), and what an
   * account holds for archiving or recalculating is the cache.
   */
  function shownBalance(account: Account): MoneyAmount {
    const later = laterSums.value.get(account.id)
    if (layout.balanceRows === 'including-later' || !later) return account.balance
    const { currency } = account.balance
    return sumMoney(
      [account.balance, moneyAmount(-later.value, later.scale, later.currency)],
      currency,
    )
  }

  /** Whether `shownBalance(account)` leaves out rows still to come, so the cache differs from it. */
  function leavesOutLaterRows(account: Account): boolean {
    return layout.balanceRows === 'up-to-today' && laterSums.value.has(account.id)
  }

  // --- Accounts ---

  async function create(input: AccountCreateInput): Promise<Account> {
    const account = await getAccountsRepository().create(input)
    await load()
    return account
  }

  /**
   * Updates the account. A currency change is refused while live
   * transactions or balance corrections use it: their amounts are in the old
   * currency, and the balance would silently stop counting them.
   */
  async function update(id: ShortId, patch: AccountUpdateInput): Promise<void> {
    const current = accounts.value.find((a) => a.id === id)
    if (patch.balance && current && patch.balance.currency !== current.balance.currency) {
      const [used, corrected] = await Promise.all([transactionCount(id), correctionCount(id)])
      if (used > 0 || corrected > 0) {
        const parts = [
          ...(used > 0 ? [`${used} transaction${used === 1 ? '' : 's'}`] : []),
          ...(corrected > 0
            ? [`${corrected} balance correction${corrected === 1 ? '' : 's'}`]
            : []),
        ]
        const verb = parts.length === 1 && used + corrected === 1 ? 'uses' : 'use'
        throw new Error(
          `Its currency cannot change: ${parts.join(' and ')} ${verb} it in ${current.balance.currency}.`,
        )
      }
    }
    await getAccountsRepository().update(id, patch)
    await load()
  }

  /** Rebuilds every cached balance from the transactions and balance corrections; returns how many changed. */
  async function recalculateBalances(): Promise<number> {
    const changed = await getAccountsRepository().recalculateBalances()
    await load()
    return changed
  }

  /** How many live transactions use account `id`. */
  function transactionCount(id: ShortId): Promise<number> {
    return getTransactionsRepository().countByAccountId(id)
  }

  /** How many live balance corrections the account has. */
  function correctionCount(id: ShortId): Promise<number> {
    return getBalanceCorrectionsRepository().countByAccountId(id)
  }

  /** Rebuilds one account's cached balance; returns whether it changed. */
  async function recalculateBalance(id: ShortId): Promise<boolean> {
    const changed = await getAccountsRepository().recalculateBalances([id])
    await load()
    return changed > 0
  }

  /**
   * Soft-deletes the account. Refused while live transactions or balance
   * corrections use it: a soft delete skips the foreign-key check, so they
   * would silently point at a deleted account.
   */
  async function remove(id: ShortId): Promise<void> {
    const [used, corrected] = await Promise.all([transactionCount(id), correctionCount(id)])
    if (used > 0 || corrected > 0) {
      const parts = [
        ...(used > 0 ? [`${used} transaction${used === 1 ? '' : 's'}`] : []),
        ...(corrected > 0 ? [`${corrected} balance correction${corrected === 1 ? '' : 's'}`] : []),
      ]
      throw new Error(`It is still used by ${parts.join(' and ')}.`)
    }
    await getAccountsRepository().softDelete(id)
    await load()
  }

  /** Sets the account apart: out of its group's block and the totals, its history kept. */
  async function archive(id: ShortId): Promise<void> {
    await getAccountsRepository().archive(id)
    await load()
  }

  /** Puts the account back in its group, where it was. */
  async function unarchive(id: ShortId): Promise<void> {
    await getAccountsRepository().unarchive(id)
    await load()
  }

  /**
   * Puts account `id` into the section of `groupingId` (null = the ungrouped
   * accounts) at `index`, clamped into that section.
   */
  async function moveAccount(
    id: ShortId,
    groupingId: ShortId | null,
    index: number,
  ): Promise<void> {
    const target = sections.value.find((s) => (s.grouping?.id ?? null) === groupingId)
    if (!target) return
    const ids = target.accounts.map((a) => a.id).filter((other) => other !== id)
    ids.splice(Math.min(Math.max(index, 0), ids.length), 0, id)
    await getAccountsRepository().arrange(groupingId, ids)
    await load()
  }

  /**
   * Where one step up (-1) or down (+1) takes account `id`: the next place in
   * its section, or over the edge into the neighbouring section — the end of
   * the one above, the start of the one below. Null at the very start or end.
   */
  function stepTarget(
    id: ShortId,
    step: -1 | 1,
  ): { groupingId: ShortId | null; index: number } | null {
    const all = sections.value
    const sectionIndex = all.findIndex((s) => s.accounts.some((a) => a.id === id))
    if (sectionIndex === -1) return null
    const here = all[sectionIndex]!
    const index = here.accounts.findIndex((a) => a.id === id) + step
    if (index >= 0 && index < here.accounts.length) {
      return { groupingId: here.grouping?.id ?? null, index }
    }
    const next = all[sectionIndex + step]
    if (!next) return null
    return { groupingId: next.grouping?.id ?? null, index: step === 1 ? 0 : next.accounts.length }
  }

  function canMoveAccountBy(id: ShortId, step: -1 | 1): boolean {
    return stepTarget(id, step) !== null
  }

  async function moveAccountBy(id: ShortId, step: -1 | 1): Promise<void> {
    const target = stepTarget(id, step)
    if (target) await moveAccount(id, target.groupingId, target.index)
  }

  // --- Groups ---

  async function createGrouping(input: AccountGroupingCreateInput): Promise<AccountGrouping> {
    const grouping = await getAccountGroupingsRepository().create(input)
    await load()
    return grouping
  }

  async function updateGrouping(id: ShortId, patch: AccountGroupingUpdateInput): Promise<void> {
    await getAccountGroupingsRepository().update(id, patch)
    await load()
  }

  /** Deletes the group; its accounts move below the groups and are kept. */
  async function removeGrouping(id: ShortId): Promise<void> {
    await getAccountGroupingsRepository().softDelete(id)
    await load()
  }

  /** Moves group `id` to position `toIndex` (clamped) among the groups. */
  async function moveGrouping(id: ShortId, toIndex: number): Promise<void> {
    const ids = groupings.value.map((g) => g.id)
    const from = ids.indexOf(id)
    if (from === -1) return
    const to = Math.min(Math.max(toIndex, 0), ids.length - 1)
    if (from === to) return
    ids.splice(to, 0, ...ids.splice(from, 1))
    await getAccountGroupingsRepository().reorder(ids)
    await load()
  }

  return {
    accounts,
    groupings,
    loaded,
    active,
    byId,
    archived,
    sections,
    load,
    shownBalance,
    leavesOutLaterRows,
    laterSumsError,
    create,
    update,
    recalculateBalances,
    recalculateBalance,
    transactionCount,
    correctionCount,
    remove,
    archive,
    unarchive,
    moveAccount,
    moveAccountBy,
    canMoveAccountBy,
    createGrouping,
    updateGrouping,
    removeGrouping,
    moveGrouping,
  }
})
