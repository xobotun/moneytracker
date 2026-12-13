import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { button, settle, type } from '@/components/tags/__tests__/dom'
import { imageIcon } from '@/icons/types'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import { setupHarness, teardownHarness, type Harness } from '@/components/budgets/__tests__/harness'
import AccountEditDialog from '../AccountEditDialog.vue'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

// The account dialog's look offers what tags and other owners use (MTKR-286).

let h: Harness
beforeEach(async () => {
  h = await setupHarness()
})
// Awaited: a teardown still running would empty `held` under the next test.
afterEach(async () => {
  await teardownHarness(h)
})

/** What `find` gives once it stops throwing: the pickers read what is in use behind the dialog's own reads. */
async function until<T>(find: () => T, ms = 3000): Promise<T> {
  const end = performance.now() + ms // real time: the harness fakes Date
  for (;;) {
    try {
      return find()
    } catch (e) {
      if (performance.now() > end) throw e
      await settle()
    }
  }
}

describe('AccountEditDialog look', () => {
  it('ACCT-04.6 offers the colour and the picture a tag uses, and saves the account with them', async () => {
    const logo = await held.images!.put({
      mediaType: 'image/svg+xml',
      content: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle r="5"/></svg>',
      width: 10,
      height: 10,
    })
    await h.db.run('UPDATE tags SET colour = ?, icon = ? WHERE id = ?', [
      '#7b2ff7',
      JSON.stringify(imageIcon(logo)),
      h.ids.food,
    ])
    const w = await h.mount(AccountEditDialog, { props: { visible: true, account: null } })
    await type('account-name', 'Revolut')

    ;(await until(() => button('Colour #7b2ff7, used by Food'))).click()
    await settle()
    button('All icons').click()
    await settle()
    ;[...document.querySelectorAll<HTMLElement>('[role=tab]')]
      .find((t) => t.textContent?.trim() === 'Image')!
      .click()
    ;(await until(() => button('Picture used by Food'))).click()
    await settle()

    button('Add account').click()
    await settle()
    expect(w.emitted('saved')![0]![0]).toMatchObject({
      name: 'Revolut',
      colour: '#7b2ff7',
      icon: imageIcon(logo),
    })
    // Picked again, not uploaded again.
    expect(await h.db.exec('SELECT id FROM images')).toEqual([{ id: logo }])
  })
})
