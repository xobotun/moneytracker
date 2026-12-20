import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h as vh } from 'vue'
import { settle } from '@/components/tags/__tests__/dom'
import { useImportStore } from '@/stores/importReview'
import ImportFileList from '../ImportFileList.vue'
import { setupImportHarness, teardownImportHarness, type ImportHarness } from './harness'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

// The file list over a MoneyLover export (moneylover plan, Task 25). Every export is made up.

let h: ImportHarness
beforeEach(async () => {
  h = await setupImportHarness()
})
afterEach(() => teardownImportHarness(h))

const HEADER = 'ID,Note,Amount,Category,Account,Currency,Date,Event,Exclude Report'
const mlRow = (id: number, note: string, account: string, date: string) =>
  `${id},${note},-1.00,Eating out,${account},EUR,${date},,false`

const Host = defineComponent({
  setup() {
    const store = useImportStore()
    return () => vh(ImportFileList, { files: store.files })
  },
})
const text = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? ''

describe('ImportFileList over a MoneyLover export', () => {
  it('MLOVER-01.1 a MoneyLover export is named with its rows and accounts', async () => {
    await h.drop(
      [
        HEADER,
        mlRow(1, 'Bus', 'Wallet', '04/11/2026'),
        mlRow(2, 'Tram', 'Wallet', '05/11/2026'),
        mlRow(3, 'Bakery', 'Main card', '03/11/2026'),
      ].join('\n') + '\n',
      'moneylover.csv',
    )
    const w = await h.mount(Host)
    await settle()
    const li = text(w.find('li').element)
    expect(li).toContain('MoneyLover CSV')
    expect(li).toContain('3 rows · 2 accounts')
    expect(li).not.toContain('Times are read as')
  })

  it('MLOVER-01.2 its unread rows are named', async () => {
    await h.drop(
      [
        HEADER,
        mlRow(1, 'Bus', 'Wallet', '04/11/2026'),
        mlRow(2, 'Tram', 'Wallet', '31/02/2026'),
      ].join('\n') + '\n',
      'moneylover.csv',
    )
    const w = await h.mount(Host)
    await settle()
    const note = w.find('[data-testid=file-note]')
    expect(note.exists()).toBe(true)
    expect(note.text()).toContain('1 row not read: row 3')
    expect(note.classes().join(' ')).toContain('text-amber-700')
    expect(text(w.find('li').element)).toContain('1 row · 1 account')
  })
})
