import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useAccountsStore } from '@/stores/accounts'
import { useCurrencyFormatsStore } from '@/stores/currencyFormats'
import { useTagsStore } from '@/stores/tags'
import { useTimeSettingsStore } from '@/stores/timeSettings'
import { useTransactionsStore } from '@/stores/transactions'
import { Database } from '@/db/Database'
import { ALL_MIGRATIONS, runMigrations } from '@/db/migrations'
import { SyncedSettingsRepository } from '@/db/repositories/SyncedSettingsRepository'
import { HOME_ZONE } from '@/db/SyncedSettingKey'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import {
  announceLocalChange,
  announceMerge,
  listenForLocalChanges,
  listenForMerges,
  readAgainAfterSync,
} from '../syncRefresh'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

// An in-memory BroadcastChannel: a post reaches every other open instance of
// the name, never the poster, in a task of its own.
class FakeChannel {
  static open: FakeChannel[] = []
  static created = 0
  closed = false
  private listeners = new Set<(event: MessageEvent) => void>()
  constructor(public name: string) {
    FakeChannel.open.push(this)
    FakeChannel.created++
  }
  addEventListener(_type: string, fn: (event: MessageEvent) => void) {
    this.listeners.add(fn)
  }
  removeEventListener(_type: string, fn: (event: MessageEvent) => void) {
    this.listeners.delete(fn)
  }
  postMessage(data: unknown) {
    if (this.closed) throw new Error('closed')
    for (const other of FakeChannel.open) {
      if (other === this || other.name !== this.name || other.closed) continue
      setTimeout(() => other.listeners.forEach((fn) => fn({ data } as MessageEvent)), 0)
    }
  }
  close() {
    this.closed = true
    FakeChannel.open = FakeChannel.open.filter((c) => c !== this)
  }
}

const drain = () => new Promise((resolve) => setTimeout(resolve, 5))

describe('syncRefresh', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    FakeChannel.open = []
    FakeChannel.created = 0
    vi.stubGlobal('BroadcastChannel', FakeChannel)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('TXLIST-17.4 readAgainAfterSync bumps the revision and reads the stores again', async () => {
    const accounts = vi.spyOn(useAccountsStore(), 'load').mockResolvedValue()
    const tags = vi.spyOn(useTagsStore(), 'load').mockResolvedValue()
    const formats = vi.spyOn(useCurrencyFormatsStore(), 'load').mockResolvedValue()
    const time = vi.spyOn(useTimeSettingsStore(), 'hydrate').mockResolvedValue()
    const budgets = await import('@/stores/budgets')
    const loadBudgets = vi.spyOn(budgets.useBudgetsStore(), 'loadIfAny').mockResolvedValue()
    const transactions = useTransactionsStore()
    const before = transactions.revision

    await readAgainAfterSync()

    expect(transactions.revision).toBe(before + 1)
    expect(accounts).toHaveBeenCalledOnce()
    expect(tags).toHaveBeenCalledOnce()
    expect(formats).toHaveBeenCalledOnce()
    expect(time).toHaveBeenCalledOnce()
    expect(loadBudgets).toHaveBeenCalledOnce()
  })

  it('TAGS-15.3 a sync ends the offer to undo a tag merge', async () => {
    vi.spyOn(useAccountsStore(), 'load').mockResolvedValue()
    vi.spyOn(useTagsStore(), 'load').mockResolvedValue()
    vi.spyOn(useCurrencyFormatsStore(), 'load').mockResolvedValue()
    vi.spyOn(useTimeSettingsStore(), 'hydrate').mockResolvedValue()
    const budgets = await import('@/stores/budgets')
    vi.spyOn(budgets.useBudgetsStore(), 'loadIfAny').mockResolvedValue()
    const tags = useTagsStore()
    tags.mergeUndo = { undo: { rows: [], inserted: [] }, text: 'Merged', key: 1 }

    await readAgainAfterSync()

    expect(tags.mergeUndo).toBeNull()
  })

  it('TZ-16.1 TZ-11.1 a home zone set on another device is the import fallback after the sync reads again', async () => {
    const db = new Database()
    await db.init()
    await runMigrations(db, ALL_MIGRATIONS)
    const repo = new SyncedSettingsRepository(db)
    held.syncedSettings = repo
    try {
      vi.spyOn(useAccountsStore(), 'load').mockResolvedValue()
      vi.spyOn(useTagsStore(), 'load').mockResolvedValue()
      vi.spyOn(useCurrencyFormatsStore(), 'load').mockResolvedValue()
      const budgets = await import('@/stores/budgets')
      vi.spyOn(budgets.useBudgetsStore(), 'loadIfAny').mockResolvedValue()
      const time = useTimeSettingsStore()
      await time.hydrate()
      const before = time.effectiveHomeZone
      // Device A set the home zone; the merge brought its row into this database.
      const other = ['Asia/Tbilisi', 'Asia/Tokyo'].find((z) => z !== before)!
      await repo.set(HOME_ZONE, other)
      expect(time.effectiveHomeZone).toBe(before) // not yet read

      await readAgainAfterSync()

      expect(time.effectiveHomeZone).toBe(other)
    } finally {
      held.syncedSettings = null
      await db.close()
    }
  })

  it('TXLIST-17.4 readAgainAfterSync bumps the revision only once the accounts and tags are read', async () => {
    let finish!: () => void
    const slow = new Promise<void>((resolve) => (finish = resolve))
    vi.spyOn(useAccountsStore(), 'load').mockReturnValue(slow)
    vi.spyOn(useTagsStore(), 'load').mockResolvedValue()
    vi.spyOn(useCurrencyFormatsStore(), 'load').mockResolvedValue()
    vi.spyOn(useTimeSettingsStore(), 'hydrate').mockResolvedValue()
    const budgets = await import('@/stores/budgets')
    vi.spyOn(budgets.useBudgetsStore(), 'loadIfAny').mockResolvedValue()
    const transactions = useTransactionsStore()
    const before = transactions.revision

    const reading = readAgainAfterSync()
    await drain()
    expect(transactions.revision).toBe(before)
    finish()
    await reading
    expect(transactions.revision).toBe(before + 1)
  })

  it('TXLIST-17.4 readAgainAfterSync reads the other stores when one fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(useAccountsStore(), 'load').mockRejectedValue(new Error('boom'))
    const tags = vi.spyOn(useTagsStore(), 'load').mockResolvedValue()
    vi.spyOn(useCurrencyFormatsStore(), 'load').mockResolvedValue()
    vi.spyOn(useTimeSettingsStore(), 'hydrate').mockResolvedValue()
    const budgets = await import('@/stores/budgets')
    vi.spyOn(budgets.useBudgetsStore(), 'loadIfAny').mockResolvedValue()

    await readAgainAfterSync()

    expect(tags).toHaveBeenCalledOnce()
    expect(warn).toHaveBeenCalledOnce()
  })

  it('TXLIST-17.5 readAgainAfterSync still waits for the stores and logs them when the list refresh fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(useAccountsStore(), 'load').mockResolvedValue()
    vi.spyOn(useTagsStore(), 'load').mockResolvedValue()
    vi.spyOn(useCurrencyFormatsStore(), 'load').mockRejectedValue(new Error('formats boom'))
    vi.spyOn(useTimeSettingsStore(), 'hydrate').mockResolvedValue()
    let budgetsDone = false
    const budgets = await import('@/stores/budgets')
    vi.spyOn(budgets.useBudgetsStore(), 'loadIfAny').mockImplementation(async () => {
      await drain()
      budgetsDone = true
    })
    // The list's refresh fails (a chunk that did not load throws the same way).
    vi.spyOn(useTransactionsStore(), 'markChanged').mockImplementation(() => {
      throw new Error('chunk failed')
    })

    await expect(readAgainAfterSync()).resolves.toBeUndefined()

    expect(budgetsDone).toBe(true)
    expect(warn).toHaveBeenCalledTimes(2) // the list refresh and the formats
  })

  it('TXLIST-17.4 a merge announced in one tab reads again in another', async () => {
    const onMerge = vi.fn(async () => {})
    const stop = listenForMerges(onMerge)
    // The other tab: a channel of its own.
    const otherTab = new FakeChannel('moneytracker-sync')

    otherTab.postMessage({ merged: true })
    await drain()

    expect(onMerge).toHaveBeenCalledOnce()
    stop()
  })

  it('SYNC-13.14 a local change announced in one tab reaches the change listeners of another, not its merge listeners', async () => {
    const onMerge = vi.fn(async () => {})
    const onChange = vi.fn()
    const stopMerges = listenForMerges(onMerge)
    const stopChanges = listenForLocalChanges(onChange)
    const otherTab = new FakeChannel('moneytracker-sync')

    otherTab.postMessage({ changed: true })
    await drain()
    expect(onChange).toHaveBeenCalledOnce()
    expect(onMerge).not.toHaveBeenCalled()

    otherTab.postMessage({ merged: true })
    await drain()
    expect(onMerge).toHaveBeenCalledOnce()
    expect(onChange).toHaveBeenCalledOnce()
    stopMerges()
    stopChanges()
  })

  it('SYNC-13.14 announceLocalChange tells the other tabs, and a tab is not told of its own', async () => {
    const heard = vi.fn()
    const otherTab = new FakeChannel('moneytracker-sync')
    otherTab.addEventListener('message', heard)
    const own = vi.fn()
    const stop = listenForLocalChanges(own)

    announceLocalChange()
    await drain()

    expect(heard.mock.calls.map((c) => c[0].data)).toEqual([{ changed: true }])
    expect(own).not.toHaveBeenCalled()
    stop()
  })

  it('TXLIST-17.4 a tab is not told about its own merge', async () => {
    const onMerge = vi.fn(async () => {})
    const stop = listenForMerges(onMerge)
    announceMerge()
    await drain()
    expect(onMerge).not.toHaveBeenCalled()
    stop()
  })

  it('TXLIST-17.4 announceMerge reaches the listener of another tab', async () => {
    const heard = vi.fn()
    const otherTab = new FakeChannel('moneytracker-sync')
    otherTab.addEventListener('message', heard)
    announceMerge()
    await drain()
    expect(heard).toHaveBeenCalledOnce()
    expect(FakeChannel.open).toEqual([otherTab]) // the announcing channel is closed again
  })

  it('TXLIST-17.4 the message carries no data', async () => {
    const heard = vi.fn()
    const otherTab = new FakeChannel('moneytracker-sync')
    otherTab.addEventListener('message', heard)
    announceMerge()
    await drain()
    expect(heard.mock.calls[0]![0].data).toEqual({ merged: true })
  })

  it('TXLIST-17.4 listenForMerges does nothing without BroadcastChannel', () => {
    vi.stubGlobal('BroadcastChannel', undefined)
    const stop = listenForMerges(async () => {})
    expect(FakeChannel.created).toBe(0)
    expect(() => stop()).not.toThrow()
    expect(() => announceMerge()).not.toThrow()
  })

  it('TXLIST-17.4 its stop closes the channel, once, and a second listener keeps it open', async () => {
    const first = listenForMerges(async () => {})
    const onMerge = vi.fn(async () => {})
    const second = listenForMerges(onMerge)
    expect(FakeChannel.open).toHaveLength(1)
    first()
    first()
    expect(FakeChannel.open).toHaveLength(1)
    second()
    expect(FakeChannel.open).toHaveLength(0)
  })
  it('TXLIST-17.4 a stop closes the channel (observable), and listening again opens a new one', () => {
    const stop = listenForMerges(async () => {})
    const channel = FakeChannel.open[0]!
    expect(channel.closed).toBe(false)
    stop()
    expect(channel.closed).toBe(true)
    expect(FakeChannel.open).toHaveLength(0)
    const again = listenForMerges(async () => {})
    expect(FakeChannel.open).toHaveLength(1)
    expect(FakeChannel.open[0]).not.toBe(channel)
    again()
    expect(FakeChannel.open).toHaveLength(0)
  })

  it('TXLIST-17.4 announceMerge leaves no channel open when no listener is installed', () => {
    announceMerge()
    announceMerge()
    expect(FakeChannel.created).toBe(2)
    expect(FakeChannel.open).toHaveLength(0)
  })

  it('TXLIST-17.4 announceMerge keeps the listener open and working', async () => {
    const onMerge = vi.fn(async () => {})
    const stop = listenForMerges(onMerge)
    announceMerge()
    expect(FakeChannel.open).toHaveLength(1)
    const otherTab = new FakeChannel('moneytracker-sync')
    otherTab.postMessage({ merged: true })
    await drain()
    expect(onMerge).toHaveBeenCalledOnce()
    stop()
  })

  it('TXLIST-17.4 two merges announced in a row read again for the last one', async () => {
    const onMerge = vi.fn(async () => {})
    const stop = listenForMerges(onMerge)
    const otherTab = new FakeChannel('moneytracker-sync')
    otherTab.postMessage({ merged: true })
    otherTab.postMessage({ merged: true })
    await drain()
    expect(onMerge).toHaveBeenCalledTimes(2)
    stop()
  })

  it('TXLIST-17.4 a stopped listener no longer reads', async () => {
    const onMerge = vi.fn(async () => {})
    const keep = listenForMerges(async () => {})
    const stop = listenForMerges(onMerge)
    stop()
    new FakeChannel('moneytracker-sync').postMessage({ merged: true })
    await drain()
    expect(onMerge).not.toHaveBeenCalled()
    keep()
  })

  it('TXLIST-17.4 a read that fails after a merge in another tab is logged, not thrown', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const stop = listenForMerges(async () => {
      throw new Error('boom')
    })
    new FakeChannel('moneytracker-sync').postMessage({ merged: true })
    await drain()
    expect(warn).toHaveBeenCalledOnce()
    stop()
  })

  it('TXLIST-17.4 a BroadcastChannel that refuses to open does not crash announcing or listening', () => {
    vi.stubGlobal(
      'BroadcastChannel',
      class {
        constructor() {
          throw new Error('SecurityError')
        }
      },
    )
    expect(() => announceMerge()).not.toThrow()
    let stop: () => void = () => {}
    expect(() => {
      stop = listenForMerges(async () => {})
    }).not.toThrow()
    expect(() => stop()).not.toThrow()
  })
})
